// =============================================================
// Smartkasir Perwira — Sitemap Policy (App Router)
// Hanya mendaftarkan halaman publik (/, /order) pada environment produksi.
// =============================================================

import type { MetadataRoute } from 'next';
import { getPublicSiteUrl, isIndexingEnabled } from '@/lib/utils/seo';

export default function sitemap(): MetadataRoute.Sitemap {
  if (!isIndexingEnabled()) {
    return [];
  }

  const siteUrl = getPublicSiteUrl();
  const now = new Date();

  return [
    {
      url: `${siteUrl}/`,
      lastModified: now,
      changeFrequency: 'weekly',
      priority: 1.0,
    },
    {
      url: `${siteUrl}/order`,
      lastModified: now,
      changeFrequency: 'daily',
      priority: 0.9,
    },
  ];
}
