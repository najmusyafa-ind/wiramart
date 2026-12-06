import type { Metadata, Viewport } from 'next';
import { CartProvider } from '@/features/order/cart.context';
import CartDrawer from '@/app/order/components/CartDrawer';
import './order.css';

export const metadata: Metadata = {
  title: 'Wiramart Delivery | Pesan & Antar Sampai Kelas UNPERBA',
  description:
    'Layanan pesan antar makanan, minuman & ATK resmi UKM Wiramart UNPERBA. Tanpa repot turun tangga, pesanan diantar langsung ke lantai & ruang kelas Anda.',
  alternates: {
    canonical: '/order',
  },
  openGraph: {
    title: 'Wiramart Delivery | Pesan & Antar Sampai Kelas UNPERBA',
    description:
      'Pesan snack, minuman, dan kebutuhan kuliah dari UKM Wiramart UNPERBA — diantar langsung ke ruang kelas.',
    url: '/order',
    images: [{ url: '/wiramart_showcase.jpg', width: 1200, height: 630, alt: 'Katalog Wiramart Delivery UNPERBA' }],
  },
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Wiramart',
  },
};

export const viewport: Viewport = {
  themeColor: '#1b7a42',
  width: 'device-width',
  initialScale: 1,
};

export default function OrderLayout({ children }: { children: React.ReactNode }) {
  return (
    <CartProvider>
      <div className="wiramart-pwa-root">
        <div className="wiramart-pwa-container">
          {children}
          <CartDrawer />
        </div>
      </div>
    </CartProvider>
  );
}
