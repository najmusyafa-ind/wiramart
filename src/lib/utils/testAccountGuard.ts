// =============================================================
// Smartkasir Perwira — Test / Developer Account Guard (SSOT)
// Pure isomorphic module (safe for Server Routes, Services, and Client UI).
// Menjamin akun uji/pengembang:
//   - Terblokir dari mutasi operasional di server PRODUKSI live
//   - Tetap bebas demo/pengujian di Staging, Preview, & Localhost
//   - Dikecualikan seragam dari seluruh laporan, payroll, absensi, dan export
// =============================================================

export const TEST_ACCOUNT_NIMS = [
  '02405013',
  '02405021',
  '02405015',
  '02405016',
  '02405050',
  '00000000',
] as const;

export const TEST_ACCOUNT_NAME_KEYWORDS = [
  'testing',
  'dede',
  'najmu',
  'hafidz',
] as const;

export const PRODUCTION_TEST_BLOCK_CODE = 'PRODUCTION_TEST_ACCOUNT_BLOCKED' as const;

export const PRODUCTION_TEST_BLOCK_MESSAGE =
  'Akun uji/pengembang tidak dapat melakukan transaksi atau presensi di server produksi agar stok dan laporan tetap bersih. Gunakan lingkungan Staging/Demo untuk pengujian.';

const TEST_ACCOUNT_NIM_SET = new Set<string>(TEST_ACCOUNT_NIMS);

export interface TestAccountIdentityInput {
  fullName?: string | null;
  nim?: string | null;
  isTestAccount?: boolean | null;
}

/**
 * Mengecek apakah suatu identitas karyawan merupakan akun testing/developer.
 * Menggunakan 3 lapis SSOT: flag DB `isTestAccount`, daftar NIM kanonik, dan kata kunci nama.
 */
export function isTestAccountIdentity(
  input: TestAccountIdentityInput | null | undefined,
): boolean {
  if (!input) return false;
  if (input.isTestAccount === true) return true;

  const normalizedNim = (input.nim ?? '').trim();
  if (normalizedNim && TEST_ACCOUNT_NIM_SET.has(normalizedNim)) {
    return true;
  }

  const normalizedName = (input.fullName ?? '').trim().toLowerCase();
  if (normalizedName) {
    for (const kw of TEST_ACCOUNT_NAME_KEYWORDS) {
      if (normalizedName.includes(kw)) return true;
    }
  }

  return false;
}

/**
 * Alias positional untuk kompatibilitas filter laporan/payroll/export/UI.
 */
export function isExcludedTestAccountIdentity(
  name?: string | null,
  nim?: string | null,
  flag?: boolean | null,
): boolean {
  return isTestAccountIdentity({ fullName: name, nim, isTestAccount: flag });
}

/**
 * Mengecek apakah host HTTP berasal dari lingkungan lokal/pengembangan.
 */
export function isLocalhostHost(host?: string | null): boolean {
  const raw = (host ?? '').trim().toLowerCase();
  if (!raw) return false;

  const hostname = raw.startsWith('[')
    ? raw.slice(1, raw.indexOf(']') > 0 ? raw.indexOf(']') : raw.length)
    : raw.split(':')[0] ?? '';

  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '0.0.0.0' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local')
  );
}

/**
 * Bernilai `true` HANYA pada server produksi live:
 * - Non-production atau `NEXT_PUBLIC_APP_ENV === 'staging'` -> `false`.
 * - `VERCEL_ENV === 'production'` -> selalu `true` (tidak mempercayai header `Host` agar kebal spoofing).
 * - `VERCEL_ENV === 'preview'` -> `false`.
 * - Self-hosted / lokal `next start` (`VERCEL_ENV` kosong) -> `true` bila bukan localhost.
 */
export function isProductionLiveEnv(host?: string | null): boolean {
  if (process.env.NODE_ENV !== 'production') return false;

  const appEnv = (process.env.NEXT_PUBLIC_APP_ENV ?? '').trim().toLowerCase();
  if (appEnv === 'staging') return false;

  const vercelEnv = (process.env.VERCEL_ENV ?? '').trim().toLowerCase();
  if (vercelEnv === 'production') return true;
  if (vercelEnv === 'preview') return false;

  return !isLocalhostHost(host);
}

/**
 * Guard utama untuk memblokir mutasi transaksi/shift/presensi akun uji di produksi live.
 */
export function shouldBlockTestMutationInProduction(params: {
  host?: string | null;
  fullName?: string | null;
  nim?: string | null;
  isTestAccount?: boolean | null;
}): boolean {
  return (
    isProductionLiveEnv(params.host) &&
    isTestAccountIdentity({
      fullName: params.fullName,
      nim: params.nim,
      isTestAccount: params.isTestAccount,
    })
  );
}
