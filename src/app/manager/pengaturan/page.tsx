'use client';

import { useState, useEffect, useId, useRef } from 'react';
import {
  Settings,
  Store,
  Wrench,
  QrCode,
  Loader2,
  Upload,
  CheckCircle,
  AlertCircle,
  Power,
  X,
  Eye,
  Database,
  Download,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  Percent,
} from 'lucide-react';

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────
type FeedbackStatus = 'idle' | 'loading' | 'success' | 'error';

// ─────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────
export default function PengaturanPage() {
  const uid = useId();
  const qrFileInputRef = useRef<HTMLInputElement>(null);

  // ── Maintenance state ──────────────────────────────────────
  const [maintenanceOn, setMaintenanceOn] = useState(false);
  const [maintenanceMsg, setMaintenanceMsg] = useState('');
  const [maintenanceStatus, setMaintenanceStatus] = useState<FeedbackStatus>('idle');

  // ── Info Toko state ────────────────────────────────────────
  const [tokoNama, setTokoNama] = useState('');
  const [tokoAlamat, setTokoAlamat] = useState('');
  const [tokoTelp, setTokoTelp] = useState('');
  const [tokoStatus, setTokoStatus] = useState<FeedbackStatus>('idle');

  // ── QRIS state ─────────────────────────────────────────────
  const [qrisBank, setQrisBank] = useState('');
  const [qrisName, setQrisName] = useState('');
  const [qrisActive, setQrisActive] = useState(false);
  const [qrisFile, setQrisFile] = useState<File | null>(null);
  const [qrisPreview, setQrisPreview] = useState<string | null>(null);
  const [qrisCurrentUrl, setQrisCurrentUrl] = useState<string | null>(null);
  const [qrisStatus, setQrisStatus] = useState<FeedbackStatus>('idle');
  const [qrisError, setQrisError] = useState<string>('');

  // ── Pengaturan Operasional state ────────────────────────────
  const [attendanceTolerance, setAttendanceTolerance] = useState(30);
  const [lowStockThreshold, setLowStockThreshold] = useState(5);
  const [globalMarginPercentage, setGlobalMarginPercentage] = useState(20);
  const [operasionalStatus, setOperasionalStatus] = useState<FeedbackStatus>('idle');

  // ── Database Backup & Restore state ─────────────────────────
  const [backupLoading, setBackupLoading] = useState(false);
  const [backupFeedback, setBackupFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
    checksum?: string;
  } | null>(null);

  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restorePayload, setRestorePayload] = useState<Record<string, unknown> | null>(null);
  const [restoreInspect, setRestoreInspect] = useState<{
    timestamp: string;
    tablesCount: number;
    totalRows: number;
    checksum: string;
    createdByName: string;
  } | null>(null);
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [restoreConfirmText, setRestoreConfirmText] = useState('');
  const [restoreLoading, setRestoreLoading] = useState(false);
  const [restoreFeedback, setRestoreFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
    rows?: number;
    duration?: number;
  } | null>(null);
  const restoreFileInputRef = useRef<HTMLInputElement>(null);

  // ── Fetch initial state ────────────────────────────────────
  useEffect(() => {
    // Fetch maintenance
    fetch('/api/maintenance/status')
      .then((r) => r.json())
      .then((json: { isMaintenance?: boolean; message?: string }) => {
        if (typeof json.isMaintenance === 'boolean') {
          setMaintenanceOn(json.isMaintenance);
          setMaintenanceMsg(json.message ?? '');
        }
      })
      .catch(() => {});

    // Fetch Info Toko
    fetch('/api/admin/pengaturan/toko')
      .then((r) => r.json())
      .then((json: { success?: boolean; data?: { storeName?: string; storeAddress?: string; storePhone?: string } }) => {
        if (json.success && json.data) {
          setTokoNama(json.data.storeName ?? '');
          setTokoAlamat(json.data.storeAddress ?? '');
          setTokoTelp(json.data.storePhone ?? '');
        }
      })
      .catch(() => {});

    // Fetch QRIS settings
    fetch('/api/admin/pengaturan/qris')
      .then((r) => r.json())
      .then((json: { success?: boolean; data?: { bankName?: string; accountName?: string; isActive?: boolean; qrImageUrl?: string | null } }) => {
        if (json.success && json.data) {
          setQrisBank(json.data.bankName ?? '');
          setQrisName(json.data.accountName ?? '');
          setQrisActive(json.data.isActive ?? false);
          setQrisCurrentUrl(json.data.qrImageUrl ?? null);
        }
      })
      .catch(() => {});

    // Fetch Pengaturan Operasional
    fetch('/api/admin/pengaturan/operasional')
      .then((r) => r.json())
      .then((json: { success?: boolean; data?: { attendanceTolerance?: number; lowStockThreshold?: number; globalMarginPercentage?: number } }) => {
        if (json.success && json.data) {
          setAttendanceTolerance(json.data.attendanceTolerance ?? 30);
          setLowStockThreshold(json.data.lowStockThreshold ?? 5);
          if (json.data.globalMarginPercentage !== undefined) {
            setGlobalMarginPercentage(json.data.globalMarginPercentage);
          }
        }
      })
      .catch(() => {});
  }, []);

  // ── Handle QR file select ──────────────────────────────────
  function handleQrisFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    setQrisFile(file);

    // Buat preview lokal
    if (file) {
      const objectUrl = URL.createObjectURL(file);
      setQrisPreview(objectUrl);
    } else {
      setQrisPreview(null);
    }
  }

  function removeQrisFile() {
    setQrisFile(null);
    setQrisPreview(null);
    if (qrFileInputRef.current) qrFileInputRef.current.value = '';
  }

  // ── Save Info Toko ─────────────────────────────────────────
  async function saveToko() {
    setTokoStatus('loading');
    try {
      const res = await fetch('/api/admin/pengaturan/toko', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeName: tokoNama.trim() || undefined,
          storeAddress: tokoAlamat.trim() || undefined,
          storePhone: tokoTelp.trim() || undefined,
        }),
      });
      setTokoStatus(res.ok ? 'success' : 'error');
    } catch {
      setTokoStatus('error');
    } finally {
      setTimeout(() => setTokoStatus('idle'), 3000);
    }
  }

  // ── Save Pengaturan Operasional ────────────────────────────
  async function saveOperasional() {
    setOperasionalStatus('loading');
    try {
      const res = await fetch('/api/admin/pengaturan/operasional', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attendanceTolerance,
          lowStockThreshold,
          globalMarginPercentage,
        }),
      });
      setOperasionalStatus(res.ok ? 'success' : 'error');
    } catch {
      setOperasionalStatus('error');
    } finally {
      setTimeout(() => setOperasionalStatus('idle'), 3000);
    }
  }

  // ── Save maintenance ───────────────────────────────────────
  async function saveMaintenance() {
    setMaintenanceStatus('loading');
    try {
      // Fix Bug 1: POST ke endpoint yang benar /api/maintenance/status
      const res = await fetch('/api/maintenance/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isMaintenance: maintenanceOn,
          message: maintenanceMsg || undefined,
        }),
      });
      setMaintenanceStatus(res.ok ? 'success' : 'error');
    } catch {
      setMaintenanceStatus('error');
    } finally {
      setTimeout(() => setMaintenanceStatus('idle'), 3000);
    }
  }

  // ── Save QRIS ─────────────────────────────────────────────
  async function saveQris() {
    setQrisStatus('loading');
    try {
      // Gunakan FormData agar bisa kirim file + teks sekaligus
      const formData = new FormData();
      formData.append('bankName', qrisBank);
      formData.append('accountName', qrisName);
      formData.append('isActive', String(qrisActive));
      if (qrisFile) {
        formData.append('qrImage', qrisFile);
      }

      const res = await fetch('/api/admin/pengaturan/qris', {
        method: 'POST',
        body: formData,
      });

      if (res.ok) {
        const json = await res.json() as { success?: boolean; data?: { qrImageUrl?: string | null } };
        if (json.success && json.data?.qrImageUrl) {
          setQrisCurrentUrl(json.data.qrImageUrl);
        }
        setQrisStatus('success');
        setQrisFile(null);
        setQrisPreview(null);
        if (qrFileInputRef.current) qrFileInputRef.current.value = '';
      } else {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        setQrisError(errJson.error ?? errJson.message ?? `Server error (${res.status})`);
        setQrisStatus('error');
      }
    } catch {
      setQrisError('Koneksi gagal. Periksa jaringan.');
      setQrisStatus('error');
    } finally {
      setTimeout(() => setQrisStatus('idle'), 6000);
    }
  }

  // ── Download Database Backup ───────────────────────────────
  async function handleDownloadBackup() {
    setBackupLoading(true);
    setBackupFeedback(null);
    try {
      const res = await fetch('/api/admin/database/backup');
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'Gagal mengunduh file backup');
      }

      const checksum = res.headers.get('X-Backup-Checksum') || '';
      const totalRows = res.headers.get('X-Backup-Total-Rows') || '';
      const disposition = res.headers.get('Content-Disposition') || '';
      let filename = 'backup-smartkasir.json';
      const match = disposition.match(/filename="?([^"]+)"?/);
      if (match && match[1]) filename = match[1];

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => a.remove(), 1500);
      setTimeout(() => window.URL.revokeObjectURL(url), 60_000);

      setBackupFeedback({
        type: 'success',
        message: `Snapshot database berhasil diunduh (${totalRows} total baris).`,
        checksum,
      });
    } catch (err: unknown) {
      setBackupFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Gagal membuat file backup',
      });
    } finally {
      setBackupLoading(false);
    }
  }

  // ── Handle Restore File Select & Inspect ───────────────────
  function handleRestoreFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    setRestoreFeedback(null);
    if (!file) {
      setRestoreFile(null);
      setRestorePayload(null);
      setRestoreInspect(null);
      return;
    }

    setRestoreFile(file);
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const json = JSON.parse(event.target?.result as string) as {
          metadata?: {
            app?: string;
            timestamp?: string;
            tablesCount?: number;
            totalRows?: number;
            checksum?: string;
            createdByName?: string;
          };
        };

        if (json?.metadata?.app !== 'smartkasir-perwira') {
          throw new Error('File ini bukan berkas snapshot resmi Smartkasir Perwira.');
        }

        setRestorePayload(json as Record<string, unknown>);
        setRestoreInspect({
          timestamp: json.metadata.timestamp ?? '',
          tablesCount: json.metadata.tablesCount ?? 14,
          totalRows: json.metadata.totalRows ?? 0,
          checksum: json.metadata.checksum ?? '',
          createdByName: json.metadata.createdByName ?? 'Admin',
        });
      } catch (err) {
        setRestoreFile(null);
        setRestorePayload(null);
        setRestoreInspect(null);
        if (restoreFileInputRef.current) restoreFileInputRef.current.value = '';
        setRestoreFeedback({
          type: 'error',
          message: err instanceof Error ? err.message : 'Format berkas JSON tidak valid.',
        });
      }
    };
    reader.readAsText(file);
  }

  // ── Execute Restore Transaction ───────────────────────────
  async function executeRestore() {
    if (!restorePayload) return;
    setRestoreLoading(true);
    setRestoreFeedback(null);
    try {
      const res = await fetch('/api/admin/database/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: restorePayload }),
      });

      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
        data?: { message?: string; restoredRows?: number; durationMs?: number };
      };

      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Gagal memulihkan database.');
      }

      setRestoreFeedback({
        type: 'success',
        message: json.data?.message || 'Database berhasil dipulihkan seutuhnya.',
        rows: json.data?.restoredRows,
        duration: json.data?.durationMs,
      });

      setRestoreModalOpen(false);
      setRestoreFile(null);
      setRestorePayload(null);
      setRestoreInspect(null);
      setRestoreConfirmText('');
      if (restoreFileInputRef.current) restoreFileInputRef.current.value = '';
    } catch (err) {
      setRestoreFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Terjadi kegagalan saat proses restore.',
      });
      setRestoreModalOpen(false);
    } finally {
      setRestoreLoading(false);
    }
  }

  // ─────────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────────
  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Pengaturan Sistem & Database</h1>
          <p className="page-subtitle">Info toko, maintenance mode, QRIS, dan pencadangan database</p>
        </div>
        <Settings size={20} aria-hidden="true" style={{ color: 'var(--color-text-muted)' }} />
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))',
          gap: 'var(--space-5)',
        }}
      >
        {/* ── Info Toko ──────────────────────────────────── */}
        <div className="card">
          <div className="card-header">
            <h2
              className="card-title"
              style={{ fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}
            >
              <Store size={16} aria-hidden="true" />
              Info Toko (Tampil di Struk)
            </h2>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', margin: 0 }}>
              Nama, alamat, dan nomor telepon akan tampil pada header struk kasir.
            </p>

            <div className="form-group">
              <label htmlFor={`${uid}-toko-nama`} className="form-label">Nama Toko *</label>
              <input
                id={`${uid}-toko-nama`}
                type="text"
                className="form-input"
                placeholder="Contoh: WIRAMART UNPERBA"
                value={tokoNama}
                onChange={(e) => setTokoNama(e.target.value)}
                maxLength={200}
              />
            </div>

            <div className="form-group">
              <label htmlFor={`${uid}-toko-alamat`} className="form-label">Alamat Toko</label>
              <textarea
                id={`${uid}-toko-alamat`}
                className="form-input form-textarea"
                rows={2}
                placeholder="Jl. Letjend. Suprapto No. 73, Purbalingga"
                value={tokoAlamat}
                onChange={(e) => setTokoAlamat(e.target.value)}
                maxLength={500}
              />
            </div>

            <div className="form-group">
              <label htmlFor={`${uid}-toko-telp`} className="form-label">No. Telepon</label>
              <input
                id={`${uid}-toko-telp`}
                type="tel"
                className="form-input"
                placeholder="Contoh: 0281-XXXXXX"
                value={tokoTelp}
                onChange={(e) => setTokoTelp(e.target.value)}
                maxLength={30}
              />
            </div>

            <button
              id={`${uid}-save-toko`}
              onClick={saveToko}
              className="btn btn-primary"
              disabled={tokoStatus === 'loading' || !tokoNama.trim()}
              style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'var(--space-2)', marginTop: 'auto' }}
            >
              {tokoStatus === 'loading' && <Loader2 size={14} className="spin-icon" aria-hidden="true" />}
              {tokoStatus === 'success' && <CheckCircle size={14} aria-hidden="true" />}
              {tokoStatus === 'error' && <AlertCircle size={14} aria-hidden="true" />}
              {tokoStatus === 'loading' ? 'Menyimpan...' : tokoStatus === 'success' ? 'Tersimpan!' : tokoStatus === 'error' ? 'Gagal!' : 'Simpan Info Toko'}
            </button>
          </div>
        </div>

        {/* ── Pengaturan Operasional ─────────────────────────────── */}
        <div className="card">
          <div className="card-header">
            <h2
              className="card-title"
              style={{ fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}
            >
              <Wrench size={16} aria-hidden="true" />
              Pengaturan Operasional
            </h2>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', margin: 0 }}>
              Atur parameter operasional kasir. Perubahan berlaku mulai sesi berikutnya.
            </p>

            {/* Toleransi Absensi */}
            <div>
              <label htmlFor={`${uid}-attendance-tolerance`} className="form-label">
                Toleransi Clock-In Absensi
              </label>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', margin: '0 0 var(--space-2)' }}>
                Batas tepat waktu: jam mulai shift + {attendanceTolerance} menit (contoh Pagi 07:30 batas s/d 08:00 jika 30 mnt). Lewat batas tersebut, telat dihitung dari menit pertama (-3% per blok 5 menit, maks 50%).
              </p>
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                <input
                  id={`${uid}-attendance-tolerance`}
                  type="range"
                  min={0}
                  max={60}
                  step={5}
                  value={attendanceTolerance}
                  onChange={(e) => setAttendanceTolerance(Number(e.target.value))}
                  style={{ flex: 1, accentColor: 'var(--color-primary)' }}
                  aria-label={`Toleransi absensi: ${attendanceTolerance} menit`}
                />
                <div style={{
                  minWidth: 72,
                  padding: 'var(--space-1) var(--space-3)',
                  background: 'var(--color-primary-surface)',
                  borderRadius: 'var(--radius-md)',
                  textAlign: 'center',
                  fontWeight: 'var(--weight-bold)',
                  color: 'var(--color-primary)',
                  fontSize: 'var(--text-sm)',
                }}>
                  {attendanceTolerance} menit
                </div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', marginTop: 4 }}>
                <span>0 mnt (ketat)</span>
                <span>30 mnt</span>
                <span>60 mnt (longgar)</span>
              </div>
            </div>

            {/* Threshold Stok Rendah */}
            <div>
              <label htmlFor={`${uid}-low-stock`} className="form-label">
                Batas Peringatan Stok Rendah
              </label>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', margin: '0 0 var(--space-2)' }}>
                Produk dengan stok &le;{lowStockThreshold} unit akan tampil dengan indikator peringatan merah di halaman Produk.
              </p>
              <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
                <input
                  id={`${uid}-low-stock`}
                  type="number"
                  min={0}
                  max={9999}
                  className="form-input"
                  style={{ maxWidth: 120 }}
                  value={lowStockThreshold}
                  onChange={(e) => setLowStockThreshold(Math.max(0, Math.min(9999, Number(e.target.value))))}
                  aria-label="Batas stok rendah"
                />
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)' }}>unit</span>
                <div style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4,
                  padding: '3px 10px', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 600,
                  background: 'hsl(0 70% 55% / 0.1)', color: 'hsl(0 70% 60%)',
                  border: '1px solid hsl(0 70% 55% / 0.3)',
                }}>
                  Stok ≤{lowStockThreshold} → Peringatan
                </div>
              </div>
            </div>

            {/* Margin Keuntungan Global */}
            <div style={{
              background: 'rgba(16, 185, 129, 0.05)',
              border: '1px solid rgba(16, 185, 129, 0.25)',
              borderRadius: 'var(--radius-lg)',
              padding: 'var(--space-4)',
            }}>
              <label htmlFor={`${uid}-global-margin`} className="form-label" style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                <Percent size={16} style={{ color: '#059669' }} /> Margin Keuntungan Global (%)
              </label>
              <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)', margin: '4px 0 var(--space-3)', lineHeight: 1.5 }}>
                Harga jual otomatis dihitung dari HPP + margin dan dibulatkan ke atas ke kelipatan Rp 100. Hanya pengelola yang dapat melihat dan mengubah angka ini.
              </p>
              <div style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    id={`${uid}-global-margin`}
                    type="number"
                    min={0}
                    max={500}
                    step={0.5}
                    className="form-input"
                    style={{ maxWidth: 120, fontWeight: 700, fontSize: 'var(--text-base)' }}
                    value={globalMarginPercentage}
                    onChange={(e) => setGlobalMarginPercentage(Math.max(0, Math.min(500, Number(e.target.value))))}
                    aria-label="Margin global percentage"
                  />
                  <span style={{ fontSize: 'var(--text-base)', fontWeight: 700, color: 'var(--color-text-primary)' }}>%</span>
                </div>
                <div style={{
                  padding: '5px 12px', borderRadius: 'var(--radius-md)', fontSize: '0.75rem', fontWeight: 600,
                  background: 'rgba(16, 185, 129, 0.12)', color: '#047857',
                }}>
                  Simulasi: HPP Rp 10.000 &rarr; Jual Rp {(Math.ceil((10000 * (1 + globalMarginPercentage / 100)) / 100) * 100).toLocaleString('id-ID')}
                </div>
              </div>
            </div>

            <button
              id={`${uid}-save-operasional`}
              onClick={saveOperasional}
              className="btn btn-primary"
              disabled={operasionalStatus === 'loading'}
              style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'var(--space-2)', marginTop: 'auto' }}
            >
              {operasionalStatus === 'loading' && <Loader2 size={14} className="spin-icon" aria-hidden="true" />}
              {operasionalStatus === 'success' && <CheckCircle size={14} aria-hidden="true" />}
              {operasionalStatus === 'error' && <AlertCircle size={14} aria-hidden="true" />}
              {operasionalStatus === 'loading' ? 'Menyimpan...'
                : operasionalStatus === 'success' ? 'Tersimpan!'
                : operasionalStatus === 'error' ? 'Gagal!'
                : 'Simpan Pengaturan Operasional'}
            </button>
          </div>
        </div>

        {/* ── Maintenance Mode ───────────────────────────── */}
        <div className="card">
          <div className="card-header">
            <h2
              className="card-title"
              style={{ fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}
            >
              <Wrench size={16} aria-hidden="true" />
              Maintenance Mode
            </h2>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>

            {/* Toggle row */}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                backgroundColor: maintenanceOn ? 'var(--color-warning-light)' : 'var(--color-surface-alt)',
                transition: 'background-color var(--duration-base) var(--ease-out-expo)',
              }}
            >
              <div>
                <div style={{ fontWeight: 'var(--weight-semibold)', fontSize: 'var(--text-sm)' }}>
                  {maintenanceOn ? 'Sistem Dalam Maintenance' : 'Sistem Normal'}
                </div>
                <div style={{ color: 'var(--color-text-muted)', marginTop: 2, fontSize: 'var(--text-xs)' }}>
                  {maintenanceOn ? 'Karyawan tidak bisa login' : 'Semua pengguna bisa login'}
                </div>
              </div>

              {/* Toggle switch — accessible */}
              <button
                id={`${uid}-toggle-maintenance`}
                role="switch"
                aria-checked={maintenanceOn}
                aria-label={`${maintenanceOn ? 'Matikan' : 'Aktifkan'} maintenance mode`}
                onClick={() => setMaintenanceOn((v) => !v)}
                style={{
                  width: 52,
                  height: 28,
                  borderRadius: 14,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: maintenanceOn ? 'var(--color-warning)' : 'var(--color-border)',
                  position: 'relative',
                  transition: 'background-color var(--duration-base) var(--ease-spring)',
                  flexShrink: 0,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: 3,
                    left: maintenanceOn ? 26 : 3,
                    width: 22,
                    height: 22,
                    borderRadius: '50%',
                    backgroundColor: 'white',
                    transition: 'left var(--duration-base) var(--ease-spring)',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                  }}
                />
              </button>
            </div>

            {/* Pesan maintenance */}
            <div className="form-group">
              <label htmlFor={`${uid}-maint-msg`} className="form-label">
                Pesan untuk Pengguna
              </label>
              <textarea
                id={`${uid}-maint-msg`}
                className="form-input form-textarea"
                rows={3}
                placeholder="Sistem sedang dalam pemeliharaan. Mohon tunggu..."
                value={maintenanceMsg}
                onChange={(e) => setMaintenanceMsg(e.target.value)}
                maxLength={500}
              />
            </div>

            <button
              id={`${uid}-save-maintenance`}
              onClick={saveMaintenance}
              className="btn btn-primary"
              disabled={maintenanceStatus === 'loading'}
              style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', justifyContent: 'center' }}
            >
              {maintenanceStatus === 'loading' ? (
                <>
                  <Loader2 size={14} className="spin-icon" aria-hidden="true" />
                  Menyimpan...
                </>
              ) : maintenanceStatus === 'success' ? (
                <>
                  <CheckCircle size={14} aria-hidden="true" />
                  Tersimpan!
                </>
              ) : maintenanceStatus === 'error' ? (
                <>
                  <AlertCircle size={14} aria-hidden="true" />
                  Gagal — Coba lagi
                </>
              ) : (
                <>
                  <Power size={14} aria-hidden="true" />
                  Simpan Pengaturan
                </>
              )}
            </button>
          </div>
        </div>

        {/* ── QRIS Settings ────────────────────────────────── */}
        <div className="card">
          <div className="card-header">
            <h2
              className="card-title"
              style={{ fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}
            >
              <QrCode size={16} aria-hidden="true" />
              Pengaturan QRIS
            </h2>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>

            {/* Info banner */}
            <div
              style={{
                backgroundColor: 'var(--color-info-light)',
                color: 'var(--color-info)',
                borderRadius: 'var(--radius-md)',
                fontSize: 'var(--text-xs)',
                padding: 'var(--space-3)',
                lineHeight: 1.5,
              }}
            >
              Upload gambar QR Code statis dari rekening bank. Kasir akan menampilkan QR ini saat
              pembayaran QRIS.
            </div>

            {/* Nama Bank */}
            <div className="form-group">
              <label htmlFor={`${uid}-bank`} className="form-label">
                Nama Bank
              </label>
              <input
                id={`${uid}-bank`}
                type="text"
                className="form-input"
                placeholder="Contoh: BRI / Mandiri / BSI"
                value={qrisBank}
                onChange={(e) => setQrisBank(e.target.value)}
                autoComplete="off"
              />
            </div>

            {/* Nama Pemilik Rekening */}
            <div className="form-group">
              <label htmlFor={`${uid}-qname`} className="form-label">
                Nama Pemilik Rekening
              </label>
              <input
                id={`${uid}-qname`}
                type="text"
                className="form-input"
                placeholder="Nama sesuai rekening"
                value={qrisName}
                onChange={(e) => setQrisName(e.target.value)}
                autoComplete="off"
              />
            </div>

            {/* Upload QR Image */}
            <div className="form-group">
              <label className="form-label">Gambar QR Code</label>

              {/* Preview area — tampil jika ada preview baru atau URL tersimpan */}
              {(qrisPreview ?? qrisCurrentUrl) && (
                <div
                  style={{
                    position: 'relative',
                    display: 'inline-block',
                    marginBottom: 'var(--space-3)',
                  }}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={qrisPreview ?? qrisCurrentUrl!}
                    alt="Preview QR Code"
                    style={{
                      width: 140,
                      height: 140,
                      objectFit: 'contain',
                      borderRadius: 'var(--radius-md)',
                      border: '1px solid var(--color-border)',
                      backgroundColor: 'white',
                      display: 'block',
                    }}
                  />
                  {/* Tombol lihat */}
                  <a
                    href={qrisPreview ?? qrisCurrentUrl!}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Lihat QR full size"
                    style={{
                      position: 'absolute',
                      bottom: 4,
                      left: 4,
                      backgroundColor: 'rgba(0,0,0,0.55)',
                      color: 'white',
                      borderRadius: 'var(--radius-sm)',
                      padding: '2px 6px',
                      fontSize: 11,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 4,
                      textDecoration: 'none',
                    }}
                  >
                    <Eye size={11} aria-hidden="true" />
                    Lihat
                  </a>
                  {/* Tombol hapus file baru saja dipilih */}
                  {qrisPreview && (
                    <button
                      type="button"
                      onClick={removeQrisFile}
                      aria-label="Batal upload gambar baru"
                      style={{
                        position: 'absolute',
                        top: -8,
                        right: -8,
                        width: 22,
                        height: 22,
                        borderRadius: '50%',
                        backgroundColor: 'var(--color-error)',
                        color: 'white',
                        border: 'none',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}

              {/* Drop zone */}
              <label
                htmlFor={`${uid}-qr-upload`}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 'var(--space-2)',
                  padding: 'var(--space-5)',
                  border: `2px dashed ${qrisFile ? 'var(--color-primary)' : 'var(--color-border)'}`,
                  borderRadius: 'var(--radius-md)',
                  cursor: 'pointer',
                  color: 'var(--color-text-muted)',
                  fontSize: 'var(--text-sm)',
                  transition: 'border-color var(--duration-fast) var(--ease-out-expo)',
                  backgroundColor: qrisFile ? 'var(--color-primary-surface)' : 'transparent',
                }}
              >
                <Upload size={22} aria-hidden="true" />
                <span style={{ fontWeight: 'var(--weight-medium)' }}>
                  {qrisFile ? qrisFile.name : 'Klik untuk upload gambar QR'}
                </span>
                <span style={{ fontSize: 'var(--text-xs)' }}>PNG, JPG — Maks 2MB</span>
              </label>
              <input
                ref={qrFileInputRef}
                id={`${uid}-qr-upload`}
                type="file"
                accept="image/png,image/jpeg,image/jpg"
                style={{ display: 'none' }}
                aria-label="Upload gambar QR Code"
                onChange={handleQrisFileChange}
              />
            </div>

            {/* Aktifkan QRIS toggle — konsisten dengan switch Maintenance */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 'var(--space-3)',
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                backgroundColor: qrisActive ? 'var(--color-primary-light)' : 'var(--color-surface-alt)',
                transition: 'background-color var(--duration-base) var(--ease-out-expo)',
              }}
            >
              <div>
                <div style={{ fontWeight: 'var(--weight-semibold)', fontSize: 'var(--text-sm)' }}>
                  {qrisActive ? 'Pembayaran QRIS Aktif' : 'Pembayaran QRIS Nonaktif'}
                </div>
                <div style={{ color: 'var(--color-text-muted)', marginTop: 2, fontSize: 'var(--text-xs)' }}>
                  {qrisActive ? 'Ditampilkan sebagai pilihan bayar di POS' : 'Disembunyikan dari mesin kasir'}
                </div>
              </div>
              <button
                id={`${uid}-qris-active`}
                type="button"
                role="switch"
                aria-checked={qrisActive}
                aria-label={`${qrisActive ? 'Nonaktifkan' : 'Aktifkan'} pembayaran QRIS`}
                onClick={() => setQrisActive((v) => !v)}
                style={{
                  width: 52,
                  height: 28,
                  borderRadius: 14,
                  border: 'none',
                  cursor: 'pointer',
                  backgroundColor: qrisActive ? 'var(--color-primary)' : 'var(--color-border)',
                  position: 'relative',
                  transition: 'background-color var(--duration-base) var(--ease-spring)',
                  flexShrink: 0,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    top: 3,
                    left: qrisActive ? 26 : 3,
                    width: 22,
                    height: 22,
                    borderRadius: '50%',
                    backgroundColor: 'white',
                    transition: 'left var(--duration-base) var(--ease-spring)',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                  }}
                />
              </button>
            </div>

            <button
              id={`${uid}-save-qris`}
              onClick={saveQris}
              className="btn btn-primary"
              disabled={qrisStatus === 'loading'}
              style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', justifyContent: 'center' }}
            >
              {qrisStatus === 'loading' ? (
                <>
                  <Loader2 size={14} className="spin-icon" aria-hidden="true" />
                  Menyimpan...
                </>
              ) : qrisStatus === 'success' ? (
                <>
                  <CheckCircle size={14} aria-hidden="true" />
                  Tersimpan!
                </>
              ) : qrisStatus === 'error' ? (
                <>
                  <AlertCircle size={14} aria-hidden="true" />
                  {qrisError ? `Gagal: ${qrisError}` : 'Gagal — Coba lagi'}
                </>
              ) : (
                <>
                  <QrCode size={14} aria-hidden="true" />
                  Simpan QRIS
                </>
              )}
            </button>
          </div>
        </div>

        {/* ── Database Security & Backup Restore ──────────── */}
        <div className="card" style={{ gridColumn: '1 / -1' }}>
          <div className="card-header">
            <h2
              className="card-title"
              style={{ fontSize: 'var(--text-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}
            >
              <Database size={16} aria-hidden="true" />
              Keamanan & Pemulihan Database (Backup & Restore)
            </h2>
          </div>

          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-5)' }}>
            {/* Status Security Badge */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 'var(--space-3)',
                padding: 'var(--space-3) var(--space-4)',
                borderRadius: 'var(--radius-md)',
                backgroundColor: 'var(--color-primary-light)',
                border: '1px solid var(--color-border)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 'var(--space-3)', minWidth: 0, flex: '1 1 220px' }}>
                <ShieldCheck size={20} style={{ color: 'var(--color-primary)', flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 'var(--weight-semibold)', fontSize: 'var(--text-sm)', color: 'var(--color-primary)' }}>
                    Perlindungan Database Aktif
                  </div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)', marginTop: 2, lineHeight: 1.45 }}>
                    Akses data dibatasi hanya untuk pengelola terverifikasi dan setiap berkas cadangan divalidasi otomatis sebelum dipulihkan.
                  </div>
                </div>
              </div>
              <span
                style={{
                  fontSize: 'var(--text-xs)',
                  fontWeight: 'var(--weight-bold)',
                  padding: '4px 12px',
                  borderRadius: 'var(--radius-full)',
                  backgroundColor: 'var(--color-primary)',
                  color: 'white',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                }}
              >
                Terproteksi
              </span>
            </div>

            {/* Grid 2 Kolom: Backup dan Restore */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
                gap: 'var(--space-4)',
              }}
            >
              {/* Kolom A: Download Backup */}
              <div
                style={{
                  padding: 'var(--space-4)',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--space-3)',
                  minWidth: 0,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                  <Download size={16} style={{ color: 'var(--color-primary)', flexShrink: 0 }} aria-hidden="true" />
                  <span style={{ fontWeight: 'var(--weight-semibold)', fontSize: 'var(--text-sm)' }}>
                    Cadangkan Data (Backup)
                  </span>
                </div>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)', lineHeight: 1.5, margin: 0 }}>
                  Unduh seluruh data inti (produk, stok, transaksi, karyawan, dan pengaturan) ke berkas cadangan JSON.
                </p>

                <button
                  id={`${uid}-btn-download-backup`}
                  onClick={handleDownloadBackup}
                  disabled={backupLoading}
                  className="btn btn-primary"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                    justifyContent: 'center',
                    marginTop: 'auto',
                    width: '100%',
                    maxWidth: '100%',
                    whiteSpace: 'normal',
                    textAlign: 'center',
                    lineHeight: 1.3,
                  }}
                >
                  {backupLoading ? (
                    <>
                      <Loader2 size={14} className="spin-icon" style={{ flexShrink: 0 }} aria-hidden="true" />
                      <span>Mengekstraksi Data...</span>
                    </>
                  ) : (
                    <>
                      <Download size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
                      <span>Unduh Snapshot (.json)</span>
                    </>
                  )}
                </button>

                {backupFeedback && (
                  <div
                    style={{
                      padding: 'var(--space-2) var(--space-3)',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: 'var(--text-xs)',
                      backgroundColor: backupFeedback.type === 'success' ? 'var(--color-success-light)' : 'var(--color-error-light)',
                      color: backupFeedback.type === 'success' ? 'var(--color-success)' : 'var(--color-error)',
                    }}
                  >
                    <div>{backupFeedback.message}</div>
                    {backupFeedback.checksum && (
                      <div style={{ fontFamily: 'monospace', fontSize: '10px', marginTop: 4, opacity: 0.85 }}>
                        SHA-256: {backupFeedback.checksum.slice(0, 24)}...
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Kolom B: Restore Database */}
              <div
                style={{
                  padding: 'var(--space-4)',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)',
                  backgroundColor: 'var(--color-surface)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--space-3)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                  <RotateCcw size={16} style={{ color: 'var(--color-warning)' }} aria-hidden="true" />
                  <span style={{ fontWeight: 'var(--weight-semibold)', fontSize: 'var(--text-sm)' }}>
                    Pulihkan Data (Restore)
                  </span>
                </div>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)', lineHeight: 1.5, margin: 0 }}>
                  Unggah berkas cadangan JSON resmi untuk memulihkan data toko. Keaslian berkas diperiksa otomatis sebelum diproses.
                </p>

                <input
                  ref={restoreFileInputRef}
                  id={`${uid}-input-restore-file`}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleRestoreFileSelect}
                  style={{ fontSize: 'var(--text-xs)', width: '100%', maxWidth: '100%' }}
                />

                {restoreInspect && (
                  <div
                    style={{
                      padding: 'var(--space-2) var(--space-3)',
                      borderRadius: 'var(--radius-sm)',
                      backgroundColor: 'var(--color-surface-muted)',
                      border: '1px solid var(--color-border)',
                      fontSize: 'var(--text-xs)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                    }}
                  >
                    <div style={{ fontWeight: 'var(--weight-semibold)', color: 'var(--color-primary)' }}>
                      ✓ Berkas Valid ({restoreInspect.tablesCount} Tabel terdeteksi)
                    </div>
                    <div>Total Data: <strong>{restoreInspect.totalRows} baris</strong></div>
                    <div>Dibuat oleh: {restoreInspect.createdByName}</div>
                    <div style={{ fontFamily: 'monospace', fontSize: '10px', color: 'var(--color-text-muted)' }}>
                      Hash: {restoreInspect.checksum.slice(0, 20)}...
                    </div>
                  </div>
                )}

                <button
                  id={`${uid}-btn-open-restore`}
                  disabled={!restorePayload}
                  onClick={() => setRestoreModalOpen(true)}
                  className="btn"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                    justifyContent: 'center',
                    marginTop: 'auto',
                    width: '100%',
                    maxWidth: '100%',
                    whiteSpace: 'normal',
                    textAlign: 'center',
                    lineHeight: 1.3,
                    backgroundColor: restorePayload ? 'var(--color-warning)' : 'var(--color-surface-muted)',
                    color: restorePayload ? 'white' : 'var(--color-text-muted)',
                    cursor: restorePayload ? 'pointer' : 'not-allowed',
                  }}
                >
                  <RotateCcw size={14} style={{ flexShrink: 0 }} aria-hidden="true" />
                  <span>Lanjutkan Pemulihan Data...</span>
                </button>

                {restoreFeedback && (
                  <div
                    style={{
                      padding: 'var(--space-2) var(--space-3)',
                      borderRadius: 'var(--radius-sm)',
                      fontSize: 'var(--text-xs)',
                      backgroundColor: restoreFeedback.type === 'success' ? 'var(--color-success-light)' : 'var(--color-error-light)',
                      color: restoreFeedback.type === 'success' ? 'var(--color-success)' : 'var(--color-error)',
                    }}
                  >
                    <div>{restoreFeedback.message}</div>
                    {restoreFeedback.duration && (
                      <div style={{ marginTop: 2, fontSize: '11px', opacity: 0.9 }}>
                        Waktu eksekusi: {(restoreFeedback.duration / 1000).toFixed(2)} detik
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

      </div>

      {/* ── Modal Konfirmasi Ganda Pemulihan Database (Double Confirmation) ── */}
      {restoreModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={`${uid}-restore-modal-title`}
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.55)',
            backdropFilter: 'blur(3px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: 'var(--space-4)',
          }}
        >
          <div
            style={{
              backgroundColor: 'var(--color-surface)',
              borderRadius: 'var(--radius-lg)',
              maxWidth: 480,
              width: '100%',
              maxHeight: '90dvh',
              overflowY: 'auto',
              padding: 'var(--space-6)',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
              border: '1px solid var(--color-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-4)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
              <div
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: '50%',
                  backgroundColor: 'var(--color-error-light)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <ShieldAlert size={22} style={{ color: 'var(--color-error)' }} aria-hidden="true" />
              </div>
              <div>
                <h3
                  id={`${uid}-restore-modal-title`}
                  style={{ fontSize: 'var(--text-base)', fontWeight: 'var(--weight-bold)', color: 'var(--color-text)' }}
                >
                  Konfirmasi Pemulihan Database
                </h3>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-secondary)', marginTop: 2 }}>
                  Tindakan ini memerlukan verifikasi otorisasi penuh
                </p>
              </div>
            </div>

            <div
              style={{
                backgroundColor: 'var(--color-error-light)',
                color: 'var(--color-error)',
                padding: 'var(--space-3)',
                borderRadius: 'var(--radius-md)',
                fontSize: 'var(--text-xs)',
                lineHeight: 1.5,
              }}
            >
              <strong>PERINGATAN:</strong> Seluruh data transaksi, produk, shift, dan pengaturan saat ini akan diganti dengan isi berkas cadangan ({restoreInspect?.totalRows} baris).
            </div>

            <div className="form-group" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
              <label htmlFor={`${uid}-confirm-text`} className="form-label" style={{ fontSize: 'var(--text-xs)' }}>
                Ketik kata <span style={{ fontWeight: 'bold', color: 'var(--color-error)' }}>PULIHKAN</span> untuk konfirmasi:
              </label>
              <input
                id={`${uid}-confirm-text`}
                type="text"
                className="form-input"
                placeholder="PULIHKAN"
                value={restoreConfirmText}
                onChange={(e) => setRestoreConfirmText(e.target.value)}
                style={{ fontFamily: 'monospace', letterSpacing: 1 }}
              />
            </div>

            <div style={{ display: 'flex', gap: 'var(--space-3)', justifyContent: 'flex-end', marginTop: 'var(--space-2)' }}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={restoreLoading}
                onClick={() => {
                  setRestoreModalOpen(false);
                  setRestoreConfirmText('');
                }}
              >
                Batal
              </button>

              <button
                type="button"
                className="btn"
                disabled={restoreConfirmText !== 'PULIHKAN' || restoreLoading}
                onClick={executeRestore}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 'var(--space-2)',
                  backgroundColor: restoreConfirmText === 'PULIHKAN' ? 'var(--color-error)' : 'var(--color-border)',
                  color: 'white',
                  cursor: restoreConfirmText === 'PULIHKAN' && !restoreLoading ? 'pointer' : 'not-allowed',
                }}
              >
                {restoreLoading ? (
                  <>
                    <Loader2 size={14} className="spin-icon" aria-hidden="true" />
                    Menjalankan Transaksi Restore...
                  </>
                ) : (
                  <>
                    <RotateCcw size={14} aria-hidden="true" />
                    Ya, Pulihkan Database
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
