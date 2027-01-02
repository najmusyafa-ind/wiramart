/**
 * Integration & Concurrency Stress Test — /api/portal/quick-search
 * Menguji:
 *  1. Zero-trust auth isolation (401 unauthenticated, 401 sk_kasir/sk_buyer, 403 cross-role)
 *  2. 50 request konkuren lintas 3 scope (MANAGER, ADMIN_SHIFT, GUDANG) + malformed input
 *  3. Nol HTTP 500, nol kebocoran key sensitif (costPrice/totalAmount/dll) & /manager/ di ADMIN_SHIFT/GUDANG
 *  4. Isolasi akun uji (02405013 tidak muncul pada pencarian karyawan)
 *  5. POST telemetry portal_search_miss ke audit_logs + cleanup bersih di after()
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { and, eq, isNull, like } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { admins, auditLogs, employees, products } from '@/lib/db/schema';
import { signAccessToken, signBuyerToken } from '@/lib/utils/auth';
import { portalSearchLimiter, portalSearchMissLimiter } from '@/lib/utils/rate-limit';
import { GET, POST } from '@/app/api/portal/quick-search/route';

// ── Guard Keamanan Mutlak: Dilarang jalan di DB Produksi ──
if ((process.env.DATABASE_URL || '').includes('pzppldiswknbihondojq')) {
  throw new Error('FATAL GUARD: Dilarang jalan di DB produksi!');
}

function makeGetReq(scope: string, q: string, cookieHeader?: string): NextRequest {
  const url = `http://localhost:3000/api/portal/quick-search?scope=${encodeURIComponent(scope)}&q=${encodeURIComponent(q)}`;
  const headers = new Headers();
  if (cookieHeader) headers.set('cookie', cookieHeader);
  headers.set('x-portal-scope', scope === 'GUDANG' ? 'gudang' : 'admin');
  return new NextRequest(url, { method: 'GET', headers });
}

function makePostReq(body: unknown, cookieHeader?: string, portalHeader = 'admin'): NextRequest {
  const headers = new Headers({
    'content-type': 'application/json',
    'x-portal-scope': portalHeader,
  });
  if (cookieHeader) headers.set('cookie', cookieHeader);
  return new NextRequest('http://localhost:3000/api/portal/quick-search', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

function collectAllKeys(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectAllKeys(item, out);
    return;
  }
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    out.add(k);
    collectAllKeys(v, out);
  }
}

let managerId = '';
let adminShiftId = '';
let tempAdminShiftId: string | null = null;
let employeeId = '';
let managerToken = '';
let adminShiftToken = '';
let gudangToken = '';
let kasirToken = '';
let buyerToken = '';
let sampleProductToken = 'air';
const missTag = `stress_miss_${randomUUID().slice(0, 8)}`;

before(async () => {
  const [mgr] = await db
    .select({ id: admins.id, nidn: admins.nidn })
    .from(admins)
    .where(and(eq(admins.role, 'MANAGER'), eq(admins.isActive, true), isNull(admins.deletedAt)))
    .limit(1);
  assert.ok(mgr, 'Staging wajib memiliki minimal 1 akun MANAGER aktif');
  managerId = mgr.id;

  const [admShift] = await db
    .select({ id: admins.id, nidn: admins.nidn })
    .from(admins)
    .where(and(eq(admins.role, 'ADMIN_SHIFT'), eq(admins.isActive, true), isNull(admins.deletedAt)))
    .limit(1);

  if (admShift) {
    adminShiftId = admShift.id;
  } else {
    const tempNidn = `QA-SHIFT-${randomUUID().slice(0, 8)}`;
    const [inserted] = await db
      .insert(admins)
      .values({
        nidn: tempNidn,
        fullName: 'QA Admin Shift Ephemeral',
        role: 'ADMIN_SHIFT',
        isActivated: true,
        isActive: true,
      })
      .returning({ id: admins.id });
    adminShiftId = inserted.id;
    tempAdminShiftId = inserted.id;
  }

  const [emp] = await db
    .select({ id: employees.id, fullName: employees.fullName, nim: employees.nim })
    .from(employees)
    .where(
      and(
        eq(employees.isActive, true),
        eq(employees.isTestAccount, false),
        isNull(employees.deletedAt),
      ),
    )
    .limit(1);
  assert.ok(emp, 'Staging wajib memiliki minimal 1 employee aktif non-test');
  employeeId = emp.id;

  const [sampleProd] = await db
    .select({ name: products.name })
    .from(products)
    .where(and(eq(products.isActive, true), isNull(products.deletedAt)))
    .limit(1);
  if (sampleProd?.name) {
    const firstWord = sampleProd.name.trim().split(/\s+/)[0];
    if (firstWord && firstWord.length >= 2) {
      sampleProductToken = firstWord;
    }
  }

  managerToken = await signAccessToken({
    sub: managerId,
    role: 'admin',
    adminRole: 'MANAGER',
    username: mgr.nidn,
  });

  adminShiftToken = await signAccessToken({
    sub: adminShiftId,
    role: 'admin',
    adminRole: 'ADMIN_SHIFT',
    username: 'qa-admin-shift',
  });

  gudangToken = await signAccessToken({
    sub: employeeId,
    role: 'employee',
    name: emp.fullName,
    nim: emp.nim,
  });

  kasirToken = await signAccessToken({
    sub: employeeId,
    role: 'employee',
    name: emp.fullName,
    nim: emp.nim,
  });

  buyerToken = await signBuyerToken({
    sub: randomUUID(),
    role: 'buyer',
    nim: '99900011',
    name: 'QA Buyer',
  });

  // Reset rate limiter lokal sebelum run
  portalSearchLimiter.reset(`MANAGER:${managerId}`);
  portalSearchLimiter.reset(`ADMIN_SHIFT:${adminShiftId}`);
  portalSearchLimiter.reset(`GUDANG:${employeeId}`);
  portalSearchMissLimiter.reset(`MANAGER:${managerId}`);
  portalSearchMissLimiter.reset(`ADMIN_SHIFT:${adminShiftId}`);
  portalSearchMissLimiter.reset(`GUDANG:${employeeId}`);
});

after(async () => {
  // Bersihkan seluruh baris telemetry uji dari staging audit_logs
  await db
    .delete(auditLogs)
    .where(
      and(
        eq(auditLogs.tableName, 'portal_search_miss'),
        like(auditLogs.newValues, `%${missTag}%`),
      ),
    );

  if (tempAdminShiftId) {
    await db.delete(admins).where(eq(admins.id, tempAdminShiftId));
  }
});

describe('1. Zero-Trust Auth & Cross-Role Isolation', () => {
  it('menolak unauthenticated (401), sk_kasir murni (401), dan sk_buyer (401) pada 3 scope', async () => {
    for (const scope of ['MANAGER', 'ADMIN_SHIFT', 'GUDANG']) {
      const resNoAuth = await GET(makeGetReq(scope, sampleProductToken));
      assert.equal(resNoAuth.status, 401, `Unauthenticated ${scope} wajib 401`);

      const resKasir = await GET(
        makeGetReq(scope, sampleProductToken, `sk_kasir=${kasirToken}`),
      );
      assert.equal(resKasir.status, 401, `sk_kasir murni pada ${scope} wajib 401`);

      const resBuyer = await GET(
        makeGetReq(scope, sampleProductToken, `sk_buyer=${buyerToken}`),
      );
      assert.equal(resBuyer.status, 401, `sk_buyer pada ${scope} wajib 401`);
    }
  });

  it('menolak cross-role attack: ADMIN_SHIFT minta MANAGER (403) dan sebaliknya (403)', async () => {
    const resEscalationGet = await GET(
      makeGetReq('MANAGER', sampleProductToken, `sk_admin=${adminShiftToken}`),
    );
    assert.equal(resEscalationGet.status, 403);

    const resEscalationPost = await POST(
      makePostReq(
        {
          scope: 'MANAGER',
          query: 'probe_cross_role',
          localResultCount: 0,
          liveResultCount: 0,
        },
        `sk_admin=${adminShiftToken}`,
      ),
    );
    assert.equal(resEscalationPost.status, 403);

    const resMismatch = await GET(
      makeGetReq('ADMIN_SHIFT', sampleProductToken, `sk_admin=${managerToken}`),
    );
    assert.equal(resMismatch.status, 403);

    // Petugas gudang (sk_gudang saja) tidak boleh akses MANAGER atau ADMIN_SHIFT
    const resGudangToMgr = await GET(
      makeGetReq('MANAGER', sampleProductToken, `sk_gudang=${gudangToken}`),
    );
    assert.equal(resGudangToMgr.status, 401);
  });
});

describe('2. Stress Test 50 Request Konkuren Lintas 3 Scope + Anti-Kebocoran & Isolasi Akun Uji', () => {
  it('50 request konkuren + malformed input: 0 HTTP 500, 0 kebocoran sensitif, 0 akun uji 02405013', async () => {
    const queries = [
      sampleProductToken,
      '02405013',
      '%_%',
      '\\_%',
      '<script>alert(1)</script>',
      'a'.repeat(500),
      'nota',
      'supplier',
      'pt',
      'qa',
    ];

    const scopeConfigs = [
      { scope: 'MANAGER' as const, cookie: `sk_admin=${managerToken}` },
      { scope: 'ADMIN_SHIFT' as const, cookie: `sk_admin=${adminShiftToken}` },
      { scope: 'GUDANG' as const, cookie: `sk_gudang=${gudangToken}` },
    ];

    const forbiddenKeysAdminAndGudang = new Set([
      'costPrice',
      'cost_price',
      'totalAmount',
      'total_amount',
      'stockAmount',
      'operationalAmount',
      'consignmentAmount',
    ]);

    const tasks = Array.from({ length: 50 }, (_, idx) => {
      const cfg = scopeConfigs[idx % scopeConfigs.length];
      const q = queries[idx % queries.length];
      return GET(makeGetReq(cfg.scope, q, cfg.cookie)).then(async (res) => ({
        scope: cfg.scope,
        q,
        status: res.status,
        body: (await res.json()) as {
          success?: boolean;
          data?: {
            items?: Array<{
              id: string;
              entityType: string;
              title: string;
              subtitle: string;
              target: { type: string; href?: string };
            }>;
          };
        },
      }));
    });

    const results = await Promise.all(tasks);
    assert.equal(results.length, 50);

    let okCount = 0;
    let validationRejectedCount = 0;

    for (const r of results) {
      assert.notEqual(r.status, 500, `Tidak boleh HTTP 500 pada scope=${r.scope} q=${r.q.slice(0, 30)}`);

      if (r.q.length > 120) {
        assert.equal(r.status, 422, 'Query > 120 karakter wajib ditolak 422 oleh Zod');
        validationRejectedCount += 1;
        continue;
      }

      assert.equal(r.status, 200, `Query valid (${r.scope}, "${r.q}") wajib 200, dapat ${r.status}`);
      okCount += 1;

      const itemsSerialized = JSON.stringify(r.body.data?.items ?? []);
      const allKeys = new Set<string>();
      collectAllKeys(r.body, allKeys);

      // Nol kebocoran akun uji 02405013 pada daftar hasil (items) di seluruh scope
      assert.equal(
        itemsSerialized.includes('02405013'),
        false,
        `Akun uji 02405013 tidak boleh muncul pada hasil pencarian (${r.scope})`,
      );

      if (r.scope === 'ADMIN_SHIFT' || r.scope === 'GUDANG') {
        for (const badKey of forbiddenKeysAdminAndGudang) {
          assert.equal(
            allKeys.has(badKey),
            false,
            `Respons ${r.scope} dilarang memuat key ${badKey}`,
          );
        }
        assert.equal(
          itemsSerialized.includes('/manager/'),
          false,
          `Respons ${r.scope} dilarang memuat tautan /manager/`,
        );
      }

      if (r.scope === 'GUDANG') {
        assert.equal(
          itemsSerialized.includes('/admin/'),
          false,
          'Respons GUDANG dilarang memuat tautan /admin/',
        );
        const items = r.body.data?.items ?? [];
        for (const item of items) {
          assert.equal(item.target.type, 'gudang_action');
          assert.notEqual(item.entityType, 'KARYAWAN');
          assert.notEqual(item.entityType, 'NOTA');
          assert.equal(item.subtitle.includes('Rp '), false, 'GUDANG dilarang menampilkan nominal harga');
        }
      }
    }

    assert.ok(okCount >= 40);
    assert.ok(validationRejectedCount >= 3);
    console.log(
      `[API Stress 50 Concurrent] total=50 ok=${okCount} rejected422=${validationRejectedCount} http500=0`,
    );
  });

  it('pencarian live DB mendukung multi-token non-berurutan (mis. kata pertama + kata terakhir nama produk)', async () => {
    const multiWordCandidates = await db
      .select({ id: products.id, name: products.name })
      .from(products)
      .where(and(eq(products.isActive, true), isNull(products.deletedAt)))
      .limit(50);

    const target = multiWordCandidates.find((p) => {
      const parts = p.name
        .replace(/[^a-zA-Z0-9\s]/g, ' ')
        .trim()
        .split(/\s+/)
        .filter((w) => w.length >= 3);
      return parts.length >= 3;
    });

    assert.ok(target, 'Staging wajib memiliki minimal 1 produk aktif dengan >= 3 kata');
    const parts = target.name
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter((w) => w.length >= 3);
    const nonAdjacentQuery = `${parts[0]} ${parts[parts.length - 1]}`;

    portalSearchLimiter.reset(`GUDANG:${employeeId}`);
    const res = await GET(makeGetReq('GUDANG', nonAdjacentQuery, `sk_gudang=${gudangToken}`));
    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      success?: boolean;
      data?: { items?: Array<{ title: string; entityType: string }> };
    };
    const items = json.data?.items ?? [];
    assert.ok(
      items.some((i) => i.entityType === 'PRODUK' && i.title === target.name),
      `Multi-token query "${nonAdjacentQuery}" harus menemukan "${target.name}"`,
    );
  });
});

describe('3. POST Telemetry portal_search_miss + Cleanup Bersih', () => {
  it('mencatat query miss ke audit_logs untuk 3 scope dan terverifikasi di DB', async () => {
    const cases = [
      { scope: 'MANAGER' as const, cookie: `sk_admin=${managerToken}`, header: 'admin' },
      { scope: 'ADMIN_SHIFT' as const, cookie: `sk_admin=${adminShiftToken}`, header: 'admin' },
      { scope: 'GUDANG' as const, cookie: `sk_gudang=${gudangToken}`, header: 'gudang' },
    ];

    for (const c of cases) {
      const q = `${missTag}_${c.scope.toLowerCase()}`;
      const res = await POST(
        makePostReq(
          {
            scope: c.scope,
            query: q,
            localResultCount: 0,
            liveResultCount: 0,
          },
          c.cookie,
          c.header,
        ),
      );
      assert.equal(res.status, 200, `POST miss ${c.scope} wajib 200`);
      const json = (await res.json()) as { success?: boolean; data?: { recorded?: boolean } };
      assert.equal(json.success, true);
      assert.equal(json.data?.recorded, true);
    }

    const insertedRows = await db
      .select({ id: auditLogs.id, tableName: auditLogs.tableName, newValues: auditLogs.newValues })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tableName, 'portal_search_miss'),
          like(auditLogs.newValues, `%${missTag}%`),
        ),
      );

    assert.equal(insertedRows.length, 3, 'Harus tercatat tepat 3 baris portal_search_miss di audit_logs');
  });

  it('regresi keamanan: null byte pada GET (tidak 500), POST > 4096 byte (413), dan POST control chars (422 tanpa baris sampah)', async () => {
    // 1. GET dengan null byte %00 — dilarang keras memicu PostgreSQL 22021 / HTTP 500
    const nullByteReq = new NextRequest(
      'http://localhost:3000/api/portal/quick-search?scope=MANAGER&q=ab%00cd',
      {
        method: 'GET',
        headers: {
          cookie: `sk_admin=${managerToken}`,
          'x-portal-scope': 'admin',
        },
      },
    );
    const nullByteRes = await GET(nullByteReq);
    assert.notEqual(nullByteRes.status, 500, 'GET dengan null byte %00 tidak boleh HTTP 500');
    assert.equal(nullByteRes.status, 200);

    const onlyCtrlGetReq = new NextRequest(
      'http://localhost:3000/api/portal/quick-search?scope=MANAGER&q=%00%01',
      {
        method: 'GET',
        headers: {
          cookie: `sk_admin=${managerToken}`,
          'x-portal-scope': 'admin',
        },
      },
    );
    const onlyCtrlGetRes = await GET(onlyCtrlGetReq);
    assert.equal(onlyCtrlGetRes.status, 422, 'GET yang hanya berisi control char wajib 422');

    // 2. POST body > 4096 byte -> wajib 413 (baik ber-cookie maupun tanpa cookie)
    const oversizedPayload = {
      scope: 'MANAGER',
      query: 'abc',
      localResultCount: 0,
      liveResultCount: 0,
      padding: 'x'.repeat(5000),
    };
    const resOversizedAuth = await POST(makePostReq(oversizedPayload, `sk_admin=${managerToken}`));
    assert.equal(resOversizedAuth.status, 413, 'POST > 4096 byte wajib 413');

    const resOversizedUnauth = await POST(makePostReq(oversizedPayload));
    assert.equal(resOversizedUnauth.status, 413, 'POST > 4096 byte tanpa sesi wajib 413 sebelum JSON.parse');

    // 3. POST dengan query hanya control chars ("\u0000\u0001\u0002") -> wajib 422 & 0 baris sampah di audit_logs
    const beforeEmptyRows = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tableName, 'portal_search_miss'),
          like(auditLogs.newValues, '%"query":""%'),
        ),
      );

    const ctrlPostRes = await POST(
      makePostReq(
        {
          scope: 'MANAGER',
          query: '\u0000\u0001\u0002',
          localResultCount: 0,
          liveResultCount: 0,
        },
        `sk_admin=${managerToken}`,
      ),
    );
    assert.equal(ctrlPostRes.status, 422, 'POST dengan control chars saja wajib 422');

    const afterEmptyRows = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.tableName, 'portal_search_miss'),
          like(auditLogs.newValues, '%"query":""%'),
        ),
      );
    assert.equal(
      afterEmptyRows.length,
      beforeEmptyRows.length,
      'Tidak boleh ada baris query kosong yang masuk ke audit_logs',
    );
  });
});
