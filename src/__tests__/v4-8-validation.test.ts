/**
 * Unit Tests — Fase 1 v4.8 Validation (Pure Unit, No DB Required)
 * Mencakup:
 *   1. SSOT Bundle Step (`getProductBundleStep`) & validasi kelipatan paket
 *   2. Rate Limiter Gudang Login (`gudangLoginIpLimiter`, `kasirAuthLimiter`, `getClientIp`)
 *   3. Cache Invalidation Safe No-Op (`revalidateOrderKatalog`) di luar konteks Next.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getProductBundleStep } from '@/lib/utils/helpers';
import {
  gudangLoginIpLimiter,
  kasirAuthLimiter,
  getClientIp,
} from '@/lib/utils/rate-limit';

function isValidBundleQty(sellingPrice: number | string, qty: number): boolean {
  const step = getProductBundleStep(sellingPrice);
  return step <= 1 || qty % step === 0;
}

describe('1. Bundle Step SSOT & Modulo Enforcement', () => {
  it('menghitung bundle step yang akurat untuk harga eceran & normal', () => {
    assert.equal(getProductBundleStep(250), 2);
    assert.equal(getProductBundleStep('250'), 2);
    assert.equal(getProductBundleStep(100), 5);
    assert.equal(getProductBundleStep(125), 4);
    assert.equal(getProductBundleStep(500), 1);
    assert.equal(getProductBundleStep(1000), 1);
    assert.equal(getProductBundleStep(0), 1);
    assert.equal(getProductBundleStep(-250), 1);
    assert.equal(getProductBundleStep(300), 1);
    assert.equal(getProductBundleStep(null), 1);
    assert.equal(getProductBundleStep(undefined), 1);
  });

  it('menolak kuantitas ganjil / non-kelipatan untuk produk paket dan meloloskan kelipatan valid', () => {
    // Rp 250 -> kelipatan 2
    assert.equal(isValidBundleQty(250, 1), false);
    assert.equal(isValidBundleQty(250, 3), false);
    assert.equal(isValidBundleQty(250, 2), true);
    assert.equal(isValidBundleQty(250, 4), true);

    // Rp 100 -> kelipatan 5
    assert.equal(isValidBundleQty(100, 1), false);
    assert.equal(isValidBundleQty(100, 4), false);
    assert.equal(isValidBundleQty(100, 5), true);
    assert.equal(isValidBundleQty(100, 10), true);

    // Rp 125 -> kelipatan 4
    assert.equal(isValidBundleQty(125, 2), false);
    assert.equal(isValidBundleQty(125, 4), true);
    assert.equal(isValidBundleQty(125, 8), true);

    // Harga >= Rp 500 -> bebas (step 1)
    assert.equal(isValidBundleQty(500, 1), true);
    assert.equal(isValidBundleQty(1000, 1), true);
    assert.equal(isValidBundleQty(1000, 3), true);
  });
});

describe('2. Rate Limiting — gudangLoginIpLimiter, kasirAuthLimiter & getClientIp', () => {
  it('gudangLoginIpLimiter memblokir setelah 60 percobaan dan pulih setelah reset', () => {
    const key = `gudang-ip:test-${Date.now()}-ip`;
    try {
      // Peek tanpa consume tidak boleh mengurangi kuota
      const peekBefore = gudangLoginIpLimiter.check(key, false);
      assert.equal(peekBefore.allowed, true);
      assert.equal(peekBefore.remaining, 60);

      for (let i = 1; i <= 60; i++) {
        const res = gudangLoginIpLimiter.check(key, true);
        assert.equal(res.allowed, true, `Percobaan ke-${i} seharusnya masih diizinkan`);
        assert.equal(res.remaining, 60 - i);
      }

      const blockedPeek = gudangLoginIpLimiter.check(key, false);
      assert.equal(blockedPeek.allowed, false);
      assert.equal(blockedPeek.remaining, 0);
      assert.ok(blockedPeek.retryAfterSeconds > 0);

      const blockedConsume = gudangLoginIpLimiter.check(key, true);
      assert.equal(blockedConsume.allowed, false);
      assert.equal(blockedConsume.remaining, 0);

      gudangLoginIpLimiter.reset(key);
      const afterReset = gudangLoginIpLimiter.check(key, false);
      assert.equal(afterReset.allowed, true);
      assert.equal(afterReset.remaining, 60);
    } finally {
      gudangLoginIpLimiter.reset(key);
    }
  });

  it('kasirAuthLimiter memblokir setelah 25 percobaan gagal dan reset setelah login sukses', () => {
    const key = `gudang-login:TESTNIM-${Date.now()}`;
    try {
      for (let i = 1; i <= 25; i++) {
        const res = kasirAuthLimiter.check(key, true);
        assert.equal(res.allowed, true, `Percobaan ke-${i} seharusnya masih diizinkan`);
      }

      const blocked = kasirAuthLimiter.check(key, false);
      assert.equal(blocked.allowed, false);
      assert.equal(blocked.remaining, 0);
      assert.ok(blocked.retryAfterSeconds > 0);

      kasirAuthLimiter.reset(key);
      const afterReset = kasirAuthLimiter.check(key, false);
      assert.equal(afterReset.allowed, true);
      assert.equal(afterReset.remaining, 25);
    } finally {
      kasirAuthLimiter.reset(key);
    }
  });

  it('getClientIp memprioritaskan x-forwarded-for, lalu x-real-ip, lalu unknown', () => {
    const h1 = new Headers({
      'x-forwarded-for': ' 203.0.113.10, 10.0.0.1 ',
      'x-real-ip': '198.51.100.2',
    });
    assert.equal(getClientIp({ headers: h1 }), '203.0.113.10');

    const h2 = new Headers({ 'x-real-ip': ' 198.51.100.2 ' });
    assert.equal(getClientIp({ headers: h2 }), '198.51.100.2');

    const h3 = new Headers();
    assert.equal(getClientIp({ headers: h3 }), 'unknown');
  });
});

describe('3. Cache Invalidation — revalidateOrderKatalog', () => {
  it('aman dipanggil di luar konteks request Next.js tanpa throw', async () => {
    const prevDbUrl = process.env.DATABASE_URL;
    if (!prevDbUrl) {
      // Placeholder URL agar modul db/client.ts tidak throw saat import unit test tanpa DB
      process.env.DATABASE_URL = 'postgres://unit:test@127.0.0.1:5432/unit_test_no_connect';
    }
    try {
      const { revalidateOrderKatalog } = await import('@/features/order/katalog.service');
      assert.doesNotThrow(() => {
        revalidateOrderKatalog();
      });
    } finally {
      if (prevDbUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = prevDbUrl;
      }
    }
  });
});
