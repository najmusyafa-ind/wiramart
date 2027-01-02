'use client';

// ─────────────────────────────────────────────────────────────
// BarcodeDetector Web API — Shape Detection API
// Belum masuk TypeScript stdlib (TS 5.x). Deklarasi manual.
// Ref: https://wicg.github.io/shape-detection-api/
// ─────────────────────────────────────────────────────────────
interface DetectedBarcode {
  rawValue: string;
  format: string;
  boundingBox: DOMRectReadOnly;
  cornerPoints: ReadonlyArray<{ x: number; y: number }>;
}

declare class BarcodeDetector {
  static getSupportedFormats(): Promise<string[]>;
  constructor(options?: { formats?: string[] });
  detect(
    source:
      | HTMLVideoElement
      | HTMLImageElement
      | ImageBitmap
      | ImageData
      | HTMLCanvasElement,
  ): Promise<DetectedBarcode[]>;
}

import {
  Suspense, useState, useEffect, useId, useCallback, useRef,
} from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Plus, Boxes, Search, Package, Edit2, Trash2, Loader2, X, Tag,
  ScanLine, Camera, CameraOff, CheckCircle, AlertCircle,
  ClipboardList, ImageIcon, RefreshCw, AlertTriangle, History, MoreVertical,
} from 'lucide-react';
import UsulanProdukTab from './UsulanProdukTab';
import BatchStokTab from './BatchStokTab';
import RiwayatKoreksiStokTab from './RiwayatKoreksiStokTab';
import { getBundlePriceDisplay } from '@/lib/utils/helpers';

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────
type Category = { id: string; name: string };
type Product = {
  id: string;
  name: string;
  description?: string;
  costPrice: string;
  sellingPrice: string;
  stockQty: number;
  unit: string;
  isActive: boolean;
  isPerishable?: boolean;
  perishableType?: 'KONSINYASI' | 'BELI_LEPAS' | string | null;
  categoryId: string;
  categoryName: string;
  photoUrl?: string | null;
  barcode?: string | null;
};

type OpenFoodFactsResult = {
  status: number;
  product?: {
    product_name_id?: string;
    product_name?: string;
    brands?: string;
    quantity?: string;
  };
};

// ─────────────────────────────────────────────────────────────
// StokAdjModal — Koreksi stok manual
// ─────────────────────────────────────────────────────────────
function StokAdjModal({
  product,
  onClose,
  onSuccess,
}: {
  product: Product;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const uid = useId();
  const [qtyAfter, setQtyAfter] = useState(product.stockQty.toString());
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const diff = parseInt(qtyAfter) - product.stockQty;
  const diffLabel = isNaN(diff) ? '' : diff > 0 ? `+${diff}` : diff === 0 ? '±0' : `${diff}`;
  const diffColor = diff > 0 ? 'var(--color-success)' : diff < 0 ? 'var(--color-error)' : 'var(--color-text-muted)';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const qty = parseInt(qtyAfter);
    if (isNaN(qty) || qty < 0) { setError('Stok harus angka >= 0.'); return; }
    setLoading(true); setError('');
    try {
      const res = await fetch('/api/admin/stok-adjustment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: product.id, qtyAfter: qty, reason }),
      });
      const json = await res.json() as { success?: boolean; error?: string };
      if (res.ok && json.success) { onSuccess(); onClose(); }
      else setError(typeof json.error === 'string' ? json.error : 'Gagal menyesuaikan stok.');
    } catch { setError('Kesalahan jaringan.'); }
    finally { setLoading(false); }
  }

  return (
    <div
      role="dialog" aria-modal="true" aria-labelledby={`${uid}-adj-title`}
      style={{
        position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 'calc(var(--space-3) + env(safe-area-inset-top, 0px)) var(--space-3) calc(var(--space-3) + env(safe-area-inset-bottom, 0px))',
        backgroundColor: 'var(--color-overlay)', backdropFilter: 'blur(4px)',
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="card" style={{ width: '100%', maxWidth: 420, maxHeight: '90dvh', overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <div className="card-header" style={{ gap: 8 }}>
          <h2 id={`${uid}-adj-title`} className="card-title" style={{ fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minWidth: 0 }}>
            <ClipboardList size={16} aria-hidden="true" style={{ flexShrink: 0 }} /> Koreksi Stok — {product.name}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            style={{
              background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-muted)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              minWidth: 44, minHeight: 44, padding: 0, flexShrink: 0, borderRadius: 'var(--radius-md)',
            }}
          >
            <X size={18} />
          </button>
        </div>
        <div className="card-body" style={{ paddingBottom: 'calc(var(--space-5) + env(safe-area-inset-bottom, 0px))' }}>
          {error && <div className="alert alert-error" role="alert" style={{ marginBottom: 'var(--space-4)' }}>{error}</div>}
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            {/* Info stok saat ini */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: 'var(--space-3)', backgroundColor: 'var(--color-surface-alt)', borderRadius: 'var(--radius-md)' }}>
              <span style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)' }}>Stok saat ini</span>
              <strong style={{ fontSize: 'var(--text-lg)' }}>{product.stockQty} {product.unit}</strong>
            </div>
            <div className="form-group">
              <label htmlFor={`${uid}-qty`} className="form-label">Stok Baru *</label>
              <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
                <input id={`${uid}-qty`} type="number" inputMode="numeric" min="0" className="form-input" style={{ flex: 1, fontSize: 'var(--text-base)', minHeight: 44 }}
                  value={qtyAfter} onChange={(e) => setQtyAfter(e.target.value)} required disabled={loading} autoFocus />
                {qtyAfter !== '' && !isNaN(diff) && (
                  <span style={{ fontSize: 'var(--text-base)', fontWeight: 'var(--weight-bold)', color: diffColor, minWidth: 36, textAlign: 'right' }}>
                    {diffLabel}
                  </span>
                )}
              </div>
            </div>
            <div className="form-group">
              <label htmlFor={`${uid}-reason`} className="form-label">Alasan Koreksi *</label>
              <textarea id={`${uid}-reason`} className="form-input form-textarea" rows={3}
                style={{ fontSize: 'var(--text-base)', minHeight: 72 }}
                placeholder="Contoh: Stock opname, barang rusak, koreksi input awal..."
                value={reason} onChange={(e) => setReason(e.target.value)} required disabled={loading} maxLength={300} />
            </div>
            <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" onClick={onClose} className="btn btn-secondary" style={{ minHeight: 44 }} disabled={loading}>Batal</button>
              <button type="submit" className="btn btn-primary" disabled={loading || !reason.trim()} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minHeight: 44 }}>
                {loading ? <><Loader2 size={14} className="spin-icon" /> Menyimpan...</> : <><RefreshCw size={14} /> Simpan Koreksi</>}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// FotoUploadModal — Upload foto produk
// ─────────────────────────────────────────────────────────────
function FotoUploadModal({
  product,
  onClose,
  onSuccess,
}: {
  product: Product;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const uid = useId();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    setFile(f);
    if (f) setPreview(URL.createObjectURL(f));
    else setPreview(null);
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) { setError('Pilih file foto terlebih dahulu.'); return; }
    setLoading(true); setError('');
    try {
      const fd = new FormData();
      fd.append('foto', file);
      const res = await fetch(`/api/admin/produk/${product.id}/foto`, { method: 'POST', body: fd });
      const json = await res.json() as { success?: boolean; error?: string };
      if (res.ok && json.success) { onSuccess(); onClose(); }
      else setError(typeof json.error === 'string' ? json.error : 'Gagal upload foto.');
    } catch { setError('Kesalahan jaringan.'); }
    finally { setLoading(false); }
  }

  return (
    <div
      role="dialog" aria-modal="true" aria-labelledby={`${uid}-foto-title`}
      style={{
        position: 'fixed', inset: 0, zIndex: 1050, display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 'calc(var(--space-3) + env(safe-area-inset-top, 0px)) var(--space-3) calc(var(--space-3) + env(safe-area-inset-bottom, 0px))',
        backgroundColor: 'var(--color-overlay)', backdropFilter: 'blur(4px)',
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="card" style={{ width: '100%', maxWidth: 400, maxHeight: '90dvh', overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <div className="card-header" style={{ gap: 8 }}>
          <h2 id={`${uid}-foto-title`} className="card-title" style={{ fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minWidth: 0 }}>
            <ImageIcon size={16} aria-hidden="true" style={{ flexShrink: 0 }} /> Upload Foto — {product.name}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            style={{
              background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-muted)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              minWidth: 44, minHeight: 44, padding: 0, flexShrink: 0, borderRadius: 'var(--radius-md)',
            }}
          >
            <X size={18} />
          </button>
        </div>
        <div className="card-body" style={{ paddingBottom: 'calc(var(--space-5) + env(safe-area-inset-bottom, 0px))' }}>
          {error && <div className="alert alert-error" role="alert" style={{ marginBottom: 'var(--space-4)' }}>{error}</div>}
          <form onSubmit={handleUpload} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            {/* Preview */}
            {(preview ?? product.photoUrl) && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview ?? product.photoUrl!} alt="Preview foto produk"
                style={{ width: '100%', maxHeight: 200, objectFit: 'contain', borderRadius: 'var(--radius-md)', border: '1px solid var(--color-border)', backgroundColor: 'var(--color-surface-alt)' }} />
            )}
            {/* Drop zone */}
            <label htmlFor={`${uid}-foto-input`} style={{
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 'var(--space-2)', minHeight: 88,
              padding: 'var(--space-5)', border: `2px dashed ${file ? 'var(--color-primary)' : 'var(--color-border)'}`,
              borderRadius: 'var(--radius-md)', cursor: 'pointer', color: 'var(--color-text-muted)',
              backgroundColor: file ? 'var(--color-primary-surface)' : 'transparent',
              transition: 'background-color var(--duration-fast), border-color var(--duration-fast)',
            }}>
              <ImageIcon size={22} aria-hidden="true" />
              <span style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-medium)' }}>
                {file ? file.name : 'Klik untuk pilih foto produk'}
              </span>
              <span style={{ fontSize: 'var(--text-xs)' }}>JPEG, PNG, WebP — Maks 5MB</span>
            </label>
            <input ref={fileInputRef} id={`${uid}-foto-input`} type="file"
              accept="image/jpeg,image/jpg,image/png,image/webp" style={{ display: 'none' }}
              onChange={handleFileChange} aria-label="Upload foto produk" />
            <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" onClick={onClose} className="btn btn-secondary" style={{ minHeight: 44 }} disabled={loading}>Batal</button>
              <button type="submit" className="btn btn-primary" disabled={loading || !file} style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minHeight: 44 }}>
                {loading ? <><Loader2 size={14} className="spin-icon" /> Uploading...</> : <><ImageIcon size={14} /> Upload Foto</>}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// BarcodeScanner Modal Component
// Strategy: BarcodeDetector (native) first → quagga2 fallback
// ─────────────────────────────────────────────────────────────
type BarcodeScannerProps = {
  onDetected: (barcode: string, productName?: string) => void;
  onClose: () => void;
};

function BarcodeScanner({ onDetected, onClose }: BarcodeScannerProps) {
  const uid = useId();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const detectorRef = useRef<BarcodeDetector | null>(null);

  const [status, setStatus] = useState<'requesting' | 'scanning' | 'detected' | 'error'>('requesting');
  const [errorMsg, setErrorMsg] = useState('');
  const [fetchingOff, setFetchingOff] = useState(false);
  const [detectedCode, setDetectedCode] = useState('');

  const onDetectedRef = useRef(onDetected);
  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  // ── Handle barcode terdeteksi ────────────────────────────
  const handleBarcode = useCallback(async (code: string) => {
    // Stop kamera
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    setDetectedCode(code);
    setStatus('detected');
    setFetchingOff(true);

    // Fetch Open Food Facts
    let productName: string | undefined;
    try {
      const res = await fetch(
        `https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name_id,product_name,brands,quantity`,
        { signal: AbortSignal.timeout(5000) },
      );
      if (res.ok) {
        const data = await res.json() as OpenFoodFactsResult;
        if (data.status === 1 && data.product) {
          productName = data.product.product_name_id
            || data.product.product_name
            || (data.product.brands ? `${data.product.brands} (${data.product.quantity ?? ''})`.trim() : undefined);
        }
      }
    } catch {
      // Timeout atau tidak ada koneksi — lanjut tanpa nama produk
    } finally {
      setFetchingOff(false);
    }

    onDetectedRef.current(code, productName);
  }, []);

  // ── Scan loop (BarcodeDetector) ──────────────────────────
  const scanLoop = useCallback(() => {
    if (!videoRef.current || !detectorRef.current) return;
    const video = videoRef.current;

    async function detect() {
      if (video.readyState < 2) { rafRef.current = requestAnimationFrame(detect); return; }
      try {
        const barcodes = await detectorRef.current!.detect(video);
        if (barcodes.length > 0) {
          const code = barcodes[0]!.rawValue;
          handleBarcode(code);
          return;
        }
      } catch {
        // frame decode error — continue loop
      }
      rafRef.current = requestAnimationFrame(detect);
    }

    rafRef.current = requestAnimationFrame(detect);
  }, [handleBarcode]);

  // ── Quagga2 fallback (dynamic import) ───────────────────
  const startQuagga = useCallback(async () => {
    try {
      const Quagga = (await import('@ericblade/quagga2')).default;
      setStatus('scanning');

      Quagga.init(
        {
          inputStream: {
            type: 'LiveStream',
            target: videoRef.current!.parentElement as HTMLElement,
            constraints: { facingMode: 'environment', width: 1280, height: 720 },
          },
          decoder: {
            readers: ['ean_reader', 'ean_8_reader', 'code_128_reader', 'upc_reader'],
          },
        },
        (err: Error | null) => {
          if (err) { setErrorMsg('Gagal init scanner (Quagga2).'); setStatus('error'); return; }
          Quagga.start();
          // Biarkan TypeScript infer type dari QuaggaJSResultCallbackFunction
          Quagga.onDetected((result) => {
            const code = result.codeResult?.code ?? '';
            if (code) { Quagga.stop(); handleBarcode(code); }
          });
        },
      );
    } catch {
      setErrorMsg('Browser tidak mendukung Barcode Scanner. Gunakan Chrome atau Edge terbaru.');
      setStatus('error');
    }
  }, [handleBarcode]);

  // ── Mulai kamera ─────────────────────────────────────────
  useEffect(() => {
    let cancelled = false;

    async function startCamera() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
        });

        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        // Pilih engine: BarcodeDetector (native) atau quagga2 (fallback)
        if ('BarcodeDetector' in window) {
          const supported = await BarcodeDetector.getSupportedFormats();
          detectorRef.current = new BarcodeDetector({
            formats: supported.filter((f) =>
              ['ean_13', 'ean_8', 'qr_code', 'code_128', 'upc_a', 'upc_e'].includes(f),
            ),
          });
          setStatus('scanning');
          scanLoop();
        } else {
          // Fallback: quagga2 — tidak ada BarcodeDetector di browser ini
          await startQuagga();
        }
      } catch (err) {
        if (cancelled) return;
        const e = err as Error;
        if (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError') {
          setErrorMsg('Akses kamera ditolak. Izinkan kamera di pengaturan browser.');
        } else if (e.name === 'NotFoundError') {
          setErrorMsg('Kamera tidak ditemukan di perangkat ini.');
        } else {
          setErrorMsg(`Gagal membuka kamera: ${e.message}`);
        }
        setStatus('error');
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [scanLoop, startQuagga]);

  // ─────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${uid}-scanner-title`}
      style={{
        position: 'fixed', inset: 0, zIndex: 1100,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        backgroundColor: 'rgba(0,0,0,0.75)',
        backdropFilter: 'blur(6px)',
        padding: 'calc(var(--space-3) + env(safe-area-inset-top, 0px)) var(--space-3) calc(var(--space-3) + env(safe-area-inset-bottom, 0px))',
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="card"
        style={{ width: '100%', maxWidth: 460, maxHeight: '90dvh', overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}
      >
        {/* Header */}
        <div className="card-header" style={{ gap: 8 }}>
          <h2
            id={`${uid}-scanner-title`}
            className="card-title"
            style={{ fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minWidth: 0 }}
          >
            <ScanLine size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
            Scan Barcode Produk
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup scanner"
            style={{
              background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-muted)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              minWidth: 44, minHeight: 44, padding: 0, flexShrink: 0, borderRadius: 'var(--radius-md)',
            }}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Camera view */}
        <div style={{ position: 'relative', backgroundColor: '#000', aspectRatio: '4/3', overflow: 'hidden' }}>
          <video
            ref={videoRef}
            muted
            playsInline
            aria-label="Tampilan kamera untuk scan barcode"
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: status === 'error' ? 'none' : 'block' }}
          />

          {/* Scan frame overlay */}
          {status === 'scanning' && (
            <>
              {/* Corner brackets */}
              {[
                { top: '20%', left: '20%', borderTop: '3px solid', borderLeft: '3px solid' },
                { top: '20%', right: '20%', borderTop: '3px solid', borderRight: '3px solid' },
                { bottom: '20%', left: '20%', borderBottom: '3px solid', borderLeft: '3px solid' },
                { bottom: '20%', right: '20%', borderBottom: '3px solid', borderRight: '3px solid' },
              ].map((style, i) => (
                <div
                  key={i}
                  aria-hidden="true"
                  style={{
                    position: 'absolute', width: 28, height: 28,
                    borderColor: 'var(--color-primary)',
                    ...style,
                  }}
                />
              ))}
              {/* Animasi scan line */}
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: '20%', right: '20%',
                  height: 2,
                  backgroundColor: 'var(--color-primary)',
                  boxShadow: '0 0 8px var(--color-primary)',
                  animation: 'scanLine 2s ease-in-out infinite',
                  top: '20%',
                }}
              />
              <p
                style={{
                  position: 'absolute', bottom: 'var(--space-4)',
                  left: 0, right: 0, textAlign: 'center',
                  color: 'rgba(255,255,255,0.85)',
                  fontSize: 'var(--text-xs)',
                  textShadow: '0 1px 2px rgba(0,0,0,0.8)',
                }}
              >
                Arahkan kamera ke barcode produk
              </p>
            </>
          )}

          {/* Loading state */}
          {status === 'requesting' && (
            <div style={{
              position: 'absolute', inset: 0, display: 'flex',
              flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              gap: 'var(--space-3)', color: 'white',
            }}>
              <Camera size={36} aria-hidden="true" style={{ opacity: 0.7 }} />
              <span style={{ fontSize: 'var(--text-sm)' }}>Membuka kamera...</span>
            </div>
          )}

          {/* Error state */}
          {status === 'error' && (
            <div style={{
              padding: 'var(--space-6)',
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              gap: 'var(--space-3)', textAlign: 'center', minHeight: 200,
            }}>
              <CameraOff size={36} style={{ color: 'var(--color-error)', opacity: 0.7 }} aria-hidden="true" />
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-error)' }}>{errorMsg}</p>
            </div>
          )}

          {/* Detected state */}
          {status === 'detected' && (
            <div style={{
              position: 'absolute', inset: 0,
              display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
              gap: 'var(--space-3)', backgroundColor: 'rgba(0,0,0,0.7)',
            }}>
              {fetchingOff ? (
                <>
                  <Loader2 size={32} className="spin-icon" aria-hidden="true" style={{ color: 'white' }} />
                  <p style={{ color: 'white', fontSize: 'var(--text-sm)' }}>
                    Mencari data produk...
                  </p>
                </>
              ) : (
                <>
                  <CheckCircle size={36} aria-hidden="true" style={{ color: 'var(--color-success)' }} />
                  <p style={{ color: 'white', fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-semibold)' }}>
                    Barcode terdeteksi!
                  </p>
                  <code style={{ color: 'var(--color-primary)', fontSize: 'var(--text-xs)' }}>
                    {detectedCode}
                  </code>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="card-body" style={{ padding: 'var(--space-3) var(--space-4)', paddingBottom: 'calc(var(--space-3) + env(safe-area-inset-bottom, 0px))' }}>
          <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', textAlign: 'center' }}>
            Mendukung EAN-13, EAN-8, QR Code, Code 128, UPC
          </p>
        </div>
      </div>

      {/* Inline keyframes untuk scan line & fade */}
      <style>{`
        @keyframes scanLine {
          0%, 100% { top: 20%; opacity: 1; }
          50% { top: 70%; opacity: 0.8; }
        }
      `}</style>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// ProdukModal — tambah/edit produk
// prefillName + prefillBarcode untuk auto-fill dari barcode scanner
// ─────────────────────────────────────────────────────────────
function ProdukModal({
  onClose, onSuccess, categories, editData, prefillName, prefillBarcode, openedFromScanMatch,
}: {
  onClose: () => void;
  onSuccess: () => void;
  categories: Category[];
  editData?: Product | null;
  prefillName?: string;
  prefillBarcode?: string;
  openedFromScanMatch?: boolean;
}) {
  const uid = useId();
  const isEdit = !!editData;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const initialBarcode = (editData?.barcode ?? prefillBarcode ?? '').trim();
  const [barcodeMode, setBarcodeMode] = useState<'barcode' | 'non_barcode'>(
    initialBarcode ? 'barcode' : isEdit ? 'non_barcode' : prefillBarcode ? 'barcode' : 'barcode',
  );
  const [form, setForm] = useState({
    categoryId: editData?.categoryId ?? '',
    name: editData?.name ?? prefillName ?? '',
    description: editData?.description ?? '',
    barcode: initialBarcode,
    costPrice: editData?.costPrice ?? '',
    sellingPrice: editData?.sellingPrice ?? '',
    stockQty: editData?.stockQty?.toString() ?? '0',
    stockAdjustmentReason: '',
    unit: editData?.unit ?? 'pcs',
    isPerishable: Boolean(editData?.isPerishable),
    perishableType: (editData?.perishableType === 'BELI_LEPAS' ? 'BELI_LEPAS' : 'KONSINYASI') as 'KONSINYASI' | 'BELI_LEPAS',
  });

  // Update nama jika prefill berubah setelah mount (saat fetch OFF selesai)
  const [prevPrefillName, setPrevPrefillName] = useState(prefillName);
  if (prefillName !== prevPrefillName) {
    setPrevPrefillName(prefillName);
    if (prefillName && !isEdit) {
      setForm((f) => ({ ...f, name: f.name || prefillName }));
    }
  }

  // K2: Muat margin global toko
  const [globalMargin, setGlobalMargin] = useState<number>(20);
  useEffect(() => {
    fetch('/api/admin/pengaturan/operasional')
      .then((r) => r.json())
      .then((j: { success?: boolean; data?: { globalMarginPercentage?: number } }) => {
        if (j.success && typeof j.data?.globalMarginPercentage === 'number') {
          setGlobalMargin(j.data.globalMarginPercentage);
        }
      })
      .catch(() => {});
  }, []);

  function applyGlobalMargin() {
    const cost = parseFloat(form.costPrice);
    if (!isNaN(cost) && cost > 0) {
      const calculated = Math.ceil((cost * (1 + globalMargin / 100)) / 100) * 100;
      setForm((f) => ({ ...f, sellingPrice: calculated.toString() }));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const parsedCost = parseFloat(form.costPrice);
      const parsedSell = parseFloat(form.sellingPrice);
      const parsedStock = parseInt(form.stockQty, 10);
      const safeStockQty = Number.isNaN(parsedStock) || parsedStock < 0 ? 0 : parsedStock;
      const resolvedBarcode = barcodeMode === 'non_barcode' ? null : (form.barcode.trim() || null);

      if (Number.isNaN(parsedCost) || parsedCost < 0) {
        setError('Harga HPP wajib diisi angka >= 0.');
        return;
      }
      if (Number.isNaN(parsedSell) || parsedSell <= 0) {
        setError('Harga Jual wajib diisi angka > 0.');
        return;
      }

      const body = {
        categoryId: form.categoryId,
        name: form.name,
        description: form.description,
        barcode: resolvedBarcode,
        costPrice: parsedCost,
        sellingPrice: parsedSell,
        stockQty: safeStockQty,
        unit: form.unit,
        isPerishable: form.isPerishable,
        perishableType: form.perishableType,
        // Hanya relevan saat edit: server memakainya agar stok tak tertimpa angka basi
        ...(isEdit
          ? {
              expectedStockQty: editData!.stockQty,
              ...(form.stockAdjustmentReason.trim()
                ? { stockAdjustmentReason: form.stockAdjustmentReason.trim() }
                : {}),
            }
          : {}),
      };
      const res = await fetch(
        isEdit ? `/api/admin/produk/${editData!.id}` : '/api/admin/produk',
        { method: isEdit ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      );
      const json = await res.json() as { success?: boolean; error?: string };
      if (!res.ok || !json.success) {
        setError(typeof json.error === 'string' ? json.error : 'Gagal menyimpan');
        return;
      }
      onSuccess();
      onClose();
    } catch {
      setError('Kesalahan jaringan');
    } finally {
      setLoading(false);
    }
  }

  const margin = form.sellingPrice && form.costPrice
    ? parseFloat(form.sellingPrice) - parseFloat(form.costPrice)
    : null;
  const marginPct = margin !== null && parseFloat(form.sellingPrice) > 0
    ? ((margin / parseFloat(form.sellingPrice)) * 100).toFixed(1)
    : null;

  return (
    <div
      role="dialog" aria-modal="true" aria-labelledby={`${uid}-title`}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 'calc(var(--space-3) + env(safe-area-inset-top, 0px)) var(--space-3) calc(var(--space-3) + env(safe-area-inset-bottom, 0px))',
        backgroundColor: 'var(--color-overlay)',
        backdropFilter: 'blur(4px)', animation: 'fade-in 0.2s ease',
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="card" style={{ width: '100%', maxWidth: 520, margin: 0, maxHeight: '90dvh', overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <div className="card-header" style={{ gap: 8 }}>
          <h2 id={`${uid}-title`} className="card-title" style={{ fontSize: 'var(--text-base)', minWidth: 0 }}>
            {isEdit ? 'Edit Produk' : 'Tambah Produk Baru'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup form produk"
            style={{
              background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-muted)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              minWidth: 44, minHeight: 44, padding: 0, flexShrink: 0, borderRadius: 'var(--radius-md)',
            }}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="card-body" style={{ paddingBottom: 'calc(var(--space-5) + env(safe-area-inset-bottom, 0px))' }}>
          {error && (
            <div className="alert alert-error" role="alert" style={{ marginBottom: 'var(--space-4)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
              <AlertCircle size={14} aria-hidden="true" /> {error}
            </div>
          )}
          {/* Indikator produk ditemukan lewat Scan Barcode */}
          {openedFromScanMatch && isEdit && (
            <div style={{
              marginBottom: 'var(--space-4)',
              padding: 'var(--space-2) var(--space-3)',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--color-success-light)',
              color: 'var(--color-success)',
              fontSize: 'var(--text-xs)',
              display: 'flex', alignItems: 'center', gap: 'var(--space-2)',
              fontWeight: 'var(--weight-medium)',
            }}>
              <CheckCircle size={14} aria-hidden="true" />
              Produk ditemukan dari scan barcode. Anda bisa langsung edit data, harga, atau stok opname.
            </div>
          )}
          {/* Indikator prefill barcode */}
          {prefillName && !isEdit && (
            <div style={{
              marginBottom: 'var(--space-4)',
              padding: 'var(--space-2) var(--space-3)',
              borderRadius: 'var(--radius-md)',
              backgroundColor: 'var(--color-info-light)',
              color: 'var(--color-info)',
              fontSize: 'var(--text-xs)',
              display: 'flex', alignItems: 'center', gap: 'var(--space-2)',
            }}>
              <ScanLine size={13} aria-hidden="true" />
              Nama produk diisi otomatis dari Open Food Facts
            </div>
          )}
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            <div className="form-group">
              <label htmlFor={`${uid}-cat`} className="form-label">Kategori *</label>
              <select id={`${uid}-cat`} className="form-input form-select" value={form.categoryId}
                style={{ fontSize: 'var(--text-base)', minHeight: 44 }}
                onChange={(e) => setForm((f) => ({ ...f, categoryId: e.target.value }))} required disabled={loading}>
                <option value="">— Pilih Kategori —</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label htmlFor={`${uid}-name`} className="form-label">Nama Produk *</label>
              <input id={`${uid}-name`} type="text" className="form-input" placeholder="Contoh: Es Teh Manis"
                style={{ fontSize: 'var(--text-base)', minHeight: 44 }}
                value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required disabled={loading} />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))', gap: 'var(--space-3)' }}>
              <div className="form-group">
                <label htmlFor={`${uid}-hpp`} className="form-label">Harga HPP (Rp) *</label>
                <input id={`${uid}-hpp`} type="number" inputMode="numeric" min="0" step="100" className="form-input"
                  style={{ fontSize: 'var(--text-base)', minHeight: 44 }}
                  placeholder="2000" value={form.costPrice}
                  onChange={(e) => setForm((f) => ({ ...f, costPrice: e.target.value }))} required disabled={loading} />
              </div>
              <div className="form-group">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 4, marginBottom: 'var(--space-1)' }}>
                  <label htmlFor={`${uid}-sell`} className="form-label" style={{ margin: 0 }}>Harga Jual (Rp) *</label>
                  {parseFloat(form.costPrice) > 0 && (
                    <button
                      type="button"
                      onClick={applyGlobalMargin}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: 'var(--color-primary)',
                        fontSize: '0.75rem',
                        cursor: 'pointer',
                        fontWeight: 600,
                        minHeight: 44,
                        padding: '0 6px',
                        display: 'inline-flex',
                        alignItems: 'center',
                      }}
                      title={`Hitung otomatis: HPP + Margin ${globalMargin}%`}
                    >
                      Margin Global ({globalMargin}%)
                    </button>
                  )}
                </div>
                <input id={`${uid}-sell`} type="number" inputMode="numeric" min="0" step="100" className="form-input"
                  style={{ fontSize: 'var(--text-base)', minHeight: 44 }}
                  placeholder="5000" value={form.sellingPrice}
                  onChange={(e) => setForm((f) => ({ ...f, sellingPrice: e.target.value }))} required disabled={loading} />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 170px), 1fr))', gap: 'var(--space-3)' }}>
              <div className="form-group">
                <label htmlFor={`${uid}-stock`} className="form-label">
                  {isEdit ? 'Stok Saat Ini (Opname)' : 'Stok Awal'}
                </label>
                <input id={`${uid}-stock`} type="number" inputMode="numeric" min="0" className="form-input"
                  style={{ fontSize: 'var(--text-base)', minHeight: 44 }}
                  value={form.stockQty} onChange={(e) => setForm((f) => ({ ...f, stockQty: e.target.value }))} disabled={loading} />
              </div>
              <div className="form-group">
                <label htmlFor={`${uid}-unit`} className="form-label">Satuan</label>
                <input id={`${uid}-unit`} type="text" className="form-input" placeholder="pcs"
                  style={{ fontSize: 'var(--text-base)', minHeight: 44 }}
                  value={form.unit} onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))} disabled={loading} />
              </div>
            </div>
            {isEdit && !Number.isNaN(parseInt(form.stockQty, 10)) && parseInt(form.stockQty, 10) !== editData!.stockQty && (
              <div className="form-group">
                <label htmlFor={`${uid}-adj-reason`} className="form-label">
                  Alasan Perubahan Stok (Opname)
                </label>
                <input
                  id={`${uid}-adj-reason`}
                  type="text"
                  className="form-input"
                  placeholder="Contoh: Stok opname hari ini"
                  maxLength={300}
                  value={form.stockAdjustmentReason}
                  onChange={(e) => setForm((f) => ({ ...f, stockAdjustmentReason: e.target.value }))}
                  disabled={loading}
                  style={{ fontSize: 'var(--text-base)', minHeight: 44 }}
                />
              </div>
            )}
            {/* Jenis Produk: Berbarcode vs Non-Barcode */}
            <div className="form-group">
              <span className="form-label" style={{ display: 'block', marginBottom: 'var(--space-2)' }}>
                Jenis Identifikasi Produk
              </span>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-2)', marginBottom: 'var(--space-2)' }}>
                <button
                  type="button"
                  aria-pressed={barcodeMode === 'barcode'}
                  onClick={() => setBarcodeMode('barcode')}
                  disabled={loading}
                  className={`btn btn-sm ${barcodeMode === 'barcode' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontWeight: 600 }}
                >
                  <ScanLine size={14} aria-hidden="true" /> Produk Berbarcode
                </button>
                <button
                  type="button"
                  aria-pressed={barcodeMode === 'non_barcode'}
                  onClick={() => {
                    setBarcodeMode('non_barcode');
                    setForm((f) => ({ ...f, barcode: '' }));
                  }}
                  disabled={loading}
                  className={`btn btn-sm ${barcodeMode === 'non_barcode' ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ minHeight: 44, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontWeight: 600 }}
                >
                  <Package size={14} aria-hidden="true" /> Produk Non-Barcode
                </button>
              </div>
              {barcodeMode === 'barcode' ? (
                <>
                  <label htmlFor={`${uid}-barcode`} className="form-label" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                    <ScanLine size={13} aria-hidden="true" /> Kode Barcode <span style={{ fontWeight: 'var(--weight-normal)', color: 'var(--color-text-muted)', fontSize: 'var(--text-xs)' }}>(EAN-13 / Code128 — kosongkan jika belum ada)</span>
                  </label>
                  <input id={`${uid}-barcode`} type="text" className="form-input"
                    placeholder="Scan atau ketik kode barcode..."
                    value={form.barcode}
                    onChange={(e) => setForm((f) => ({ ...f, barcode: e.target.value }))}
                    disabled={loading}
                    style={{ fontFamily: 'var(--font-mono)', letterSpacing: 1, fontSize: 'var(--text-base)', minHeight: 44 }} />
                </>
              ) : (
                <div style={{
                  padding: '8px 12px',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--color-surface-alt)',
                  border: '1px solid var(--color-border)',
                  fontSize: 'var(--text-xs)',
                  color: 'var(--color-text-muted)',
                }}>
                  Produk akan disimpan sebagai <strong>Non-Barcode</strong> (tanpa kode barcode). Cocok untuk gorengan, makanan harian, atau jajanan curah.
                </div>
              )}
            </div>
            {/* Pengaturan Makanan Harian (Wajib Habis 1 Hari) */}
            <div
              style={{
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                border: form.isPerishable
                  ? '1.5px solid hsl(28 90% 55%)'
                  : '1px solid var(--color-border)',
                backgroundColor: form.isPerishable ? 'hsl(38 95% 96%)' : 'var(--color-surface)',
              }}
            >
              <label
                htmlFor={`${uid}-perishable`}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 'var(--space-2)',
                  cursor: 'pointer',
                  fontSize: 'var(--text-sm)',
                  fontWeight: 'var(--weight-semibold)',
                  color: 'var(--color-text)',
                }}
              >
                <input
                  id={`${uid}-perishable`}
                  type="checkbox"
                  checked={form.isPerishable}
                  onChange={(e) => setForm((f) => ({ ...f, isPerishable: e.target.checked }))}
                  disabled={loading}
                  style={{ width: 18, height: 18, marginTop: 2, flexShrink: 0 }}
                />
                <div>
                  <div>Makanan Harian (Wajib Habis di Hari yang Sama)</div>
                  <div
                    style={{
                      fontSize: 'var(--text-xs)',
                      fontWeight: 'var(--weight-normal)',
                      color: 'var(--color-text-muted)',
                      marginTop: 2,
                    }}
                  >
                    Aktifkan untuk nasi bungkus, gorengan, kue basah, atau jajanan titipan harian agar sisa stok otomatis di-reset menjadi 0 setiap pergantian hari.
                  </div>
                </div>
              </label>
              {form.isPerishable && (
                <div style={{ marginTop: 'var(--space-3)', paddingLeft: 26 }}>
                  <label
                    htmlFor={`${uid}-perishable-type`}
                    className="form-label"
                    style={{ fontSize: 'var(--text-xs)', marginBottom: 4 }}
                  >
                    Skema Kepemilikan Makanan Harian
                  </label>
                  <select
                    id={`${uid}-perishable-type`}
                    className="form-select"
                    value={form.perishableType}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        perishableType: e.target.value as 'KONSINYASI' | 'BELI_LEPAS',
                      }))
                    }
                    disabled={loading}
                    style={{ fontSize: 'var(--text-sm)', minHeight: 40 }}
                  >
                    <option value="KONSINYASI">Konsinyasi (Titipan Mitra / Supplier)</option>
                    <option value="BELI_LEPAS">Beli Lepas (Modal Toko)</option>
                  </select>
                </div>
              )}
            </div>
            {getBundlePriceDisplay(form.sellingPrice, form.unit).step > 1 && (
              <div
                style={{
                  padding: 'var(--space-3)',
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'hsl(214 95% 95%)',
                  border: '1px solid hsl(214 85% 80%)',
                  fontSize: 'var(--text-xs)',
                  color: 'hsl(214 85% 28%)',
                  fontWeight: 'var(--weight-medium)',
                }}
              >
                Paket Eceran Otomatis Aktif: Harga satuan Rp {parseFloat(form.sellingPrice).toLocaleString('id-ID')}/{form.unit} akan dijual per paket{' '}
                <strong>{getBundlePriceDisplay(form.sellingPrice, form.unit).primaryLabel}</strong> (dan{' '}
                <strong>{getBundlePriceDisplay(form.sellingPrice, form.unit).secondaryLabel}</strong>) di mesin kasir POS.
              </div>
            )}
            {margin !== null && marginPct !== null && (
              <div style={{
                padding: 'var(--space-3)', borderRadius: 'var(--radius-md)',
                backgroundColor: margin >= 0 ? 'var(--color-success-light)' : 'var(--color-error-light)',
                fontSize: 'var(--text-sm)',
                color: margin >= 0 ? 'var(--color-success)' : 'var(--color-error)',
              }}>
                {margin >= 0 ? 'Margin:' : 'Margin Minus:'} Rp {margin.toLocaleString('id-ID')} ({marginPct}%)
              </div>
            )}
            <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button type="button" onClick={onClose} className="btn btn-secondary" style={{ minHeight: 44 }} disabled={loading}>Batal</button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={loading}
                id={`${uid}-submit`}
                style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minHeight: 44 }}
              >
                {loading
                  ? <><Loader2 size={14} className="spin-icon" aria-hidden="true" /> Menyimpan...</>
                  : (isEdit ? 'Simpan' : 'Tambah Produk')
                }
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// Halaman Utama
// ─────────────────────────────────────────────────────────────
async function requestPendingProposalsCount(signal?: AbortSignal): Promise<number | null> {
  const res = await fetch('/api/admin/produk/usulan?status=PENDING', { signal });
  const j = await res.json();
  if (j.success && Array.isArray(j.data?.proposals)) {
    return j.data.proposals.length;
  }
  return null;
}

async function requestCriticalBatchCount(signal?: AbortSignal): Promise<number | null> {
  const res = await fetch('/api/admin/gudang/batch', { signal });
  const j = await res.json();
  if (j.success && j.data?.summary) {
    return (j.data.summary.expiredCount || 0) + (j.data.summary.expiring7Count || 0);
  }
  return null;
}

function ProdukPageContent() {
  const uid = useId();
  const searchParams = useSearchParams();
  const searchParamsKey = searchParams.toString();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState('');
  const [filterBarcodeType, setFilterBarcodeType] = useState<'all' | 'barcode' | 'non_barcode'>('all');
  const [showModal, setShowModal] = useState(false);
  const [editData, setEditData] = useState<Product | null>(null);
  const [openedFromScanMatch, setOpenedFromScanMatch] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // ── Confirm Dialog state (mengganti browser confirm()) ────
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; name: string } | null>(null);

  // ── Scanner state ────────────────────────────────────────
  const [showScanner, setShowScanner] = useState(false);
  const [scanPrefillName, setScanPrefillName] = useState<string | undefined>();
  const [scanPrefillBarcode, setScanPrefillBarcode] = useState<string | undefined>();

  // ── Stok Adjustment state ──────────────────────────────
  const [adjProduct, setAdjProduct] = useState<Product | null>(null);

  // ── Foto Upload state ──────────────────────────────────
  const [fotoProduct, setFotoProduct] = useState<Product | null>(null);
  const [openMenuState, setOpenMenuState] = useState<{
    product: Product;
    top: number;
    right: number;
  } | null>(null);

  const handleToggleActionMenu = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>, product: Product) => {
      if (openMenuState?.product.id === product.id) {
        setOpenMenuState(null);
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const estimatedMenuHeight = 204;
      const openUpward = window.innerHeight - rect.bottom < 214;
      const top = openUpward
        ? Math.max(8, rect.top - estimatedMenuHeight - 4)
        : Math.min(window.innerHeight - estimatedMenuHeight - 8, rect.bottom + 4);
      const right = Math.max(8, window.innerWidth - rect.right);
      setOpenMenuState({ product, top, right });
    },
    [openMenuState],
  );

  useEffect(() => {
    if (!openMenuState) return;
    const handleClose = () => setOpenMenuState(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuState(null);
    };
    window.addEventListener('scroll', handleClose, true);
    window.addEventListener('resize', handleClose);
    document.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('scroll', handleClose, true);
      window.removeEventListener('resize', handleClose);
      document.removeEventListener('keydown', handleKey);
    };
  }, [openMenuState]);

  // ── Low Stock Threshold & Summary (dari SSOT server /api/admin/produk) ──
  const [lowStockThreshold, setLowStockThreshold] = useState(5);
  const [stockSummary, setStockSummary] = useState<{
    totalActiveProducts: number;
    lowStockCount: number;
    outOfStockCount: number;
    withBarcodeCount?: number;
    nonBarcodeCount?: number;
  } | null>(null);

  // ── Tab state: Katalog vs Usulan Kasir (K8) vs Batch Stok (F3) ─────────────
  const [activeTab, setActiveTab] = useState<'katalog' | 'usulan' | 'batch' | 'riwayat_stok'>('katalog');
  const [filterHistoryProductId, setFilterHistoryProductId] = useState<string | null>(null);
  const [filterBatchProductName, setFilterBatchProductName] = useState<string>('');
  const [pendingProposalCount, setPendingProposalCount] = useState<number>(0);
  const [criticalBatchCount, setCriticalBatchCount] = useState<number>(0);

  const fetchPendingProposalsCount = useCallback(async () => {
    try {
      const count = await requestPendingProposalsCount();
      if (count !== null) setPendingProposalCount(count);
    } catch {}
  }, []);

  const fetchCriticalBatchCount = useCallback(async () => {
    try {
      const count = await requestCriticalBatchCount();
      if (count !== null) setCriticalBatchCount(count);
    } catch {}
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    requestPendingProposalsCount(controller.signal)
      .then((count) => {
        if (!controller.signal.aborted && count !== null) {
          setPendingProposalCount(count);
        }
      })
      .catch(() => {});

    requestCriticalBatchCount(controller.signal)
      .then((count) => {
        if (!controller.signal.aborted && count !== null) {
          setCriticalBatchCount(count);
        }
      })
      .catch(() => {});

    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const sp = new URLSearchParams(searchParamsKey);
    const tabParam = sp.get('tab');
    const validTab =
      tabParam === 'batch' || tabParam === 'usulan' || tabParam === 'riwayat_stok' || tabParam === 'katalog'
        ? tabParam
        : null;
    const qParam = sp.get('q') ?? sp.get('search');

    if (validTab || qParam !== null) {
      Promise.resolve().then(() => {
        if (cancelled) return;
        if (validTab) setActiveTab(validTab);
        if (qParam !== null) {
          setSearch(qParam);
          setFilterBatchProductName(qParam);
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, [searchParamsKey]);

  const fetchProducts = useCallback(async (
    q = '',
    cat = '',
    barcodeType: 'all' | 'barcode' | 'non_barcode' = 'all',
  ) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        q,
        ...(cat && { categoryId: cat }),
        ...(barcodeType !== 'all' && { barcodeType }),
      });
      const res = await fetch(`/api/admin/produk?${params}`);
      const json = await res.json() as {
        success?: boolean;
        data?: {
          products?: Product[];
          categories?: Category[];
          lowStockThreshold?: number;
          summary?: {
            totalActiveProducts: number;
            lowStockCount: number;
            outOfStockCount: number;
            withBarcodeCount?: number;
            nonBarcodeCount?: number;
          };
        };
      };
      if (res.ok && json.success) {
        setProducts(json.data?.products ?? []);
        setCategories(json.data?.categories ?? []);
        if (typeof json.data?.lowStockThreshold === 'number') {
          setLowStockThreshold(json.data.lowStockThreshold);
        }
        if (json.data?.summary) {
          setStockSummary(json.data.summary);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  // FIXED: satu useEffect dengan debounce 350ms menggantikan double fetch.
  // search='' + filterCat='' saat mount → initial load dengan debounce singkat.
  // Tidak ada lagi 2x fetch saat komponen pertama kali render.
  useEffect(() => {
    const t = setTimeout(() => fetchProducts(search, filterCat, filterBarcodeType), 350);
    return () => clearTimeout(t);
  }, [search, filterCat, filterBarcodeType, fetchProducts]);

  async function handleDelete(id: string, name: string) {
    // FIXED: gunakan state-based confirm dialog (menggantikan browser confirm())
    // Browser confirm() tidak aksesibel, tidak bisa di-style, tidak support screen reader.
    setConfirmDelete({ id, name });
  }

  async function executeDelete(id: string) {
    setDeletingId(id);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/admin/produk/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        const json = await res.json() as { error?: string };
        setDeleteError(json.error ?? 'Gagal menghapus produk. Coba lagi.');
        return;
      }
      fetchProducts(search, filterCat, filterBarcodeType);
    } catch {
      setDeleteError('Gagal menghapus produk. Periksa koneksi dan coba lagi.');
    } finally {
      setDeletingId(null);
      setConfirmDelete(null);
    }
  }

  // ── Scanner callback (Smart Opname: jika barcode sudah ada -> buka Edit; jika baru -> buka Tambah)
  async function handleBarcodeDetected(barcode: string, productName?: string) {
    setShowScanner(false);
    const cleanCode = barcode.trim();
    const normCode = cleanCode.toLowerCase();

    // 1. Cek pada daftar produk yang sudah dimuat
    let matched = products.find((p) => (p.barcode ?? '').trim().toLowerCase() === normCode) ?? null;

    // 2. Fallback query server bila sedang terfilter
    if (!matched && cleanCode) {
      try {
        const res = await fetch(`/api/admin/produk?q=${encodeURIComponent(cleanCode)}`);
        const json = await res.json() as { success?: boolean; data?: { products?: Product[] } };
        if (res.ok && json.success && Array.isArray(json.data?.products)) {
          matched =
            json.data.products.find((p) => (p.barcode ?? '').trim().toLowerCase() === normCode) ?? null;
        }
      } catch {
        // Fallback ke tambah baru bila gagal cek
      }
    }

    if (matched) {
      setEditData(matched);
      setOpenedFromScanMatch(true);
      setScanPrefillBarcode(undefined);
      setScanPrefillName(undefined);
      setShowModal(true);
      return;
    }

    setEditData(null);
    setOpenedFromScanMatch(false);
    setScanPrefillBarcode(cleanCode);
    setScanPrefillName(productName ?? '');
    setShowModal(true);
  }

  return (
    <>
      {/* ── Fixed Floating Action Menu (bebas clipping table-wrapper di tablet/desktop) */}
      {openMenuState && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setOpenMenuState(null)}
            style={{ position: 'fixed', inset: 0, zIndex: 1090 }}
          />
          <div
            role="menu"
            style={{
              position: 'fixed',
              top: openMenuState.top,
              right: openMenuState.right,
              minWidth: 180,
              background: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
              borderRadius: 10,
              boxShadow: '0 10px 25px rgba(15,23,42,0.16)',
              padding: 4,
              zIndex: 1100,
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetName = openMenuState.product.name;
                setOpenMenuState(null);
                setFilterBatchProductName(targetName);
                setActiveTab('batch');
              }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', minHeight: 44, padding: '8px 10px', border: 'none', background: 'none', borderRadius: 6, fontSize: 12, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer', textAlign: 'left' }}
            >
              <Boxes size={14} style={{ color: 'hsl(142 71% 38%)' }} /> Lihat Batch
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetId = openMenuState.product.id;
                setOpenMenuState(null);
                setFilterHistoryProductId(targetId);
                setActiveTab('riwayat_stok');
              }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', minHeight: 44, padding: '8px 10px', border: 'none', background: 'none', borderRadius: 6, fontSize: 12, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer', textAlign: 'left' }}
            >
              <History size={14} style={{ color: 'var(--color-primary)' }} /> Riwayat Stok
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetProduct = openMenuState.product;
                setOpenMenuState(null);
                setFotoProduct(targetProduct);
              }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', minHeight: 44, padding: '8px 10px', border: 'none', background: 'none', borderRadius: 6, fontSize: 12, fontWeight: 600, color: 'var(--color-text)', cursor: 'pointer', textAlign: 'left' }}
            >
              <ImageIcon size={14} /> Upload Foto
            </button>
            <div style={{ height: 1, background: 'var(--color-border)', margin: '2px 4px' }} />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetProduct = openMenuState.product;
                setOpenMenuState(null);
                handleDelete(targetProduct.id, targetProduct.name);
              }}
              disabled={deletingId === openMenuState.product.id}
              style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', minHeight: 44, padding: '8px 10px', border: 'none', background: 'none', borderRadius: 6, fontSize: 12, fontWeight: 600, color: 'var(--color-error)', cursor: 'pointer', textAlign: 'left' }}
            >
              <Trash2 size={14} /> Hapus Produk
            </button>
          </div>
        </>
      )}

      {/* ── Confirm Delete Dialog (a11y: mengganti browser confirm()) */}
      {confirmDelete && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-title"
          aria-describedby="confirm-delete-desc"
          style={{
            position: 'fixed', inset: 0, zIndex: 1000,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: 'calc(var(--space-3) + env(safe-area-inset-top, 0px)) var(--space-3) calc(var(--space-3) + env(safe-area-inset-bottom, 0px))',
            backgroundColor: 'var(--color-backdrop-blur)',
            backdropFilter: 'blur(8px)',
            animation: 'fade-in 0.15s ease',
          }}
        >
          <div className="card" style={{ maxWidth: 420, width: '100%', maxHeight: '90dvh', overflowY: 'auto', WebkitOverflowScrolling: 'touch', boxShadow: 'var(--shadow-xl)' }}>
            <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)', padding: 'var(--space-5)', paddingBottom: 'calc(var(--space-5) + env(safe-area-inset-bottom, 0px))' }}>
              <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'flex-start' }}>
                <AlertTriangle size={24} style={{ color: 'var(--color-error)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                <div>
                  <p id="confirm-delete-title" style={{ fontWeight: 'var(--weight-semibold)', marginBottom: 'var(--space-1)' }}>
                    Hapus Produk?
                  </p>
                  <p id="confirm-delete-desc" style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)' }}>
                    Produk <strong>&ldquo;{confirmDelete.name}&rdquo;</strong> akan disembunyikan dari kasir.
                    Data histori transaksi tetap tersimpan.
                  </p>
                </div>
              </div>
              {deleteError && (
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-error)', background: 'var(--color-error-light)', padding: 'var(--space-2) var(--space-3)', borderRadius: 'var(--radius-sm)' }}>
                  {deleteError}
                </p>
              )}
              <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => { setConfirmDelete(null); setDeleteError(null); }}
                  className="btn btn-secondary"
                  style={{ minHeight: 44 }}
                  disabled={deletingId === confirmDelete.id}
                  autoFocus
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => executeDelete(confirmDelete.id)}
                  className="btn btn-danger"
                  style={{ minHeight: 44 }}
                  disabled={deletingId === confirmDelete.id}
                >
                  {deletingId === confirmDelete.id
                    ? <><Loader2 size={15} className="spin-icon" aria-hidden="true" /> Menghapus...</>
                    : 'Ya, Hapus'
                  }
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Scanner Modal */}
      {showScanner && (
        <BarcodeScanner
          onDetected={handleBarcodeDetected}
          onClose={() => setShowScanner(false)}
        />
      )}

      {/* ── Produk Modal */}
      {showModal && (
        <ProdukModal
          categories={categories}
          editData={editData}
          prefillName={scanPrefillName}
          prefillBarcode={scanPrefillBarcode}
          openedFromScanMatch={openedFromScanMatch}
          onClose={() => {
            setShowModal(false);
            setOpenedFromScanMatch(false);
            setScanPrefillName(undefined);
            setScanPrefillBarcode(undefined);
          }}
          onSuccess={() => fetchProducts(search, filterCat, filterBarcodeType)}
        />
      )}

      {/* ── Stok Adjustment Modal */}
      {adjProduct && (
        <StokAdjModal
          product={adjProduct}
          onClose={() => setAdjProduct(null)}
          onSuccess={() => fetchProducts(search, filterCat, filterBarcodeType)}
        />
      )}

      {/* ── Foto Upload Modal */}
      {fotoProduct && (
        <FotoUploadModal
          product={fotoProduct}
          onClose={() => setFotoProduct(null)}
          onSuccess={() => fetchProducts(search, filterCat, filterBarcodeType)}
        />
      )}

      <div>
        {/* Header */}
        <div className="page-header">
          <div>
            <h1 className="page-title">Manajemen Produk</h1>
            <p className="page-subtitle">{products.length} produk ditemukan</p>
          </div>
          <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
            <button
              type="button"
              id={`${uid}-scan-barcode`}
              onClick={() => { setScanPrefillName(undefined); setShowScanner(true); }}
              className="btn btn-secondary"
              style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minHeight: '44px' }}
            >
              <ScanLine size={16} aria-hidden="true" />
              Scan Barcode
            </button>
            <button
              type="button"
              id="btn-tambah-produk"
              onClick={() => {
                setEditData(null);
                setOpenedFromScanMatch(false);
                setScanPrefillName(undefined);
                setScanPrefillBarcode(undefined);
                setShowModal(true);
              }}
              className="btn btn-primary"
              style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minHeight: '44px' }}
            >
              <Plus size={16} aria-hidden="true" />
              Tambah Produk
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="rep-tabs" role="tablist" aria-label="Menu produk">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'katalog'}
            onClick={() => setActiveTab('katalog')}
            className={`rep-tab ${activeTab === 'katalog' ? 'active' : ''}`}
          >
            <Package size={15} /> Katalog ({products.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'usulan'}
            onClick={() => setActiveTab('usulan')}
            className={`rep-tab ${activeTab === 'usulan' ? 'active' : ''}`}
          >
            Usulan Kasir
            {pendingProposalCount > 0 && (
              <span style={{
                background: 'var(--color-error)',
                color: '#fff',
                fontSize: 10,
                fontWeight: 800,
                padding: '1px 6px',
                borderRadius: 9999,
              }}>
                {pendingProposalCount}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'riwayat_stok'}
            onClick={() => { setFilterHistoryProductId(null); setActiveTab('riwayat_stok'); }}
            className={`rep-tab ${activeTab === 'riwayat_stok' ? 'active' : ''}`}
          >
            <History size={15} /> Riwayat Koreksi
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'batch'}
            onClick={() => setActiveTab('batch')}
            className={`rep-tab ${activeTab === 'batch' ? 'active' : ''}`}
          >
            Batch &amp; Kedaluwarsa
            {criticalBatchCount > 0 && (
              <span style={{
                background: 'var(--color-error)',
                color: '#fff',
                fontSize: 10,
                fontWeight: 800,
                padding: '1px 6px',
                borderRadius: 9999,
              }}>
                {criticalBatchCount}
              </span>
            )}
          </button>
        </div>

        {activeTab === 'usulan' ? (
          <UsulanProdukTab
            onApproved={() => {
              fetchProducts(search, filterCat, filterBarcodeType);
              fetchPendingProposalsCount();
            }}
          />
        ) : activeTab === 'batch' ? (
          <BatchStokTab
            initialSearch={filterBatchProductName}
            onBatchUpdated={() => {
              fetchProducts(search, filterCat, filterBarcodeType);
              fetchCriticalBatchCount();
            }}
          />
        ) : activeTab === 'riwayat_stok' ? (
          <RiwayatKoreksiStokTab
            filterProductId={filterHistoryProductId}
            onResetFilter={() => setFilterHistoryProductId(null)}
          />
        ) : (
          <>
            {/* Filter bar */}
        <div className="card" style={{ marginBottom: 'var(--space-4)' }}>
          <div className="card-body" style={{ padding: 'var(--space-3) var(--space-4)', display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            <div style={{ display: 'flex', gap: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'center' }}>
              <div className="form-input-icon" style={{ flex: '1 1 200px', minWidth: 0 }}>
                <Search size={16} className="form-input-icon__icon" aria-hidden="true" />
                <input
                  type="search"
                  className="form-input form-input-icon__input"
                  placeholder="Cari nama atau barcode produk..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  aria-label="Cari produk"
                  style={{ fontSize: 'var(--text-base)', minHeight: 44 }}
                />
              </div>
              <select
                id={`${uid}-filter-cat`}
                className="form-input form-select"
                style={{ flex: '1 1 180px', maxWidth: '100%', minWidth: 160, fontSize: 'var(--text-base)', minHeight: 44 }}
                value={filterCat}
                onChange={(e) => setFilterCat(e.target.value)}
                aria-label="Filter kategori"
              >
                <option value="">Semua Kategori</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            {/* Filter cepat Berbarcode vs Non-Barcode untuk Stok Opname */}
            <div className="rep-chip-bar">
              <button
                type="button"
                aria-pressed={filterBarcodeType === 'all'}
                onClick={() => setFilterBarcodeType('all')}
                className={`rep-chip ${filterBarcodeType === 'all' ? 'active' : ''}`}
              >
                Semua ({stockSummary?.totalActiveProducts ?? products.length})
              </button>
              <button
                type="button"
                aria-pressed={filterBarcodeType === 'barcode'}
                onClick={() => setFilterBarcodeType('barcode')}
                className={`rep-chip ${filterBarcodeType === 'barcode' ? 'active' : ''}`}
              >
                <ScanLine size={13} aria-hidden="true" />
                Berbarcode{typeof stockSummary?.withBarcodeCount === 'number' ? ` (${stockSummary.withBarcodeCount})` : ''}
              </button>
              <button
                type="button"
                aria-pressed={filterBarcodeType === 'non_barcode'}
                onClick={() => setFilterBarcodeType('non_barcode')}
                className={`rep-chip ${filterBarcodeType === 'non_barcode' ? 'active' : ''}`}
              >
                <Package size={13} aria-hidden="true" />
                Non-Barcode{typeof stockSummary?.nonBarcodeCount === 'number' ? ` (${stockSummary.nonBarcodeCount})` : ''}
              </button>
            </div>
          </div>
        </div>

        {/* Products table */}
        {/* aria-live="polite": screen reader announce saat konten berubah (loading → hasil) */}
        {/* Low / Out of Stock Banner (ringkasan server agar akurat lintas semua produk aktif) */}
        {!loading && (() => {
          const outCount = stockSummary?.outOfStockCount ?? products.filter((p) => p.isActive && p.stockQty === 0).length;
          const lowCount = stockSummary?.lowStockCount ?? products.filter((p) => p.isActive && p.stockQty > 0 && p.stockQty <= lowStockThreshold).length;
          if (outCount === 0 && lowCount === 0) return null;
          const hasOutOfStock = outCount > 0;
          return (
            <div role="alert" style={{
              display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-3)',
              padding: 'var(--space-3) var(--space-4)',
              background: hasOutOfStock ? 'var(--color-error-light)' : 'var(--color-warning-light)',
              border: `1px solid ${hasOutOfStock ? 'var(--color-error)' : 'var(--color-warning)'}`,
              borderRadius: 'var(--radius-lg)',
              marginBottom: 'var(--space-3)',
              fontSize: 'var(--text-sm)',
            }}>
              <AlertTriangle size={16} style={{ color: hasOutOfStock ? 'var(--color-error)' : 'var(--color-accent-text)', flexShrink: 0 }} aria-hidden="true" />
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                {outCount > 0 && (
                  <span style={{ color: 'var(--color-error)', fontWeight: 'var(--weight-semibold)' }}>
                    {outCount} produk stok habis (0 unit)
                  </span>
                )}
                {outCount > 0 && lowCount > 0 && (
                  <span style={{ color: 'var(--color-text-muted)' }}>·</span>
                )}
                {lowCount > 0 && (
                  <span style={{ color: 'var(--color-accent-text)', fontWeight: 'var(--weight-semibold)' }}>
                    {lowCount} produk stok menipis (1–{lowStockThreshold} unit)
                  </span>
                )}
              </div>
              <span style={{ color: 'var(--color-text-muted)', fontSize: 'var(--text-xs)', marginLeft: 'auto' }}>
                Segera ajukan pengisian stok
              </span>
            </div>
          );
        })()}
        <div className="card" aria-live="polite" aria-busy={loading}>
          {loading ? (
            <div className="card-body" style={{ textAlign: 'center', padding: 'var(--space-12)', color: 'var(--color-text-muted)' }}>
              <Loader2 size={32} className="spin-icon" style={{ margin: '0 auto' }} aria-hidden="true" />
              <p style={{ fontSize: 'var(--text-sm)', marginTop: 'var(--space-3)' }} role="status">Memuat produk...</p>
            </div>
          ) : products.length === 0 ? (
            <div className="card-body" style={{ textAlign: 'center', padding: 'var(--space-12)', color: 'var(--color-text-muted)' }}>
              <Package size={40} style={{ margin: '0 auto var(--space-4)', opacity: 0.3 }} aria-hidden="true" />
              <p style={{ fontSize: 'var(--text-sm)' }}>
                {search ? `Tidak ada produk untuk "${search}"` : 'Belum ada produk. Tambah produk pertama!'}
              </p>
            </div>
          ) : (
            <>
            <div className="table-wrapper rep-desktop-only" style={{ borderRadius: 0, border: 'none', boxShadow: 'none', WebkitOverflowScrolling: 'touch', overflowX: 'auto' }}>
              <table className="table" aria-label="Daftar produk">
                <thead>
                  <tr>
                    <th scope="col">Produk</th>
                    <th scope="col">Kategori</th>
                    <th scope="col" className="text-right">HPP</th>
                    <th scope="col" className="text-right">Harga Jual</th>
                    <th scope="col" className="text-right">Stok</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 'var(--weight-medium)' }}>{p.name}</span>
                          {p.isPerishable && (
                            <span
                              style={{
                                fontSize: '0.68rem',
                                fontWeight: 700,
                                padding: '2px 7px',
                                borderRadius: 999,
                                backgroundColor: 'hsl(38 95% 92%)',
                                color: 'hsl(28 90% 30%)',
                                border: '1px solid hsl(38 90% 75%)',
                              }}
                            >
                              Makanan Harian
                            </span>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 3 }}>
                          {p.barcode && p.barcode.trim() ? (
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                fontSize: '0.7rem',
                                fontFamily: 'var(--font-mono)',
                                color: 'var(--color-text-muted)',
                                backgroundColor: 'var(--color-surface-alt)',
                                border: '1px solid var(--color-border)',
                                borderRadius: 4,
                                padding: '1px 6px',
                              }}
                            >
                              <ScanLine size={10} aria-hidden="true" />
                              {p.barcode}
                            </span>
                          ) : (
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                fontSize: '0.68rem',
                                fontWeight: 600,
                                color: 'hsl(215 16% 42%)',
                                backgroundColor: 'hsl(210 40% 96%)',
                                border: '1px solid hsl(214 32% 88%)',
                                borderRadius: 4,
                                padding: '1px 6px',
                              }}
                            >
                              Non-Barcode
                            </span>
                          )}
                        </div>
                        {p.description && (
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', marginTop: 2 }}>
                            {p.description}
                          </div>
                        )}
                      </td>
                      <td>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                          <Tag size={11} aria-hidden="true" /> {p.categoryName}
                        </span>
                      </td>
                      <td className="text-right" style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)' }}>
                        Rp {parseFloat(p.costPrice).toLocaleString('id-ID')}
                      </td>
                      <td className="text-right" style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-semibold)', color: 'var(--color-primary)' }}>
                        {(() => {
                          const bundle = getBundlePriceDisplay(p.sellingPrice, p.unit);
                          if (bundle.step > 1) {
                            return (
                              <div>
                                <div>{bundle.primaryLabel}</div>
                                <div style={{ fontSize: '0.68rem', color: 'var(--color-text-muted)', fontWeight: 'var(--weight-normal)' }}>
                                  @Rp {bundle.unitPrice.toLocaleString('id-ID')}/{p.unit}
                                </div>
                              </div>
                            );
                          }
                          return <>Rp {parseFloat(p.sellingPrice).toLocaleString('id-ID')}</>;
                        })()}
                      </td>
                      <td className="text-right">
                        {(() => {
                          const isOut = p.isActive && p.stockQty === 0;
                          const isLow = p.isActive && p.stockQty > 0 && p.stockQty <= lowStockThreshold;
                          return (
                            <span style={{
                              color: isOut ? 'var(--color-error)' : isLow ? 'var(--color-accent-text)' : 'inherit',
                              fontWeight: isOut || isLow ? 'var(--weight-bold)' : undefined,
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 'var(--space-1)',
                            }}>
                              {/* FIXED: ikon + teks terpisah antara Habis vs Menipis (WCAG color-contrast) */}
                              {(isOut || isLow) && (
                                <AlertTriangle size={12} aria-hidden="true" />
                              )}
                              {p.stockQty} {p.unit}
                              {isOut && (
                                <span style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-semibold)', marginLeft: 2 }}>
                                  (Habis)
                                </span>
                              )}
                              {isLow && (
                                <span style={{ fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-medium)', marginLeft: 2 }}>
                                  (Menipis)
                                </span>
                              )}
                            </span>
                          );
                        })()}
                      </td>
                      <td>
                        <span className={`badge ${p.isActive ? 'badge-success' : 'badge-error'}`}>
                          {p.isActive ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', alignItems: 'center' }}>
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuState(null);
                                setEditData(p);
                                setOpenedFromScanMatch(false);
                                setScanPrefillName(undefined);
                                setScanPrefillBarcode(undefined);
                                setShowModal(true);
                              }}
                              className="btn btn-secondary btn-sm"
                              title={`Edit produk ${p.name}`}
                              aria-label={`Edit produk ${p.name}`}
                              style={{ minHeight: 36, padding: '4px 10px', fontSize: '0.76rem', gap: 4 }}
                            >
                              <Edit2 size={13} aria-hidden="true" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => { setOpenMenuState(null); setAdjProduct(p); }}
                              className="btn btn-ghost btn-sm"
                              title={`Koreksi stok ${p.name}`}
                              aria-label={`Koreksi stok ${p.name}`}
                              style={{ color: 'var(--color-info)', minHeight: 36, padding: '4px 9px', fontSize: '0.76rem', gap: 4, border: '1px solid var(--color-border)' }}
                            >
                              <ClipboardList size={13} aria-hidden="true" /> Stok
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleToggleActionMenu(e, p)}
                              className="btn btn-ghost btn-sm"
                              aria-haspopup="menu"
                              aria-expanded={openMenuState?.product.id === p.id}
                              aria-label={`Aksi lainnya untuk ${p.name}`}
                              title="Aksi lainnya"
                              style={{ minWidth: 44, minHeight: 44, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                            >
                              <MoreVertical size={16} aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards — Katalog Produk */}
            <div className="rep-mobile-only" style={{ padding: 'var(--space-3)' }}>
              {products.map((p) => {
                const isOut = p.isActive && p.stockQty === 0;
                const isLow = p.isActive && p.stockQty > 0 && p.stockQty <= lowStockThreshold;
                const bundle = getBundlePriceDisplay(p.sellingPrice, p.unit);
                return (
                  <div key={p.id} className="rep-mcard">
                    <div className="rep-mcard__top">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--color-text)' }}>
                          {p.name}
                        </div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--color-text-muted)', marginTop: 2 }}>
                          {p.categoryName} · {p.barcode && p.barcode.trim() ? p.barcode : 'Non-Barcode'}
                        </div>
                      </div>
                      <span className={`badge ${p.isActive ? 'badge-success' : 'badge-error'}`} style={{ fontSize: '0.66rem', flexShrink: 0 }}>
                        {p.isActive ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </div>

                    <div className="rep-mcard__grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
                      <div>
                        <div className="rep-mcard__k">HPP</div>
                        <div className="rep-mcard__v">Rp {parseFloat(p.costPrice).toLocaleString('id-ID')}</div>
                      </div>
                      <div>
                        <div className="rep-mcard__k">Harga Jual</div>
                        <div className="rep-mcard__v" style={{ color: 'var(--color-primary)' }}>
                          {bundle.step > 1 ? bundle.primaryLabel : `Rp ${parseFloat(p.sellingPrice).toLocaleString('id-ID')}`}
                        </div>
                      </div>
                      <div>
                        <div className="rep-mcard__k">Stok</div>
                        <div
                          className="rep-mcard__v"
                          style={{ color: isOut ? 'var(--color-error)' : isLow ? 'var(--color-accent-text)' : '#0f172a' }}
                        >
                          {p.stockQty} {p.unit}
                          {isOut ? ' (Habis)' : isLow ? ' (Tipis)' : ''}
                        </div>
                      </div>
                    </div>

                    <div className="rep-mcard__actions">
                      <button
                        type="button"
                        onClick={() => {
                          setEditData(p);
                          setOpenedFromScanMatch(false);
                          setScanPrefillName(undefined);
                          setScanPrefillBarcode(undefined);
                          setShowModal(true);
                        }}
                        className="btn btn-secondary btn-sm"
                        style={{ minHeight: 36, padding: '4px 10px', fontSize: '0.75rem', gap: 4 }}
                      >
                        <Edit2 size={13} /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setAdjProduct(p)}
                        className="btn btn-secondary btn-sm"
                        style={{ minHeight: 36, padding: '4px 10px', fontSize: '0.75rem', gap: 4 }}
                      >
                        <ClipboardList size={13} /> Stok
                      </button>
                      <button
                        type="button"
                        onClick={() => setFotoProduct(p)}
                        style={{ minHeight: 36, padding: '4px 10px', borderRadius: 8, fontSize: '0.75rem', fontWeight: 600, border: '1px solid var(--color-border)', background: '#fff', color: 'var(--color-text)', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}
                      >
                        <ImageIcon size={13} /> Foto
                      </button>
                      <button
                        type="button"
                        onClick={() => { setFilterBatchProductName(p.name); setActiveTab('batch'); }}
                        style={{ minHeight: 36, padding: '4px 10px', borderRadius: 8, fontSize: '0.75rem', fontWeight: 600, border: '1px solid var(--color-border)', background: '#fff', color: 'var(--color-text)', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}
                      >
                        <Boxes size={13} /> Batch
                      </button>
                      <button
                        type="button"
                        onClick={() => { setFilterHistoryProductId(p.id); setActiveTab('riwayat_stok'); }}
                        style={{ minHeight: 36, padding: '4px 10px', borderRadius: 8, fontSize: '0.75rem', fontWeight: 600, border: '1px solid var(--color-border)', background: '#fff', color: 'var(--color-text)', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}
                      >
                        <History size={13} /> Riwayat
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(p.id, p.name)}
                        disabled={deletingId === p.id}
                        style={{ minHeight: 36, padding: '4px 10px', borderRadius: 8, fontSize: '0.75rem', fontWeight: 600, border: '1px solid hsl(0 72% 82%)', background: 'hsl(0 84% 97%)', color: 'hsl(0 72% 40%)', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', marginLeft: 'auto' }}
                      >
                        <Trash2 size={13} /> Hapus
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            </>
          )}
        </div>
        </>
        )}
      </div>
    </>
  );
}

export default function ProdukPage() {
  return (
    <Suspense
      fallback={
        <div style={{ padding: 'var(--space-6)', color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
          Memuat halaman Produk...
        </div>
      }
    >
      <ProdukPageContent />
    </Suspense>
  );
}
