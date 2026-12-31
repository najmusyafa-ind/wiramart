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

  it('does NOT flag regular student accounts', () => {
    assert.equal(
      isTestAccountIdentity({ fullName: 'Gita Aprilianingrum', nim: '02302017', isTestAccount: false }),
      false,
    );
    assert.equal(isExcludedTestAccountIdentity('Rina Putri', '02401122', false), false);
    assert.equal(isTestAccountIdentity(null), false);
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
          fullName: 'Najmu Test',
          nim: '02409999',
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
          fullName: 'Hafidz',
          nim: '02405015',
          isTestAccount: true,
        }),
        false,
      );
    });
  });
});
