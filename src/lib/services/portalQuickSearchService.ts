// =============================================================
// Smartkasir Perwira — Portal Quick Search Service (Zero-Trust)
// Auth ketat per-cookie via verifyToken (tanpa fallback verifyJwt),
// proyeksi kolom DB terpisah per scope, escape wildcard LIKE,
// isolasi akun uji, dan pencatatan telemetry portal_search_miss.
// =============================================================

import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { and, desc, eq, ilike, isNull, or } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import {
  admins,
  auditLogs,
  employees,
  products,
  purchaseReceiptArchives,
  suppliers,
} from '@/lib/db/schema';
import { verifyToken } from '@/lib/utils/auth';
import { isTestAccountIdentity } from '@/lib/utils/testAccountGuard';
import type { PortalSearchScope, SearchTarget } from '@/lib/search/portalKnowledgeBase';

export type QuickSearchActor =
  | {
      kind: 'admin';
      id: string;
      role: 'MANAGER' | 'ADMIN_SHIFT';
      name: string;
    }
  | {
      kind: 'employee';
      id: string;
      name: string;
      nim: string;
    };

export type QuickSearchAuthResult =
  | { ok: true; actor: QuickSearchActor }
  | { ok: false; status: 401 | 403; error: string };

export type LiveSearchEntityType = 'PRODUK' | 'KARYAWAN' | 'SUPPLIER' | 'NOTA';

export interface LiveSearchResultItem {
  id: string;
  entityType: LiveSearchEntityType;
  title: string;
  subtitle: string;
  badge?: string;
  target: SearchTarget;
}

export interface PortalSearchMissPayload {
  scope: PortalSearchScope;
  query: string;
  localResultCount: number;
  liveResultCount: number;
}

const MAX_LIVE_QUERY_LENGTH = 100;
const ENTITY_LIMIT = 5;
const MAX_MULTI_TOKENS = 4;

export function escapeLikePattern(input: string): string {
  return input
    .replace(/\\/g, '\\\\')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_');
}

function buildMultiTokenMatch(
  cleanQuery: string,
  buildSingleCondition: (pattern: string) => ReturnType<typeof or>,
) {
  const rawTokens = cleanQuery
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  const uniqueTokens = Array.from(new Set(rawTokens)).slice(0, MAX_MULTI_TOKENS);

  if (uniqueTokens.length <= 1) {
    return buildSingleCondition(`%${escapeLikePattern(cleanQuery)}%`);
  }

  return and(
    ...uniqueTokens.map((tok) => buildSingleCondition(`%${escapeLikePattern(tok)}%`)),
  );
}

/**
 * Sanitasi teks pencarian & telemetry:
 * Hapus karakter kontrol ASCII (termasuk 0x00 yang memicu error PostgreSQL 22021),
 * rapikan spasi berlebih, trim, dan batasi panjang maksimal.
 */
export function sanitizeQueryText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LIVE_QUERY_LENGTH);
}

function formatRupiahCompact(value: string | number | null | undefined): string {
  const num = typeof value === 'number' ? value : Number.parseFloat(String(value ?? '0'));
  const safe = Number.isFinite(num) ? Math.round(num) : 0;
  return `Rp ${safe.toLocaleString('id-ID')}`;
}

function formatNotaCategory(category: string | null | undefined): string {
  switch (category) {
    case 'BELANJA_STOK':
      return 'Belanja Stok';
    case 'RESELLER_LUNAS':
      return 'Reseller Lunas';
    case 'OPERASIONAL':
      return 'Operasional';
    case 'TITIPAN_MITRA':
      return 'Titipan Mitra';
    case 'CAMPURAN':
      return 'Campuran';
    case 'PENJUALAN_BUKU':
      return 'Penjualan Buku';
    case 'ABSENSI_JAGA':
      return 'Absensi Jaga';
    default:
      return 'Lainnya';
  }
}

/**
 * Zero-trust auth resolver:
 * - MANAGER / ADMIN_SHIFT: HANYA baca cookie sk_admin + verifikasi role DB aktif.
 * - GUDANG: cek sk_gudang (employee aktif) lalu sk_admin (admin aktif).
 * - Cookie sk_kasir murni & sk_buyer selalu ditolak (401).
 */
export async function resolveQuickSearchActor(
  req: NextRequest,
  scope: PortalSearchScope,
): Promise<QuickSearchAuthResult> {
  if (scope === 'MANAGER' || scope === 'ADMIN_SHIFT') {
    const adminToken = req.cookies.get('sk_admin')?.value;
    if (!adminToken) {
      return {
        ok: false,
        status: 401,
        error: 'Sesi portal tidak ditemukan. Silakan masuk kembali.',
      };
    }

    const payload = await verifyToken(adminToken);
    if (!payload || payload.role !== 'admin') {
      return {
        ok: false,
        status: 401,
        error: 'Sesi admin tidak valid atau sudah berakhir.',
      };
    }

    const [adminRow] = await db
      .select({
        id: admins.id,
        role: admins.role,
        fullName: admins.fullName,
      })
      .from(admins)
      .where(
        and(
          eq(admins.id, payload.sub),
          eq(admins.isActive, true),
          isNull(admins.deletedAt),
        ),
      )
      .limit(1);

    if (!adminRow) {
      return {
        ok: false,
        status: 401,
        error: 'Akun admin tidak aktif atau tidak ditemukan.',
      };
    }

    if (adminRow.role !== 'MANAGER' && adminRow.role !== 'ADMIN_SHIFT') {
      return {
        ok: false,
        status: 403,
        error: 'Peran admin tidak dikenali.',
      };
    }

    const dbRole: 'MANAGER' | 'ADMIN_SHIFT' = adminRow.role;

    if (dbRole !== scope) {
      return {
        ok: false,
        status: 403,
        error: 'Akses pencarian ditolak karena tidak sesuai dengan wewenang peran.',
      };
    }

    return {
      ok: true,
      actor: {
        kind: 'admin',
        id: adminRow.id,
        role: dbRole,
        name: adminRow.fullName,
      },
    };
  }

  // scope === 'GUDANG'
  const gudangToken = req.cookies.get('sk_gudang')?.value;
  if (gudangToken) {
    const payload = await verifyToken(gudangToken);
    if (payload && payload.role === 'employee') {
      const [empRow] = await db
        .select({
          id: employees.id,
          fullName: employees.fullName,
          nim: employees.nim,
        })
        .from(employees)
        .where(
          and(
            eq(employees.id, payload.sub),
            eq(employees.isActive, true),
            isNull(employees.deletedAt),
          ),
        )
        .limit(1);

      if (empRow) {
        return {
          ok: true,
          actor: {
            kind: 'employee',
            id: empRow.id,
            name: empRow.fullName,
            nim: empRow.nim,
          },
        };
      }
    }
  }

  const adminToken = req.cookies.get('sk_admin')?.value;
  if (adminToken) {
    const payload = await verifyToken(adminToken);
    if (payload && payload.role === 'admin') {
      const [adminRow] = await db
        .select({
          id: admins.id,
          role: admins.role,
          fullName: admins.fullName,
        })
        .from(admins)
        .where(
          and(
            eq(admins.id, payload.sub),
            eq(admins.isActive, true),
            isNull(admins.deletedAt),
          ),
        )
        .limit(1);

      if (adminRow && (adminRow.role === 'MANAGER' || adminRow.role === 'ADMIN_SHIFT')) {
        return {
          ok: true,
          actor: {
            kind: 'admin',
            id: adminRow.id,
            role: adminRow.role,
            name: adminRow.fullName,
          },
        };
      }
    }
  }

  return {
    ok: false,
    status: 401,
    error: 'Sesi Portal Gudang tidak ditemukan. Silakan masuk kembali.',
  };
}

/**
 * Pencarian entitas live DB dengan proyeksi kolom terisolasi ketat per scope.
 */
export async function searchPortalLiveEntities(
  scope: PortalSearchScope,
  rawQuery: string,
): Promise<LiveSearchResultItem[]> {
  const cleanQuery = sanitizeQueryText(rawQuery);
  if (cleanQuery.length < 2) {
    return [];
  }

  const prodMatcher = buildMultiTokenMatch(cleanQuery, (p) =>
    or(ilike(products.name, p), ilike(products.barcode, p)),
  );
  const empMatcher = buildMultiTokenMatch(cleanQuery, (p) =>
    or(ilike(employees.fullName, p), ilike(employees.nim, p), ilike(employees.jabatan, p)),
  );
  const supMatcher = buildMultiTokenMatch(cleanQuery, (p) =>
    or(ilike(suppliers.name, p), ilike(suppliers.contactPerson, p)),
  );
  const notaMatcher = buildMultiTokenMatch(cleanQuery, (p) =>
    or(ilike(purchaseReceiptArchives.merchantName, p), ilike(purchaseReceiptArchives.invoiceNumber, p)),
  );

  if (scope === 'GUDANG') {
    const [prodRows, supRows] = await Promise.all([
      db
        .select({
          id: products.id,
          name: products.name,
          barcode: products.barcode,
          stockQty: products.stockQty,
          unit: products.unit,
          isPerishable: products.isPerishable,
        })
        .from(products)
        .where(
          and(
            eq(products.isActive, true),
            isNull(products.deletedAt),
            prodMatcher,
          ),
        )
        .orderBy(products.name)
        .limit(ENTITY_LIMIT),
      db
        .select({
          id: suppliers.id,
          name: suppliers.name,
          contactPerson: suppliers.contactPerson,
          phone: suppliers.phone,
        })
        .from(suppliers)
        .where(
          and(
            eq(suppliers.isActive, true),
            isNull(suppliers.deletedAt),
            supMatcher,
          ),
        )
        .orderBy(suppliers.name)
        .limit(ENTITY_LIMIT),
    ]);

    const items: LiveSearchResultItem[] = [];

    for (const p of prodRows) {
      const stockLabel = `Stok ${p.stockQty} ${p.unit}`;
      const barcodePart = p.barcode ? `Barcode ${p.barcode}` : 'Non-Barcode';
      const perishablePart = p.isPerishable ? ' · Makanan Harian' : '';
      items.push({
        id: `live-gdg-prod-${p.id}`,
        entityType: 'PRODUK',
        title: p.name,
        subtitle: `${stockLabel} · ${barcodePart}${perishablePart}`,
        badge: p.stockQty === 0 ? 'Habis' : undefined,
        target: {
          type: 'gudang_action',
          action: { tab: 'semua', searchQuery: p.name },
          ctaLabel: 'Tampilkan di Gudang',
        },
      });
    }

    for (const s of supRows) {
      const contactParts = [s.contactPerson, s.phone].filter(Boolean).join(' · ');
      items.push({
        id: `live-gdg-sup-${s.id}`,
        entityType: 'SUPPLIER',
        title: s.name,
        subtitle: contactParts || 'Pemasok aktif Wiramart',
        target: {
          type: 'gudang_action',
          action: { tab: 'setoran_supplier' },
          ctaLabel: 'Buka Rekap Supplier',
        },
      });
    }

    return items;
  }

  if (scope === 'ADMIN_SHIFT') {
    const [prodRows, empRows, supRows, notaRows] = await Promise.all([
      db
        .select({
          id: products.id,
          name: products.name,
          barcode: products.barcode,
          stockQty: products.stockQty,
          unit: products.unit,
          sellingPrice: products.sellingPrice,
        })
        .from(products)
        .where(
          and(
            eq(products.isActive, true),
            isNull(products.deletedAt),
            prodMatcher,
          ),
        )
        .orderBy(products.name)
        .limit(ENTITY_LIMIT),
      db
        .select({
          id: employees.id,
          fullName: employees.fullName,
          nim: employees.nim,
          jabatan: employees.jabatan,
          isTestAccount: employees.isTestAccount,
        })
        .from(employees)
        .where(
          and(
            eq(employees.isActive, true),
            isNull(employees.deletedAt),
            eq(employees.isTestAccount, false),
            empMatcher,
          ),
        )
        .orderBy(employees.fullName)
        .limit(ENTITY_LIMIT * 2),
      db
        .select({
          id: suppliers.id,
          name: suppliers.name,
          contactPerson: suppliers.contactPerson,
          phone: suppliers.phone,
        })
        .from(suppliers)
        .where(
          and(
            eq(suppliers.isActive, true),
            isNull(suppliers.deletedAt),
            supMatcher,
          ),
        )
        .orderBy(suppliers.name)
        .limit(ENTITY_LIMIT),
      db
        .select({
          id: purchaseReceiptArchives.id,
          merchantName: purchaseReceiptArchives.merchantName,
          invoiceNumber: purchaseReceiptArchives.invoiceNumber,
          receiptDate: purchaseReceiptArchives.receiptDate,
          category: purchaseReceiptArchives.category,
        })
        .from(purchaseReceiptArchives)
        .where(
          and(
            isNull(purchaseReceiptArchives.deletedAt),
            notaMatcher,
          ),
        )
        .orderBy(desc(purchaseReceiptArchives.createdAt))
        .limit(ENTITY_LIMIT),
    ]);

    const items: LiveSearchResultItem[] = [];

    for (const p of prodRows) {
      items.push({
        id: `live-adm-prod-${p.id}`,
        entityType: 'PRODUK',
        title: p.name,
        subtitle: `Harga jual ${formatRupiahCompact(p.sellingPrice)} · Stok ${p.stockQty} ${p.unit}`,
        badge: p.stockQty === 0 ? 'Habis' : undefined,
        target: {
          type: 'route',
          href: `/admin/produk?q=${encodeURIComponent(p.name)}`,
          ctaLabel: 'Buka di Produk',
        },
      });
    }

    const safeEmployees = empRows
      .filter((e) => !isTestAccountIdentity(e))
      .slice(0, ENTITY_LIMIT);
    for (const e of safeEmployees) {
      items.push({
        id: `live-adm-emp-${e.id}`,
        entityType: 'KARYAWAN',
        title: e.fullName,
        subtitle: `NIM ${e.nim} · ${e.jabatan}`,
        target: {
          type: 'route',
          href: '/admin/karyawan',
          ctaLabel: 'Lihat Karyawan',
        },
      });
    }

    for (const s of supRows) {
      const contactParts = [s.contactPerson, s.phone].filter(Boolean).join(' · ');
      items.push({
        id: `live-adm-sup-${s.id}`,
        entityType: 'SUPPLIER',
        title: s.name,
        subtitle: contactParts || 'Pemasok aktif Wiramart',
        target: {
          type: 'route',
          href: `/admin/gudang-approval?tab=suppliers&q=${encodeURIComponent(s.name)}`,
          ctaLabel: 'Buka Pemasok',
        },
      });
    }

    for (const n of notaRows) {
      const metaParts = [
        formatNotaCategory(n.category),
        n.invoiceNumber ? `No. ${n.invoiceNumber}` : null,
        n.receiptDate ?? null,
      ]
        .filter(Boolean)
        .join(' · ');
      items.push({
        id: `live-adm-nota-${n.id}`,
        entityType: 'NOTA',
        title: n.merchantName,
        subtitle: metaParts || 'Arsip nota belanja',
        target: {
          type: 'route',
          href: '/admin/nota-belanja',
          ctaLabel: 'Buka Nota Belanja',
        },
      });
    }

    return items;
  }

  // scope === 'MANAGER'
  const [prodRows, empRows, supRows, notaRows] = await Promise.all([
    db
      .select({
        id: products.id,
        name: products.name,
        barcode: products.barcode,
        stockQty: products.stockQty,
        unit: products.unit,
        sellingPrice: products.sellingPrice,
      })
      .from(products)
      .where(
        and(
          eq(products.isActive, true),
          isNull(products.deletedAt),
          prodMatcher,
        ),
      )
      .orderBy(products.name)
      .limit(ENTITY_LIMIT),
    db
      .select({
        id: employees.id,
        fullName: employees.fullName,
        nim: employees.nim,
        jabatan: employees.jabatan,
        isTestAccount: employees.isTestAccount,
      })
      .from(employees)
      .where(
        and(
          eq(employees.isActive, true),
          isNull(employees.deletedAt),
          eq(employees.isTestAccount, false),
          empMatcher,
        ),
      )
      .orderBy(employees.fullName)
      .limit(ENTITY_LIMIT * 2),
    db
      .select({
        id: suppliers.id,
        name: suppliers.name,
        contactPerson: suppliers.contactPerson,
        phone: suppliers.phone,
      })
      .from(suppliers)
      .where(
        and(
          eq(suppliers.isActive, true),
          isNull(suppliers.deletedAt),
          supMatcher,
        ),
      )
      .orderBy(suppliers.name)
      .limit(ENTITY_LIMIT),
    db
      .select({
        id: purchaseReceiptArchives.id,
        merchantName: purchaseReceiptArchives.merchantName,
        invoiceNumber: purchaseReceiptArchives.invoiceNumber,
        receiptDate: purchaseReceiptArchives.receiptDate,
        category: purchaseReceiptArchives.category,
        totalAmount: purchaseReceiptArchives.totalAmount,
      })
      .from(purchaseReceiptArchives)
      .where(
        and(
          isNull(purchaseReceiptArchives.deletedAt),
          notaMatcher,
        ),
      )
      .orderBy(desc(purchaseReceiptArchives.createdAt))
      .limit(ENTITY_LIMIT),
  ]);

  const items: LiveSearchResultItem[] = [];

  for (const p of prodRows) {
    items.push({
      id: `live-mgr-prod-${p.id}`,
      entityType: 'PRODUK',
      title: p.name,
      subtitle: `Harga jual ${formatRupiahCompact(p.sellingPrice)} · Stok ${p.stockQty} ${p.unit}`,
      badge: p.stockQty === 0 ? 'Habis' : undefined,
      target: {
        type: 'route',
        href: `/manager/produk?q=${encodeURIComponent(p.name)}`,
        ctaLabel: 'Buka di Produk',
      },
    });
  }

  const safeEmployees = empRows
    .filter((e) => !isTestAccountIdentity(e))
    .slice(0, ENTITY_LIMIT);
  for (const e of safeEmployees) {
    items.push({
      id: `live-mgr-emp-${e.id}`,
      entityType: 'KARYAWAN',
      title: e.fullName,
      subtitle: `NIM ${e.nim} · ${e.jabatan}`,
      target: {
        type: 'route',
        href: '/manager/karyawan',
        ctaLabel: 'Buka Karyawan',
      },
    });
  }

  for (const s of supRows) {
    const contactParts = [s.contactPerson, s.phone].filter(Boolean).join(' · ');
    items.push({
      id: `live-mgr-sup-${s.id}`,
      entityType: 'SUPPLIER',
      title: s.name,
      subtitle: contactParts || 'Pemasok aktif Wiramart',
      target: {
        type: 'route',
        href: `/manager/gudang-approval?tab=suppliers&q=${encodeURIComponent(s.name)}`,
        ctaLabel: 'Buka Pemasok',
      },
    });
  }

  for (const n of notaRows) {
    const metaParts = [
      formatNotaCategory(n.category),
      n.totalAmount > 0 ? formatRupiahCompact(n.totalAmount) : null,
      n.receiptDate ?? null,
    ]
      .filter(Boolean)
      .join(' · ');
    items.push({
      id: `live-mgr-nota-${n.id}`,
      entityType: 'NOTA',
      title: n.merchantName,
      subtitle: metaParts || 'Arsip nota belanja',
      target: {
        type: 'route',
        href: '/manager/nota-belanja',
        ctaLabel: 'Buka Nota Belanja',
      },
    });
  }

  return items;
}

/**
 * Mencatat query yang belum menemukan hasil relevan ke audit_logs
 * sebagai bahan penyempurnaan kamus sinonim berikutnya.
 */
export async function recordPortalSearchMiss(
  actor: QuickSearchActor,
  payload: PortalSearchMissPayload,
): Promise<{ recorded: boolean; recordId?: string }> {
  const sanitizedQuery = sanitizeQueryText(payload.query);
  if (sanitizedQuery.length < 3) {
    return { recorded: false };
  }

  const recordId = randomUUID();

  await db.insert(auditLogs).values({
    tableName: 'portal_search_miss',
    recordId,
    action: 'INSERT',
    actorType: actor.kind === 'admin' ? 'ADMIN' : 'EMPLOYEE',
    actorId: actor.id,
    newValues: JSON.stringify({
      scope: payload.scope,
      query: sanitizedQuery,
      localResultCount: payload.localResultCount,
      liveResultCount: payload.liveResultCount,
    }),
  });

  return { recorded: true, recordId };
}
