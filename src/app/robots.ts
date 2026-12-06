// =============================================================
// Smartkasir Perwira — Robots Policy (App Router)
// Produksi: izinkan hanya halaman publik (/, /order), blokir seluruh
// rute operasional internal (/admin, /manager, /kasir, /gudang, /api, dll).
// Non-produksi (staging/preview): Disallow semua agar tidak duplikat.
// =============================================================

import type { MetadataRoute } from 'next';
import {
  DISALLOWED_ROBOT_PATHS,
  getPublicSiteUrl,
  isIndexingEnabled,
} from '@/lib/utils/seo';

export default function robots(): MetadataRoute.Robots {
  if (!isIndexingEnabled()) {
    return {
      rules: {
        userAgent: '*',
        disallow: '/',
      },
    };
  }

  const siteUrl = getPublicSiteUrl();

  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/order$'],
        disallow: [...DISALLOWED_ROBOT_PATHS],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}
