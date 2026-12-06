'use client';
// =============================================================
// src/features/portal/laporan/RekapSupplierPanel.tsx
// Panel Rekap Penjualan & Setoran per Supplier Luar (Opsi A)
// STANDAR: Spatial UI/UX, WCAG AA, CSV Export, Zero Emojis
// =============================================================

import React, { useState, useEffect, useCallback } from 'react';
import {
  Download,
  Search,
  Calendar,
  RefreshCw,
  Truck,
  PackageCheck,
  Wallet,
  Boxes,
  AlertCircle,
} from 'lucide-react';
import { formatRupiah } from '@/lib/utils/helpers';
import type { SupplierSalesRecapResult } from '@/lib/services/supplierPriorityService';
import { downloadCsvBlob } from '@/lib/utils/exportSelectedExcel';

function getTodayWibDate(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

type SupplierRecapPayload = Omit<SupplierSalesRecapResult, 'summary' | 'bySupplier' | 'rows'> & {
  canViewMargin?: boolean;
  summary: Omit<SupplierSalesRecapResult['summary'], 'totalMarginRp'> & { totalMarginRp?: number };
  bySupplier: Array<Omit<SupplierSalesRecapResult['bySupplier'][number], 'totalMarginRp'> & { totalMarginRp?: number }>;
  rows: Array<Omit<SupplierSalesRecapResult['rows'][number], 'totalMarginRp'> & { totalMarginRp?: number }>;
};

type RecapFetchResult =
  | { ok: true; data: SupplierRecapPayload }
  | { ok: false; error: string };

type RekapSupplierPortalRole = 'MANAGER' | 'ADMIN_SHIFT' | 'GUDANG' | 'KASIR';

async function requestSupplierRecap(
  startDate: string,
  endDate: string,
  supplierId: string,
  searchQuery: string,
  portalRole: RekapSupplierPortalRole,
  signal?: AbortSignal,
): Promise<RecapFetchResult> {
  const params = new URLSearchParams({
    startDate,
    endDate,
    ...(supplierId ? { supplierId } : {}),
    ...(searchQuery.trim() ? { search: searchQuery.trim() } : {}),
  });

  const scopeHeader =
    portalRole === 'GUDANG' ? 'gudang' : portalRole === 'KASIR' ? 'kasir' : 'admin';

  const res = await fetch(`/api/admin/laporan/rekap-supplier?${params}`, {
    signal,
    headers: { 'x-portal-scope': scopeHeader },
  });
  const json = (await res.json()) as {
    success?: boolean;
    data?: SupplierRecapPayload;
    error?: string;
  };
  if (res.ok && json.success && json.data) {
    return { ok: true, data: json.data };
  }
  return { ok: false, error: json.error ?? 'Gagal memuat rekap setoran supplier.' };
}

export default function RekapSupplierPanel({
  portalRole = 'MANAGER',
}: {
  portalRole?: RekapSupplierPortalRole;
}) {
  const [todayWib] = useState(getTodayWibDate);
  const [startDate, setStartDate] = useState(() => `${getTodayWibDate().slice(0, 7)}-01`);
  const [endDate, setEndDate] = useState(getTodayWibDate);
  const [preset, setPreset] = useState<'today' | '7days' | 'month' | 'custom'>('month');
  const [showCustomDates, setShowCustomDates] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [search, setSearch] = useState('');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<SupplierRecapPayload | null>(null);
  const showMargin = portalRole === 'MANAGER' && data?.canViewMargin !== false;

  const fetchRecap = useCallback(
    async (start: string, end: string, supId = supplierId, q = search) => {
      setLoading(true);
      setError(null);
      try {
        const result = await requestSupplierRecap(start, end, supId, q, portalRole);
        if (result.ok) {
          setData(result.data);
        } else {
          setError(result.error);
        }
      } catch {
        setError('Terjadi kegagalan koneksi ke server.');
      } finally {
        setLoading(false);
      }
    },
    [supplierId, search, portalRole],
  );

  useEffect(() => {
    const controller = new AbortController();
    const initialStart = `${todayWib.slice(0, 7)}-01`;
    requestSupplierRecap(initialStart, todayWib, '', '', portalRole, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.ok) {
          setData(result.data);
        } else {
          setError(result.error);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setError('Terjadi kegagalan koneksi ke server.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [todayWib, portalRole]);

  function handlePresetChange(next: 'today' | '7days' | 'month') {
    setPreset(next);
    setShowCustomDates(false);
    const now = new Date();
    const todayStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
    if (next === 'today') {
      setStartDate(todayStr);
      setEndDate(todayStr);
      void fetchRecap(todayStr, todayStr);
    } else if (next === '7days') {
      const past7 = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000).toLocaleDateString('en-CA', {
        timeZone: 'Asia/Jakarta',
      });
      setStartDate(past7);
      setEndDate(todayStr);
      void fetchRecap(past7, todayStr);
    } else {
      const firstDay = `${todayStr.slice(0, 7)}-01`;
      setStartDate(firstDay);
      setEndDate(todayStr);
      void fetchRecap(firstDay, todayStr);
    }
  }

  function handleExportCsv() {
    if (!data || data.rows.length === 0) return;
    const headers = [
      'Supplier',
      'Produk',
      'Satuan',
      'Stok Masuk Periode',
      'Terjual (Periode)',
      'Sisa Stok Saat Ini',
      'Harga Setor Rata-rata (Rp)',
      'Total Setor Supplier (Rp)',
      'Omzet Terjual (Rp)',
      ...(showMargin ? ['Margin Wiramart (Rp)'] : []),
      'Jumlah Struk',
    ];
    const rows = data.rows.map((r) => [
      r.supplierName,
      r.productName,
      r.unit,
      r.qtyMasukPeriode,
      r.qtyTerjual,
      r.qtySisaSekarang,
      r.avgUnitCostRp,
      r.totalSetorRp,
      r.totalOmzetRp,
      ...(showMargin ? [r.totalMarginRp ?? 0] : []),
      r.txCount,
    ]);
    downloadCsvBlob(
      `rekap-setoran-supplier-${data.startDate}-sd-${data.endDate}.csv`,
      headers,
      rows,
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header & Penjelasan Ringkas */}
      <div
        className="card"
        style={{
          padding: '14px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div>
            <h2
              style={{
                margin: 0,
                fontSize: '1rem',
                fontWeight: 800,
                color: 'var(--color-text)',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
              }}
            >
              <Truck size={18} aria-hidden="true" style={{ color: 'hsl(32 95% 42%)' }} />
              <span>Setoran Supplier</span>
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>
              Rekap unit laku, sisa stok, dan total setor per supplier.
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => void fetchRecap(startDate, endDate)}
              disabled={loading}
              className="btn btn-secondary"
              style={{ minHeight: 38, padding: '6px 12px', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <RefreshCw size={14} className={loading ? 'spin-icon' : ''} aria-hidden="true" />
              <span>Muat Ulang</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!data || data.rows.length === 0}
              style={{
                minHeight: 38,
                padding: '6px 12px',
                borderRadius: 8,
                border: '1px solid #16a34a',
                background: !data || data.rows.length === 0 ? '#f1f5f9' : '#f0fdf4',
                color: !data || data.rows.length === 0 ? '#94a3b8' : '#15803d',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: !data || data.rows.length === 0 ? 'not-allowed' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <Download size={14} aria-hidden="true" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Filter Periode + Supplier + Pencarian */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <div className="rep-chip-bar" role="group" aria-label="Filter periode rekap supplier">
            {(
              [
                { key: 'today', label: 'Hari Ini' },
                { key: '7days', label: '7 Hari' },
                { key: 'month', label: 'Bulan Ini' },
              ] as const
            ).map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => handlePresetChange(p.key)}
                className={`rep-chip${preset === p.key ? ' active' : ''}`}
              >
                {p.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setPreset('custom');
                setShowCustomDates((v) => !v);
              }}
              className={`rep-chip${preset === 'custom' ? ' active' : ''}`}
            >
              <Calendar size={13} aria-hidden="true" style={{ marginRight: 4 }} />
              Rentang Tanggal
            </button>
          </div>

          <select
            aria-label="Filter berdasarkan supplier"
            value={supplierId}
            onChange={(e) => {
              const nextSup = e.target.value;
              setSupplierId(nextSup);
              void fetchRecap(startDate, endDate, nextSup, search);
            }}
            style={{
              minHeight: 36,
              padding: '6px 10px',
              borderRadius: 8,
              border: '1px solid var(--color-border)',
              backgroundColor: 'var(--color-surface)',
              fontSize: '0.8rem',
              fontWeight: 600,
            }}
          >
            <option value="">Semua Supplier</option>
            {(data?.suppliersList ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void fetchRecap(startDate, endDate, supplierId, search);
            }}
            style={{ display: 'flex', gap: 6, flex: '1 1 200px', maxWidth: 320 }}
          >
            <div style={{ position: 'relative', flex: 1 }}>
              <Search
                size={14}
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--color-text-muted)',
                }}
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari supplier atau produk..."
                style={{
                  width: '100%',
                  minHeight: 36,
                  padding: '6px 10px 6px 30px',
                  borderRadius: 8,
                  border: '1px solid var(--color-border)',
                  fontSize: '0.8rem',
                }}
              />
            </div>
            <button
              type="submit"
              className="btn btn-secondary"
              style={{ minHeight: 36, padding: '6px 12px', fontSize: '0.78rem' }}
            >
              Cari
            </button>
          </form>
        </div>

        {showCustomDates && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void fetchRecap(startDate, endDate, supplierId, search);
            }}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 8,
              paddingTop: 6,
              borderTop: '1px solid var(--color-border)',
            }}
          >
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--color-border)', fontSize: '0.8rem' }}
            />
            <span style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)' }}>s/d</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid var(--color-border)', fontSize: '0.8rem' }}
            />
            <button
              type="submit"
              className="btn btn-primary"
              style={{ minHeight: 34, padding: '6px 14px', fontSize: '0.78rem' }}
            >
              Terapkan
            </button>
          </form>
        )}
      </div>

      {error && (
        <div
          role="alert"
          style={{
            padding: '12px 14px',
            borderRadius: 10,
            backgroundColor: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#b91c1c',
            fontSize: '0.82rem',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Ringkas */}
      {data && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
            gap: 10,
          }}
        >
          <div className="card" style={{ padding: '12px 14px' }}>
            <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
              <Truck size={14} aria-hidden="true" />
              <span>Supplier Tercatat</span>
            </div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, marginTop: 4 }}>
              {data.summary.totalSuppliers}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>
              {data.summary.totalProducts} baris produk
            </div>
          </div>

          <div className="card" style={{ padding: '12px 14px' }}>
            <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
              <PackageCheck size={14} aria-hidden="true" />
              <span>Unit Laku (Periode)</span>
            </div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, marginTop: 4, color: '#0f766e' }}>
              {data.summary.totalQtyTerjual.toLocaleString('id-ID')}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>
              Omzet: {formatRupiah(data.summary.totalOmzetRp)}
            </div>
          </div>

          <div
            className="card"
            style={{
              padding: '12px 14px',
              backgroundColor: 'hsl(42 96% 96%)',
              borderColor: 'hsl(38 92% 70%)',
            }}
          >
            <div style={{ fontSize: '0.72rem', color: 'hsl(32 95% 28%)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5 }}>
              <Wallet size={14} aria-hidden="true" />
              <span>Total Setor Supplier</span>
            </div>
            <div style={{ fontSize: '1.35rem', fontWeight: 900, marginTop: 4, color: 'hsl(32 95% 24%)' }}>
              {formatRupiah(data.summary.totalSetorRp)}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'hsl(32 70% 35%)' }}>
              {showMargin && data.summary.totalMarginRp !== undefined
                ? `Margin Wiramart: ${formatRupiah(data.summary.totalMarginRp)}`
                : 'Dibayar sesuai unit laku'}
            </div>
          </div>

          <div className="card" style={{ padding: '12px 14px' }}>
            <div style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
              <Boxes size={14} aria-hidden="true" />
              <span>Sisa Stok Supplier</span>
            </div>
            <div style={{ fontSize: '1.35rem', fontWeight: 800, marginTop: 4 }}>
              {data.summary.totalQtySisaSekarang.toLocaleString('id-ID')}
            </div>
            <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>
              Masih prioritas di rak POS
            </div>
          </div>
        </div>
      )}

      {/* Ringkasan Setoran per Supplier */}
      {data && data.bySupplier.length > 0 && (
        <div className="card" style={{ padding: '14px 16px' }}>
          <h3 style={{ margin: '0 0 10px', fontSize: '0.86rem', fontWeight: 800 }}>
            Ringkasan Setoran per Supplier ({data.startDate} s/d {data.endDate})
          </h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--color-border)', textAlign: 'left', color: 'var(--color-text-muted)' }}>
                  <th style={{ padding: '8px 10px' }}>Supplier</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Produk</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Terjual</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Sisa Stok</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Total Setor</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Omzet</th>
                  {showMargin && <th style={{ padding: '8px 10px', textAlign: 'right' }}>Margin Toko</th>}
                </tr>
              </thead>
              <tbody>
                {data.bySupplier.map((sup) => (
                  <tr key={sup.supplierId} style={{ borderBottom: '1px solid var(--color-border-subtle, #f1f5f9)' }}>
                    <td style={{ padding: '9px 10px', fontWeight: 700 }}>{sup.supplierName}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right' }}>{sup.productCount}</td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 700, color: '#0f766e' }}>
                      {sup.qtyTerjual.toLocaleString('id-ID')}
                    </td>
                    <td style={{ padding: '9px 10px', textAlign: 'right' }}>
                      {sup.qtySisaSekarang.toLocaleString('id-ID')}
                    </td>
                    <td style={{ padding: '9px 10px', textAlign: 'right', fontWeight: 800, color: 'hsl(32 95% 28%)' }}>
                      {formatRupiah(sup.totalSetorRp)}
                    </td>
                    <td style={{ padding: '9px 10px', textAlign: 'right' }}>{formatRupiah(sup.totalOmzetRp)}</td>
                    {showMargin && (
                      <td style={{ padding: '9px 10px', textAlign: 'right', color: '#15803d', fontWeight: 600 }}>
                        {formatRupiah(sup.totalMarginRp ?? 0)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tabel Rincian per Produk */}
      <div className="card" style={{ padding: '14px 16px' }}>
        <h3 style={{ margin: '0 0 10px', fontSize: '0.86rem', fontWeight: 800 }}>
          Rincian per Produk &amp; Supplier
        </h3>

        {loading ? (
          <div style={{ padding: '28px 0', textAlign: 'center', fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>
            Memuat data rekap setoran supplier...
          </div>
        ) : !data || data.rows.length === 0 ? (
          <div style={{ padding: '28px 12px', textAlign: 'center', fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>
            Belum ada data supplier titipan pada periode ini.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.79rem' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--color-border)', textAlign: 'left', color: 'var(--color-text-muted)' }}>
                  <th style={{ padding: '8px 10px' }}>Supplier</th>
                  <th style={{ padding: '8px 10px' }}>Produk</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Masuk</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Terjual</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Sisa</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Setor/Unit</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Total Setor</th>
                  <th style={{ padding: '8px 10px', textAlign: 'right' }}>Omzet</th>
                  {showMargin && <th style={{ padding: '8px 10px', textAlign: 'right' }}>Margin</th>}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr
                    key={`${r.supplierId}-${r.productId}`}
                    style={{ borderBottom: '1px solid var(--color-border-subtle, #f1f5f9)' }}
                  >
                    <td style={{ padding: '8px 10px', fontWeight: 700 }}>{r.supplierName}</td>
                    <td style={{ padding: '8px 10px' }}>
                      <div style={{ fontWeight: 600 }}>{r.productName}</div>
                      <div style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)' }}>
                        Satuan: {r.unit} {r.txCount > 0 ? `· ${r.txCount} struk` : ''}
                      </div>
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right' }}>
                      {r.qtyMasukPeriode.toLocaleString('id-ID')}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 700, color: '#0f766e' }}>
                      {r.qtyTerjual.toLocaleString('id-ID')}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right' }}>
                      {r.qtySisaSekarang.toLocaleString('id-ID')}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right' }}>
                      {formatRupiah(r.avgUnitCostRp)}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 800, color: 'hsl(32 95% 28%)' }}>
                      {formatRupiah(r.totalSetorRp)}
                    </td>
                    <td style={{ padding: '8px 10px', textAlign: 'right' }}>
                      {formatRupiah(r.totalOmzetRp)}
                    </td>
                    {showMargin && (
                      <td style={{ padding: '8px 10px', textAlign: 'right', color: '#15803d', fontWeight: 600 }}>
                        {formatRupiah(r.totalMarginRp ?? 0)}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
