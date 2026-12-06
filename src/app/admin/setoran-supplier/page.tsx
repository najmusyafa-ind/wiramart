import type { Metadata } from 'next';
import RekapSupplierPanel from '@/features/portal/laporan/RekapSupplierPanel';

export const metadata: Metadata = {
  title: 'Setoran Supplier',
};

export default function AdminSetoranSupplierPage() {
  return (
    <div>
      <div style={{ marginBottom: 14 }}>
        <h1 className="page-title" style={{ margin: 0, fontSize: 'clamp(1.15rem, 3.5vw, 1.45rem)', fontWeight: 800 }}>
          Setoran Supplier
        </h1>
        <p className="page-subtitle" style={{ margin: '2px 0 0', fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>
          Portal Admin Shift · Cek unit laku, sisa stok, dan nominal setor supplier
        </p>
      </div>
      <RekapSupplierPanel portalRole="ADMIN_SHIFT" />
    </div>
  );
}
