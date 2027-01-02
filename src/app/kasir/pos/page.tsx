'use client';

import { useState, useEffect, useCallback, useId, useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {
  ShoppingCart, Search, Plus, Minus, Trash2, Banknote,
  CheckCircle, X, Loader2, Package, LogOut, ArrowLeftRight,
  User, AlertTriangle, ScanLine, ChevronRight,
  Receipt, Calculator, Utensils, KeyRound, Zap, Send, Lock, Eye, EyeOff, Truck,
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import KalkulatorPecahan, { type DenominasiMap } from './KalkulatorPecahan';
import KasGerakModal, { type GraceRecalcResult } from './KasGerakModal';
import SisaMakananModal from './SisaMakananModal';
import TitipanHarianModal from './TitipanHarianModal';
import RekapSupplierPanel from '@/features/portal/laporan/RekapSupplierPanel';
import {
  getBundlePriceDisplay,
  getHourWib,
  getProductBundleStep,
  getTodayWib,
  snapToBundleQty,
} from '@/lib/utils/helpers';

// BarcodeDetector Type — Shape Detection API (belum di TS stdlib)
declare class BarcodeDetector {
  static getSupportedFormats(): Promise<string[]>;
  constructor(options?: { formats?: string[] });
  detect(source: HTMLVideoElement | HTMLCanvasElement | ImageBitmap): Promise<{ rawValue: string; format: string }[]>;
}

// ── Types ──────────────────────────────────────────────────────
type Category = { id: string; name: string };
type SupplierPriorityInfo = {
  externalSupplierQty: number;
  ownStockQty: number;
  primarySupplierName: string | null;
  externalSuppliers: Array<{
    supplierId: string;
    supplierName: string;
    qty: number;
  }>;
};

type SupplierTransitionAlert = {
  productId: string;
  productName: string;
  unit: string;
  supplierId: string;
  supplierName: string;
  kind: 'DEPLETED' | 'SPLIT_AND_DEPLETED';
  supplierQtyUsed: number;
  ownQtyUsed: number;
  remainingOwnQty: number;
  message: string;
};

type Product = {
  id: string;
  name: string;
  barcode?: string | null;
  sellingPrice: string;
  stockQty: number;
  unit: string;
  categoryId: string;
  categoryName: string | null;
  photoUrl: string | null;
  isPerishable?: boolean | null;
  supplierPriority?: SupplierPriorityInfo | null;
  // v3.0 Diskon Darurat FEFO
  discountPolicyId?: string | null;
  discountBarcode?: string | null;
  discountPct?: number | null;
  originalPrice?: string | null;
  isDiscountOverride?: boolean;
};
type CartItem = Product & { qty: number; cartKey?: string };
type PaymentMethod = 'CASH' | 'QRIS' | 'SPLIT';
type SplitPaymentDetail = {
  paymentMethod: 'CASH' | 'QRIS';
  amount: number;
  cashReceived?: number;
  changeAmount?: number;
};

type SessionInfo = {
  employee: { id: string; fullName: string; jabatan: string; nim: string; hasPin?: boolean };
  shift: {
    id: string;
    clockIn: string;
    modalAwal: string | null;
    sessionType?: 'PAGI' | 'SIANG' | null;
    isPeerShared?: boolean;
  } | null;
  suggestedSessionType?: 'PAGI' | 'SIANG';
  lastClosedShift?: { actualCash: number; clockOut: string | null; kasirName: string } | null;
  qris: { qrImageUrl: string | null; bankName: string | null; accountName: string | null; isActive: boolean } | null;
  store: { name: string; address: string; phone: string };
  otherActiveShifts: { kasirName: string; kasirNim: string; clockIn: string; shiftId: string }[];
};

const AUTO_LOGOUT_STORAGE_KEY = 'pos_auto_logout_emp_id';

const POS_PIN_DIGIT_REGEX = /^\d{6,8}$/;
function sanitizePosPinInput(value: string): string {
  return value.replace(/\D/g, '').slice(0, 8);
}

// ── Helpers ────────────────────────────────────────────────────
const rp = (n: number) => 'Rp ' + n.toLocaleString('id-ID');

function formatShiftDuration(clockIn: string): string {
  const start = new Date(clockIn);
  const now = new Date();
  const ms = now.getTime() - start.getTime();
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h}j ${m}m` : `${m}m`;
}

function formatTimeShort(dateStr: string): string {
  return new Date(dateStr).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  });
}

function getEpochMs(): number {
  return Date.now();
}

function createCheckoutIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `pos_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `pos_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
}

async function requestSessionData(signal?: AbortSignal) {
  const res = await fetch(`/api/kasir/sesi?_t=${Date.now()}`, {
    cache: 'no-store',
    signal,
    headers: {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
    },
  });
  if (res.status === 401) {
    return { status: 'unauthorized' as const };
  }
  if (!res.ok) {
    return { status: 'http_error' as const, httpStatus: res.status };
  }
  const json = await res.json();
  if (json.success && json.data) {
    return { status: 'ok' as const, data: json.data as SessionInfo };
  }
  if (json.code === 'UNAUTHORIZED') {
    return { status: 'unauthorized' as const };
  }
  return { status: 'invalid' as const };
}

// ── QrCode SVG ────────────────────────────────────────────────
function QrCodeIcon({ size, style }: { size: number; style?: React.CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={style}>
      <rect x="3" y="3" width="5" height="5" /><rect x="3" y="16" width="5" height="5" />
      <rect x="16" y="3" width="5" height="5" /><path d="M21 16h-3a2 2 0 0 0-2 2v3" />
      <path d="M21 21v.01" /><path d="M12 7v3a2 2 0 0 1-2 2H7" />
      <path d="M3 12h.01" /><path d="M12 3h.01" /><path d="M12 16v.01" />
      <path d="M16 12h1" /><path d="M21 12v.01" /><path d="M12 21v-1" />
    </svg>
  );
}

// ── Product Card ──────────────────────────────────────────────
function ProductCard({
  product,
  onAdd,
  lowStockThreshold = 5,
}: {
  product: Product;
  onAdd: (p: Product) => void;
  lowStockThreshold?: number;
}) {
  const bundle = getBundlePriceDisplay(product.sellingPrice, product.unit);
  const isOut = product.stockQty < bundle.step;
  const isLow = !isOut && product.stockQty <= lowStockThreshold;
  return (
    <button
      onClick={() => !isOut && onAdd(product)}
      id={`prod-${product.id}`}
      disabled={isOut}
      className="pos-product-card"
      style={{ opacity: isOut ? 0.5 : 1, cursor: isOut ? 'not-allowed' : 'pointer' }}
      aria-label={`Tambah ${product.name} ke keranjang${isOut ? ' (Habis)' : ''}`}
    >
      {/* Foto atau placeholder */}
      <div className="pos-product-img">
        {product.photoUrl ? (
          <Image src={product.photoUrl} alt={product.name} fill style={{ objectFit: 'cover' }} sizes="140px" />
        ) : (
          <Package size={26} style={{ color: 'var(--color-primary)', opacity: 0.6 }} aria-hidden />
        )}
        {isOut && (
          <div className="pos-product-badge-out">Habis</div>
        )}
        {isLow && !isOut && (
          <div className="pos-product-badge-low">Sisa {product.stockQty}</div>
        )}
      </div>
      <div className="pos-product-name">{product.name}</div>
      <div className="pos-product-price">
        {bundle.step > 1 ? bundle.primaryLabel : rp(parseFloat(product.sellingPrice))}
      </div>
      {bundle.secondaryLabel && (
        <div
          style={{
            fontSize: '0.68rem',
            fontWeight: 700,
            color: 'var(--color-primary)',
            marginTop: -2,
          }}
        >
          {bundle.secondaryLabel}
        </div>
      )}
      {!isLow && !isOut && (
        <div className="pos-product-stock">
          Stok: {product.stockQty} {product.unit}
          {product.isPerishable ? ' • Makanan Harian' : ''}
        </div>
      )}
      {!isOut && product.supplierPriority && product.supplierPriority.externalSupplierQty > 0 && (
        <div
          title={`Titipan ${product.supplierPriority.primarySupplierName ?? 'Supplier'} (${product.supplierPriority.externalSupplierQty} ${product.unit}) — stok Wiramart ${product.supplierPriority.ownStockQty} ${product.unit}`}
          style={{
            marginTop: 4,
            width: '100%',
            padding: '2px 6px',
            borderRadius: 5,
            backgroundColor: 'hsl(42 92% 93%)',
            border: '1px solid hsl(38 80% 72%)',
            color: 'hsl(32 88% 26%)',
            fontSize: '0.66rem',
            fontWeight: 700,
            lineHeight: 1.35,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            textAlign: 'left',
          }}
        >
          Titipan: {product.supplierPriority.primarySupplierName ?? 'Supplier'} ({product.supplierPriority.externalSupplierQty})
        </div>
      )}
    </button>
  );
}

// ── Buka Shift Overlay ───────────────────────────────────────
// Blocking overlay yang muncul setelah login jika modal awal belum diisi.
// Jika ada kasir lain yang masih aktif → tampilkan warning handover.
function BukaShiftOverlay({
  kasirName,
  suggestedSessionType,
  otherActiveShifts,
  lastClosedShift,
  onSuccess,
  canClose = false,
  onClose,
  onLogout,
}: {
  kasirName: string;
  suggestedSessionType?: 'PAGI' | 'SIANG';
  otherActiveShifts: SessionInfo['otherActiveShifts'];
  lastClosedShift?: SessionInfo['lastClosedShift'];
  onSuccess: (modalAwal: number, shiftId?: string) => void;
  canClose?: boolean;
  onClose?: () => void;
  onLogout?: () => void;
}) {
  // Wajib isi sadar sesuai fisik kotak (tanpa pre-fill 100.000 agar tidak kepencet saat shift siang)
  const [modalInput, setModalInput] = useState('');
  const [sessionType, setSessionType] = useState<'PAGI' | 'SIANG'>(
    suggestedSessionType ?? (getHourWib() >= 11 ? 'SIANG' : 'PAGI'),
  );
  const [breakdown, setBreakdown]   = useState<DenominasiMap>({});
  const [inputMode, setInputMode]   = useState<'QUICK' | 'CALCULATOR'>('QUICK');
  const [loading, setLoading]       = useState(false);
  const [error, setError]           = useState<string | null>(null);
  const [confirmDiffNominal, setConfirmDiffNominal] = useState<number | null>(null);
  // Fase handover: jika ada kasir lain aktif, tampilkan konfirmasi dulu
  const [handoverConfirmed, setHandoverConfirmed] = useState(false);

  const hasOtherShift = otherActiveShifts.length > 0;
  // Tampilkan warning handover jika ada kasir lain & belum dikonfirmasi
  const showHandoverWarning = hasOtherShift && !handoverConfirmed;

  const rp = (n: number) => 'Rp ' + n.toLocaleString('id-ID');
  const modalNominal = modalInput ? parseFloat(modalInput.replace(/\D/g, '')) : NaN;

  const handleCalculatorChange = useCallback((total: number, counts: DenominasiMap) => {
    setBreakdown(counts);
    setModalInput(total.toString());
    setConfirmDiffNominal(null);
  }, []);

  async function handleBuka(bypassDiffConfirm = false) {
    const nominal = parseFloat(modalInput.replace(/\D/g, ''));
    if (isNaN(nominal) || nominal < 0) {
      setError('Masukkan nominal modal awal yang valid (boleh 0).');
      return;
    }

    const prevActual =
      lastClosedShift && lastClosedShift.actualCash > 0
        ? Math.round(lastClosedShift.actualCash)
        : null;
    if (!bypassDiffConfirm && prevActual !== null && Math.abs(Math.round(nominal) - prevActual) > 2000) {
      setConfirmDiffNominal(Math.round(nominal));
      setError(null);
      return;
    }

    setConfirmDiffNominal(null);
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/kasir/shift/buka', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modalAwal: nominal,
          sessionType,
          breakdown: Object.keys(breakdown).length > 0 ? breakdown : undefined,
        }),
      });
      const json = await res.json() as { success: boolean; data?: { shiftId?: string }; error?: string };
      if (!res.ok) {
        setError(json.error ?? 'Gagal membuka shift.');
        return;
      }
      onSuccess(nominal, json.data?.shiftId);
    } catch {
      setError('Kesalahan jaringan. Coba lagi.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      role="dialog" aria-modal="true" aria-labelledby="buka-shift-title"
      style={{
        position: 'fixed', inset: 0, zIndex: 2000,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 'var(--space-3)',
        background: 'linear-gradient(135deg, var(--color-primary) 0%, hsl(220, 70%, 25%) 100%)',
        overflowY: 'auto',
      }}
    >
      <div
        className="card"
        style={{
          width: '100%', maxWidth: 420, margin: 'auto', boxShadow: 'var(--shadow-xl)',
          maxHeight: '90dvh',
          overflowY: 'auto',
          WebkitOverflowScrolling: 'touch',
          marginTop: 'env(safe-area-inset-top, 0)',
          marginBottom: 'env(safe-area-inset-bottom, 0)',
        }}
      >
        <div className="card-body" style={{ position: 'relative', padding: 'clamp(var(--space-4), 5vw, var(--space-6))', display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          {canClose && onClose && (
            <button
              type="button"
              onClick={onClose}
              style={{
                position: 'absolute',
                top: 10,
                right: 10,
                background: 'var(--color-surface-elevated, #f1f5f9)',
                border: 'none',
                borderRadius: '50%',
                minWidth: 44,
                minHeight: 44,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                color: 'var(--color-text-muted)',
                zIndex: 10,
              }}
              aria-label="Tutup modal buka shift"
            >
              <X size={18} />
            </button>
          )}

          {/* ── HANDOVER WARNING — tampil jika kasir lain masih aktif ── */}
          {showHandoverWarning ? (
            <>
              {/* Header warning */}
              <div style={{ textAlign: 'center' }}>
                <div style={{
                  width: 60, height: 60, borderRadius: '50%',
                  background: 'hsl(38 95% 90%)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  margin: '0 auto var(--space-2)',
                  fontSize: 28,
                }}><AlertTriangle size={28} color="hsl(38 92% 40%)" /></div>
                <h2 id="buka-shift-title" style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-bold)', margin: '0 0 var(--space-1)' }}>
                  Perhatian: Ada Shift Aktif
                </h2>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)', margin: 0 }}>
                  Kasir berikut masih memiliki shift yang belum ditutup:
                </p>
              </div>

              {/* Daftar kasir yang masih aktif */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                {otherActiveShifts.map((s) => (
                  <div
                    key={s.shiftId}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 'var(--space-3)',
                      padding: 'var(--space-3)', borderRadius: 'var(--radius-md)',
                      background: 'hsl(38 95% 96%)', border: '1px solid hsl(38 90% 75%)',
                    }}
                  >
                    <div style={{
                      width: 40, height: 40, borderRadius: '50%',
                      background: 'hsl(38 90% 85%)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 18, flexShrink: 0,
                    }}><User size={18} color="hsl(38 92% 35%)" /></div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)', color: 'var(--color-text-primary)' }}>
                        {s.kasirName}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>
                        NIM {s.kasirNim} • Masuk sejak {formatTimeShort(s.clockIn)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Instruksi */}
              <div style={{
                padding: 'var(--space-3)',
                background: 'var(--color-surface-elevated)',
                borderRadius: 'var(--radius-md)',
                fontSize: '0.8rem',
                lineHeight: 1.5,
                color: 'var(--color-text-secondary)',
              }}>
                <strong>Apa yang perlu dilakukan:</strong>
                <ol style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  <li>Minta kasir sebelumnya menutup shift mereka terlebih dahulu.</li>
                  <li>Atau hubungi Admin untuk menutup shift secara manual.</li>
                  <li>Jika sudah dikonfirmasi serah terima secara fisik, klik tombol di bawah.</li>
                </ol>
              </div>

              {error && (
                <div style={{ padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-md)', background: 'var(--color-error-light)', fontSize: '0.8rem', color: 'var(--color-error)', display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                  <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  {error}
                </div>
              )}

              <button
                id="btn-konfirmasi-handover"
                onClick={() => setHandoverConfirmed(true)}
                className="btn btn-primary"
                style={{
                  width: '100%',
                  minHeight: 52,
                  whiteSpace: 'normal',
                  lineHeight: 1.4,
                  padding: 'var(--space-3) var(--space-4)',
                  textAlign: 'center',
                }}
              >
                Saya Sudah Serah Terima &mdash; Lanjut Buka Shift
              </button>

              <p style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', textAlign: 'center', margin: 0 }}>
                Shift aktif yang ada akan tetap terbuka sampai kasir tsb atau Admin menutupnya.
              </p>

              {onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  className="btn btn-secondary"
                  style={{ width: '100%', minHeight: 44, fontSize: '0.8rem', gap: 6, marginTop: 'var(--space-2)' }}
                >
                  <LogOut size={14} /> Ganti Akun Kasir / Keluar
                </button>
              )}
            </>
          ) : (
            <>
              {/* ── FORM BUKA SHIFT (normal / setelah konfirmasi handover) ── */}
              {/* Header */}
              <div style={{ textAlign: 'center' }}>
                <div style={{
                  width: 56, height: 56, borderRadius: '50%',
                  background: 'var(--color-primary-light)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  margin: '0 auto var(--space-2)',
                }}>
                  <Banknote size={28} style={{ color: 'var(--color-primary)' }} />
                </div>
                <h2 id="buka-shift-title" style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-bold)', marginBottom: 'var(--space-1)', margin: '0 0 var(--space-1)' }}>
                  Buka Shift
                </h2>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)', margin: 0 }}>
                  Sedang login sebagai: <strong style={{ color: 'var(--color-text)' }}>{kasirName}</strong>
                </p>
                {onLogout && (
                  <button
                    type="button"
                    onClick={onLogout}
                    style={{
                      marginTop: 4,
                      background: 'none',
                      border: 'none',
                      color: 'var(--color-primary)',
                      fontSize: '0.74rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      textDecoration: 'underline',
                      padding: '2px 6px',
                    }}
                  >
                    Bukan {kasirName.split(' ')[0]}? Ganti Akun Kasir
                  </button>
                )}
              </div>

              {/* Pemilih Sesi Shift Eksplisit (SSOT Anti Salah Tebak Pagi/Siang) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--color-text-muted)' }}>
                  Pilih Sesi Shift:
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  {(['PAGI', 'SIANG'] as const).map((opt) => {
                    const active = sessionType === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setSessionType(opt)}
                        aria-pressed={active}
                        style={{
                          minHeight: 42,
                          padding: '6px 10px',
                          borderRadius: 'var(--radius-md)',
                          border: active ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
                          background: active ? 'var(--color-primary-light)' : 'var(--color-surface)',
                          color: active ? 'var(--color-primary)' : 'var(--color-text-muted)',
                          fontWeight: 700,
                          fontSize: '0.78rem',
                          cursor: 'pointer',
                          transition: 'border-color 150ms cubic-bezier(0.16, 1, 0.3, 1), background-color 150ms cubic-bezier(0.16, 1, 0.3, 1)',
                        }}
                      >
                        {opt === 'PAGI' ? 'Shift Pagi (07:30)' : 'Shift Siang (11:30)'}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Badge handover jika tadi dikonfirmasi */}
              {handoverConfirmed && hasOtherShift && (
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 8,
                  padding: '8px 12px', borderRadius: 'var(--radius-md)',
                  background: 'var(--color-success-light)',
                  border: '1px solid var(--color-success)',
                  fontSize: '0.75rem', color: 'var(--color-success)', fontWeight: 600,
                }}>
                  Serah terima dikonfirmasi. Masukkan modal awal yang diterima.
                </div>
              )}

              {/* Info box */}
              <div style={{
                padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-md)',
                background: 'var(--color-warning-light)',
                border: '1px solid var(--color-warning)',
                fontSize: '0.72rem', color: 'var(--color-text)', lineHeight: 1.4,
              }}>
                <strong>Modal Awal Laci:</strong> Masukkan jumlah uang tunai fisik yang benar-benar ada di kotak kasir saat ini (standar kembalian Rp 100.000 atau ikuti saldo estafet shift sebelumnya).
              </div>

              {/* Mode Switcher */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, background: 'var(--color-surface-elevated)', padding: 4, borderRadius: 'var(--radius-md)' }}>
                <button
                  type="button"
                  onClick={() => setInputMode('QUICK')}
                  style={{
                    background: inputMode === 'QUICK' ? 'var(--color-surface)' : 'transparent',
                    boxShadow: inputMode === 'QUICK' ? 'var(--shadow-xs)' : 'none',
                    color: inputMode === 'QUICK' ? 'var(--color-primary)' : 'var(--color-text-muted)',
                    fontWeight: 700,
                    border: 'none',
                    padding: '8px 6px',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.75rem',
                    cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                  }}
                >
                  <Banknote size={14} />
                  Input Cepat
                </button>
                <button
                  type="button"
                  onClick={() => setInputMode('CALCULATOR')}
                  style={{
                    background: inputMode === 'CALCULATOR' ? 'var(--color-surface)' : 'transparent',
                    boxShadow: inputMode === 'CALCULATOR' ? 'var(--shadow-xs)' : 'none',
                    color: inputMode === 'CALCULATOR' ? 'var(--color-primary)' : 'var(--color-text-muted)',
                    fontWeight: 700,
                    border: 'none',
                    padding: '8px 6px',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.75rem',
                    cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                  }}
                >
                  <Calculator size={14} />
                  Hitung Fisik (Pecahan)
                </button>
              </div>

              {inputMode === 'QUICK' ? (
                <div style={{
                  padding: 'var(--space-3)',
                  background: 'var(--color-surface-elevated)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 'var(--radius-md)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}>
                  <label
                    htmlFor="input-modal-awal-cepat"
                    style={{
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      color: 'var(--color-primary)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                    }}
                  >
                    Uang Fisik Awal di Kotak Kasir (Rp)
                  </label>
                  <input
                    id="input-modal-awal-cepat"
                    type="text"
                    inputMode="numeric"
                    className="form-input"
                    placeholder="Contoh: 100.000"
                    value={!isNaN(modalNominal) ? modalNominal.toLocaleString('id-ID') : ''}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/\D/g, '');
                      setBreakdown({});
                      setModalInput(digits);
                      setConfirmDiffNominal(null);
                    }}
                    style={{
                      fontSize: 'clamp(1.25rem, 5vw, 1.55rem)',
                      textAlign: 'center',
                      fontWeight: 800,
                      minHeight: 48,
                    }}
                  />
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {lastClosedShift && lastClosedShift.actualCash > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setBreakdown({});
                          setModalInput(String(lastClosedShift.actualCash));
                          setConfirmDiffNominal(null);
                        }}
                        className="btn btn-secondary"
                        style={{
                          flex: '1 1 auto',
                          minHeight: 38,
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          borderColor: 'var(--color-primary)',
                          color: 'var(--color-primary)',
                        }}
                      >
                        Sisa Shift Lalu: {rp(lastClosedShift.actualCash)}
                      </button>
                    )}
                    {(!lastClosedShift || lastClosedShift.actualCash !== 100_000) && (
                      <button
                        type="button"
                        onClick={() => {
                          setBreakdown({});
                          setModalInput('100000');
                          setConfirmDiffNominal(null);
                        }}
                        className="btn btn-secondary"
                        style={{ flex: '1 1 auto', minHeight: 38, fontSize: '0.74rem', fontWeight: 700 }}
                      >
                        Standar: Rp 100.000
                      </button>
                    )}
                  </div>
                  {lastClosedShift && lastClosedShift.actualCash > 0 && (
                    <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', lineHeight: 1.4 }}>
                      Catatan fisik terakhir ({lastClosedShift.kasirName}): <strong>{rp(lastClosedShift.actualCash)}</strong>. Jika ada uang diambil/disetor sebelum buka, masukkan sisa fisik yang ada di kotak sekarang.
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ maxHeight: 320, overflowY: 'auto', paddingRight: 4 }}>
                  <KalkulatorPecahan initialBreakdown={breakdown} onChange={handleCalculatorChange} />
                </div>
              )}

              {/* Preview */}
              {!isNaN(modalNominal) && (
                <div style={{
                  textAlign: 'center', padding: 'var(--space-3)',
                  background: 'var(--color-success-light)', borderRadius: 'var(--radius-md)',
                }}>
                  <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)' }}>Modal tercatat di laci</div>
                  <div style={{ fontSize: 'clamp(1.25rem, 5vw, var(--text-2xl))', fontWeight: 'var(--weight-bold)', color: 'var(--color-success)' }}>
                    {rp(modalNominal)}
                  </div>
                </div>
              )}



              {confirmDiffNominal !== null && lastClosedShift && (
                <div
                  role="alert"
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--radius-md)',
                    background: 'hsl(38 95% 95%)',
                    border: '1.5px solid hsl(38 85% 58%)',
                    color: 'hsl(32 88% 22%)',
                    fontSize: '0.78rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, lineHeight: 1.45 }}>
                    <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1, color: 'hsl(35 92% 40%)' }} />
                    <span>
                      Beda <strong>{rp(Math.abs(confirmDiffNominal - Math.round(lastClosedShift.actualCash)))}</strong> dari sisa shift lalu (<strong>{rp(lastClosedShift.actualCash)}</strong>). Yakin isi fisik kotak sekarang <strong>{rp(confirmDiffNominal)}</strong>?
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      onClick={() => {
                        setBreakdown({});
                        setModalInput(String(lastClosedShift.actualCash));
                        setConfirmDiffNominal(null);
                      }}
                      className="btn btn-secondary"
                      style={{ flex: 1, minHeight: 38, fontSize: '0.75rem', fontWeight: 700 }}
                    >
                      Pakai {rp(lastClosedShift.actualCash)}
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => void handleBuka(true)}
                      className="btn btn-primary"
                      style={{ flex: 1, minHeight: 38, fontSize: '0.75rem', fontWeight: 700 }}
                    >
                      Ya, Buka {rp(confirmDiffNominal)}
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <div style={{ padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-md)', background: 'var(--color-error-light)', fontSize: '0.8rem', color: 'var(--color-error)', display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                  <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  {error}
                </div>
              )}

              <button
                id="btn-buka-shift"
                onClick={() => void handleBuka(false)}
                className="btn btn-primary"
                disabled={loading || modalInput === ''}
                style={{ width: '100%', minHeight: 52, fontSize: 'var(--text-base)', gap: 'var(--space-2)' }}
              >
                {loading
                  ? <><Loader2 size={16} className="spin-icon" /> Membuka shift...</>
                  : <><CheckCircle size={16} /> Buka Shift &amp; Mulai Jaga</>}
              </button>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 'var(--space-2)' }}>
                {onLogout && (
                  <button
                    type="button"
                    onClick={onLogout}
                    className="btn btn-secondary"
                    style={{ width: '100%', minHeight: 44, fontSize: '0.8rem', gap: 6 }}
                  >
                    <LogOut size={14} /> Ganti Akun Kasir / Keluar
                  </button>
                )}
                <a
                  href="/kasir/login"
                  style={{
                    fontSize: '0.75rem',
                    color: 'var(--color-text-muted)',
                    textDecoration: 'none',
                    fontWeight: 600,
                    textAlign: 'center',
                  }}
                >
                  &larr; Lihat Jadwal Shift &amp; Presensi Kasir
                </a>
              </div>
            </> /* end: form normal */
          )} {/* end: ternary handover vs form */}
        </div>
      </div>
    </div>
  );
}

// ── Payment Modal ─────────────────────────────────────────────

function PaymentModal({
  total, method: initialMethod, qrisInfo, onClose, onConfirm, loading, errorMessage, onClearError,
}: {
  total: number;
  method: PaymentMethod;
  qrisInfo: SessionInfo['qris'];
  onClose: () => void;
  onConfirm: (cashReceived?: number, payments?: SplitPaymentDetail[]) => void;
  loading: boolean;
  errorMessage?: string | null;
  onClearError?: () => void;
}) {
  const uid = useId();
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>(initialMethod);

  // Tunai state
  const [cashInput, setCashInput] = useState('');
  const cashAmount = cashInput ? parseFloat(cashInput) : 0;
  const cashChange = cashInput ? cashAmount - total : null;

  // Split (Campuran QRIS + Tunai) state
  const [splitQrisInput, setSplitQrisInput] = useState('');
  const [splitCashReceivedInput, setSplitCashReceivedInput] = useState('');
  const splitQrisAmount = splitQrisInput ? parseFloat(splitQrisInput) : 0;
  const splitCashNeeded = Math.max(0, total - splitQrisAmount);
  const splitCashReceived = splitCashReceivedInput ? parseFloat(splitCashReceivedInput) : 0;
  const splitCashChange = splitCashReceivedInput ? splitCashReceived - splitCashNeeded : null;

  // Split validation flags
  const isSplitQrisValid = splitQrisAmount > 0 && splitQrisAmount < total;
  const isSplitCashValid = isSplitQrisValid && splitCashReceivedInput !== '' && splitCashReceived >= splitCashNeeded;
  const isSplitReady = isSplitQrisValid && isSplitCashValid;

  const quickAmountsCash = [total, 20000, 50000, 100000, 150000, 200000]
    .filter((a, i, arr) => arr.indexOf(a) === i && a >= total)
    .slice(0, 4);

  const quickQrisSplit = [
    Math.round(total / 2 / 1000) * 1000,
    10000, 20000, 30000, 50000, 100000,
  ].filter((a, i, arr) => arr.indexOf(a) === i && a > 0 && a < total).slice(0, 4);

  const quickCashSplit = [
    splitCashNeeded,
    10000, 20000, 50000, 100000,
  ].filter((a, i, arr) => arr.indexOf(a) === i && a >= splitCashNeeded).slice(0, 4);

  function handleTriggerConfirm() {
    if (loading) return;
    if (selectedMethod === 'CASH') {
      const payments: SplitPaymentDetail[] = [{
        paymentMethod: 'CASH',
        amount: total,
        cashReceived: cashAmount,
        changeAmount: Math.max(0, cashAmount - total),
      }];
      onConfirm(cashAmount, payments);
    } else if (selectedMethod === 'QRIS') {
      const payments: SplitPaymentDetail[] = [{
        paymentMethod: 'QRIS',
        amount: total,
      }];
      onConfirm(undefined, payments);
    } else if (selectedMethod === 'SPLIT') {
      const payments: SplitPaymentDetail[] = [
        {
          paymentMethod: 'QRIS',
          amount: splitQrisAmount,
        },
        {
          paymentMethod: 'CASH',
          amount: splitCashNeeded,
          cashReceived: splitCashReceived,
          changeAmount: Math.max(0, splitCashReceived - splitCashNeeded),
        },
      ];
      onConfirm(splitCashReceived, payments);
    }
  }

  return (
    <div
      role="dialog" aria-modal="true" aria-labelledby={`${uid}-title`}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 'var(--space-4)', backgroundColor: 'rgba(0,0,0,0.6)',
        backdropFilter: 'blur(8px)',
        animation: 'fade-in 0.15s ease',
      }}
    >
      <div className="card" style={{ width: '100%', maxWidth: 460, maxHeight: '92dvh', overflowY: 'auto', margin: 0, boxShadow: 'var(--shadow-xl)' }}>
        <div className="card-header" style={{ paddingBottom: 'var(--space-2)' }}>
          <h2 id={`${uid}-title`} className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            {selectedMethod === 'CASH' && <><Banknote size={18} style={{ color: 'var(--color-accent)' }} /> Pembayaran Tunai</>}
            {selectedMethod === 'QRIS' && <><QrCodeIcon size={18} /> Pembayaran QRIS</>}
            {selectedMethod === 'SPLIT' && <><ArrowLeftRight size={18} style={{ color: 'var(--color-primary)' }} /> Pembayaran Campuran (Split)</>}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            style={{
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--color-text-muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              minWidth: 44,
              minHeight: 44,
              borderRadius: 'var(--radius-sm)',
              flexShrink: 0,
            }}
          >
            <X size={20} />
          </button>
        </div>

        {/* Tab switcher agar kasir bisa ganti metode langsung tanpa tutup modal */}
        <div style={{ display: 'flex', gap: 6, padding: '0 var(--space-4)', marginTop: -4 }}>
          {(['CASH', 'QRIS', 'SPLIT'] as PaymentMethod[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setSelectedMethod(m);
                onClearError?.();
              }}
              className={`pos-method-btn${selectedMethod === m ? ' active' : ''}`}
              style={{
                flex: 1,
                minHeight: 44,
                padding: '8px 10px',
                fontSize: 'var(--text-xs)',
                borderRadius: 'var(--radius-md)',
              }}
            >
              {m === 'CASH' && <><Banknote size={13} /> Tunai</>}
              {m === 'QRIS' && <><QrCodeIcon size={13} /> QRIS</>}
              {m === 'SPLIT' && <><ArrowLeftRight size={13} /> Split</>}
            </button>
          ))}
        </div>

        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)', marginTop: 'var(--space-2)', paddingBottom: 'calc(var(--space-4) + env(safe-area-inset-bottom, 0px))' }}>
          {/* Total Tagihan */}
          <div style={{
            textAlign: 'center', padding: 'var(--space-3) var(--space-4)',
            background: 'var(--color-primary-light)', borderRadius: 'var(--radius-md)',
          }}>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', marginBottom: 2 }}>Total Tagihan Belanja</div>
            <div style={{ fontSize: 'var(--text-2xl)', fontWeight: 'var(--weight-bold)', color: 'var(--color-primary)' }}>
              {rp(total)}
            </div>
          </div>

          {/* 1. Cash section */}
          {selectedMethod === 'CASH' && (
            <>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label htmlFor={`${uid}-cash`} className="form-label">Uang Diterima (Rp)</label>
                <input
                  id={`${uid}-cash`}
                  type="number"
                  className="form-input"
                  placeholder={`Min. ${rp(total)}`}
                  value={cashInput}
                  onChange={(e) => setCashInput(e.target.value)}
                  min={total}
                  step={1000}
                  autoFocus
                  style={{ fontSize: 'var(--text-xl)', textAlign: 'center', fontWeight: 'var(--weight-bold)' }}
                />
              </div>
              {/* Quick amounts */}
              <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                {quickAmountsCash.map((a) => (
                  <button key={a} type="button" onClick={() => setCashInput(a.toString())} className="btn btn-secondary" style={{ flex: 1, minWidth: 80, minHeight: 44, padding: 'var(--space-2) var(--space-3)', fontSize: 'var(--text-sm)' }}>
                    {rp(a)}
                  </button>
                ))}
              </div>
              {/* Kembalian */}
              {cashChange !== null && (
                <div style={{
                  padding: 'var(--space-3)', borderRadius: 'var(--radius-md)',
                  background: cashChange >= 0 ? 'var(--color-success-light)' : 'var(--color-error-light)',
                  textAlign: 'center', transition: 'background 0.2s',
                }}>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>Kembalian</div>
                  <div style={{
                    fontSize: 'var(--text-2xl)', fontWeight: 'var(--weight-bold)',
                    color: cashChange >= 0 ? 'var(--color-success)' : 'var(--color-error)',
                  }}>
                    {cashChange >= 0 ? rp(cashChange) : 'Kurang!'}
                  </div>
                </div>
              )}
            </>
          )}

          {/* 2. QRIS section */}
          {selectedMethod === 'QRIS' && (
            <div style={{ textAlign: 'center' }}>
              {qrisInfo?.qrImageUrl ? (
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--space-3)' }}>
                  <div style={{
                    border: '2px solid var(--color-primary)',
                    borderRadius: 'var(--radius-lg)',
                    padding: 'var(--space-3)',
                    background: 'white',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: '100%',
                    maxWidth: 270,
                    margin: '0 auto',
                    boxShadow: 'var(--shadow-sm)',
                  }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={qrisInfo.qrImageUrl}
                      alt="QR Code Pembayaran QRIS"
                      style={{
                        width: '100%',
                        height: 'auto',
                        maxHeight: 300,
                        objectFit: 'contain',
                        display: 'block',
                        borderRadius: 'var(--radius-sm)',
                      }}
                    />
                  </div>
                  {(qrisInfo.bankName || qrisInfo.accountName) && (
                    <div style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-secondary)' }}>
                      {qrisInfo.bankName && <div style={{ fontWeight: 'var(--weight-semibold)' }}>{qrisInfo.bankName}</div>}
                      {qrisInfo.accountName && <div>{qrisInfo.accountName}</div>}
                    </div>
                  )}
                  <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', maxWidth: 300 }}>
                    Silakan minta pembeli scan QR di atas nominal <strong>{rp(total)}</strong>, lalu klik <strong>Konfirmasi Diterima</strong>.
                  </p>
                </div>
              ) : (
                <div style={{
                  padding: 'var(--space-8)', background: 'var(--color-surface-muted)',
                  borderRadius: 'var(--radius-md)', display: 'flex', flexDirection: 'column',
                  alignItems: 'center', gap: 'var(--space-3)',
                }}>
                  <AlertTriangle size={40} style={{ color: 'var(--color-warning)', opacity: 0.7 }} />
                  <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)' }}>
                    QR Code QRIS belum dikonfigurasi Admin. Gunakan pembayaran <strong>Tunai</strong>.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* 3. SPLIT section (QRIS + Tunai) */}
          {selectedMethod === 'SPLIT' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              {/* Langkah 1: Porsi QRIS */}
              <div style={{
                background: 'hsl(var(--color-primary-h, 220), 40%, 97%)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                padding: 'var(--space-3)',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 'var(--space-2)' }}>
                  <QrCodeIcon size={16} />
                  <span style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-bold)', color: 'var(--color-primary)' }}>
                    1. Porsi Dibayar QRIS
                  </span>
                </div>
                <div className="form-group" style={{ marginBottom: 'var(--space-2)' }}>
                  <input
                    id={`${uid}-split-qris`}
                    type="number"
                    className="form-input"
                    placeholder="Contoh: 20000"
                    value={splitQrisInput}
                    onChange={(e) => setSplitQrisInput(e.target.value)}
                    min={1}
                    max={total - 1}
                    step={1000}
                    autoFocus
                    style={{ fontSize: 'var(--text-lg)', textAlign: 'center', fontWeight: 'var(--weight-bold)' }}
                  />
                </div>
                {/* Quick pills QRIS */}
                {quickQrisSplit.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 'var(--space-2)' }}>
                    {quickQrisSplit.map((a) => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => setSplitQrisInput(a.toString())}
                        className="btn btn-secondary"
                        style={{ flex: 1, minWidth: 72, minHeight: 44, padding: '8px 10px', fontSize: 'var(--text-sm)' }}
                      >
                        {rp(a)}
                      </button>
                    ))}
                  </div>
                )}
                {splitQrisAmount >= total && (
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-error)', marginTop: 2 }}>
                    Porsi QRIS tidak boleh menyamai atau melebihi total tagihan. Gunakan tab QRIS jika ingin bayar penuh non-tunai.
                  </div>
                )}
              </div>

              {/* Langkah 2: Sisa Tunai */}
              <div style={{
                background: 'hsl(var(--color-accent-h, 142), 40%, 97%)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-md)',
                padding: 'var(--space-3)',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-2)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Banknote size={16} style={{ color: 'var(--color-accent)' }} />
                    <span style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-bold)', color: 'var(--color-text)' }}>
                      2. Sisa Tagihan Tunai
                    </span>
                  </div>
                  <span style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-bold)', color: 'var(--color-primary)' }}>
                    {rp(splitCashNeeded)}
                  </span>
                </div>
                <div className="form-group" style={{ marginBottom: 'var(--space-2)' }}>
                  <label htmlFor={`${uid}-split-cash`} className="form-label" style={{ fontSize: 'var(--text-xs)' }}>
                    Uang Tunai Diterima (Rp)
                  </label>
                  <input
                    id={`${uid}-split-cash`}
                    type="number"
                    className="form-input"
                    placeholder={`Min. ${rp(splitCashNeeded)}`}
                    value={splitCashReceivedInput}
                    onChange={(e) => setSplitCashReceivedInput(e.target.value)}
                    min={splitCashNeeded}
                    step={1000}
                    disabled={!isSplitQrisValid}
                    style={{ fontSize: 'var(--text-lg)', textAlign: 'center', fontWeight: 'var(--weight-bold)' }}
                  />
                </div>
                {/* Quick pills Cash */}
                {isSplitQrisValid && quickCashSplit.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 'var(--space-2)' }}>
                    {quickCashSplit.map((a) => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => setSplitCashReceivedInput(a.toString())}
                        className="btn btn-secondary"
                        style={{ flex: 1, minWidth: 72, minHeight: 44, padding: '8px 10px', fontSize: 'var(--text-sm)' }}
                      >
                        {rp(a)}
                      </button>
                    ))}
                  </div>
                )}
                {/* Kembalian Tunai */}
                {isSplitQrisValid && splitCashReceivedInput !== '' && splitCashChange !== null && (
                  <div style={{
                    padding: '6px 8px', borderRadius: 'var(--radius-sm)',
                    background: splitCashChange >= 0 ? 'var(--color-success-light)' : 'var(--color-error-light)',
                    textAlign: 'center', marginTop: 4,
                  }}>
                    <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>Kembalian Tunai: </span>
                    <strong style={{ fontSize: 'var(--text-base)', color: splitCashChange >= 0 ? 'var(--color-success)' : 'var(--color-error)' }}>
                      {splitCashChange >= 0 ? rp(splitCashChange) : `Kurang ${rp(Math.abs(splitCashChange))}`}
                    </strong>
                  </div>
                )}
              </div>

              {/* Ringkasan Akuntansi & Laci */}
              <div style={{
                fontSize: 11,
                color: 'var(--color-text-secondary)',
                background: 'var(--color-surface-muted)',
                padding: '6px 10px',
                borderRadius: 'var(--radius-sm)',
                lineHeight: 1.4,
              }}>
                <strong>Catatan Laci:</strong> Uang fisik masuk laci kasir bertambah <strong>{rp(splitCashNeeded)}</strong>. Nominal QRIS <strong>{rp(splitQrisAmount)}</strong> langsung masuk rekening bank toko.
              </div>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--color-error-light)',
                border: '1px solid var(--color-error)',
                color: 'var(--color-error)',
                fontSize: '0.78rem',
                lineHeight: 1.45,
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
              }}
            >
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Actions */}
          <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
            <button type="button" onClick={onClose} className="btn btn-secondary" style={{ flex: 1, minHeight: 48 }} disabled={loading}>
              Batal
            </button>
            <button
              type="button"
              id={`${uid}-confirm`}
              onClick={handleTriggerConfirm}
              className="btn btn-primary"
              style={{ flex: 2, minHeight: 48 }}
              disabled={
                loading ||
                (selectedMethod === 'CASH' && (!cashInput || cashAmount < total)) ||
                (selectedMethod === 'SPLIT' && !isSplitReady)
              }
            >
              {loading
                ? <><Loader2 size={16} className="spin-icon" /> Memproses...</>
                : <><CheckCircle size={16} /> {
                  selectedMethod === 'CASH' ? 'Konfirmasi Bayar'
                  : selectedMethod === 'QRIS' ? 'Konfirmasi Diterima'
                  : 'Konfirmasi Split'
                }</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Success Modal (Struk) ──────────────────────────────
function SuccessModal({
  transactionId, invoiceNumber, total, change, method, kasirName,
  storeName, storeAddress, storePhone,
  items, payments, supplierAlerts, onPaymentMethodChanged, onClose,
}: {
  transactionId: string;
  invoiceNumber: string;
  total: number;
  change: number | null;
  method: PaymentMethod;
  kasirName: string;
  storeName: string;
  storeAddress: string;
  storePhone: string;
  items: { name: string; qty: number; price: number }[];
  payments?: SplitPaymentDetail[];
  supplierAlerts?: SupplierTransitionAlert[];
  onPaymentMethodChanged?: (updated: {
    method: 'CASH' | 'QRIS';
    change: number | null;
    payments: SplitPaymentDetail[];
  }) => void;
  onClose: () => void;
}) {
  const uid = useId();
  const [togglingMethod, setTogglingMethod] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [toggleSuccess, setToggleSuccess] = useState<string | null>(null);
  const now = new Date().toLocaleString('id-ID', {
    day: '2-digit', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });

  const isSplit = method === 'SPLIT' || (payments && payments.length > 1);
  const qrisDetail = payments?.find((p) => p.paymentMethod === 'QRIS');
  const cashDetail = payments?.find((p) => p.paymentMethod === 'CASH');

  async function handleTogglePaymentMethod() {
    if (isSplit || !transactionId || togglingMethod) return;
    const targetMethod: 'CASH' | 'QRIS' = method === 'CASH' ? 'QRIS' : 'CASH';
    const targetLabel = targetMethod === 'CASH' ? 'Tunai' : 'QRIS';
    const confirmed = window.confirm(
      `Ubah metode pembayaran ${invoiceNumber} (${rp(total)}) ke ${targetLabel}?`,
    );
    if (!confirmed) return;

    setTogglingMethod(true);
    setToggleError(null);
    setToggleSuccess(null);
    try {
      const res = await fetch(`/api/kasir/transaksi/${transactionId}/metode-bayar`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paymentMethod: targetMethod }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
        data?: {
          paymentMethod?: 'CASH' | 'QRIS';
          changeAmount?: number | null;
          payments?: Array<{
            paymentMethod: 'CASH' | 'QRIS';
            amount: number;
            cashReceived?: number | null;
            changeAmount?: number | null;
          }>;
          message?: string;
        };
      };

      if (!res.ok || !json.success) {
        setToggleError(json.error ?? 'Gagal mengubah metode pembayaran.');
        return;
      }

      const nextMethod = json.data?.paymentMethod ?? targetMethod;
      const nextChange =
        json.data?.changeAmount !== undefined
          ? json.data.changeAmount
          : nextMethod === 'CASH'
            ? 0
            : null;
      const nextPayments: SplitPaymentDetail[] = Array.isArray(json.data?.payments)
        ? json.data.payments.map((p) => ({
            paymentMethod: p.paymentMethod,
            amount: p.amount,
            ...(p.cashReceived !== null && p.cashReceived !== undefined
              ? { cashReceived: p.cashReceived }
              : {}),
            ...(p.changeAmount !== null && p.changeAmount !== undefined
              ? { changeAmount: p.changeAmount }
              : {}),
          }))
        : [];

      onPaymentMethodChanged?.({
        method: nextMethod,
        change: nextChange,
        payments: nextPayments,
      });
      setToggleSuccess(
        json.data?.message ?? `Metode pembayaran berhasil diubah ke ${targetLabel}.`,
      );
    } catch {
      setToggleError('Gagal terhubung ke server saat mengubah metode pembayaran.');
    } finally {
      setTogglingMethod(false);
    }
  }

  function handlePrint() {
    const printContent = document.getElementById(`${uid}-struk`);
    if (!printContent) return;
    const w = window.open('', '_blank', 'width=400,height=600');
    if (!w) return;
    const safeInvoice = String(invoiceNumber ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
    w.document.write(`
      <html><head><title>Struk ${safeInvoice}</title>
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: 'Courier New', monospace; font-size: 12px; width: 80mm; padding: 8px; color: #000; }
        .center { text-align: center; }
        .bold { font-weight: bold; }
        .divider { border-top: 1px dashed #000; margin: 6px 0; }
        .row { display: flex; justify-content: space-between; margin: 2px 0; }
        .total-row { display: flex; justify-content: space-between; font-size: 14px; font-weight: bold; margin: 4px 0; }
        .footer { text-align: center; margin-top: 8px; font-size: 11px; }
      </style></head><body>
      ${printContent.innerHTML}
      </body></html>
    `);
    w.document.close();
    w.focus();
    w.print();
    w.close();
  }

  return (
    <div
      role="dialog" aria-modal="true" aria-labelledby={`${uid}-title`}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 'var(--space-4)', backgroundColor: 'rgba(0,0,0,0.6)',
        backdropFilter: 'blur(8px)',
        animation: 'fade-in 0.15s ease',
      }}
    >
      <div className="card" style={{ width: '100%', maxWidth: 400, margin: 0, boxShadow: 'var(--shadow-xl)', maxHeight: '90dvh', overflowY: 'auto' }}>
        <div className="card-body" style={{ padding: 'var(--space-5)', display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>

          {/* Sukses badge */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--space-2)' }}>
            <div style={{
              width: 64, height: 64, borderRadius: '50%',
              background: 'var(--color-success-light)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              animation: 'check-in 0.35s cubic-bezier(0.16, 1, 0.3, 1)',
            }}>
              <CheckCircle size={34} style={{ color: 'var(--color-success)' }} />
            </div>
            <h2 id={`${uid}-title`} style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-bold)' }}>
              Transaksi Berhasil!
            </h2>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
              {isSplit
                ? 'Pembayaran Campuran (QRIS + Tunai)'
                : method === 'CASH'
                ? 'Pembayaran Tunai'
                : 'Pembayaran QRIS'}
            </p>
          </div>

          {supplierAlerts && supplierAlerts.length > 0 && (
            <div
              role="status"
              style={{
                padding: '8px 10px',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'hsl(42 92% 94%)',
                border: '1px solid hsl(38 80% 68%)',
                color: 'hsl(32 88% 24%)',
                fontSize: '0.76rem',
                lineHeight: 1.4,
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                <AlertTriangle size={14} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span>Titipan Habis</span>
              </div>
              {supplierAlerts.map((al, idx) => (
                <div key={`${al.productId}-${al.supplierId}-${idx}`}>
                  {al.message}
                </div>
              ))}
            </div>
          )}

          {/* ── STRUK / RECEIPT ─────────────────── */}
          <div
            id={`${uid}-struk`}
            style={{
              background: '#fff',
              border: '1px dashed var(--color-border)',
              borderRadius: 'var(--radius-md)',
              padding: 'var(--space-4)',
              fontFamily: '"Courier New", monospace',
              fontSize: 'var(--text-xs)',
              color: '#000',
              lineHeight: 1.7,
            }}
          >
            {/* Header struk — dinamis dari Pengaturan Toko */}
            <div style={{ textAlign: 'center', marginBottom: 8 }}>
              <div style={{ fontWeight: 'bold', fontSize: 14 }}>{storeName}</div>
              {storeAddress && <div style={{ fontSize: 11, color: '#444' }}>{storeAddress}</div>}
              {storePhone   && <div style={{ fontSize: 11, color: '#444' }}>Telp: {storePhone}</div>}
              <div style={{ borderTop: '1px dashed #000', marginTop: 6, paddingTop: 4, fontSize: 11, color: '#555' }}>
                {now}
              </div>
            </div>

            {/* Info invoice */}
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
              <span>Invoice</span>
              <span style={{ fontWeight: 'bold' }}>{invoiceNumber}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
              <span>Kasir</span>
              <span>{kasirName}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              <span>Metode</span>
              <span style={{ fontWeight: 'bold' }}>{isSplit ? 'CAMPURAN (SPLIT)' : method}</span>
            </div>

            {/* Divider */}
            <div style={{ borderTop: '1px dashed #000', margin: '6px 0' }} />

            {/* Item list */}
            {items.map((item, i) => (
              <div key={i} style={{ marginBottom: 4 }}>
                <div style={{ fontWeight: 'bold', fontSize: 11 }}>{item.name}</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingLeft: 8 }}>
                  <span>{item.qty} x {rp(item.price)}</span>
                  <span>{rp(item.qty * item.price)}</span>
                </div>
              </div>
            ))}

            {/* Divider */}
            <div style={{ borderTop: '1px dashed #000', margin: '6px 0' }} />

            {/* Total */}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold', fontSize: 14 }}>
              <span>TOTAL</span>
              <span>{rp(total)}</span>
            </div>

            {/* Rincian Pembayaran */}
            {isSplit ? (
              <div style={{ marginTop: 4, paddingTop: 4, borderTop: '1px dotted #888' }}>
                {qrisDetail && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                    <span>• QRIS</span>
                    <span>{rp(qrisDetail.amount)}</span>
                  </div>
                )}
                {cashDetail && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                    <span>• Tunai Tagihan</span>
                    <span>{rp(cashDetail.amount)}</span>
                  </div>
                )}
                {cashDetail?.cashReceived != null && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                    <span>  Tunai Diterima</span>
                    <span>{rp(cashDetail.cashReceived)}</span>
                  </div>
                )}
                {change !== null && change >= 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 2, fontWeight: 'bold', color: '#166534' }}>
                    <span>Kembalian Tunai</span>
                    <span>{rp(change)}</span>
                  </div>
                )}
              </div>
            ) : method === 'CASH' ? (
              <>
                {change !== null && change >= 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 2 }}>
                    <span>Kembalian</span>
                    <span style={{ fontWeight: 'bold', color: '#166534' }}>{rp(change)}</span>
                  </div>
                )}
              </>
            ) : (
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 2 }}>
                <span>Status</span>
                <span style={{ fontWeight: 'bold', color: '#166534' }}>LUNAS (QRIS)</span>
              </div>
            )}

            {/* Footer */}
            <div style={{ borderTop: '1px dashed #000', marginTop: 10, paddingTop: 6, textAlign: 'center', fontSize: 11, color: '#555' }}>
              Terima kasih sudah berbelanja.
            </div>
          </div>

          {!isSplit && Boolean(transactionId) && (
            <div className="no-print" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {toggleSuccess && (
                <div
                  role="status"
                  style={{
                    padding: '6px 10px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--color-success-light)',
                    border: '1px solid var(--color-success)',
                    color: 'hsl(145 65% 24%)',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    textAlign: 'center',
                  }}
                >
                  {toggleSuccess}
                </div>
              )}
              {toggleError && (
                <div
                  role="alert"
                  style={{
                    padding: '6px 10px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--color-error-light)',
                    border: '1px solid var(--color-error)',
                    color: 'var(--color-error)',
                    fontSize: '0.75rem',
                    fontWeight: 600,
                    textAlign: 'center',
                  }}
                >
                  {toggleError}
                </div>
              )}
              <button
                type="button"
                onClick={() => void handleTogglePaymentMethod()}
                disabled={togglingMethod}
                className="btn btn-secondary"
                style={{
                  width: '100%',
                  minHeight: 44,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  fontSize: 'var(--text-xs)',
                  fontWeight: 700,
                }}
              >
                {togglingMethod ? (
                  <>
                    <Loader2 size={14} className="spin-icon" />
                    <span>Mengubah Metode...</span>
                  </>
                ) : (
                  <>
                    <ArrowLeftRight size={14} />
                    <span>{method === 'CASH' ? 'Salah Klik? Ubah ke QRIS' : 'Salah Klik? Ubah ke Tunai'}</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Action buttons */}
          <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
            <button
              onClick={handlePrint}
              className="btn btn-secondary"
              style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'var(--space-1)' }}
            >
              Cetak Struk
            </button>
            <button
              id={`${uid}-close`}
              onClick={onClose}
              className="btn btn-primary"
              style={{ flex: 1 }}
            >
              Transaksi Berikutnya
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Modal Pengaturan / Ganti PIN Kasir ─────────────────────────
function PinSecurityModal({
  hasPin,
  employeeName,
  employeeNim,
  onClose,
  onSuccess,
}: {
  hasPin: boolean;
  employeeName: string;
  employeeNim: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const modalUid = useId();
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);

    if (hasPin && !POS_PIN_DIGIT_REGEX.test(currentPin.trim())) {
      setErrorMsg('Masukkan PIN saat ini (6 sampai 8 angka).');
      return;
    }

    const cleanNew = newPin.trim();
    const cleanConfirm = confirmPin.trim();
    if (!POS_PIN_DIGIT_REGEX.test(cleanNew)) {
      setErrorMsg('PIN baru harus terdiri dari 6 sampai 8 angka.');
      return;
    }
    if (cleanNew !== cleanConfirm) {
      setErrorMsg('Konfirmasi PIN baru tidak cocok.');
      return;
    }
    if (hasPin && cleanNew === currentPin.trim()) {
      setErrorMsg('PIN baru tidak boleh sama dengan PIN saat ini.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/kasir/pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(hasPin ? { currentPin: currentPin.trim() } : {}),
          newPin: cleanNew,
          confirmPin: cleanConfirm,
        }),
      });
      const json = await res.json() as {
        success: boolean;
        data?: { message?: string; hasPin?: boolean };
        error?: string;
      };

      if (!res.ok || !json.success) {
        setErrorMsg(json.error ?? 'Gagal menyimpan PIN keamanan.');
        return;
      }

      setDoneMsg(
        json.data?.message ??
          (hasPin ? 'PIN keamanan berhasil diperbarui.' : 'PIN keamanan berhasil dibuat!'),
      );
      onSuccess();
    } catch {
      setErrorMsg('Koneksi gagal saat menyimpan PIN. Coba beberapa saat lagi.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${modalUid}-pin-title`}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'var(--space-4)',
        backgroundColor: 'rgba(0,0,0,0.6)',
        backdropFilter: 'blur(8px)',
        animation: 'fade-in 0.15s ease',
      }}
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="card"
        style={{ width: '100%', maxWidth: 420, margin: 0, boxShadow: 'var(--shadow-xl)', maxHeight: '90dvh', overflowY: 'auto' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="card-body" style={{ padding: 'var(--space-5)', display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 'var(--space-2)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
              <div
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 'var(--radius-md)',
                  background: 'hsl(217 91% 60% / 0.12)',
                  color: 'var(--color-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <KeyRound size={20} />
              </div>
              <div>
                <h2 id={`${modalUid}-pin-title`} style={{ fontSize: 'var(--text-base)', fontWeight: 'var(--weight-bold)', margin: 0 }}>
                  {hasPin ? 'Ganti PIN Keamanan Login' : 'Atur PIN Keamanan Login'}
                </h2>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', margin: '2px 0 0' }}>
                  {employeeName} &bull; NIM {employeeNim}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="Tutup modal PIN"
              style={{
                border: 'none',
                background: 'transparent',
                color: 'var(--color-text-muted)',
                cursor: 'pointer',
                minWidth: 44,
                minHeight: 44,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <X size={18} />
            </button>
          </div>

          {doneMsg ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
              <div
                role="status"
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 'var(--space-2)',
                  padding: 'var(--space-3)',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--color-success-light)',
                  border: '1px solid var(--color-success)',
                  color: 'hsl(142 64% 24%)',
                  fontSize: 'var(--text-sm)',
                }}
              >
                <CheckCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{doneMsg} Mulai login berikutnya Anda cukup memasukkan NIM &amp; PIN.</span>
              </div>
              <button type="button" className="btn btn-primary btn-full" onClick={onClose}>
                Selesai
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }} noValidate>
              {errorMsg && (
                <div
                  role="alert"
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 'var(--space-2)',
                    padding: 'var(--space-3)',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--color-error-light)',
                    border: '1px solid var(--color-error)',
                    color: 'var(--color-error)',
                    fontSize: 'var(--text-xs)',
                  }}
                >
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{errorMsg}</span>
                </div>
              )}

              {hasPin && (
                <div>
                  <label className="form-label" htmlFor={`${modalUid}-current-pin`} style={{ fontSize: 'var(--text-xs)' }}>
                    PIN Saat Ini <span className="required">*</span>
                  </label>
                  <div style={{ position: 'relative' }}>
                    <Lock size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)', pointerEvents: 'none' }} />
                    <input
                      id={`${modalUid}-current-pin`}
                      type={showCurrent ? 'text' : 'password'}
                      inputMode="numeric"
                      maxLength={8}
                      className="form-input"
                      placeholder="Masukkan PIN lama"
                      value={currentPin}
                      onChange={(e) => {
                        setCurrentPin(sanitizePosPinInput(e.target.value));
                        if (errorMsg) setErrorMsg(null);
                      }}
                      autoComplete="current-password"
                      disabled={submitting}
                      style={{ paddingLeft: 32, paddingRight: 48, fontFamily: 'var(--font-mono)' }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrent((prev) => !prev)}
                      aria-label={showCurrent ? 'Sembunyikan PIN saat ini' : 'Tampilkan PIN saat ini'}
                      style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', color: 'var(--color-text-muted)', cursor: 'pointer', minWidth: 44, minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                    >
                      {showCurrent ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="form-label" htmlFor={`${modalUid}-new-pin`} style={{ fontSize: 'var(--text-xs)' }}>
                  PIN Baru (6–8 Angka) <span className="required">*</span>
                </label>
                <div style={{ position: 'relative' }}>
                  <Lock size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)', pointerEvents: 'none' }} />
                  <input
                    id={`${modalUid}-new-pin`}
                    type={showNew ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={8}
                    className="form-input"
                    placeholder="Minimal 6 digit angka"
                    value={newPin}
                    onChange={(e) => {
                      setNewPin(sanitizePosPinInput(e.target.value));
                      if (errorMsg) setErrorMsg(null);
                    }}
                    autoComplete="new-password"
                    disabled={submitting}
                    style={{ paddingLeft: 32, paddingRight: 48, fontFamily: 'var(--font-mono)' }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew((prev) => !prev)}
                    aria-label={showNew ? 'Sembunyikan PIN baru' : 'Tampilkan PIN baru'}
                    style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', color: 'var(--color-text-muted)', cursor: 'pointer', minWidth: 44, minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    {showNew ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div>
                <label className="form-label" htmlFor={`${modalUid}-confirm-pin`} style={{ fontSize: 'var(--text-xs)' }}>
                  Ulangi PIN Baru <span className="required">*</span>
                </label>
                <div style={{ position: 'relative' }}>
                  <KeyRound size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)', pointerEvents: 'none' }} />
                  <input
                    id={`${modalUid}-confirm-pin`}
                    type={showNew ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={8}
                    className="form-input"
                    placeholder="Ketik ulang 6–8 digit PIN baru"
                    value={confirmPin}
                    onChange={(e) => {
                      setConfirmPin(sanitizePosPinInput(e.target.value));
                      if (errorMsg) setErrorMsg(null);
                    }}
                    autoComplete="new-password"
                    disabled={submitting}
                    style={{ paddingLeft: 32, fontFamily: 'var(--font-mono)' }}
                  />
                </div>
              </div>

              <p style={{ margin: 0, fontSize: 11, color: 'var(--color-text-muted)', lineHeight: 1.45 }}>
                {hasPin
                  ? 'Lupa PIN saat ini? Minta Dosen / Pengelola untuk reset PIN di menu Karyawan.'
                  : 'Gunakan 6–8 angka yang mudah diingat namun hindari NIM atau tanggal lahir.'}
              </p>

              <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
                <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting} style={{ flex: 1 }}>
                  Batal
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting} style={{ flex: 1 }}>
                  {submitting ? 'Menyimpan...' : hasPin ? 'Simpan PIN Baru' : 'Aktifkan PIN'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Halaman POS ───────────────────────────────────────────────
export default function PosPage() {
  const uid = useId();
  const router = useRouter();
  const searchRef = useRef<HTMLInputElement>(null);

  // State
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [forceShowBukaShift, setForceShowBukaShift] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [lowStockThreshold, setLowStockThreshold] = useState<number>(5);
  const [wibTimeInfo, setWibTimeInfo] = useState<{ hour: number; today: string } | null>(null);
  const [perishableRemainingCount, setPerishableRemainingCount] = useState<number>(0);
  const [dismissedCutOffDate, setDismissedCutOffDate] = useState<string | null>(null);
  const [completedCutOffDate, setCompletedCutOffDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const [cart, setCart] = useState<CartItem[]>([]);
  // Sumber kebenaran keranjang yang diperbarui SINKRON (anti closure basi saat scan beruntun)
  const cartRef = useRef<CartItem[]>([]);
  const applyCart = (fn: (prev: CartItem[]) => CartItem[]) => {
    const next = fn(cartRef.current);
    cartRef.current = next;
    setCart(next);
  };
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [showPayment, setShowPayment] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [processingTx, setProcessingTx] = useState(false);
  const [txError, setTxError] = useState<string | null>(null);
  const txInFlightRef = useRef(false);
  const checkoutIdemRef = useRef<{ signature: string; key: string } | null>(null);
  const productsRef = useRef<Product[]>([]);
  const catalogCacheRef = useRef<Product[]>([]);
  const scanningBarcodeRef = useRef<string | null>(null);
  const [showCart, setShowCart] = useState(false); // mobile cart toggle
  const [showKasirMenu, setShowKasirMenu] = useState(false); // Option A mobile drawer menu toggle
  const [tutupLoading, setTutupLoading] = useState(false);
  const [showTutupConfirm, setShowTutupConfirm] = useState(false);
  const [tutupKasSummary, setTutupKasSummary] = useState<{
    loading: boolean;
    totalCashOut: number;
    totalCashIn: number;
    movements: Array<{ id: string; movementType: string; category: string; amount: string; notes: string }>;
  } | null>(null);
  const [showKasGerak, setShowKasGerak] = useState(false);
  const [kasGerakInitialTab, setKasGerakInitialTab] = useState<'CASH_OUT' | 'CASH_IN'>('CASH_OUT');
  const [kasGerakInitCat, setKasGerakInitCat] = useState<string | undefined>(undefined);
  const reopenTutupAfterKasGerakRef = useRef(false);
  const openKasGerak = (
    tab: 'CASH_OUT' | 'CASH_IN' = 'CASH_OUT',
    initialCategory?: string,
    reopenTutup = false,
  ) => {
    setKasGerakInitialTab(tab);
    setKasGerakInitCat(initialCategory);
    reopenTutupAfterKasGerakRef.current = reopenTutup;
    setShowKasGerak(true);
  };
  const [showSisaMakanan, setShowSisaMakanan] = useState(false);
  const [showTitipanModal, setShowTitipanModal] = useState(false);
  const [showSetoranSupplierModal, setShowSetoranSupplierModal] = useState(false);
  const [titipanBannerDismissed, setTitipanBannerDismissed] = useState(false);
  const [titipanReminder, setTitipanReminder] = useState<{
    shouldRemind: boolean;
    minutesBeforeClose: number | null;
    sessionLabel: string;
    activeOpenCount: number;
    carryoverCount: number;
  } | null>(null);
  const [graceCountdown, setGraceCountdown] = useState<string>('');
  const [showRecountBox, setShowRecountBox] = useState(false);
  const [recountInput, setRecountInput] = useState('');
  const [recountLoading, setRecountLoading] = useState(false);
  const [recountError, setRecountError] = useState<string | null>(null);
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinBannerDismissed, setPinBannerDismissed] = useState(false);
  const [tutupActualCash, setTutupActualCash] = useState<string>('');
  const [tutupBreakdown, setTutupBreakdown]   = useState<DenominasiMap>({});
  const [tutupNotes, setTutupNotes]           = useState<string>('');
  const [tutupEarlyReason, setTutupEarlyReason] = useState<'NORMAL' | 'KULIAH' | 'IZIN_DOSEN'>('NORMAL');
  const [handoverCopied, setHandoverCopied]   = useState(false);
  const [tutupMode, setTutupMode]             = useState<'QUICK' | 'CALCULATOR'>('QUICK');
  const [tutupResult, setTutupResult] = useState<{
    shiftId?: string;
    txCount: number;
    clockIn?: string;
    clockOut?: string;
    autoChecklist?: {
      status: string;
      shortageAmount: number;
      graceUntil: string | null;
      recountRemaining: number;
      unsettledConsignmentsToday: number;
      carryoverConsignments: number;
      typoSuspected: boolean;
      toleranceRp: number;
    };
    handoverSummary?: {
      kasirName: string;
      modalAwal: number;
      cashMasuk: number;
      qrisMasuk: number;
      totalPenjualan: number;
      potonganSupplier: Array<{ category: string; notes: string; amount: number }>;
      kasMasukLain?: Array<{ category: string; notes: string; amount: number }>;
      totalCashOut: number;
      totalCashIn: number;
      sisaCashKotakUang: number | null;
      earlyCloseReason: 'NORMAL' | 'KULIAH' | 'IZIN_DOSEN';
    };
  } | null>(null);
  const [lastTx, setLastTx] = useState<{
    transactionId: string;
    invoiceNumber: string;
    total: number;
    change: number | null;
    method: PaymentMethod;
    items: { name: string; qty: number; price: number }[];
    kasirName: string;
    storeName: string;
    storeAddress: string;
    storePhone: string;
    payments?: SplitPaymentDetail[];
    supplierAlerts?: SupplierTransitionAlert[];
  } | null>(null);
  const [supplierTransitionBanner, setSupplierTransitionBanner] = useState<SupplierTransitionAlert[]>([]);
  const [shiftDuration, setShiftDuration] = useState('');
  const [showPosScanner, setShowPosScanner] = useState(false);
  const [scanToast, setScanToast] = useState<string | null>(null);
  const [unknownBarcodePrompt, setUnknownBarcodePrompt] = useState<string | null>(null);
  const posCamRef = useRef<HTMLVideoElement>(null);
  const posScanInterval = useRef<ReturnType<typeof setInterval> | null>(null);
  const tutupResultRef = useRef(tutupResult);
  const handoverCopiedRef = useRef(handoverCopied);
  useEffect(() => {
    tutupResultRef.current = tutupResult;
    handoverCopiedRef.current = handoverCopied;
  }, [tutupResult, handoverCopied]);


  const applySessionResult = useCallback(
    (result: Awaited<ReturnType<typeof requestSessionData>>): SessionInfo | null => {
      if (result.status === 'unauthorized') {
        router.push('/kasir/login');
        return null;
      }
      if (result.status === 'http_error') {
        // HTTP 500 / 503 / Blip jaringan server: Jangan tendang kasir yang sedang aktif!
        console.warn('[POS] Gagal menyinkronkan sesi (Server/Network blip):', result.httpStatus);
        return null;
      }
      if (result.status === 'ok') {
        try {
          const flaggedEmpId = window.localStorage.getItem(AUTO_LOGOUT_STORAGE_KEY);
          if (flaggedEmpId) {
            if (result.data.shift !== null || flaggedEmpId !== result.data.employee.id) {
              window.localStorage.removeItem(AUTO_LOGOUT_STORAGE_KEY);
            } else if (tutupResultRef.current === null || handoverCopiedRef.current) {
              window.localStorage.removeItem(AUTO_LOGOUT_STORAGE_KEY);
              void fetch('/api/auth/logout', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ role: 'employee' }),
              }).finally(() => {
                router.replace('/kasir/login');
              });
              return null;
            }
          }
        } catch {
          // Abaikan error localStorage di private mode
        }
        setSession(result.data);
        return result.data;
      }
      return null;
    },
    [router],
  );

  // Fetch session info dengan anti-cache & timestamp unik (dipakai event/focus/refresh)
  const fetchSession = useCallback(async () => {
    try {
      const result = await requestSessionData();
      return applySessionResult(result);
    } catch (err) {
      // Offline / Wi-Fi terputus di tengah jalan:
      // JANGAN redirect ke login! Tetap di halaman POS agar transaksi & keranjang belanja tidak hilang!
      console.warn('[POS] Koneksi jaringan terputus saat memeriksa sesi:', err);
      return null;
    } finally {
      setSessionLoading(false);
    }
  }, [applySessionResult]);

  useEffect(() => {
    const controller = new AbortController();

    requestSessionData(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          applySessionResult(result);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        console.warn('[POS] Koneksi jaringan terputus saat memeriksa sesi:', err);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setSessionLoading(false);
        }
      });

    return () => controller.abort();
  }, [applySessionResult]);

  const refreshPerishableCount = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch('/api/kasir/makanan-sisa', {
        cache: 'no-store',
        signal,
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        success?: boolean;
        data?: { items?: { stockQty: number }[] };
      };
      if (json.success && Array.isArray(json.data?.items)) {
        const remaining = json.data.items.filter((item) => item.stockQty > 0).length;
        setPerishableRemainingCount(remaining);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
  }, []);

  const handleDismissCutOffBanner = useCallback(() => {
    const today = wibTimeInfo?.today ?? getTodayWib();
    setDismissedCutOffDate(today);
    try {
      window.sessionStorage.setItem('pos_sisa_makanan_dismissed_date', today);
    } catch {
      // Abaikan error sessionStorage di browser private mode
    }
  }, [wibTimeInfo?.today]);

  function handleDismissPinBanner() {
    setPinBannerDismissed(true);
    try {
      window.sessionStorage.setItem('pos_pin_nudge_dismissed', '1');
    } catch {
      // Abaikan error sessionStorage di browser private mode
    }
  }

  // Sinkronkan jam WIB (deteksi cut-off >= 15:00) & status dismiss harian di browser
  useEffect(() => {
    const syncClockAndCutOffStorage = () => {
      const today = getTodayWib();
      const hour = getHourWib();
      setWibTimeInfo({ hour, today });
      try {
        if (window.sessionStorage.getItem('pos_sisa_makanan_dismissed_date') === today) {
          setDismissedCutOffDate(today);
        }
        if (window.sessionStorage.getItem('pos_sisa_makanan_completed_date') === today) {
          setCompletedCutOffDate(today);
        }
        if (window.sessionStorage.getItem('pos_pin_nudge_dismissed') === '1') {
          setPinBannerDismissed(true);
        }
      } catch {
        // Abaikan error sessionStorage di browser private mode
      }
    };
    const bootTimer = setTimeout(syncClockAndCutOffStorage, 0);
    const intervalId = setInterval(syncClockAndCutOffStorage, 60000);
    return () => {
      clearTimeout(bootTimer);
      clearInterval(intervalId);
    };
  }, []);

  // Re-check shift saat window kembali fokus (mencegah desinkronisasi saat pergantian shift)
  useEffect(() => {
    const onFocus = () => {
      fetchSession();
      if (session?.shift?.id) {
        void refreshPerishableCount();
      }
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [fetchSession, refreshPerishableCount, session?.shift?.id]);

  // Cek sisa item makanan harian/perishable saat shift aktif
  useEffect(() => {
    if (!session?.shift?.id) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void refreshPerishableCount(controller.signal);
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [session?.shift?.id, refreshPerishableCount]);

  const shiftClockIn = session?.shift?.clockIn;

  // Update shift duration setiap menit
  useEffect(() => {
    if (!shiftClockIn) return;
    const update = () => setShiftDuration(formatShiftDuration(shiftClockIn));
    const initId = setTimeout(update, 0);
    const id = setInterval(update, 60000);
    return () => {
      clearTimeout(initId);
      clearInterval(id);
    };
  }, [shiftClockIn]);

  // Keyboard shortcut Ctrl+K → focus search
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);

  // Fetch produk
  const fetchProducts = useCallback(async (q = '', catId = '') => {
    try {
      const isQuickFood = catId === 'QUICK_NON_BARCODE';
      const actualCatId = isQuickFood ? '' : catId;
      const params = new URLSearchParams({
        q,
        ...(actualCatId && { categoryId: actualCatId }),
        ...(isQuickFood && { nonBarcode: '1' }),
      });
      const res = await fetch(`/api/kasir/produk?${params}`);
      if (res.status === 401) { router.push('/kasir/login'); return; }
      if (!res.ok) {
        console.warn('[POS] Produk offline / gagal disinkronkan:', res.status);
        return;
      }
      const json = await res.json();
      if (json.success) {
        const nextProducts: Product[] = json.data?.products ?? [];
        productsRef.current = nextProducts;
        if (!q && !catId) {
          catalogCacheRef.current = nextProducts;
        }
        setProducts(nextProducts);
        setCategories(json.data?.categories ?? []);
        if (
          typeof json.data?.lowStockThreshold === 'number' &&
          Number.isFinite(json.data.lowStockThreshold)
        ) {
          setLowStockThreshold(json.data.lowStockThreshold);
        }
      }
    } catch (err) {
      console.warn('[POS] Gagal mengambil produk saat offline:', err);
    } finally {
      setLoading(false);
    }
  }, [router]);

  const isFirstMountRef = useRef(true);

  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      fetchProducts(search, activeCategory);
      return;
    }
    const t = setTimeout(() => fetchProducts(search, activeCategory), 300);
    return () => clearTimeout(t);
  }, [search, activeCategory, fetchProducts]);

  const displayedProducts = products.filter((p) => {
    if (activeCategory === 'QUICK_NON_BARCODE') {
      const b = p.barcode?.trim() ?? '';
      const hasNoBarcode = !b || b === p.name;
      const isPerishable = Boolean(p.isPerishable);
      const isMakanan = (p.categoryName ?? '').toLowerCase() === 'makanan';
      return hasNoBarcode || isPerishable || isMakanan;
    }
    return true;
  });


  // ── Barcode POS scanner (DB-first -> notif) ─────────────
  async function startPosScanner() {
    setShowPosScanner(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (!posCamRef.current) return;
      posCamRef.current.srcObject = stream;
      await posCamRef.current.play();
      const detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'upc_a', 'upc_e'] });
      posScanInterval.current = setInterval(async () => {
        if (!posCamRef.current || posCamRef.current.readyState < 2) return;
        const codes = await detector.detect(posCamRef.current).catch(() => []);
        if (codes.length > 0 && codes[0]) {
          stopPosScanner();
          await handleBarcodeScanned(codes[0].rawValue);
        }
      }, 400);
    } catch {
      setScanToast('Kamera tidak dapat diakses.');
      setShowPosScanner(false);
      setTimeout(() => setScanToast(null), 3000);
    }
  }

  function stopPosScanner() {
    if (posScanInterval.current) clearInterval(posScanInterval.current);
    if (posCamRef.current?.srcObject) {
      (posCamRef.current.srcObject as MediaStream).getTracks().forEach(t => t.stop());
      posCamRef.current.srcObject = null;
    }
    setShowPosScanner(false);
  }

  // Beep sound supermarket untuk feedback audio saat barcode berhasil discan
  function playScanBeep() {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1800, ctx.currentTime);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.08);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    } catch {
      // AudioContext blocked / unsupported
    }
  }

  // Ref guard debounce mencegah double scan dalam interval singkat (< 400ms)
  const lastScanRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });

  async function handleBarcodeScanned(barcode: string) {
    const cleanCode = barcode.trim();
    if (!cleanCode) return;

    // Cegah scan berulang saat barcode yang sama sedang menunggu respons jaringan
    if (scanningBarcodeRef.current === cleanCode) {
      return;
    }

    const now = getEpochMs();
    if (lastScanRef.current.code === cleanCode && now - lastScanRef.current.time < 400) {
      return; // abaikan duplicate event
    }
    lastScanRef.current = { code: cleanCode, time: now };

    // 0. Lookup katalog lokal instan (0 ms, anti-lag & tahan internet lambat) untuk barcode reguler
    if (!cleanCode.toUpperCase().startsWith('DISC-')) {
      const localMatch =
        productsRef.current.find((p) => (p.barcode ?? '').trim() === cleanCode) ??
        catalogCacheRef.current.find((p) => (p.barcode ?? '').trim() === cleanCode);
      if (localMatch) {
        if (addToCart(localMatch)) {
          playScanBeep();
          setScanToast(`Ditambahkan: ${localMatch.name}`);
          setTimeout(() => setScanToast(null), 2000);
        }
        return;
      }
    }

    // 1. Cari di DB lokal via API (untuk barcode diskon darurat DISC- atau produk di luar halaman lokal)
    scanningBarcodeRef.current = cleanCode;
    setScanToast(`Mencari barcode ${cleanCode}...`);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`/api/kasir/produk/barcode?code=${encodeURIComponent(cleanCode)}`, {
        signal: controller.signal,
      });
      const json = await res.json() as {
        success: boolean;
        data?: { found: boolean; isDiscounted?: boolean; product?: Product };
        error?: string;
      };
      if (json.success && json.data?.found && json.data.product) {
        // addToCart sudah menampilkan pesan sendiri jika stok habis / melebihi stok
        if (addToCart(json.data.product)) {
          playScanBeep();
          const toastPrefix = json.data.isDiscounted ? 'Diskon Obral: ' : 'Ditambahkan: ';
          setScanToast(`${toastPrefix}${json.data.product.name}`);
          setTimeout(() => setScanToast(null), 2500);
        }
        return;
      }
      if (!json.success && json.error) {
        setScanToast(`${json.error}`);
        setTimeout(() => setScanToast(null), 3500);
        return;
      }
      // 2. Tidak ada di DB
      setScanToast(`Barcode ${cleanCode} belum terdaftar di sistem.`);
      setUnknownBarcodePrompt(cleanCode);
      setTimeout(() => setScanToast(null), 3000);
    } catch {
      setScanToast('Koneksi lambat saat mencari barcode. Coba scan ulang atau pilih produk manual.');
      setTimeout(() => setScanToast(null), 3500);
    } finally {
      window.clearTimeout(timer);
      if (scanningBarcodeRef.current === cleanCode) {
        scanningBarcodeRef.current = null;
      }
    }
  }

  const handleBarcodeScannedRef = useRef(handleBarcodeScanned);
  useEffect(() => {
    handleBarcodeScannedRef.current = handleBarcodeScanned;
  });

  // ── Hardware USB Barcode Scanner Listener (HID Keyboard Mode) ─────────
  // Clabel T27H mengirim digit sangat cepat lalu diakhiri Enter.
  // Kasir bisa langsung scan produk kapan saja tanpa harus klik kolom cari.
  useEffect(() => {
    let buffer = '';
    let lastTime = 0;

    const handleHardwareScan = (e: KeyboardEvent) => {
      // Guard jika event atau key tidak valid (virtual key / autofill / IME)
      if (!e || typeof e.key !== 'string') return;

      // Abaikan jika modal sedang terbuka
      if (showPayment || showSuccess || showTutupConfirm || showPosScanner) return;

      // Jika user sedang mengetik di input lain selain search bar, jangan intercept
      const target = e.target as HTMLElement | null;
      const isOtherInput = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') && target !== searchRef.current;
      if (isOtherInput) return;

      const now = Date.now();
      const interval = now - lastTime;
      lastTime = now;

      // Hardware barcode scanner mengirim keystroke < 60ms antar-karakter
      if (interval > 60) {
        buffer = '';
      }

      if (e.key === 'Enter') {
        const trimmed = buffer.trim();
        if (trimmed.length >= 3) {
          e.preventDefault();
          buffer = '';
          handleBarcodeScannedRef.current(trimmed);
          setSearch('');
          if (searchRef.current) searchRef.current.blur();
        }
        return;
      }

      if (e.key.length === 1) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', handleHardwareScan);
    return () => window.removeEventListener('keydown', handleHardwareScan);
  }, [showPayment, showSuccess, showTutupConfirm, showPosScanner]);

  // Cart ops
  const showCartToast = (msg: string) => {
    setScanToast(msg);
    setTimeout(() => setScanToast(null), 3500);
  };

  // Helper cart key: jika item memiliki discountPolicyId, gunakan key gabungan agar tidak bentrok dengan item reguler
  const getCartKey = (item: { id: string; discountPolicyId?: string | null }) =>
    item.discountPolicyId ? `${item.id}__disc__${item.discountPolicyId}` : item.id;

  /** @returns true jika item berhasil ditambahkan ke keranjang */
  const addToCart = (product: Product): boolean => {
    const step = getProductBundleStep(product.sellingPrice);
    if (product.stockQty < step) {
      showCartToast(
        step > 1
          ? `"${product.name}" stok tersisa ${product.stockQty} ${product.unit} (minimal paket ${step} ${product.unit}).`
          : `"${product.name}" stok habis di sistem. Cek fisik barang / hubungi admin.`,
      );
      return false;
    }
    const targetKey = getCartKey(product);
    const existing = cartRef.current.find((i) => (i.cartKey || getCartKey(i)) === targetKey);
    if (existing && existing.qty + step > product.stockQty) {
      showCartToast(`Stok "${product.name}" di sistem hanya ${product.stockQty} ${product.unit}. Tidak bisa ditambah lagi.`);
      return false;
    }
    applyCart((prev) => {
      const found = prev.find((i) => (i.cartKey || getCartKey(i)) === targetKey);
      if (found) {
        return prev.map((i) =>
          (i.cartKey || getCartKey(i)) === targetKey ? { ...i, qty: i.qty + step } : i,
        );
      }
      return [...prev, { ...product, cartKey: targetKey, qty: step }];
    });
    return true;
  };

  const updateQty = (keyOrId: string, delta: number) => {
    applyCart((prev) =>
      prev
        .map((i) => {
          const k = i.cartKey || getCartKey(i);
          if (k === keyOrId || i.id === keyOrId) {
            const step = getProductBundleStep(i.sellingPrice);
            const signedDelta = delta > 0 ? step : -step;
            const maxValid = Math.floor(i.stockQty / step) * step;
            return { ...i, qty: Math.max(0, Math.min(i.qty + signedDelta, maxValid)) };
          }
          return i;
        })
        .filter((i) => i.qty > 0),
    );
  };

  const handleDirectQtyChange = (keyOrId: string, val: string, stockQty: number, name: string) => {
    if (val === '') {
      // Biarkan 0 sementara saat kasir sedang mengetik/menghapus
      applyCart((prev) =>
        prev.map((i) => {
          const k = i.cartKey || getCartKey(i);
          return (k === keyOrId || i.id === keyOrId) ? { ...i, qty: 0 } : i;
        }),
      );
      return;
    }
    let num = parseInt(val, 10);
    if (isNaN(num)) return;
    // Guard E1: Scanner anti-overflow (maks. 999)
    if (num > 999) {
      showCartToast('Kuantitas melebihi batas wajar (maks. 999)');
      num = Math.min(999, stockQty);
    }
    if (num > stockQty) {
      showCartToast(`Stok "${name}" hanya tersisa ${stockQty}`);
      num = stockQty;
    }
    if (num < 1) num = 1;
    applyCart((prev) =>
      prev.map((i) => {
        const k = i.cartKey || getCartKey(i);
        return (k === keyOrId || i.id === keyOrId) ? { ...i, qty: num } : i;
      }),
    );
  };

  const handleDirectQtyBlur = (keyOrId: string, currentQty: number) => {
    applyCart((prev) =>
      prev.map((i) => {
        const k = i.cartKey || getCartKey(i);
        if (k !== keyOrId && i.id !== keyOrId) return i;
        const step = getProductBundleStep(i.sellingPrice);
        const snapped = snapToBundleQty(currentQty <= 0 ? step : currentQty, step, i.stockQty);
        if (step > 1 && currentQty > 0 && snapped !== currentQty) {
          showCartToast(
            `"${i.name}" dijual per paket kelipatan ${step} ${i.unit} (${rp(parseFloat(i.sellingPrice) * step)} / ${step} ${i.unit}).`,
          );
        }
        return { ...i, qty: Math.max(step, snapped) };
      }),
    );
  };

  const clearCart = () => {
    checkoutIdemRef.current = null;
    setTxError(null);
    applyCart(() => []);
  };
  const total = cart.reduce((sum, i) => sum + parseFloat(i.sellingPrice) * (i.qty || 0), 0);
  const totalItems = cart.reduce((sum, i) => sum + (i.qty || 0), 0);
  const hasInvalidQty = cart.some((i) => !i.qty || i.qty <= 0);

  // Submit transaksi (anti-dobel dengan Idempotency-Key stabil + lock sinkron + auto-retry aman)
  async function handleConfirmPayment(cashReceived?: number, payments?: SplitPaymentDetail[]) {
    if (txInFlightRef.current) return;
    const currentCart = cartRef.current;
    if (currentCart.length === 0) return;

    txInFlightRef.current = true;
    setProcessingTx(true);
    setTxError(null);

    const requestBody = {
      items: currentCart.map((i) => ({
        productId: i.id,
        qty: i.qty,
        discountPolicyId: i.discountPolicyId || undefined,
        discountBarcode: i.discountBarcode || undefined,
      })),
      paymentMethod:
        payments && payments.length > 1
          ? undefined
          : paymentMethod === 'SPLIT'
            ? 'CASH'
            : paymentMethod,
      cashReceived,
      payments,
    };

    const payloadSignature = JSON.stringify(requestBody);
    if (!checkoutIdemRef.current || checkoutIdemRef.current.signature !== payloadSignature) {
      checkoutIdemRef.current = {
        signature: payloadSignature,
        key: createCheckoutIdempotencyKey(),
      };
    }
    const idempotencyKey = checkoutIdemRef.current.key;

    const sendOnce = async () => {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
      try {
        return await fetch('/api/kasir/transaksi', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': idempotencyKey,
          },
          body: payloadSignature,
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timeoutId);
      }
    };

    try {
      let res: Response | null = null;
      let lastNetworkError: unknown = null;

      // Maksimal 2 percobaan dengan Idempotency-Key IDENTIK:
      // Jika percobaan pertama sempat COMMIT sebelum koneksi putus, percobaan ke-2 mendapat replay 200 OK (anti-dobel).
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const candidate = await sendOnce();
          if (candidate.status >= 502 && candidate.status <= 504 && attempt === 1) {
            await new Promise((r) => window.setTimeout(r, 1200));
            continue;
          }
          res = candidate;
          break;
        } catch (err) {
          lastNetworkError = err;
          if (attempt === 1) {
            await new Promise((r) => window.setTimeout(r, 1200));
            continue;
          }
        }
      }

      if (!res) {
        console.warn('[POS] Gangguan jaringan saat checkout (idempotency-key dipertahankan):', lastNetworkError);
        setTxError(
          'Koneksi internet terganggu saat mengirim transaksi. Tekan Konfirmasi lagi untuk mengecek/melanjutkan dengan kunci anti-dobel (transaksi tidak akan tercatat 2 kali).',
        );
        return;
      }

      const json = await res.json();
      if (!res.ok) {
        if (res.status === 401) {
          checkoutIdemRef.current = null;
          router.push('/kasir/login');
          return;
        }
        if (res.status === 409) {
          checkoutIdemRef.current = null;
        }
        if (res.status === 403 && (json.error?.toLowerCase().includes('shift') || json.error?.toLowerCase().includes('laci'))) {
          checkoutIdemRef.current = null;
          setShowPayment(false);
          setForceShowBukaShift(true);
          setScanToast('Shift belum aktif. Silakan buka shift terlebih dahulu.');
          setTimeout(() => setScanToast(null), 4000);
          await fetchSession();
          return;
        }
        const msg = typeof json.error === 'string'
          ? json.error
          : 'Transaksi gagal. Silakan coba lagi.';
        setTxError(msg);
        return;
      }

      checkoutIdemRef.current = null;
      setTxError(null);
      const resolvedMethod: PaymentMethod =
        payments && payments.length > 1
          ? 'SPLIT'
          : (payments?.[0]?.paymentMethod ?? paymentMethod);
      setPaymentMethod(resolvedMethod);
      const txSupplierAlerts: SupplierTransitionAlert[] = Array.isArray(json.data.supplierAlerts)
        ? json.data.supplierAlerts
        : [];
      if (txSupplierAlerts.length > 0) {
        setSupplierTransitionBanner(txSupplierAlerts);
      }
      setLastTx({
        transactionId: json.data.transactionId,
        invoiceNumber: json.data.invoiceNumber,
        total: json.data.grossAmount,
        change: json.data.changeAmount,
        method: resolvedMethod,
        payments: json.data.payments ?? payments,
        supplierAlerts: txSupplierAlerts,
        items: currentCart.map((i) => ({ name: i.name, qty: i.qty, price: parseFloat(i.sellingPrice) })),
        kasirName:    session?.employee?.fullName ?? 'Kasir',
        storeName:    session?.store?.name    ?? 'WIRAMART UNPERBA',
        storeAddress: session?.store?.address ?? '',
        storePhone:   session?.store?.phone   ?? '',
      });
      setShowPayment(false);
      setShowSuccess(true);
      setShowCart(false);
      clearCart();
      fetchProducts(search, activeCategory);
      void refreshPerishableCount();
    } catch {
      setTxError(
        'Koneksi internet terganggu saat memproses respons transaksi. Tekan Konfirmasi lagi dengan kunci anti-dobel (transaksi tidak akan tercatat 2 kali).',
      );
    } finally {
      txInFlightRef.current = false;
      setProcessingTx(false);
    }
  }

  async function handleLogout() {
    try {
      window.localStorage.removeItem(AUTO_LOGOUT_STORAGE_KEY);
    } catch {
      // Abaikan error localStorage di private mode
    }
    // role: 'employee' agar hanya cookie sk_kasir yang dihapus
    // — tidak mengganggu sesi admin yang aktif di tab lain
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'employee' }),
    });
    router.push('/kasir/login');
    router.refresh();
  }

  const fetchTitipanReminder = useCallback(async () => {
    try {
      const res = await fetch('/api/kasir/titipan?catalog=0', { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      if (json.success && json.data?.reminder) {
        setTitipanReminder(json.data.reminder);
      }
    } catch {
      // silent polling guard
    }
  }, []);

  useEffect(() => {
    if (!session?.shift) return;
    const kickoff = setTimeout(() => {
      void fetchTitipanReminder();
    }, 0);
    const timer = setInterval(() => {
      void fetchTitipanReminder();
    }, 90_000);
    return () => {
      clearTimeout(kickoff);
      clearInterval(timer);
    };
  }, [session?.shift, fetchTitipanReminder]);

  // Countdown real-time untuk Jeda 5 Menit setelah Tutup Shift
  useEffect(() => {
    const graceUntil = tutupResult?.autoChecklist?.graceUntil;
    const status = tutupResult?.autoChecklist?.status;
    if (status !== 'PENDING_GRACE' || !graceUntil) {
      return;
    }

    const tick = () => {
      const diffMs = new Date(graceUntil).getTime() - Date.now();
      if (diffMs <= 0) {
        setGraceCountdown('00:00');
        setTutupResult((prev) =>
          prev?.autoChecklist
            ? { ...prev, autoChecklist: { ...prev.autoChecklist, status: 'AUDIT_WARNING', graceUntil: null } }
            : prev,
        );
        return;
      }
      const totalSec = Math.ceil(diffMs / 1000);
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      setGraceCountdown(`${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`);
    };

    const kickoff = setTimeout(tick, 0);
    const interval = setInterval(tick, 1000);
    return () => {
      clearTimeout(kickoff);
      clearInterval(interval);
    };
  }, [tutupResult?.autoChecklist?.graceUntil, tutupResult?.autoChecklist?.status]);

  // Muat ringkasan Kas Keluar / Masuk setiap kali modal Tutup Shift dibuka
  useEffect(() => {
    if (!showTutupConfirm || showKasGerak) return;
    let active = true;
    fetch('/api/kasir/shift/kas-gerak', { cache: 'no-store' })
      .then((res) => res.json())
      .then((json) => {
        if (!active) return;
        if (json?.success && json.data) {
          setTutupKasSummary({
            loading: false,
            totalCashOut: Number(json.data.totalCashOut ?? 0),
            totalCashIn: Number(json.data.totalCashIn ?? 0),
            movements: Array.isArray(json.data.movements) ? json.data.movements : [],
          });
        } else {
          setTutupKasSummary({ loading: false, totalCashOut: 0, totalCashIn: 0, movements: [] });
        }
      })
      .catch(() => {
        if (active) setTutupKasSummary({ loading: false, totalCashOut: 0, totalCashIn: 0, movements: [] });
      });
    return () => {
      active = false;
    };
  }, [showTutupConfirm, showKasGerak]);

  function applyGraceUpdateToTutupResult(graceUpdate?: GraceRecalcResult | null) {
    if (!graceUpdate) return;
    if (graceUpdate.status !== 'PENDING_GRACE' && session?.employee?.id) {
      try {
        window.localStorage.setItem(AUTO_LOGOUT_STORAGE_KEY, session.employee.id);
      } catch {
        // Abaikan error localStorage
      }
    }
    setTutupResult((prev) => {
      if (!prev?.autoChecklist) return prev;
      return {
        ...prev,
        autoChecklist: {
          ...prev.autoChecklist,
          status: graceUpdate.status,
          shortageAmount: graceUpdate.shortageAmount,
          graceUntil: graceUpdate.graceUntil,
        },
        handoverSummary:
          prev.handoverSummary && graceUpdate.actualCash !== null
            ? { ...prev.handoverSummary, sisaCashKotakUang: graceUpdate.actualCash }
            : prev.handoverSummary,
      };
    });
  }

  async function handleGraceRecountSubmit() {
    if (recountLoading) return;
    const val = parseFloat(recountInput.replace(/\D/g, ''));
    if (isNaN(val) || val < 0) {
      setRecountError('Masukkan nominal uang fisik yang valid.');
      return;
    }
    setRecountLoading(true);
    setRecountError(null);
    try {
      const res = await fetch('/api/kasir/shift/koreksi-fisik', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          shiftId: tutupResult?.shiftId,
          actualCash: val,
          reason: 'Hitung ulang uang fisik dalam jeda 5 menit',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setRecountError(json.error ?? 'Gagal memperbarui nominal fisik.');
        return;
      }
      applyGraceUpdateToTutupResult(json.data?.recalc ?? null);
      setTutupResult((prev) =>
        prev?.autoChecklist
          ? { ...prev, autoChecklist: { ...prev.autoChecklist, recountRemaining: 0 } }
          : prev,
      );
      setShowRecountBox(false);
      setRecountInput('');
    } catch {
      setRecountError('Gangguan koneksi.');
    } finally {
      setRecountLoading(false);
    }
  }

  async function handleTutupShift() {
    const cleanedCash = tutupActualCash.replace(/\D/g, '');
    if (!cleanedCash) {
      alert('Nominal uang fisik di laci wajib diisi sebelum menutup shift (Blind Count).');
      return;
    }
    const nominalFisik = parseInt(cleanedCash, 10);
    if (!Number.isFinite(nominalFisik) || nominalFisik < 0) {
      alert('Nominal uang fisik tidak valid.');
      return;
    }
    setTutupLoading(true);
    try {
      const res = await fetch('/api/kasir/shift/tutup', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          actualCash: nominalFisik,
          breakdown: Object.keys(tutupBreakdown).length > 0 ? tutupBreakdown : undefined,
          notes: tutupNotes.trim() ? tutupNotes.trim() : undefined,
          earlyCloseReason: tutupEarlyReason,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        alert(json.error ?? 'Gagal menutup shift.');
        return;
      }
      setTutupResult(json.data ?? null);
      // Auto-logout guard: jika shift tutup bersih (bukan PENDING_GRACE), tandai agar reload/keluar
      // langsung mengeluarkan sesi sk_kasir dan mencegah akun shift pagi terbawa ke shift siang.
      if (json.data?.autoChecklist?.status !== 'PENDING_GRACE' && session?.employee?.id) {
        try {
          window.localStorage.setItem(AUTO_LOGOUT_STORAGE_KEY, session.employee.id);
        } catch {
          // Abaikan error localStorage
        }
      }
      setHandoverCopied(false);
      setShowRecountBox(false);
      setRecountError(null);
      setShowTutupConfirm(false);
      setTutupActualCash('');
      setTutupBreakdown({});
      setTutupNotes('');
      setTutupEarlyReason('NORMAL');
      setSession((prev) => prev ? { ...prev, shift: null } : prev);
    } catch {
      alert('Kesalahan jaringan. Coba lagi.');
    } finally {
      setTutupLoading(false);
    }
  }

  const kasirName = session?.employee?.fullName ?? '...';
  const isAfterCutOff15Wib = wibTimeInfo !== null && wibTimeInfo.hour >= 15;
  const isBannerDismissedToday =
    wibTimeInfo !== null && dismissedCutOffDate === wibTimeInfo.today;
  const isCutOffCompletedToday =
    wibTimeInfo !== null && completedCutOffDate === wibTimeInfo.today;
  const shouldRemindSisaMakananBanner =
    Boolean(session?.shift) &&
    isAfterCutOff15Wib &&
    perishableRemainingCount > 0 &&
    !isBannerDismissedToday &&
    !isCutOffCompletedToday;
  const shouldRemindTutupShift =
    isAfterCutOff15Wib &&
    perishableRemainingCount > 0 &&
    !isCutOffCompletedToday;
  // True jika belum ada shift aktif ATAU modal awal belum diisi (kecuali saat modal ringkasan Tutup Shift masih tampil) → tampilkan overlay Buka Shift
  const shiftPerluModal =
    session !== null &&
    tutupResult === null &&
    (session.shift === null || session.shift.modalAwal === null);
  const isShiftModalOpen = forceShowBukaShift || shiftPerluModal;
  const canCloseShiftModal = forceShowBukaShift && session?.shift !== null && session?.shift?.modalAwal !== null;

  // Handler: setelah kasir berhasil input modal awal, update local session state
  async function handleBukaShiftSuccess(modalAwal: number, shiftId?: string) {
    setForceShowBukaShift(false);
    try {
      const res = await fetch(`/api/kasir/sesi?_t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          'Pragma': 'no-cache',
        },
      });
      const json = await res.json();
      if (json.success && json.data) {
        setSession(json.data);
        return;
      }
    } catch {
      // Fallback update lokal jika fetch gagal
    }
    setSession((prev) => prev
      ? {
          ...prev,
          shift: {
            id: shiftId ?? prev.shift?.id ?? '',
            clockIn: prev.shift?.clockIn ?? new Date().toISOString(),
            modalAwal: modalAwal.toString(),
          },
        }
      : prev,
    );
  }

  // Blocking loading screen saat pertama kali memuat sesi (mencegah interaksi prematur)
  if (sessionLoading) {
    return (
      <div style={{ minHeight: '100svh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: 'var(--color-bg-subtle, #f8fafc)' }}>
        <Loader2 size={36} className="spin-icon" style={{ color: 'var(--color-primary, #15803d)' }} />
        <p style={{ marginTop: 16, fontWeight: 600, color: 'var(--color-text-muted, #64748b)', fontSize: '0.9rem' }}>
          Menghubungkan Sesi &amp; Laci Kasir...
        </p>
      </div>
    );
  }

  return (
    <div className="layout-pos">

      {/* ── Buka Shift Overlay — blocking jika modal awal belum diisi ── */}
      {isShiftModalOpen && (
        <BukaShiftOverlay
          kasirName={kasirName}
          suggestedSessionType={session?.suggestedSessionType}
          otherActiveShifts={session?.otherActiveShifts ?? []}
          lastClosedShift={session?.lastClosedShift ?? null}
          onSuccess={handleBukaShiftSuccess}
          canClose={canCloseShiftModal}
          onClose={() => setForceShowBukaShift(false)}
          onLogout={handleLogout}
        />
      )}

      {/* ── Tutup Shift Konfirmasi Modal (Blind Count Uang Fisik Laci) ─────────────────────────── */}
      {showTutupConfirm && (
        <div
          role="dialog" aria-modal="true" aria-labelledby="tutup-shift-title"
          style={{
            position: 'fixed', inset: 0, zIndex: 1800,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: 'var(--space-4)', background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(4px)',
            overflowY: 'auto',
          }}
        >
          <div className="card" style={{ width: '100%', maxWidth: 440, margin: 'auto', maxHeight: '90dvh', display: 'flex', flexDirection: 'column', boxShadow: 'var(--shadow-xl)' }}>
            <div className="card-body" style={{ padding: 'var(--space-5)', display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', overflowY: 'auto' }}>
              <div style={{ textAlign: 'center' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}><Lock size={30} color="var(--color-primary)" /></div>
                <h2 id="tutup-shift-title" style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-bold)', margin: '0 0 4px' }}>
                  Tutup Shift &amp; Rekap Laci
                </h2>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', margin: 0 }}>
                  Hitung <strong>SEMUA uang tunai fisik</strong> di kotak sekarang (sudah termasuk modal awal).
                </p>
              </div>

              {/* Ringkasan Modal Awal & Kas Laci yang Sudah Tercatat (Anti Salah Hitung) */}
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  background: '#f8fafc',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.76rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: '#475569' }}>Modal Awal Tercatat:</span>
                  <strong style={{ color: '#0f172a' }}>
                    {rp(Math.round(Number(session?.shift?.modalAwal ?? 100_000)))}
                  </strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ color: '#475569' }}>Kas Keluar Tercatat (Supplier / Titipan / ATK / Setor):</span>
                  <strong style={{ color: (tutupKasSummary?.totalCashOut ?? 0) > 0 ? '#dc2626' : '#64748b', flexShrink: 0 }}>
                    {tutupKasSummary?.loading
                      ? 'Memuat...'
                      : (tutupKasSummary?.totalCashOut ?? 0) > 0
                        ? `-${rp(Math.round(tutupKasSummary!.totalCashOut))}`
                        : 'Rp 0 (belum ada)'}
                  </strong>
                </div>
                {(tutupKasSummary?.totalCashIn ?? 0) > 0 && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ color: '#475569' }}>Kas Masuk Tercatat:</span>
                    <strong style={{ color: '#15803d' }}>
                      +{rp(Math.round(tutupKasSummary!.totalCashIn))}
                    </strong>
                  </div>
                )}
                {tutupKasSummary && tutupKasSummary.movements.length > 0 && (
                  <div style={{ borderTop: '1px dashed #cbd5e1', paddingTop: 4, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {tutupKasSummary.movements.slice(0, 4).map((mv) => (
                      <div key={mv.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.7rem', color: '#475569', gap: 6 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          • {mv.notes}
                        </span>
                        <span style={{ fontWeight: 700, color: mv.movementType === 'CASH_OUT' ? '#dc2626' : '#15803d', flexShrink: 0 }}>
                          {mv.movementType === 'CASH_OUT' ? '-' : '+'}
                          {rp(Math.round(Number(mv.amount)))}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6, marginTop: 2 }}>
                  <button
                    type="button"
                    onClick={() => {
                      setShowTutupConfirm(false);
                      openKasGerak('CASH_OUT', 'BAYAR_TITIPAN', true);
                    }}
                    className="btn btn-secondary"
                    style={{
                      minHeight: 44,
                      padding: '6px 8px',
                      fontSize: '0.73rem',
                      fontWeight: 700,
                      lineHeight: 1.25,
                      whiteSpace: 'normal',
                      textAlign: 'center',
                    }}
                  >
                    Catat Supplier / Titipan
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowTutupConfirm(false);
                      openKasGerak('CASH_OUT', 'BIAYA_ATK', true);
                    }}
                    className="btn btn-secondary"
                    style={{
                      minHeight: 44,
                      padding: '6px 8px',
                      fontSize: '0.73rem',
                      fontWeight: 700,
                      lineHeight: 1.25,
                      whiteSpace: 'normal',
                      textAlign: 'center',
                    }}
                  >
                    Tambah Biaya ATK
                  </button>
                </div>
              </div>

              {/* Mode Switcher */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, background: 'var(--color-surface-elevated)', padding: 4, borderRadius: 'var(--radius-md)' }}>
                <button
                  type="button"
                  onClick={() => setTutupMode('QUICK')}
                  style={{
                    background: tutupMode === 'QUICK' ? 'var(--color-surface)' : 'transparent',
                    boxShadow: tutupMode === 'QUICK' ? 'var(--shadow-xs)' : 'none',
                    color: tutupMode === 'QUICK' ? 'var(--color-primary)' : 'var(--color-text-muted)',
                    fontWeight: 700,
                    border: 'none',
                    padding: '8px 6px',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.75rem',
                    cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                  }}
                >
                  <Banknote size={14} />
                  Input Saldo Langsung
                </button>
                <button
                  type="button"
                  onClick={() => setTutupMode('CALCULATOR')}
                  style={{
                    background: tutupMode === 'CALCULATOR' ? 'var(--color-surface)' : 'transparent',
                    boxShadow: tutupMode === 'CALCULATOR' ? 'var(--shadow-xs)' : 'none',
                    color: tutupMode === 'CALCULATOR' ? 'var(--color-primary)' : 'var(--color-text-muted)',
                    fontWeight: 700,
                    border: 'none',
                    padding: '8px 6px',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.75rem',
                    cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                  }}
                >
                  <Calculator size={14} />
                  Hitung Lembar &amp; Koin
                </button>
              </div>

              {tutupMode === 'QUICK' ? (
                <div>
                  <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 700 }}>
                    Total SEMUA Uang Fisik di Kotak Sekarang (Termasuk Modal Awal) *
                  </label>
                  <div style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', marginBottom: 6 }}>
                    Hitung semua lembar &amp; koin yang ada di kotak saat ini. Jangan kurangi modal awal.
                  </div>
                  <input
                    type="text"
                    inputMode="numeric"
                    className="form-input"
                    placeholder="Contoh: 350.000"
                    value={tutupActualCash}
                    onChange={(e) => {
                      const v = e.target.value.replace(/\D/g, '');
                      setTutupActualCash(v ? parseInt(v, 10).toLocaleString('id-ID') : '');
                    }}
                    style={{
                      fontSize: '1.2rem',
                      textAlign: 'center',
                      fontWeight: 800,
                      minHeight: 48,
                    }}
                  />
                </div>
              ) : (
                <div style={{ maxHeight: 260, overflowY: 'auto', paddingRight: 4 }}>
                  <KalkulatorPecahan
                    initialBreakdown={tutupBreakdown}
                    onChange={(tot, counts) => {
                      setTutupBreakdown(counts);
                      setTutupActualCash(tot > 0 ? tot.toLocaleString('id-ID') : '');
                    }}
                  />
                </div>
              )}

              {/* Guard anti lupa memasukkan Modal Awal ke nominal fisik laci */}
              {(() => {
                const modalAwalNum = Math.round(Number(session?.shift?.modalAwal ?? 100_000));
                const cashOutNum = Math.round(tutupKasSummary?.totalCashOut ?? 0);
                const minBaseCash = Math.max(0, modalAwalNum - cashOutNum);
                const parsedActual = tutupActualCash
                  ? parseInt(tutupActualCash.replace(/\D/g, ''), 10)
                  : NaN;
                if (!Number.isFinite(parsedActual) || parsedActual <= 0 || parsedActual >= minBaseCash) {
                  return null;
                }
                return (
                  <div
                    role="alert"
                    style={{
                      padding: '9px 11px',
                      borderRadius: 'var(--radius-md)',
                      background: 'hsl(38 95% 95%)',
                      border: '1.5px solid hsl(38 88% 55%)',
                      color: 'hsl(32 88% 22%)',
                      fontSize: '0.74rem',
                      lineHeight: 1.45,
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 8,
                    }}
                  >
                    <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1, color: 'hsl(35 92% 40%)' }} />
                    <div>
                      <strong>Cek ulang! Nominal fisik ({rp(parsedActual)}) lebih kecil dari Modal Awal ({rp(modalAwalNum)}{cashOutNum > 0 ? ` − kas keluar ${rp(cashOutNum)}` : ''}).</strong>{' '}
                      Jangan kurangi modal awal — masukkan <strong>total semua uang di laci</strong> (mis. jika penjualan tunai {rp(parsedActual)}, maka total isi laci = <strong>{rp(parsedActual + minBaseCash)}</strong>).
                    </div>
                  </div>
                );
              })()}

              {/* Catatan Handover */}
              <div>
                <label className="form-label" style={{ fontSize: '0.75rem', fontWeight: 700 }}>
                  Catatan Handover / Keterangan (Opsional):
                </label>
                <textarea
                  className="form-input"
                  rows={2}
                  placeholder="Catatan serah terima kunci, kondisi toko, dll."
                  value={tutupNotes}
                  onChange={(e) => setTutupNotes(e.target.value)}
                  maxLength={300}
                  style={{ fontSize: 'var(--text-base)', resize: 'none' }}
                />
                {/\b(bayar|supplier|titipan|diambil|setor|keluar|beli|belanja|nota)\b/i.test(tutupNotes) && (
                  <div
                    style={{
                      marginTop: 8,
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-md)',
                      background: 'hsl(38 92% 95%)',
                      border: '1px solid hsl(38 85% 70%)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div style={{ fontSize: '0.74rem', color: 'hsl(32 85% 24%)', lineHeight: 1.4 }}>
                      <strong>Pengeluaran di catatan tidak memotong saldo laci otomatis.</strong> Catat lewat menu Kas Laci agar tidak terbaca selisih kurang.
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowTutupConfirm(false);
                        openKasGerak('CASH_OUT', undefined, true);
                      }}
                      style={{
                        minHeight: 36,
                        padding: '4px 10px',
                        borderRadius: 8,
                        border: '1px solid hsl(35 75% 65%)',
                        background: '#ffffff',
                        color: 'hsl(32 85% 24%)',
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      Catat Kas Laci
                    </button>
                  </div>
                )}
                {/\b(tip|tips)\b/i.test(tutupNotes) && (tutupKasSummary?.totalCashIn ?? 0) === 0 && (
                  <div
                    style={{
                      marginTop: 8,
                      padding: '8px 10px',
                      borderRadius: 'var(--radius-md)',
                      background: 'hsl(145 60% 95%)',
                      border: '1px solid hsl(145 55% 75%)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <div style={{ fontSize: '0.74rem', color: 'hsl(145 60% 22%)', lineHeight: 1.4 }}>
                      <strong>Tip tunai di laci belum dicatat di Kas Laci.</strong> Catat lewat Uang Tip agar saldo fisik pas.
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowTutupConfirm(false);
                        openKasGerak('CASH_IN', 'UANG_TIP', true);
                      }}
                      style={{
                        minHeight: 36,
                        padding: '4px 10px',
                        borderRadius: 8,
                        border: '1px solid hsl(145 55% 60%)',
                        background: '#ffffff',
                        color: 'hsl(145 65% 24%)',
                        fontSize: '0.74rem',
                        fontWeight: 700,
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      Catat Uang Tip
                    </button>
                  </div>
                )}
              </div>

              {/* Status Tutup Shift */}
              <div>
                <label
                  htmlFor="tutup-early-reason"
                  style={{ display: 'block', fontSize: '0.78rem', fontWeight: 700, color: 'var(--color-text)', marginBottom: 4 }}
                >
                  Status Waktu Tutup Shift
                </label>
                <select
                  id="tutup-early-reason"
                  className="form-input form-select"
                  value={tutupEarlyReason}
                  onChange={(e) => setTutupEarlyReason(e.target.value as 'NORMAL' | 'KULIAH' | 'IZIN_DOSEN')}
                  style={{ width: '100%', minHeight: 42, fontSize: '0.85rem' }}
                >
                  <option value="NORMAL">Normal (Sesuai Jadwal Shift)</option>
                  <option value="KULIAH">Tutup Awal Resmi — Ada Mata Kuliah (Bebas Penalti)</option>
                  <option value="IZIN_DOSEN">Tutup Awal Resmi — Izin Dosen / Pembina</option>
                </select>
              </div>

              {/* Trigger 3: Pengingat Titipan Harian sebelum Tutup Shift */}
              {titipanReminder && (titipanReminder.activeOpenCount > 0 || titipanReminder.carryoverCount > 0) && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-md)',
                    background: 'hsl(38 92% 95%)',
                    border: '1px solid hsl(38 85% 74%)',
                    fontSize: '0.76rem',
                  }}
                >
                  <span style={{ color: 'hsl(32 85% 24%)', fontWeight: 700 }}>
                    {titipanReminder.activeOpenCount} titipan hari ini
                    {titipanReminder.carryoverCount > 0 ? ` (+${titipanReminder.carryoverCount} susulan)` : ''} belum dihitung.
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowTutupConfirm(false);
                      setShowTitipanModal(true);
                    }}
                    style={{
                      minHeight: 38,
                      padding: '4px 10px',
                      borderRadius: 8,
                      border: '1px solid hsl(35 75% 65%)',
                      background: '#ffffff',
                      color: 'hsl(32 85% 24%)',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    Buka Titipan
                  </button>
                </div>
              )}

              {/* Reminder Sisa Makanan Sore (aktif hanya >= 15:00 WIB & stok sisa > 0) */}
              {shouldRemindTutupShift && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '8px 10px',
                    borderRadius: 'var(--radius-md)',
                    background: 'hsl(38 92% 95%)',
                    border: '1px solid hsl(38 92% 80%)',
                    fontSize: '0.75rem',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'hsl(38 92% 30%)' }}>
                    <Utensils size={15} style={{ flexShrink: 0 }} />
                    <span>
                      {perishableRemainingCount} item Makanan Harian / Konsinyasi masih tersisa (&gt; 0) setelah jam 15:00 WIB.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowTutupConfirm(false);
                      setShowSisaMakanan(true);
                    }}
                    style={{
                      padding: '8px 12px',
                      minHeight: 40,
                      borderRadius: 8,
                      border: '1px solid hsl(35 75% 65%)',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      color: 'hsl(32 85% 24%)',
                      background: '#fff',
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    Catat Sisa Makanan
                  </button>
                </div>
              )}

              <div style={{ display: 'flex', gap: 'var(--space-3)', marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => setShowTutupConfirm(false)}
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                  disabled={tutupLoading}
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={handleTutupShift}
                  className="btn btn-primary"
                  disabled={tutupLoading || tutupActualCash.replace(/\D/g, '') === ''}
                  style={{
                    flex: 2,
                    background: 'hsl(0 70% 50%)',
                    minHeight: 46,
                    fontWeight: 700,
                    opacity: tutupLoading || tutupActualCash.replace(/\D/g, '') === '' ? 0.55 : 1,
                  }}
                >
                  {tutupLoading
                    ? <><Loader2 size={16} className="spin-icon" /> Menutup Shift...</>
                    : <><X size={16} /> Tutup Shift &amp; Simpan</>}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Ringkasan Shift Setelah Tutup ───────────────────────── */}
      {tutupResult && (
        <div
          role="dialog" aria-modal="true" aria-labelledby="ringkasan-shift-title"
          style={{
            position: 'fixed', inset: 0, zIndex: 1800,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: 'var(--space-4)', background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(4px)',
          }}
        >
          <div
            className="card"
            style={{
              width: '100%',
              maxWidth: 400,
              margin: 'auto',
              maxHeight: '90dvh',
              overflowY: 'auto',
              WebkitOverflowScrolling: 'touch',
              boxShadow: 'var(--shadow-xl)',
            }}
          >
            <div className="card-body" style={{ padding: 'var(--space-5)', display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              <div style={{ textAlign: 'center' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 'var(--space-2)' }}><CheckCircle size={38} color="var(--color-success)" /></div>
                <h2 id="ringkasan-shift-title" style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-bold)', margin: 0 }}>
                  Shift Ditutup!
                </h2>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)', margin: 'var(--space-1) 0 0' }}>
                  Ringkasan sesi kasir hari ini
                </p>
              </div>
              {/* Tabel ringkasan — D2: hanya angka yang tidak bisa dipakai menghitung kas laci */}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-sm)', padding: 'var(--space-2) 0', borderBottom: '1px solid var(--color-border)' }}>
                <span style={{ color: 'var(--color-text-muted)' }}>Total Transaksi</span>
                <span style={{ fontWeight: 'var(--weight-semibold)', color: 'var(--color-text)' }}>{tutupResult.txCount} txn</span>
              </div>

              {/* Panel Auto-Checklist & Jeda Koreksi 5 Menit */}
              {tutupResult.autoChecklist && tutupResult.autoChecklist.status !== 'NONE' && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    border:
                      tutupResult.autoChecklist.status === 'AUTO_VERIFIED'
                        ? '1px solid hsl(145 55% 75%)'
                        : '1.5px solid hsl(0 72% 65%)',
                    background:
                      tutupResult.autoChecklist.status === 'AUTO_VERIFIED'
                        ? 'hsl(145 60% 96%)'
                        : 'hsl(0 84% 97%)',
                    fontSize: '0.78rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  {tutupResult.autoChecklist.status === 'AUTO_VERIFIED' ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'hsl(145 65% 24%)', fontWeight: 800 }}>
                      <CheckCircle size={16} />
                      <span>Laci Klop (Otomatis Sah)</span>
                    </div>
                  ) : tutupResult.autoChecklist.status === 'PENDING_GRACE' ? (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span style={{ color: 'hsl(0 72% 38%)', fontWeight: 800 }}>
                          Laci kurang Rp {tutupResult.autoChecklist.shortageAmount.toLocaleString('id-ID')}
                        </span>
                        <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 800, padding: '2px 8px', borderRadius: 6, background: 'hsl(0 72% 45%)', color: '#fff', fontSize: '0.75rem' }}>
                          {graceCountdown || '05:00'}
                        </span>
                      </div>
                      <div style={{ color: 'hsl(0 55% 32%)', fontSize: '0.73rem' }}>
                        {tutupResult.autoChecklist.typoSuspected
                          ? 'Angka fisik terlihat terlalu kecil (kemungkinan salah ketik). Segera cek ulang.'
                          : 'Tersedia 5 menit untuk lengkapi Kas Laci / Titipan atau hitung ulang. Jika masih selisih (mis. kendala mati listrik), tidak langsung memotong gaji — masuk catatan cek Admin.'}
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        <button
                          type="button"
                          onClick={() => openKasGerak('CASH_OUT')}
                          className="btn btn-secondary"
                          style={{ flex: '1 1 auto', minHeight: 38, fontSize: '0.74rem', fontWeight: 700, padding: '4px 8px' }}
                        >
                          Kas Laci
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowTitipanModal(true)}
                          className="btn btn-secondary"
                          style={{ flex: '1 1 auto', minHeight: 38, fontSize: '0.74rem', fontWeight: 700, padding: '4px 8px' }}
                        >
                          Titipan
                        </button>
                        {tutupResult.autoChecklist.recountRemaining > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowRecountBox((v) => !v)}
                            className="btn btn-secondary"
                            style={{ flex: '1 1 auto', minHeight: 38, fontSize: '0.74rem', fontWeight: 700, padding: '4px 8px' }}
                          >
                            Hitung Ulang (1x)
                          </button>
                        )}
                      </div>

                      {showRecountBox && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 6, borderTop: '1px dashed hsl(0 50% 80%)' }}>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <input
                              type="text"
                              inputMode="numeric"
                              className="form-input"
                              placeholder="Nominal fisik baru (Rp)"
                              value={recountInput}
                              onChange={(e) => {
                                const v = e.target.value.replace(/\D/g, '');
                                setRecountInput(v ? parseInt(v, 10).toLocaleString('id-ID') : '');
                              }}
                              style={{ flex: 1, minHeight: 40, fontWeight: 700 }}
                            />
                            <button
                              type="button"
                              onClick={handleGraceRecountSubmit}
                              disabled={recountLoading}
                              className="btn btn-primary"
                              style={{ minHeight: 40, padding: '0 12px', fontSize: '0.76rem', fontWeight: 700 }}
                            >
                              {recountLoading ? '...' : 'Simpan'}
                            </button>
                          </div>
                          {recountError && (
                            <div style={{ color: 'hsl(0 72% 40%)', fontSize: '0.72rem', fontWeight: 600 }}>{recountError}</div>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <div style={{ color: 'hsl(24 85% 32%)', fontWeight: 700 }}>
                      Masa jeda selesai — selisih kurang Rp {tutupResult.autoChecklist.shortageAmount.toLocaleString('id-ID')} masuk catatan cek Admin Shift (tidak otomatis memotong gaji).
                    </div>
                  )}
                </div>
              )}

              {/* Blok Ringkasan Serah Terima Kas & Potongan Supplier (Standar Bu Dyah) */}
              {tutupResult.handoverSummary && (
                <div style={{
                  padding: '12px',
                  background: '#f8fafc',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid #cbd5e1',
                  fontSize: '0.8rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}>
                  <div style={{ fontWeight: 800, color: '#0f172a', borderBottom: '1px solid #e2e8f0', paddingBottom: 6 }}>
                    Laporan Serah Terima Kas Shift
                    {tutupResult.handoverSummary.earlyCloseReason === 'KULIAH' && (
                      <span style={{ marginLeft: 6, fontSize: '0.7rem', padding: '2px 6px', borderRadius: 4, background: '#dbeafe', color: '#1d4ed8' }}>
                        Tutup Awal Kuliah
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#475569' }}>Jumlah Transaksi</span>
                    <strong>{tutupResult.txCount} struk</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#475569' }}>Cash Masuk (Penjualan)</span>
                    <strong>Rp {Math.round(tutupResult.handoverSummary.cashMasuk).toLocaleString('id-ID')}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#475569' }}>QRIS Masuk</span>
                    <strong>Rp {Math.round(tutupResult.handoverSummary.qrisMasuk).toLocaleString('id-ID')}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px dashed #cbd5e1', paddingTop: 4 }}>
                    <span style={{ color: '#0f172a', fontWeight: 700 }}>Total Penjualan Shift</span>
                    <strong>Rp {Math.round(tutupResult.handoverSummary.totalPenjualan).toLocaleString('id-ID')}</strong>
                  </div>
                  {tutupResult.handoverSummary.potonganSupplier.length > 0 && (
                    <div style={{ borderTop: '1px dashed #cbd5e1', paddingTop: 4 }}>
                      <div style={{ fontWeight: 700, color: '#b91c1c', marginBottom: 3 }}>
                        Potongan Bayar Supplier / Kas Keluar (-Rp {Math.round(tutupResult.handoverSummary.totalCashOut).toLocaleString('id-ID')}):
                      </div>
                      {tutupResult.handoverSummary.potonganSupplier.map((p, idx) => (
                        <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: '#334155' }}>
                          <span>• {p.notes}</span>
                          <span>-Rp {Math.round(p.amount).toLocaleString('id-ID')}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {tutupResult.handoverSummary.kasMasukLain && tutupResult.handoverSummary.kasMasukLain.length > 0 && (
                    <div style={{ borderTop: '1px dashed #cbd5e1', paddingTop: 4 }}>
                      <div style={{ fontWeight: 700, color: '#15803d', marginBottom: 3 }}>
                        Kas Masuk / Uang Tip (+Rp {Math.round(tutupResult.handoverSummary.totalCashIn).toLocaleString('id-ID')}):
                      </div>
                      {tutupResult.handoverSummary.kasMasukLain.map((k, idx) => (
                        <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', color: '#334155' }}>
                          <span>• {k.notes}</span>
                          <span>+Rp {Math.round(k.amount).toLocaleString('id-ID')}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    borderTop: '1.5px solid #0f172a',
                    paddingTop: 6,
                    marginTop: 2,
                    fontSize: '0.86rem',
                    fontWeight: 800,
                    color: '#15803d',
                  }}>
                    <span>Sisa Cash di Kotak Uang</span>
                    <span>
                      {tutupResult.handoverSummary.sisaCashKotakUang !== null
                        ? `Rp ${Math.round(tutupResult.handoverSummary.sisaCashKotakUang).toLocaleString('id-ID')}`
                        : 'Belum diisi'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const h = tutupResult.handoverSummary!;
                      const tgl = new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
                      const lines = [
                        `SERAH TERIMA KAS SHIFT - WIRAMART UNPERBA`,
                        `Tanggal: ${tgl}`,
                        `Kasir: ${h.kasirName}${h.earlyCloseReason === 'KULIAH' ? ' (Tutup Awal Resmi - Mata Kuliah)' : ''}`,
                        `Jumlah Transaksi: ${tutupResult.txCount} struk`,
                        `Modal Awal Kotak: Rp ${Math.round(h.modalAwal).toLocaleString('id-ID')}`,
                        `Cash Masuk: Rp ${Math.round(h.cashMasuk).toLocaleString('id-ID')}`,
                        `QRIS Masuk: Rp ${Math.round(h.qrisMasuk).toLocaleString('id-ID')}`,
                        `Total Penjualan: Rp ${Math.round(h.totalPenjualan).toLocaleString('id-ID')}`,
                        ...(h.potonganSupplier.length > 0
                          ? [
                              `Potongan Bayar Supplier / Kas Keluar:`,
                              ...h.potonganSupplier.map((p) => `- ${p.notes}: Rp ${Math.round(p.amount).toLocaleString('id-ID')}`),
                            ]
                          : ['Potongan Bayar Supplier: Rp 0']),
                        ...(h.kasMasukLain && h.kasMasukLain.length > 0
                          ? [
                              `Kas Masuk / Uang Tip:`,
                              ...h.kasMasukLain.map((k) => `- ${k.notes}: Rp ${Math.round(k.amount).toLocaleString('id-ID')}`),
                            ]
                          : []),
                        `Sisa Cash Fisik di Kotak Uang: ${h.sisaCashKotakUang !== null ? `Rp ${Math.round(h.sisaCashKotakUang).toLocaleString('id-ID')}` : '-'}`,
                        `(Lampirkan foto bukti QRIS di grup khusus karyawan)`,
                      ];
                      try {
                        await navigator.clipboard.writeText(lines.join('\n'));
                        setHandoverCopied(true);
                      } catch {
                        alert('Gagal menyalin teks serah terima.');
                      }
                    }}
                    className="btn btn-secondary"
                    style={{ minHeight: 40, marginTop: 4, fontSize: '0.78rem', fontWeight: 700 }}
                  >
                    {handoverCopied ? 'Laporan Serah Terima WA Tersalin' : 'Salin Laporan Serah Terima WA (Grup Karyawan)'}
                  </button>
                </div>
              )}

              <button
                onClick={() => { setTutupResult(null); handleLogout(); }}
                className="btn btn-primary"
                style={{ minHeight: 44 }}
              >
                <LogOut size={14} /> Selesai &amp; Keluar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Banner Transisi Stok Supplier (muncul setelah struk ditutup) ── */}
      {!showSuccess && supplierTransitionBanner.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            bottom: scanToast ? 'calc(var(--space-8) + 52px)' : 'var(--space-5)',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1950,
            width: 'min(92vw, 460px)',
            background: 'hsl(42 92% 95%)',
            color: 'hsl(32 88% 24%)',
            border: '1px solid hsl(38 80% 66%)',
            borderRadius: 'var(--radius-md)',
            padding: '8px 12px',
            boxShadow: 'var(--shadow-lg)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            fontSize: '0.76rem',
            lineHeight: 1.35,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={15} aria-hidden="true" style={{ flexShrink: 0 }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {supplierTransitionBanner.map((al, idx) => (
                <span key={`${al.productId}-${al.supplierId}-${idx}`}>{al.message}</span>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSupplierTransitionBanner([])}
            aria-label="Tutup pengingat stok supplier"
            style={{
              background: 'none',
              border: 'none',
              color: 'inherit',
              cursor: 'pointer',
              padding: 4,
              flexShrink: 0,
            }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* ── Scan Toast ────────────────────────────────────── */}
      {scanToast && (
        <div style={{
          position: 'fixed', bottom: 'var(--space-8)', left: '50%', transform: 'translateX(-50%)',
          zIndex: 2000, background: 'var(--color-surface)', color: 'var(--color-text)',
          padding: 'var(--space-3) var(--space-5)', borderRadius: 'var(--radius-full)',
          boxShadow: 'var(--shadow-xl)', fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-medium)',
          whiteSpace: 'nowrap', pointerEvents: 'none',
        }} role="status" aria-live="polite">
          {scanToast}
        </div>
      )}

      {/* ── POS Barcode Scanner Modal ────────────────────── */}
      {showPosScanner && (
        <div style={{
          position: 'fixed', inset: 0, zIndex: 1500, display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.88)',
        }}>
          <p style={{ color: 'rgba(255,255,255,0.7)', marginBottom: 'var(--space-4)', fontSize: 'var(--text-sm)' }}>
            Arahkan kamera ke barcode produk
          </p>
          <div style={{ position: 'relative', width: 300, height: 220, borderRadius: 'var(--radius-xl)', overflow: 'hidden' }}>
            <video ref={posCamRef} style={{ width: '100%', height: '100%', objectFit: 'cover' }} playsInline />
            <div style={{ position: 'absolute', inset: 0, border: '3px solid var(--color-primary)', borderRadius: 'var(--radius-xl)', pointerEvents: 'none' }} />
            {/* Animated scan line */}
            <div style={{ position: 'absolute', top: '50%', left: '10%', right: '10%', height: 2, background: 'var(--color-primary)', opacity: 0.9, animation: 'scan-line 1.5s linear infinite', pointerEvents: 'none' }} />
          </div>
          <button onClick={stopPosScanner} className="btn btn-secondary" style={{ marginTop: 'var(--space-5)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <X size={16} /> Tutup Scanner
          </button>
        </div>
      )}

      {/* ── Modal Cepat: Barcode Belum Terdaftar ────────── */}
      {unknownBarcodePrompt && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed', inset: 0, zIndex: 2100,
            backgroundColor: 'rgba(0, 0, 0, 0.65)',
            backdropFilter: 'blur(3px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: 'var(--space-4)',
          }}
          onClick={() => setUnknownBarcodePrompt(null)}
        >
          <div
            style={{
              background: 'var(--color-surface)',
              borderRadius: 'var(--radius-xl)',
              padding: 'var(--space-6)',
              maxWidth: 400,
              width: '100%',
              maxHeight: '90dvh',
              overflowY: 'auto',
              WebkitOverflowScrolling: 'touch',
              boxShadow: 'var(--shadow-xl)',
              textAlign: 'center',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{
              width: 52, height: 52, borderRadius: 'var(--radius-full)',
              background: 'var(--color-primary-light)', color: 'var(--color-primary)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto var(--space-3)',
            }}>
              <Package size={26} />
            </div>
            <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-bold)', marginBottom: 6 }}>
              Barcode Belum Terdaftar
            </h3>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)', marginBottom: 'var(--space-3)' }}>
              Barcode <code style={{ fontWeight: 700, color: 'var(--color-text)' }}>{unknownBarcodePrompt}</code> belum ada di sistem katalog toko.
            </p>
            <div style={{
              background: 'var(--color-surface-muted)',
              borderRadius: 'var(--radius-md)',
              padding: '10px 12px',
              marginBottom: 'var(--space-5)',
              fontSize: 12,
              color: 'var(--color-text)',
            }}>
              Usulkan produk ini ke Gudang / Admin agar masuk katalog?
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Link
                href={`/kasir/produk?barcode=${encodeURIComponent(unknownBarcodePrompt)}`}
                className="btn btn-primary"
                style={{
                  width: '100%', padding: '12px', fontSize: 13, fontWeight: 700,
                  textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                }}
              >
                <Plus size={16} /> Usulkan Produk Ini
              </Link>
              <button
                type="button"
                onClick={() => setUnknownBarcodePrompt(null)}
                className="btn btn-secondary"
                style={{ width: '100%', padding: '10px', fontSize: 12 }}
              >
                Batal / Nanti Saja
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Top bar ────────────────────────────────────── */}
      <header className="pos-topbar">
        {/* Brand & Kasir + Shift Duration Info */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
            <span style={{
              color: 'var(--color-text-inverse)', fontWeight: 'var(--weight-bold)',
              fontSize: 'var(--text-sm)', letterSpacing: 'var(--tracking-wide)',
            }}>
              WIRAMART
            </span>
            <span style={{ color: 'var(--color-sidebar-muted)', fontSize: '10px' }}>
              UKM UNPERBA
            </span>
          </div>

          {/* Jam Shift & Kasir Info — Selalu tampil di desktop & mobile */}
          {!session?.shift ? (
            <button
              type="button"
              onClick={() => setForceShowBukaShift(true)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                background: 'hsl(38 95% 50%)',
                border: '1px solid hsl(38 95% 65%)',
                borderRadius: 'var(--radius-full)',
                padding: '4px 10px',
                color: '#000',
                fontSize: '11px',
                fontWeight: 800,
                cursor: 'pointer',
              }}
              title="Shift belum dibuka. Klik untuk buka laci Rp 100.000"
            >
              <AlertTriangle size={13} />
              <span>Buka Shift (Rp 100rb)</span>
            </button>
          ) : (
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: 5,
              background: 'rgba(255, 255, 255, 0.12)',
              border: '1px solid rgba(255, 255, 255, 0.2)',
              borderRadius: 'var(--radius-full)',
              padding: '3px 8px',
              color: 'white',
              fontSize: '11px',
              fontWeight: 600,
            }}>
              <span style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: 'hsl(142, 70%, 50%)',
                boxShadow: '0 0 6px hsl(142, 70%, 50%)',
                display: 'inline-block',
                flexShrink: 0,
              }} />
              <span style={{ maxWidth: 90, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {kasirName || 'Kasir'}
              </span>
              <span style={{ opacity: 0.5 }}>•</span>
              <span style={{ color: 'hsl(142, 80%, 75%)', fontFamily: 'var(--font-mono)', fontSize: '10px' }}>
                {shiftDuration}
              </span>
            </div>
          )}
        </div>

        {/* Search — desktop only (Ctrl+K) */}
        <div style={{ flex: 1, maxWidth: 360, position: 'relative' }} className="pos-search-wrap">
          <Search
            size={14}
            style={{
              position: 'absolute', left: 10, top: '50%',
              transform: 'translateY(-50%)', color: 'rgba(255,255,255,0.4)',
              pointerEvents: 'none',
            }}
          />
          <input
            ref={searchRef}
            id={`${uid}-search`}
            type="search"
            placeholder="Cari produk / barcode... (Ctrl+K)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                const code = search.trim();
                if (code.length >= 3) {
                  handleBarcodeScanned(code);
                  setSearch('');
                }
              }
            }}
            aria-label="Cari produk atau scan barcode"
            style={{
              width: '100%',
              background: 'rgba(255,255,255,0.1)',
              border: '1px solid rgba(255,255,255,0.15)',
              borderRadius: 'var(--radius-full)',
              padding: '7px 12px 7px 30px',
              color: 'white',
              fontSize: 'var(--text-sm)',
              outline: 'none',
            }}
          />
        </div>

        {/* Action buttons (Clean POS Toolbar: Scan, Cart, Fitur) */}
        <div className="pos-topbar-actions">
          {/* Tombol Scan Barcode Kamera */}
          <button
            onClick={startPosScanner}
            aria-label="Scan barcode produk"
            title="Scan Barcode Kamera"
            className="pos-scan-btn"
          >
            <ScanLine size={15} aria-hidden="true" />
            <span className="pos-btn-text">Scan</span>
          </button>

          {/* Tombol Keranjang Mobile (< 800px) */}
          <button
            id="btn-show-cart"
            onClick={() => setShowCart((v) => !v)}
            className="pos-cart-toggle"
            aria-label="Buka keranjang"
            title="Keranjang Belanja"
          >
            <ShoppingCart size={18} />
            {totalItems > 0 && (
              <span className="pos-cart-badge">{totalItems}</span>
            )}
          </button>

          {/* Tombol menu fitur operasional kasir */}
          <button
            id="btn-kasir-fitur"
            onClick={() => setShowKasirMenu(true)}
            aria-label="Menu Fitur Kasir"
            title="Menu Fitur Kasir Lengkap"
            className="pos-fitur-btn"
          >
            <Zap size={14} style={{ color: 'hsl(45 95% 65%)' }} />
            <span>Fitur</span>
          </button>
        </div>
      </header>

      {/* ── Produk area ───────────────────────────────── */}
      <div className="pos-products">
        {/* Banner Peringatan Laci Belum Dibuka */}
        {!session?.shift && (
          <div
            style={{
              margin: 'var(--space-2) var(--space-3)',
              padding: '10px 14px',
              background: 'hsl(38 95% 95%)',
              border: '1.5px solid hsl(38 92% 50%)',
              borderRadius: 'var(--radius-md)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.8rem', color: 'hsl(38 92% 25%)', fontWeight: 600 }}>
              <AlertTriangle size={18} style={{ color: 'hsl(38 92% 45%)', flexShrink: 0 }} />
              <span>Shift kasir belum aktif! Buka laci (Rp 100.000) sebelum transaksi pembayaran.</span>
            </div>
            <button
              type="button"
              onClick={() => setForceShowBukaShift(true)}
              className="btn btn-primary"
              style={{ padding: '10px 14px', minHeight: 44, fontSize: '0.8rem', fontWeight: 700, flexShrink: 0 }}
            >
              Buka Shift
            </button>
          </div>
        )}
        {/* Trigger 2: Pengingat Titipan Harian 30-45 menit sebelum tutup shift (10:45 & 14:00 WIB) */}
        {session?.shift && titipanReminder?.shouldRemind && !titipanBannerDismissed && (
          <div
            role="status"
            style={{
              margin: 'var(--space-2) var(--space-3)',
              padding: '10px 14px',
              background: 'hsl(38 95% 95%)',
              border: '1.5px solid hsl(38 90% 54%)',
              borderRadius: 'var(--radius-md)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.82rem', color: 'hsl(32 90% 24%)', fontWeight: 700 }}>
              <AlertTriangle size={16} style={{ color: 'hsl(35 90% 44%)', flexShrink: 0 }} />
              <span>
                Menjelang tutup shift — {titipanReminder.activeOpenCount} titipan aktif
                {titipanReminder.carryoverCount > 0 ? `, ${titipanReminder.carryoverCount} susulan` : ''}.
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => setTitipanBannerDismissed(true)}
                style={{
                  padding: '6px 12px',
                  minHeight: 40,
                  borderRadius: 8,
                  border: '1px solid hsl(35 75% 65%)',
                  background: '#ffffff',
                  color: 'hsl(32 85% 24%)',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Nanti
              </button>
              <button
                type="button"
                onClick={() => setShowTitipanModal(true)}
                className="btn btn-primary"
                style={{ padding: '6px 14px', minHeight: 40, fontSize: '0.8rem', fontWeight: 700 }}
              >
                Hitung Sisa
              </button>
            </div>
          </div>
        )}
        {/* Reminder Proaktif Cut-Off Makanan Sore (>= 15:00 WIB & stok makanan harian > 0) */}
        {shouldRemindSisaMakananBanner && (
          <div
            role="status"
            style={{
              margin: 'var(--space-2) var(--space-3)',
              padding: '10px 14px',
              background: 'hsl(32 95% 94%)',
              border: '1.5px solid hsl(32 90% 52%)',
              borderRadius: 'var(--radius-md)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.8rem', color: 'hsl(32 90% 24%)', fontWeight: 600 }}>
              <Utensils size={16} style={{ color: 'hsl(32 90% 42%)', flexShrink: 0 }} />
              <span>
                Cut-off 15:00 WIB: {perishableRemainingCount} item Makanan Harian / Konsinyasi masih memiliki stok sisa.
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              <button
                type="button"
                onClick={handleDismissCutOffBanner}
                style={{
                  padding: '8px 12px',
                  minHeight: 40,
                  borderRadius: 8,
                  border: '1px solid hsl(32 75% 65%)',
                  background: '#ffffff',
                  color: 'hsl(32 85% 24%)',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Nanti
              </button>
              <button
                type="button"
                onClick={() => setShowSisaMakanan(true)}
                className="btn btn-primary"
                style={{ padding: '8px 14px', minHeight: 44, fontSize: '0.8rem', fontWeight: 700 }}
              >
                Catat Cut-Off 15:00
              </button>
            </div>
          </div>
        )}
        {/* Pengingat Buat PIN Pribadi (Non-Blocking) */}
        {session?.employee?.hasPin === false && !pinBannerDismissed && (
          <div
            role="status"
            style={{
              margin: 'var(--space-2) var(--space-3)',
              padding: '9px 14px',
              background: 'hsl(217 95% 96%)',
              border: '1px solid hsl(217 91% 60% / 0.35)',
              borderRadius: 'var(--radius-md)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.78rem', color: 'hsl(217 70% 28%)', fontWeight: 600 }}>
              <KeyRound size={16} style={{ color: 'hsl(217 91% 50%)', flexShrink: 0 }} />
              <span>
                Keamanan Akun: Buat PIN login pribadi (6–8 angka) agar besok masuk POS cukup NIM + PIN.
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              <button
                type="button"
                onClick={handleDismissPinBanner}
                className="btn btn-secondary"
                style={{ padding: '8px 12px', minHeight: 44, fontSize: '0.8rem' }}
              >
                Nanti
              </button>
              <button
                type="button"
                onClick={() => setShowPinModal(true)}
                className="btn btn-primary"
                style={{ padding: '8px 14px', minHeight: 44, fontSize: '0.8rem', fontWeight: 700 }}
              >
                Buat PIN Sekarang
              </button>
            </div>
          </div>
        )}
        {/* Search mobile */}
        <div className="pos-mobile-search">
          <Search size={15} style={{ position: 'absolute', left: 24, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)', pointerEvents: 'none' }} />
          <input
            type="search"
            placeholder="Cari produk..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Cari produk (mobile)"
            style={{
              width: '100%',
              minHeight: 44,
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-full)',
              padding: '10px 14px 10px 38px',
              fontSize: 'var(--text-base)',
              outline: 'none',
              background: 'var(--color-surface)',
            }}
          />
        </div>

        {/* Category tabs */}
        <div className="pos-category-tabs" role="tablist" aria-label="Filter kategori produk">
          <button
            role="tab"
            aria-selected={!activeCategory}
            onClick={() => setActiveCategory('')}
            className={`pos-cat-btn${!activeCategory ? ' active' : ''}`}
            id={`${uid}-cat-all`}
          >
            Semua
          </button>
          <button
            role="tab"
            aria-selected={activeCategory === 'QUICK_NON_BARCODE'}
            onClick={() => setActiveCategory(activeCategory === 'QUICK_NON_BARCODE' ? '' : 'QUICK_NON_BARCODE')}
            className={`pos-cat-btn${activeCategory === 'QUICK_NON_BARCODE' ? ' active' : ''}`}
            id={`${uid}-cat-makanan-cepat`}
            style={{
              whiteSpace: 'nowrap',
              fontWeight: 700,
              background: activeCategory === 'QUICK_NON_BARCODE' ? 'hsl(32, 95%, 44%)' : 'hsl(32, 95%, 94%)',
              color: activeCategory === 'QUICK_NON_BARCODE' ? 'white' : 'hsl(32, 95%, 30%)',
              border: '1px solid hsl(32, 90%, 75%)',
            }}
          >
            Makanan &amp; Non-Barcode
          </button>
          {categories.map((c) => (
            <button
              key={c.id}
              role="tab"
              aria-selected={activeCategory === c.id}
              onClick={() => setActiveCategory(c.id)}
              className={`pos-cat-btn${activeCategory === c.id ? ' active' : ''}`}
              id={`${uid}-cat-${c.id}`}
              style={{ whiteSpace: 'nowrap' }}
            >
              {c.name}
            </button>
          ))}
        </div>

        {/* Products grid */}
        <div className="pos-products-grid" role="list" aria-label="Daftar produk">
          {loading ? (
            <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: 'var(--space-16)', color: 'var(--color-text-muted)' }}>
              <Loader2 size={32} className="spin-icon" style={{ margin: '0 auto' }} />
              <p style={{ marginTop: 'var(--space-3)', fontSize: 'var(--text-sm)' }}>Memuat produk...</p>
            </div>
          ) : displayedProducts.length === 0 ? (
            <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: 'var(--space-12)', color: 'var(--color-text-muted)' }}>
              <Package size={48} style={{ margin: '0 auto var(--space-4)', opacity: 0.2 }} />
              <p style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-medium)' }}>
                {search ? `Tidak ada produk untuk "${search}"` : 'Tidak ada produk tersedia'}
              </p>
              {search && (
                <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginTop: 'var(--space-3)', flexWrap: 'wrap' }}>
                  <button onClick={() => setSearch('')} className="btn btn-secondary btn-sm" style={{ fontSize: 'var(--text-sm)' }}>
                    Reset pencarian
                  </button>
                  <Link
                    href={`/kasir/produk?tambah=1&nama=${encodeURIComponent(search)}`}
                    className="btn btn-primary btn-sm"
                    style={{ fontSize: 'var(--text-sm)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <Plus size={14} /> Usul Produk &ldquo;{search}&rdquo;
                  </Link>
                </div>
              )}
            </div>
          ) : (
            displayedProducts.map((p) => (
              <div key={p.id} role="listitem">
                <ProductCard
                  product={p}
                  onAdd={addToCart}
                  lowStockThreshold={lowStockThreshold}
                />
              </div>
            ))
          )}
        </div>
      </div>

      {/* ── Keranjang ────────────────────────────────── */}
      {/* Backdrop on mobile */}
      {showCart && (
        <div
          aria-hidden="true"
          onClick={() => setShowCart(false)}
          style={{
            position: 'fixed', inset: 0, zIndex: 19,
            backgroundColor: 'rgba(0,0,0,0.4)',
            backdropFilter: 'blur(2px)',
            animation: 'fade-in 0.15s ease',
          }}
        />
      )}

      <aside
        className={`pos-cart${showCart ? ' pos-cart-open' : ''}`}
        aria-label="Keranjang belanja"
      >
        {/* Cart header */}
        <div className="pos-cart-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <ShoppingCart size={18} style={{ color: 'var(--color-primary)' }} />
            <span style={{ fontWeight: 'var(--weight-semibold)' }}>Keranjang</span>
            {totalItems > 0 && (
              <span style={{
                background: 'var(--color-primary)', color: 'white',
                borderRadius: '999px', fontSize: 11, fontWeight: 700,
                padding: '1px 7px', minWidth: 22, textAlign: 'center',
              }}>
                {totalItems}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            {cart.length > 0 && (
              <button
                onClick={clearCart}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-error)', fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-medium)' }}
              >
                Kosongkan
              </button>
            )}
            {/* Mobile close button */}
            <button
              onClick={() => setShowCart(false)}
              className="pos-cart-close-btn"
              aria-label="Tutup keranjang"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Cart items */}
        <div className="pos-cart-items">
          {cart.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 'var(--space-10)', color: 'var(--color-text-muted)' }}>
              <ShoppingCart size={40} style={{ margin: '0 auto var(--space-3)', opacity: 0.15 }} />
              <p style={{ fontSize: 'var(--text-sm)', lineHeight: 1.5 }}>
                Keranjang kosong.<br />Tap produk untuk menambah.
              </p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
              {cart.map((item) => {
                const itemKey = item.cartKey || (item.discountPolicyId ? `${item.id}__disc__${item.discountPolicyId}` : item.id);
                return (
                  <div key={itemKey} className="pos-cart-item">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{
                        fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-medium)',
                        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                        marginBottom: 2, display: 'flex', alignItems: 'center', gap: 6,
                      }}>
                        {item.isDiscountOverride && (
                          <span style={{
                            fontSize: '0.65rem',
                            fontWeight: 700,
                            padding: '1px 5px',
                            borderRadius: 4,
                            background: 'rgba(239, 68, 68, 0.15)',
                            color: '#dc2626',
                            border: '1px solid rgba(239, 68, 68, 0.3)',
                            flexShrink: 0,
                          }}>
                            OBRAL {item.discountPct}%
                          </span>
                        )}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.name}</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--color-primary)', fontWeight: 'var(--weight-semibold)' }}>
                          {rp(parseFloat(item.sellingPrice) * item.qty)}
                        </span>
                        {getProductBundleStep(item.sellingPrice) > 1 && (
                          <span style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)' }}>
                            ({item.qty} {item.unit} • Paket {getProductBundleStep(item.sellingPrice)} {item.unit})
                          </span>
                        )}
                        {item.originalPrice && (
                          <span style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)', textDecoration: 'line-through' }}>
                            {rp(parseFloat(item.originalPrice) * item.qty)}
                          </span>
                        )}
                      </div>
                    </div>
                    {/* Qty controls: Ketik langsung + tombol - / + */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-1)', flexShrink: 0 }}>
                      <button
                        onClick={() => updateQty(itemKey, -1)}
                        aria-label={`Kurangi ${item.name}`}
                        className="pos-qty-btn"
                      >
                        <Minus size={11} />
                      </button>
                      <input
                        type="number"
                        min={getProductBundleStep(item.sellingPrice)}
                        step={getProductBundleStep(item.sellingPrice)}
                        max={item.stockQty}
                        value={item.qty === 0 ? '' : item.qty}
                        onChange={(e) => handleDirectQtyChange(itemKey, e.target.value, item.stockQty, item.name)}
                        onBlur={() => handleDirectQtyBlur(itemKey, item.qty)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            (e.target as HTMLInputElement).blur();
                            searchRef.current?.focus();
                          }
                        }}
                        onFocus={(e) => e.target.select()}
                        aria-label={`Kuantitas ${item.name}`}
                        className="pos-qty-input"
                      />
                      <button
                        onClick={() => updateQty(itemKey, 1)}
                        disabled={item.qty + getProductBundleStep(item.sellingPrice) > item.stockQty}
                        aria-label={`Tambah ${item.name}`}
                        className="pos-qty-btn"
                        style={{ opacity: item.qty + getProductBundleStep(item.sellingPrice) > item.stockQty ? 0.35 : 1 }}
                      >
                        <Plus size={11} />
                      </button>
                    </div>
                    <button
                      onClick={() => applyCart((prev) => prev.filter((i) => (i.cartKey || (i.discountPolicyId ? `${i.id}__disc__${i.discountPolicyId}` : i.id)) !== itemKey))}
                      aria-label={`Hapus ${item.name}`}
                      style={{
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        color: 'var(--color-error)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        minWidth: 44,
                        minHeight: 44,
                        opacity: 0.6,
                        flexShrink: 0,
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Cart footer */}
        <div className="pos-cart-footer">
          {/* Subtotal */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-3)' }}>
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)' }}>
              {totalItems} item
            </span>
            <span style={{ fontSize: 'var(--text-xl)', fontWeight: 'var(--weight-bold)', color: 'var(--color-primary)' }}>
              {rp(total)}
            </span>
          </div>

          {/* Payment method */}
          <div
            style={{ display: 'flex', gap: 'var(--space-2)', marginBottom: 'var(--space-3)' }}
            role="group"
            aria-label="Metode pembayaran"
          >
            {(['CASH', 'QRIS', 'SPLIT'] as PaymentMethod[]).map((m) => (
              <button
                key={m}
                id={`${uid}-method-${m.toLowerCase()}`}
                onClick={() => setPaymentMethod(m)}
                aria-pressed={paymentMethod === m}
                className={`pos-method-btn${paymentMethod === m ? ' active' : ''}`}
                style={{ flex: 1, padding: 'var(--space-2) var(--space-1)', fontSize: 'var(--text-xs)' }}
              >
                {m === 'CASH'
                  ? <><Banknote size={14} /> Cash</>
                  : m === 'QRIS'
                  ? <><QrCodeIcon size={14} /> QRIS</>
                  : <><ArrowLeftRight size={14} /> Split</>}
              </button>
            ))}
          </div>

          {/* Bayar button */}
          <button
            id={`${uid}-bayar`}
            onClick={() => setShowPayment(true)}
            className="btn btn-primary"
            disabled={cart.length === 0 || hasInvalidQty}
            style={{ width: '100%', minHeight: 52, fontSize: 'var(--text-base)', gap: 'var(--space-2)' }}
          >
            <CheckCircle size={20} />
            {cart.length === 0
              ? 'Pilih Produk Dulu'
              : hasInvalidQty
              ? 'Lengkapi Jumlah Item'
              : `Bayar ${rp(total)}`}
          </button>
        </div>
      </aside>

      {/* Modals */}
      {showPayment && (
        <PaymentModal
          total={total}
          method={paymentMethod}
          qrisInfo={session?.qris ?? null}
          onClose={() => {
            setShowPayment(false);
            setTxError(null);
          }}
          onConfirm={handleConfirmPayment}
          loading={processingTx}
          errorMessage={txError}
          onClearError={() => setTxError(null)}
        />
      )}
      {showSuccess && lastTx && (
        <SuccessModal
          transactionId={lastTx.transactionId}
          invoiceNumber={lastTx.invoiceNumber}
          total={lastTx.total}
          change={lastTx.change}
          method={lastTx.method}
          kasirName={lastTx.kasirName}
          storeName={lastTx.storeName}
          storeAddress={lastTx.storeAddress}
          storePhone={lastTx.storePhone}
          items={lastTx.items}
          payments={lastTx.payments}
          supplierAlerts={lastTx.supplierAlerts}
          onPaymentMethodChanged={({ method: nextMethod, change: nextChange, payments: nextPayments }) => {
            setLastTx((prev) =>
              prev
                ? {
                    ...prev,
                    method: nextMethod,
                    change: nextChange,
                    payments: nextPayments,
                  }
                : prev,
            );
          }}
          onClose={() => setShowSuccess(false)}
        />
      )}

      {/* ── Option A: Mobile Kasir Drawer (Bottom Sheet) ───────── */}
      {showKasirMenu && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-kasir-title"
          className="pos-kasir-drawer-overlay"
          onClick={() => setShowKasirMenu(false)}
        >
          <div
            className="pos-kasir-drawer"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Grab Handle */}
            <div className="pos-drawer-handle" />

            {/* Profile Info Header */}
            <div className="pos-drawer-profile">
              <div className="pos-drawer-avatar">
                <User size={22} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2)' }}>
                  <h3 id="mobile-kasir-title" className="pos-drawer-name">
                    {kasirName}
                  </h3>
                  <button
                    onClick={() => setShowKasirMenu(false)}
                    className="pos-drawer-close-btn"
                    aria-label="Tutup menu"
                  >
                    <X size={18} />
                  </button>
                </div>
                <p className="pos-drawer-nim">
                  NIM {session?.employee?.nim ?? '—'} &bull; {session?.employee?.jabatan ?? 'Kasir'}
                </p>
                {session?.shift && (
                  <div className="pos-drawer-shift-badge">
                    <span className="pos-drawer-pulse-dot" />
                    <span>Shift Aktif &bull; {formatTimeShort(session.shift.clockIn)} ({shiftDuration})</span>
                  </div>
                )}
              </div>
            </div>

            {/* Menu Items List — Dikelompokkan: Shift & Kas, Produk & Tugas, Akun */}
            <div className="pos-drawer-items">
              <div className="pos-drawer-section-label">Shift &amp; Kas</div>

              {!session?.shift && (
                <button
                  type="button"
                  className="pos-drawer-link"
                  onClick={() => {
                    setShowKasirMenu(false);
                    setForceShowBukaShift(true);
                  }}
                  style={{ width: '100%', background: 'hsl(38 95% 95%)', border: '1px solid hsl(38 92% 70%)', borderRadius: 'var(--radius-md)', cursor: 'pointer', textAlign: 'left', padding: '12px' }}
                >
                  <div className="pos-drawer-icon-box" style={{ background: 'hsl(38 95% 85%)', color: 'hsl(38 90% 30%)' }}>
                    <Banknote size={20} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div className="pos-drawer-link-title" style={{ color: 'hsl(38 90% 25%)', fontWeight: 800 }}>Buka Shift &amp; Modal Laci</div>
                    <div className="pos-drawer-link-sub">Input modal awal untuk mulai transaksi</div>
                  </div>
                  <ChevronRight size={18} style={{ color: 'hsl(38 90% 40%)' }} />
                </button>
              )}

              {session?.shift && (
                <button
                  type="button"
                  className="pos-drawer-link"
                  onClick={() => {
                    setShowKasirMenu(false);
                    openKasGerak('CASH_OUT');
                  }}
                  style={{ textAlign: 'left' }}
                >
                  <div className="pos-drawer-icon-box" style={{ background: 'hsl(45 95% 90%)', color: 'hsl(45 90% 35%)' }}>
                    <Receipt size={20} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div className="pos-drawer-link-title">Kas Laci</div>
                    <div className="pos-drawer-link-sub">Bayar supplier, ambil uang, kas masuk</div>
                  </div>
                  <ChevronRight size={18} style={{ color: 'var(--color-text-muted)' }} />
                </button>
              )}

              {session?.shift && (
                <button
                  type="button"
                  className="pos-drawer-link"
                  onClick={() => {
                    setShowKasirMenu(false);
                    setShowTitipanModal(true);
                  }}
                  style={{ textAlign: 'left' }}
                >
                  <div className="pos-drawer-icon-box" style={{ background: 'hsl(145 65% 92%)', color: 'hsl(145 70% 28%)' }}>
                    <Utensils size={20} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div className="pos-drawer-link-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span>Titipan Harian</span>
                      {titipanReminder && titipanReminder.activeOpenCount + titipanReminder.carryoverCount > 0 && (
                        <span style={{ fontSize: '0.68rem', fontWeight: 800, padding: '1px 6px', borderRadius: 99, background: 'hsl(38 92% 50%)', color: '#fff' }}>
                          {titipanReminder.activeOpenCount + titipanReminder.carryoverCount}
                        </span>
                      )}
                    </div>
                    <div className="pos-drawer-link-sub">Catat titip, hitung sisa &amp; setor mitra</div>
                  </div>
                  <ChevronRight size={18} style={{ color: 'var(--color-text-muted)' }} />
                </button>
              )}

              <button
                type="button"
                className="pos-drawer-link"
                onClick={() => {
                  setShowKasirMenu(false);
                  setShowSetoranSupplierModal(true);
                }}
                style={{ textAlign: 'left' }}
              >
                <div className="pos-drawer-icon-box" style={{ background: 'hsl(42 92% 91%)', color: 'hsl(32 88% 30%)' }}>
                  <Truck size={20} />
                </div>
                <div style={{ flex: 1 }}>
                  <div className="pos-drawer-link-title">Setoran Supplier</div>
                  <div className="pos-drawer-link-sub">Cek unit laku &amp; nominal setor supplier</div>
                </div>
                <ChevronRight size={18} style={{ color: 'var(--color-text-muted)' }} />
              </button>

              {session?.shift && (
                <button
                  type="button"
                  className="pos-drawer-link"
                  onClick={() => {
                    setShowKasirMenu(false);
                    setShowSisaMakanan(true);
                  }}
                  style={{ textAlign: 'left' }}
                >
                  <div className="pos-drawer-icon-box" style={{ background: 'hsl(32 95% 90%)', color: 'hsl(32 90% 35%)' }}>
                    <Utensils size={20} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <div className="pos-drawer-link-title">Sisa Makanan</div>
                    <div className="pos-drawer-link-sub">Opname sisa produk harian</div>
                  </div>
                  <ChevronRight size={18} style={{ color: 'var(--color-text-muted)' }} />
                </button>
              )}

              <Link
                href="/kasir/rekap"
                className="pos-drawer-link"
                onClick={() => setShowKasirMenu(false)}
              >
                <div className="pos-drawer-icon-box" style={{ background: 'hsl(150 80% 45% / 0.15)', color: 'hsl(150 80% 35%)' }}>
                  <Calculator size={20} />
                </div>
                <div style={{ flex: 1 }}>
                  <div className="pos-drawer-link-title">Rekap &amp; Riwayat Shift</div>
                  <div className="pos-drawer-link-sub">Saldo laci, daftar struk &amp; cetak slip</div>
                </div>
                <ChevronRight size={18} style={{ color: 'var(--color-text-muted)' }} />
              </Link>

              <div className="pos-drawer-section-label">Produk &amp; Tugas</div>

              <Link
                href="/kasir/produk"
                className="pos-drawer-link"
                onClick={() => setShowKasirMenu(false)}
              >
                <div className="pos-drawer-icon-box">
                  <Package size={20} />
                </div>
                <div style={{ flex: 1 }}>
                  <div className="pos-drawer-link-title">Katalog Produk</div>
                  <div className="pos-drawer-link-sub">Cek harga, stok &amp; usul produk baru</div>
                </div>
                <ChevronRight size={18} style={{ color: 'var(--color-text-muted)' }} />
              </Link>

              <Link
                href="/kasir/tukar-shift"
                className="pos-drawer-link"
                onClick={() => setShowKasirMenu(false)}
              >
                <div className="pos-drawer-icon-box">
                  <ArrowLeftRight size={20} />
                </div>
                <div style={{ flex: 1 }}>
                  <div className="pos-drawer-link-title">Tukar Shift</div>
                  <div className="pos-drawer-link-sub">Ajukan atau setujui tukar jadwal</div>
                </div>
                <ChevronRight size={18} style={{ color: 'var(--color-text-muted)' }} />
              </Link>

              <Link
                href="/kasir/pengiriman"
                className="pos-drawer-link"
                onClick={() => setShowKasirMenu(false)}
              >
                <div className="pos-drawer-icon-box">
                  <Send size={20} />
                </div>
                <div style={{ flex: 1 }}>
                  <div className="pos-drawer-link-title">Pengiriman (Runner)</div>
                  <div className="pos-drawer-link-sub">Daftar tugas antar &amp; verifikasi PIN</div>
                </div>
                <ChevronRight size={18} style={{ color: 'var(--color-text-muted)' }} />
              </Link>

              <Link
                href="/gudang"
                className="pos-drawer-link"
                onClick={() => setShowKasirMenu(false)}
              >
                <div className="pos-drawer-icon-box" style={{ background: 'hsl(35 90% 50% / 0.15)', color: 'hsl(35 90% 40%)' }}>
                  <Package size={20} />
                </div>
                <div style={{ flex: 1 }}>
                  <div className="pos-drawer-link-title">Operasional Gudang</div>
                  <div className="pos-drawer-link-sub">Barang masuk &amp; pantau kedaluwarsa</div>
                </div>
                <ChevronRight size={18} style={{ color: 'var(--color-text-muted)' }} />
              </Link>

              <div className="pos-drawer-section-label">Akun</div>

              {/* Pengaturan PIN Keamanan Login */}
              <button
                type="button"
                className="pos-drawer-link"
                onClick={() => {
                  setShowKasirMenu(false);
                  setShowPinModal(true);
                }}
                style={{ textAlign: 'left' }}
              >
                <div
                  className="pos-drawer-icon-box"
                  style={{
                    background: session?.employee?.hasPin ? 'hsl(142 71% 45% / 0.14)' : 'hsl(217 91% 60% / 0.14)',
                    color: session?.employee?.hasPin ? 'hsl(142 64% 32%)' : 'hsl(217 91% 45%)',
                  }}
                >
                  <KeyRound size={20} />
                </div>
                <div style={{ flex: 1 }}>
                  <div className="pos-drawer-link-title">
                    {session?.employee?.hasPin ? 'Ganti PIN Login POS' : 'Atur PIN Login POS'}
                  </div>
                  <div className="pos-drawer-link-sub">
                    {session?.employee?.hasPin
                      ? 'Ubah PIN pribadi 6–8 angka akun Anda'
                      : 'Buat PIN agar login cukup NIM + PIN'}
                  </div>
                </div>
                <ChevronRight size={18} style={{ color: 'var(--color-text-muted)' }} />
              </button>

              {session?.shift && (
                <button
                  type="button"
                  className="pos-drawer-btn-tutup"
                  onClick={() => {
                    setShowKasirMenu(false);
                    setShowTutupConfirm(true);
                  }}
                >
                  <div className="pos-drawer-icon-box danger">
                    <X size={20} />
                  </div>
                  <div style={{ flex: 1, textAlign: 'left' }}>
                    <div className="pos-drawer-danger-title">Tutup Sesi Kasir</div>
                    <div className="pos-drawer-danger-sub">Selesaikan shift &amp; rekap uang laci</div>
                  </div>
                  <ChevronRight size={18} style={{ opacity: 0.7 }} />
                </button>
              )}

              <button
                type="button"
                className="pos-drawer-btn-logout"
                onClick={() => {
                  setShowKasirMenu(false);
                  if (session?.shift) {
                    alert('Sesi shift laci masih aktif. Silakan lakukan Tutup Sesi Kasir & Rekap Laci terlebih dahulu.');
                    setShowTutupConfirm(true);
                  } else {
                    handleLogout();
                  }
                }}
              >
                <div className="pos-drawer-icon-box">
                  <LogOut size={20} />
                </div>
                <div style={{ flex: 1, textAlign: 'left' }}>
                  <div className="pos-drawer-link-title">Keluar dari Terminal</div>
                  <div className="pos-drawer-link-sub">Logout dari akun kasir</div>
                </div>
              </button>
            </div>

            {/* Tombol Tutup */}
            <button
              type="button"
              className="pos-drawer-dismiss-btn"
              onClick={() => setShowKasirMenu(false)}
            >
              Tutup Menu
            </button>
          </div>
        </div>
      )}

      {/* ── Modal Kas Laci (Uang Keluar / Masuk) ────────────────── */}
      <KasGerakModal
        isOpen={showKasGerak}
        initialTab={kasGerakInitialTab}
        initialCategory={kasGerakInitCat}
        onClose={() => {
          setShowKasGerak(false);
          setKasGerakInitCat(undefined);
          if (reopenTutupAfterKasGerakRef.current) {
            reopenTutupAfterKasGerakRef.current = false;
            setShowTutupConfirm(true);
          }
        }}
        onMovementAdded={(graceUpdate) => applyGraceUpdateToTutupResult(graceUpdate)}
      />

      {/* ── Modal Titipan Harian (Konsinyasi) ───────────────────── */}
      <TitipanHarianModal
        isOpen={showTitipanModal}
        onClose={() => setShowTitipanModal(false)}
        onChanged={(graceUpdate) => {
          void fetchTitipanReminder();
          applyGraceUpdateToTutupResult(graceUpdate);
        }}
      />

      {showSetoranSupplierModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Setoran Supplier"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1300,
            backgroundColor: 'rgba(15, 23, 42, 0.58)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '12px',
            backdropFilter: 'blur(4px)',
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowSetoranSupplierModal(false);
          }}
        >
          <div
            className="card"
            style={{
              width: '100%',
              maxWidth: 960,
              maxHeight: '90dvh',
              overflowY: 'auto',
              margin: 0,
              padding: '16px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 12,
                paddingBottom: 8,
                borderBottom: '1px solid var(--color-border)',
              }}
            >
              <strong style={{ fontSize: '0.95rem' }}>Setoran Supplier</strong>
              <button
                type="button"
                onClick={() => setShowSetoranSupplierModal(false)}
                aria-label="Tutup Setoran Supplier"
                style={{
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  minWidth: 44,
                  minHeight: 44,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                  color: 'var(--color-text-muted)',
                }}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <RekapSupplierPanel portalRole="KASIR" />
          </div>
        </div>
      )}

      {/* ── Modal Cut-Off Sisa Makanan Jam 15:00 ────────────────── */}
      <SisaMakananModal
        isOpen={showSisaMakanan}
        onClose={() => setShowSisaMakanan(false)}
        onSuccess={() => {
          const today = wibTimeInfo?.today ?? getTodayWib();
          setCompletedCutOffDate(today);
          try {
            window.sessionStorage.setItem('pos_sisa_makanan_completed_date', today);
          } catch {
            // Abaikan error sessionStorage di browser private mode
          }
          fetchProducts(search, activeCategory);
          void refreshPerishableCount();
        }}
      />

      {/* Modal Pengaturan / Ganti PIN Login Kasir */}
      {showPinModal && session?.employee && (
        <PinSecurityModal
          hasPin={Boolean(session.employee.hasPin)}
          employeeName={session.employee.fullName}
          employeeNim={session.employee.nim}
          onClose={() => setShowPinModal(false)}
          onSuccess={() => {
            setSession((prev) =>
              prev
                ? { ...prev, employee: { ...prev.employee, hasPin: true } }
                : prev,
            );
            setPinBannerDismissed(true);
            void fetchSession();
          }}
        />
      )}
    </div>
  );
}
