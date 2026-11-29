'use client';

import { useEffect } from 'react';
import { Check, Copy, Download, Loader2, Printer, X } from 'lucide-react';
import { formatRupiah } from './shared';
import { formatShortDate, formatTime, type ShiftTeamGroup } from './shiftSlipTypes';
import {
  formatDisiplinLabel,
  getMemberStatusLabel,
} from '@/lib/utils/payrollSlipExcelBuilder';

interface ShiftSlipModalProps {
  group: ShiftTeamGroup;
  periodLabel: string;
  copied: boolean;
  exportLoading: boolean;
  onClose: () => void;
  onCopyWa: () => void;
  onPrintPdf: () => void;
  onExportAllExcel: () => void;
}

export default function ShiftSlipModal({
  group,
  periodLabel,
  copied,
  exportLoading,
  onClose,
  onCopyWa,
  onPrintPdf,
  onExportAllExcel,
}: ShiftSlipModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const members = group.membersAttendance;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Slip Gaji Shift ${group.hari} ${group.sesi}`}
      className="rs-modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="rs-slip-modal">
        {/* Header Dokumen */}
        <div className="rs-slip-head">
          <div style={{ minWidth: 0 }}>
            <div className="rs-slip-eyebrow">
              UKM WIRAMART UNPERBA · SLIP GAJI KELOMPOK SHIFT
            </div>
            <h3 className="rs-slip-title">
              Shift {group.hari} {group.sesi}
              <span className="rs-slip-time">{group.waktuLabel} WIB</span>
            </h3>
            <div className="rs-slip-sub">
              Periode {periodLabel} · {group.totalShiftCount}x pertemuan · {members.length} personel hadir
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup slip gaji"
            className="rs-icon-btn"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body Voucher */}
        <div className="rs-slip-body">
          {/* Strip 4 Angka Utama */}
          <div className="rs-slip-strip">
            <div className="rs-slip-metric">
              <span className="rs-slip-metric-lbl">Total Omzet</span>
              <span className="rs-slip-metric-val">{formatRupiah(group.totalOmzet)}</span>
            </div>
            <div className="rs-slip-metric">
              <span className="rs-slip-metric-lbl">Laba Kotor</span>
              <span className="rs-slip-metric-val">{formatRupiah(group.totalLabaKotor)}</span>
            </div>
            <div className="rs-slip-metric">
              <span className="rs-slip-metric-lbl">Potongan Tekor</span>
              <span
                className="rs-slip-metric-val"
                style={{ color: group.totalShortageDeduction > 0 ? 'hsl(0 72% 45%)' : 'hsl(215 16% 47%)' }}
              >
                {group.totalShortageDeduction > 0
                  ? `-${formatRupiah(group.totalShortageDeduction)}`
                  : 'Rp 0'}
              </span>
            </div>
            <div className="rs-slip-metric rs-slip-metric--total">
              <span className="rs-slip-metric-lbl">Upah Shift (Utuh)</span>
              <span className="rs-slip-metric-val rs-slip-metric-val--total">
                {formatRupiah(group.upahBersih)}
              </span>
            </div>
          </div>

          {/* Tabel A: Kehadiran Tim */}
          <div>
            <div className="rs-slip-sec-title">
              A. Daftar Kehadiran &amp; Status Tim ({members.length} Orang)
            </div>
            <div className="rs-slip-table-wrap">
              <table className="rs-slip-table">
                <thead>
                  <tr>
                    <th>Nama Mahasiswa</th>
                    <th style={{ textAlign: 'center', width: 92 }}>NIM</th>
                    <th style={{ textAlign: 'center', width: 82 }}>Status</th>
                    <th style={{ textAlign: 'center', width: 58 }}>Hadir</th>
                    <th style={{ textAlign: 'right' }}>Kedisiplinan</th>
                  </tr>
                </thead>
                <tbody>
                  {members.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ textAlign: 'center', color: 'hsl(215 16% 47%)', padding: '14px' }}>
                        Belum ada catatan kehadiran pada periode ini.
                      </td>
                    </tr>
                  ) : (
                    members.map((m) => {
                      const status = getMemberStatusLabel(m);
                      return (
                        <tr key={m.employeeId || m.nim || m.fullName}>
                          <td style={{ fontWeight: 600, color: 'hsl(222 47% 11%)' }}>{m.fullName}</td>
                          <td className="rs-num" style={{ textAlign: 'center', color: 'hsl(215 16% 42%)' }}>
                            {m.nim || '—'}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <span
                              className={
                                status === 'Nonaktif'
                                  ? 'rs-status-tag rs-status-tag--muted'
                                  : status === 'Pengganti'
                                    ? 'rs-status-tag rs-status-tag--amber'
                                    : 'rs-status-tag rs-status-tag--plain'
                              }
                            >
                              {status}
                            </span>
                          </td>
                          <td className="rs-num" style={{ textAlign: 'center', fontWeight: 700 }}>
                            {m.hadir}x
                          </td>
                          <td
                            style={{
                              textAlign: 'right',
                              whiteSpace: 'nowrap',
                              color: m.telatCount > 0 ? 'hsl(32 85% 36%)' : 'hsl(215 16% 42%)',
                              fontWeight: m.telatCount > 0 ? 600 : 400,
                            }}
                          >
                            {formatDisiplinLabel(m.telatCount, m.telatMenit)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Tabel B: Rincian Pertemuan */}
          <div>
            <div className="rs-slip-sec-title">
              B. Rincian Pertemuan ({group.totalShiftCount}x Shift · {group.totalTx} tx · {group.totalUnitsSold} pcs)
            </div>
            <div className="rs-slip-table-wrap">
              <table className="rs-slip-table">
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th style={{ textAlign: 'center' }}>Jam (WIB)</th>
                    <th style={{ textAlign: 'right' }}>Omzet</th>
                    <th style={{ textAlign: 'right' }}>Laba</th>
                    <th style={{ textAlign: 'right' }}>Upah Shift</th>
                  </tr>
                </thead>
                <tbody>
                  {group.sessions.map((s) => (
                    <tr key={s.sessionKey}>
                      <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{formatShortDate(s.tanggal)}</td>
                      <td className="rs-num" style={{ textAlign: 'center', color: 'hsl(215 16% 42%)', whiteSpace: 'nowrap' }}>
                        {formatTime(s.clockIn)}–{s.clockOut ? formatTime(s.clockOut) : 'Aktif'}
                      </td>
                      <td className="rs-num">{formatRupiah(s.omzet)}</td>
                      <td className="rs-num">{formatRupiah(s.labaKotor)}</td>
                      <td className="rs-num" style={{ fontWeight: 700, color: 'hsl(150 60% 24%)' }}>
                        {formatRupiah(s.upahBersih)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="rs-slip-tfoot">
                    <td colSpan={2}>Total Kelompok Shift</td>
                    <td className="rs-num">{formatRupiah(group.totalOmzet)}</td>
                    <td className="rs-num">{formatRupiah(group.totalLabaKotor)}</td>
                    <td className="rs-num" style={{ color: 'hsl(150 60% 24%)' }}>
                      {formatRupiah(group.upahBersih)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>

        {/* Footer Aksi */}
        <div className="rs-slip-foot">
          <button
            type="button"
            onClick={onExportAllExcel}
            disabled={exportLoading}
            className="rs-btn rs-btn--ghost"
          >
            {exportLoading ? <Loader2 size={14} className="spin-icon" /> : <Download size={14} />}
            <span>Unduh 1 File Excel Semua Slip</span>
          </button>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" onClick={onCopyWa} className="rs-btn rs-btn--secondary">
              {copied ? <Check size={14} /> : <Copy size={14} />}
              <span>{copied ? 'Tersalin' : 'Salin WA'}</span>
            </button>
            <button type="button" onClick={onPrintPdf} className="rs-btn rs-btn--primary">
              <Printer size={14} />
              <span>Cetak / PDF</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
