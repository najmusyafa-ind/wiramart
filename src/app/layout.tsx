import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import { buildWiramartJsonLd, getPublicSiteUrl, isIndexingEnabled } from '@/lib/utils/seo';
import { buildSeasonalPrePaintScript } from '@/lib/utils/seasonalTheme';
import SeasonalOverlay from '@/components/SeasonalOverlay';
import './globals.css';

// next/font: self-hosted, zero FOIT, tidak blokir render
// font-display: swap otomatis diaplikasikan oleh next/font
const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-inter',
  display: 'swap',
  preload: true,
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
  preload: false, // hanya dipakai untuk kode/barcode — tidak perlu preload
});

const siteUrl = getPublicSiteUrl();
const allowIndexing = isIndexingEnabled();
const googleVerification = process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION?.trim();

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    template: '%s | Wiramart UNPERBA',
    default: 'Wiramart UNPERBA — UKM Kewirausahaan & Minimarket Kampus',
  },
  description:
    'Wiramart — Unit Kegiatan Mahasiswa Kewirausahaan, Minimarket Kampus, dan Layanan Pesan Antar Universitas Perwira Purbalingga (UNPERBA).',
  keywords: [
    'Wiramart',
    'Wiramart UNPERBA',
    'UKM Kewirausahaan UNPERBA',
    'Universitas Perwira Purbalingga',
    'UNPERBA',
    'minimarket kampus Purbalingga',
    'Wiramart Delivery',
  ],
  authors: [{ name: 'UKM Wiramart UNPERBA' }],
  alternates: {
    canonical: '/',
  },
  manifest: '/manifest.webmanifest',
  robots: allowIndexing
    ? {
        index: true,
        follow: true,
        googleBot: {
          index: true,
          follow: true,
          'max-image-preview': 'large',
          'max-snippet': -1,
        },
      }
    : { index: false, follow: false },
  openGraph: {
    type: 'website',
    locale: 'id_ID',
    url: siteUrl,
    siteName: 'Wiramart UNPERBA',
    title: 'Wiramart UNPERBA — UKM Kewirausahaan & Minimarket Kampus',
    description:
      'Minimarket kampus resmi UKM Kewirausahaan Universitas Perwira Purbalingga (UNPERBA) dengan layanan pesan antar ruang kelas.',
    images: [
      {
        url: '/wiramart_showcase.jpg',
        width: 1200,
        height: 630,
        alt: 'Wiramart UNPERBA — Minimarket Kampus Universitas Perwira Purbalingga',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Wiramart UNPERBA — UKM Kewirausahaan & Minimarket Kampus',
    description:
      'Minimarket kampus resmi UKM Kewirausahaan Universitas Perwira Purbalingga (UNPERBA).',
    images: ['/wiramart_showcase.jpg'],
  },
  ...(googleVerification ? { verification: { google: googleVerification } } : {}),
  icons: {
    icon: [
      { url: '/favicon.ico' },
      { url: '/icon.png', sizes: '192x192', type: 'image/png' },
    ],
    apple: [
      { url: '/apple-icon.png', sizes: '180x180', type: 'image/png' },
    ],
    shortcut: '/favicon.ico',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const jsonLd = buildWiramartJsonLd(siteUrl);
  const seasonalPrePaintScript = buildSeasonalPrePaintScript();

  return (
    // Terapkan font variable di <html> sehingga SEMUA elemen turunan mewarisi
    // h1, h2, p, span, button, a, input — semua inherit via var(--font-sans)
    <html
      lang="id"
      className={`${inter.variable} ${jetbrainsMono.variable}`}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: seasonalPrePaintScript }} />
      </head>
      <body>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
        <SeasonalOverlay />
        {children}
      </body>
    </html>
  );
}
