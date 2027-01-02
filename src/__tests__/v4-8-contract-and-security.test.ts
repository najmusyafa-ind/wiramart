import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  apiOk as helpersApiOk,
  apiError as helpersApiError,
  AppError,
  validateImageMagicBytes,
} from '@/lib/utils/helpers';
import {
  apiOk as authApiOk,
  apiError as authApiError,
  assertActiveAdmin,
  signAccessToken,
  verifyToken,
} from '@/lib/utils/auth';

describe('v4.8 API Response Contract (apiOk / apiError SSOT)', () => {
  it('re-exports the exact same apiOk and apiError references from helpers.ts and auth.ts', () => {
    assert.strictEqual(authApiOk, helpersApiOk);
    assert.strictEqual(authApiError, helpersApiError);
  });

  it('apiOk supports (data), (data, status), (data, meta), (data, undefined, status), and (data, meta, status)', async () => {
    // 1. Default status 200 without meta
    const resDefault = helpersApiOk({ id: 'abc' });
    assert.equal(resDefault.status, 200);
    const bodyDefault = (await resDefault.json()) as Record<string, unknown>;
    assert.deepEqual(bodyDefault, { success: true, data: { id: 'abc' } });
    assert.equal('meta' in bodyDefault, false);

    // 2. (data, 201) -> status 201 without meta (via auth re-export)
    const resCreated = authApiOk({ id: 'new-1' }, 201);
    assert.equal(resCreated.status, 201);
    const bodyCreated = (await resCreated.json()) as Record<string, unknown>;
    assert.deepEqual(bodyCreated, { success: true, data: { id: 'new-1' } });
    assert.equal('meta' in bodyCreated, false);

    // 3. (data, undefined, 201) -> status 201 without meta (legacy 3-arg callers)
    const resUndefMeta = helpersApiOk({ ok: true }, undefined, 201);
    assert.equal(resUndefMeta.status, 201);
    const bodyUndefMeta = (await resUndefMeta.json()) as Record<string, unknown>;
    assert.deepEqual(bodyUndefMeta, { success: true, data: { ok: true } });
    assert.equal('meta' in bodyUndefMeta, false);

    // 4. (data, { page: 1 }, 200) -> status 200 with meta
    const resWithMeta = helpersApiOk(['a', 'b'], { page: 1, total: 2 }, 200);
    assert.equal(resWithMeta.status, 200);
    const bodyWithMeta = (await resWithMeta.json()) as Record<string, unknown>;
    assert.deepEqual(bodyWithMeta, {
      success: true,
      data: ['a', 'b'],
      meta: { page: 1, total: 2 },
    });

    // 5. (data, { page: 2 }) -> default status 200 with meta
    const resMetaDefaultStatus = authApiOk(['c'], { page: 2 });
    assert.equal(resMetaDefaultStatus.status, 200);
    const bodyMetaDefaultStatus = (await resMetaDefaultStatus.json()) as Record<string, unknown>;
    assert.deepEqual(bodyMetaDefaultStatus, {
      success: true,
      data: ['c'],
      meta: { page: 2 },
    });
  });

  it('apiError supports (msg), (msg, status), (msg, code, status), and (msg, code, status, details)', async () => {
    // 1. Default status 400 without code/details
    const resDefault = helpersApiError('Bad request');
    assert.equal(resDefault.status, 400);
    const bodyDefault = (await resDefault.json()) as Record<string, unknown>;
    assert.deepEqual(bodyDefault, { success: false, error: 'Bad request' });
    assert.equal('code' in bodyDefault, false);
    assert.equal('details' in bodyDefault, false);

    // 2. (msg, 422) -> status 422 without code (via auth re-export)
    const resStatusOnly = authApiError('Validasi gagal', 422);
    assert.equal(resStatusOnly.status, 422);
    const bodyStatusOnly = (await resStatusOnly.json()) as Record<string, unknown>;
    assert.deepEqual(bodyStatusOnly, { success: false, error: 'Validasi gagal' });
    assert.equal('code' in bodyStatusOnly, false);

    // 3. (msg, 'ERR_CODE', 409, { field: 'x' }) -> sets code, details, status 409
    const resFull = helpersApiError('Konflik data', 'ERR_CODE', 409, { field: 'x' });
    assert.equal(resFull.status, 409);
    const bodyFull = (await resFull.json()) as Record<string, unknown>;
    assert.deepEqual(bodyFull, {
      success: false,
      error: 'Konflik data',
      code: 'ERR_CODE',
      details: { field: 'x' },
    });

    // 4. (msg, undefined, 500) -> status 500 without code
    const resUndefCode = authApiError('Server error', undefined, 500);
    assert.equal(resUndefCode.status, 500);
    const bodyUndefCode = (await resUndefCode.json()) as Record<string, unknown>;
    assert.deepEqual(bodyUndefCode, { success: false, error: 'Server error' });
    assert.equal('code' in bodyUndefCode, false);
  });
});

describe('v4.8 validateImageMagicBytes Upload Hardening', () => {
  it('accepts valid JPEG, PNG, and WebP magic byte headers', () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    ]);
    assert.deepEqual(validateImageMagicBytes(jpeg), {
      ext: 'jpg',
      contentType: 'image/jpeg',
    });

    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    assert.deepEqual(validateImageMagicBytes(png), {
      ext: 'png',
      contentType: 'image/png',
    });

    const webp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    assert.deepEqual(validateImageMagicBytes(webp), {
      ext: 'webp',
      contentType: 'image/webp',
    });
  });

  it('rejects HTML, SVG, EXE, empty, and truncated buffers with AppError 422', () => {
    const encoder = new TextEncoder();
    const payloads: Array<{ label: string; buf: Uint8Array }> = [
      { label: 'HTML script', buf: encoder.encode('<html><script>alert(1)</script></html>') },
      { label: 'SVG XSS', buf: encoder.encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>') },
      { label: 'PE/MZ executable', buf: new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00]) },
      { label: 'empty buffer', buf: new Uint8Array([]) },
      { label: 'short JPEG (<12 bytes)', buf: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) },
      { label: 'corrupt PNG header', buf: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]) },
    ];

    for (const tc of payloads) {
      assert.throws(
        () => validateImageMagicBytes(tc.buf),
        (err: unknown) => {
          assert.ok(err instanceof AppError, `${tc.label}: harus melempar AppError`);
          assert.equal(err.statusCode, 422, `${tc.label}: statusCode harus 422`);
          assert.equal(err.code, 'INVALID_IMAGE_FILE', `${tc.label}: code harus INVALID_IMAGE_FILE`);
          return true;
        },
        `${tc.label} wajib ditolak`,
      );
    }
  });
});

describe('v4.8 auth.ts Dynamic DB Import Safety (Zero DATABASE_URL Required)', () => {
  it('imports auth.ts and signs/verifies JWT cleanly even when DATABASE_URL is unset', async () => {
    const prevDbUrl = process.env.DATABASE_URL;
    const prevJwtSecret = process.env.JWT_SECRET;
    delete process.env.DATABASE_URL;
    process.env.JWT_SECRET = 'unit-test-secret-key-minimum-32-chars-ok';

    try {
      assert.equal(typeof assertActiveAdmin, 'function');

      const token = await signAccessToken({
        sub: '00000000-0000-4000-8000-000000000001',
        role: 'admin',
        adminRole: 'MANAGER',
        username: 'dosen_test',
      });
      const verified = await verifyToken(token);
      assert.notEqual(verified, null);
      assert.equal(verified?.role, 'admin');
      if (verified?.role === 'admin') {
        assert.equal(verified.adminRole, 'MANAGER');
        assert.equal(verified.username, 'dosen_test');
      }
    } finally {
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;

      if (prevJwtSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevJwtSecret;
    }
  });
});
