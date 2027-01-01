import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TEST_ACCOUNT_NIMS,
  TEST_ACCOUNT_NAME_KEYWORDS,
  PRODUCTION_TEST_BLOCK_CODE,
  PRODUCTION_TEST_BLOCK_MESSAGE,
  isTestAccountIdentity,
  isExcludedTestAccountIdentity,
  isLocalhostHost,
  isProductionLiveEnv,
  shouldBlockTestMutationInProduction,
} from '@/lib/utils/testAccountGuard';
import { guardProductionTestEmployee } from '@/lib/utils/testAccountServerGuard';

function withEnv(
  vars: Partial<Record<'NODE_ENV' | 'NEXT_PUBLIC_APP_ENV' | 'VERCEL_ENV', string | undefined>>,
  fn: () => void,
) {
  const prev = {
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_APP_ENV: process.env.NEXT_PUBLIC_APP_ENV,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  const envRecord = process.env as Record<string, string | undefined>;
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete envRecord[k];
    else envRecord[k] = v;
  }
  try {
    fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete envRecord[k];
      else envRecord[k] = v;
    }
  }
}

async function withEnvAsync(
  vars: Partial<Record<'NODE_ENV' | 'NEXT_PUBLIC_APP_ENV' | 'VERCEL_ENV', string | undefined>>,
  fn: () => Promise<void>,
) {
  const prev = {
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_APP_ENV: process.env.NEXT_PUBLIC_APP_ENV,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  const envRecord = process.env as Record<string, string | undefined>;
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete envRecord[k];
    else envRecord[k] = v;
  }
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete envRecord[k];
      else envRecord[k] = v;
    }
  }
}

function makeReq(host: string) {
  return { headers: new Headers({ host }) };
}

describe('testAccountGuard SSOT', () => {
  it('detects all canonical test NIMs', () => {
    for (const nim of TEST_ACCOUNT_NIMS) {
      assert.equal(isTestAccountIdentity({ fullName: 'Mahasiswa Biasa', nim }), true);
      assert.equal(isExcludedTestAccountIdentity('Mahasiswa Biasa', ` ${nim} `), true);
    }
  });

  it('detects all canonical test name keywords case-insensitively', () => {
    for (const kw of TEST_ACCOUNT_NAME_KEYWORDS) {
      assert.equal(
        isTestAccountIdentity({ fullName: `Akun ${kw.toUpperCase()} Dev`, nim: '02409999' }),
        true,
      );
      assert.equal(isExcludedTestAccountIdentity(`User ${kw}`, '02409999'), true);
    }
  });

  it('detects explicit DB isTestAccount flag even when NIM/name look normal', () => {
    assert.equal(
      isTestAccountIdentity({ fullName: 'Siti Aminah', nim: '02409988', isTestAccount: true }),
      true,
    );
    assert.equal(isExcludedTestAccountIdentity('Siti Aminah', '02409988', true), true);
  });

  it('does NOT flag regular student accounts or common student first names (anti false-positive)', () => {
    assert.equal(
      isTestAccountIdentity({ fullName: 'Gita Aprilianingrum', nim: '02302017', isTestAccount: false }),
      false,
    );
    assert.equal(isExcludedTestAccountIdentity('Rina Putri', '02401122', false), false);
    assert.equal(isTestAccountIdentity(null), false);

    // Mahasiswa sungguhan bernama Dede / Hafidz / Najmu dengan NIM biasa tidak boleh terblokir
    for (const student of [
      { fullName: 'Dede Pratama', nim: '02401234' },
      { fullName: 'Hafidz Ramadhan', nim: '02401235' },
      { fullName: 'Najmu Fikri', nim: '02401236' },
    ]) {
      assert.equal(
        isTestAccountIdentity({ ...student, isTestAccount: false }),
        false,
        `Mahasiswa sungguhan "${student.fullName}" tidak boleh terdeteksi akun uji`,
      );
      assert.equal(
        isExcludedTestAccountIdentity(student.fullName, student.nim, false),
        false,
      );
    }

    // Akun QA Staging (bukan keyword uji murni) harus tetap lolos laporan Staging
    assert.equal(
      isTestAccountIdentity({ fullName: 'QA Kasir Shift', nim: '99000003', isTestAccount: false }),
      false,
    );
    assert.equal(isExcludedTestAccountIdentity('QA Kasir Shift', '99000003', false), false);
  });

  it('distinguishes localhost hosts accurately', () => {
    assert.equal(isLocalhostHost('localhost:3000'), true);
    assert.equal(isLocalhostHost('127.0.0.1:3000'), true);
    assert.equal(isLocalhostHost('[::1]:3000'), true);
    assert.equal(isLocalhostHost('wiramart.unperba.ac.id'), false);
    assert.equal(isLocalhostHost('smartkasir-perwira.vercel.app'), false);
    assert.equal(isLocalhostHost(null), false);
  });

  it('returns isProductionLiveEnv=true ONLY in live production (immune to Host spoofing on Vercel prod)', () => {
    // Vercel production: ALWAYS live production even if Host header is spoofed as localhost
    withEnv({ NODE_ENV: 'production', NEXT_PUBLIC_APP_ENV: undefined, VERCEL_ENV: 'production' }, () => {
      assert.equal(isProductionLiveEnv('wiramart.unperba.ac.id'), true);
      assert.equal(isProductionLiveEnv('localhost:3000'), true);
      assert.equal(isProductionLiveEnv('127.0.0.1:3000'), true);
    });

    // Self-hosted / local `next start` (VERCEL_ENV unset): checks host for localhost
    withEnv({ NODE_ENV: 'production', NEXT_PUBLIC_APP_ENV: undefined, VERCEL_ENV: undefined }, () => {
      assert.equal(isProductionLiveEnv('wiramart.unperba.ac.id'), true);
      assert.equal(isProductionLiveEnv('localhost:3000'), false);
      assert.equal(isProductionLiveEnv('127.0.0.1:3000'), false);
    });

    withEnv({ NODE_ENV: 'production', NEXT_PUBLIC_APP_ENV: 'staging', VERCEL_ENV: 'production' }, () => {
      assert.equal(isProductionLiveEnv('staging.wiramart.unperba.ac.id'), false);
    });

    withEnv({ NODE_ENV: 'production', NEXT_PUBLIC_APP_ENV: undefined, VERCEL_ENV: 'preview' }, () => {
      assert.equal(isProductionLiveEnv('smartkasir-git-feat.vercel.app'), false);
    });

    withEnv({ NODE_ENV: 'development', NEXT_PUBLIC_APP_ENV: undefined, VERCEL_ENV: undefined }, () => {
      assert.equal(isProductionLiveEnv('wiramart.unperba.ac.id'), false);
    });
  });

  it('blocks test mutations ONLY in production live and allows staging/preview/localhost + regular users', () => {
    assert.equal(PRODUCTION_TEST_BLOCK_CODE, 'PRODUCTION_TEST_ACCOUNT_BLOCKED');
    assert.ok(PRODUCTION_TEST_BLOCK_MESSAGE.includes('Staging/Demo'));

    // Production live: test account blocked (even with spoofed localhost Host), regular student allowed
    withEnv({ NODE_ENV: 'production', NEXT_PUBLIC_APP_ENV: undefined, VERCEL_ENV: 'production' }, () => {
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'wiramart.unperba.ac.id',
          fullName: 'Dede Developer',
          nim: '02405013',
        }),
        true,
      );
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'localhost:3000',
          fullName: 'Dede Developer',
          nim: '02405013',
          isTestAccount: true,
        }),
        true,
      );
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'wiramart.unperba.ac.id',
          fullName: 'Akun Testing',
          nim: '02409999',
        }),
        true,
      );
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'wiramart.unperba.ac.id',
          fullName: 'Dummy Kasir',
          nim: '02409998',
        }),
        true,
      );
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'wiramart.unperba.ac.id',
          fullName: 'Akun Uji',
          nim: '02409997',
        }),
        true,
      );
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'wiramart.unperba.ac.id',
          fullName: 'Mahasiswa Reguler',
          nim: '02409999',
          isTestAccount: true,
        }),
        true,
      );
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'wiramart.unperba.ac.id',
          fullName: 'Gita Aprilianingrum',
          nim: '02302017',
          isTestAccount: false,
        }),
        false,
      );
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'wiramart.unperba.ac.id',
          fullName: 'Dede Pratama',
          nim: '02401234',
          isTestAccount: false,
        }),
        false,
      );
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'wiramart.unperba.ac.id',
          fullName: 'QA Kasir Shift',
          nim: '99000003',
          isTestAccount: false,
        }),
        false,
      );
    });

    // Staging: test account ALLOWED for demo
    withEnv({ NODE_ENV: 'production', NEXT_PUBLIC_APP_ENV: 'staging', VERCEL_ENV: 'production' }, () => {
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'staging.wiramart.unperba.ac.id',
          fullName: 'Dede Developer',
          nim: '02405013',
          isTestAccount: true,
        }),
        false,
      );
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'staging.wiramart.unperba.ac.id',
          fullName: 'Dummy Kasir',
          nim: '02409998',
          isTestAccount: false,
        }),
        false,
      );
    });

    // Vercel preview: test account ALLOWED
    withEnv({ NODE_ENV: 'production', NEXT_PUBLIC_APP_ENV: undefined, VERCEL_ENV: 'preview' }, () => {
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'smartkasir-preview.vercel.app',
          fullName: 'Akun Testing',
          nim: '02405021',
          isTestAccount: true,
        }),
        false,
      );
    });

    // Localhost `next start` (VERCEL_ENV unset): test account ALLOWED
    withEnv({ NODE_ENV: 'production', NEXT_PUBLIC_APP_ENV: undefined, VERCEL_ENV: undefined }, () => {
      assert.equal(
        shouldBlockTestMutationInProduction({
          host: 'localhost:3000',
          fullName: 'Akun Uji',
          nim: '02405015',
          isTestAccount: true,
        }),
        false,
      );
    });
  });

  it('guardProductionTestEmployee returns HTTP 403 for test employees in prod, allows staging/localhost/students, and NEVER blocks admin', async () => {
    const blockedCases = [
      { label: 'NIM 02405013', fullName: 'Dede Developer', nim: '02405013', isTestAccount: false },
      { label: 'isTestAccount=true', fullName: 'Siti Reguler', nim: '02408888', isTestAccount: true },
      { label: 'Akun Testing', fullName: 'Akun Testing', nim: '02408887', isTestAccount: false },
      { label: 'Dummy Kasir', fullName: 'Dummy Kasir', nim: '02408886', isTestAccount: false },
      { label: 'Akun Uji', fullName: 'Akun Uji', nim: '02408885', isTestAccount: false },
    ] as const;

    await withEnvAsync(
      { NODE_ENV: 'production', NEXT_PUBLIC_APP_ENV: undefined, VERCEL_ENV: 'production' },
      async () => {
        for (const tc of blockedCases) {
          const res = await guardProductionTestEmployee(
            makeReq('wiramart.unperba.ac.id'),
            { sub: 'emp-test', role: 'employee', name: tc.fullName, nim: tc.nim },
            async () => ({ fullName: tc.fullName, nim: tc.nim, isTestAccount: tc.isTestAccount }),
          );
          assert.notEqual(res, null, `${tc.label} wajib diblokir 403 di VERCEL_ENV=production`);
          assert.equal(res!.status, 403);
          const json = (await res!.json()) as { success: boolean; code: string; error: string };
          assert.equal(json.success, false);
          assert.equal(json.code, PRODUCTION_TEST_BLOCK_CODE);
          assert.equal(json.error, PRODUCTION_TEST_BLOCK_MESSAGE);
        }

        // Mahasiswa sungguhan & QA Staging tetap diizinkan (null)
        for (const allowed of [
          { fullName: 'Dede Pratama', nim: '02401234', isTestAccount: false },
          { fullName: 'Hafidz Ramadhan', nim: '02401235', isTestAccount: false },
          { fullName: 'Najmu Fikri', nim: '02401236', isTestAccount: false },
          { fullName: 'QA Kasir Shift', nim: '99000003', isTestAccount: false },
        ]) {
          const res = await guardProductionTestEmployee(
            makeReq('wiramart.unperba.ac.id'),
            { sub: 'emp-real', role: 'employee', name: allowed.fullName, nim: allowed.nim },
            async () => allowed,
          );
          assert.equal(res, null, `${allowed.fullName} tidak boleh diblokir`);
        }

        // Manager & Admin Shift (role === 'admin') TIDAK PERNAH diblokir dan tidak query DB employee
        let lookupCalled = false;
        const adminManagerRes = await guardProductionTestEmployee(
          makeReq('wiramart.unperba.ac.id'),
          { sub: 'adm-1', role: 'admin', adminRole: 'MANAGER', username: 'manager' },
          async () => {
            lookupCalled = true;
            return { fullName: 'Akun Testing', nim: '02405013', isTestAccount: true };
          },
        );
        const adminShiftRes = await guardProductionTestEmployee(
          makeReq('wiramart.unperba.ac.id'),
          { sub: 'adm-2', role: 'admin', adminRole: 'ADMIN_SHIFT', username: 'admin_shift' },
          async () => {
            lookupCalled = true;
            return { fullName: 'Akun Testing', nim: '02405013', isTestAccount: true };
          },
        );
        assert.equal(adminManagerRes, null);
        assert.equal(adminShiftRes, null);
        assert.equal(lookupCalled, false);
      },
    );

    // Di Staging: seluruh akun uji diizinkan (null)
    await withEnvAsync(
      { NODE_ENV: 'production', NEXT_PUBLIC_APP_ENV: 'staging', VERCEL_ENV: 'production' },
      async () => {
        for (const tc of blockedCases) {
          const res = await guardProductionTestEmployee(
            makeReq('staging.wiramart.unperba.ac.id'),
            { sub: 'emp-test', role: 'employee', name: tc.fullName, nim: tc.nim },
            async () => ({ fullName: tc.fullName, nim: tc.nim, isTestAccount: tc.isTestAccount }),
          );
          assert.equal(res, null, `${tc.label} wajib diizinkan di staging`);
        }
      },
    );

    // Di Localhost: seluruh akun uji diizinkan (null)
    await withEnvAsync(
      { NODE_ENV: 'production', NEXT_PUBLIC_APP_ENV: undefined, VERCEL_ENV: undefined },
      async () => {
        for (const tc of blockedCases) {
          const res = await guardProductionTestEmployee(
            makeReq('localhost:3000'),
            { sub: 'emp-test', role: 'employee', name: tc.fullName, nim: tc.nim },
            async () => ({ fullName: tc.fullName, nim: tc.nim, isTestAccount: tc.isTestAccount }),
          );
          assert.equal(res, null, `${tc.label} wajib diizinkan di localhost`);
        }
      },
    );
  });
});
