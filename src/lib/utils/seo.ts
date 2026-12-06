// =============================================================
// Smartkasir Perwira — SEO & Indexing Policy (Single Source of Truth)
// Hanya halaman publik (/, /order) yang boleh diindeks Google pada
// environment produksi. Seluruh rute internal & staging tetap noindex.
// =============================================================

export const DEFAULT_PRODUCTION_SITE_URL = 'https://wiramart.vercel.app';

export const PUBLIC_INDEXABLE_PATHS = new Set<string>(['/', '/order']);

export const DISALLOWED_ROBOT_PATHS: readonly string[] = [
  '/admin',
  '/manager',
  '/kasir',
  '/gudang',
  '/api',
  '/login',
  '/daftar',
  '/setup',
  '/maintenance',
  '/order/login',
  '/order/checkout',
  '/order/profile',
  '/order/status',
];

export function getPublicSiteUrl(env: Record<string, string | undefined> = process.env): string {
  const envUrl = env.NEXT_PUBLIC_APP_URL?.trim();
  if (envUrl && /^https:\/\/[a-z0-9.-]+/i.test(envUrl) && !/localhost|127\.0\.0\.1/i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  return DEFAULT_PRODUCTION_SITE_URL;
}

/**
 * Mengizinkan pengindeksan mesin pencari hanya pada deployment produksi.
 * Vercel Preview / Staging (VERCEL_ENV = 'preview' | 'development') selalu noindex.
 */
export function isIndexingEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.DISABLE_SEARCH_INDEXING === '1') {
    return false;
  }
  const appUrl = env.NEXT_PUBLIC_APP_URL?.trim() ?? '';
  if (appUrl && /(?:localhost|127\.0\.0\.1|staging|preview)/i.test(appUrl)) {
    return false;
  }
  const vercelEnv = env.VERCEL_ENV;
  if (vercelEnv) {
    return vercelEnv === 'production';
  }
  return env.NODE_ENV === 'production';
}

export function isPublicIndexablePath(pathname: string): boolean {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  return PUBLIC_INDEXABLE_PATHS.has(normalized);
}

export function buildWiramartJsonLd(siteUrl: string): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${siteUrl}/#organization`,
        name: 'UKM Wiramart UNPERBA',
        alternateName: 'Wiramart Universitas Perwira Purbalingga',
        url: siteUrl,
        logo: `${siteUrl}/logo.png`,
        description:
          'Unit Kegiatan Mahasiswa Kewirausahaan Wiramart Universitas Perwira Purbalingga (UNPERBA) — minimarket kampus dan layanan pesan antar ruang kelas.',
      },
      {
        '@type': 'ConvenienceStore',
        '@id': `${siteUrl}/#store`,
        name: 'Wiramart UNPERBA',
        url: siteUrl,
        image: `${siteUrl}/wiramart_showcase.jpg`,
        parentOrganization: { '@id': `${siteUrl}/#organization` },
        address: {
          '@type': 'PostalAddress',
          streetAddress: 'Jl. Letjen S. Parman No. 53, Kedung Menjangan',
          addressLocality: 'Purbalingga',
          addressRegion: 'Jawa Tengah',
          postalCode: '53316',
          addressCountry: 'ID',
        },
        openingHours: 'Mo-Fr 07:30-15:00',
        priceRange: 'Rp',
      },
    ],
  };
}
