import { formatRupiah } from './shared';
import {
  formatShortDate,
  formatTime,
  type ShiftTeamGroup,
} from './shiftSlipTypes';
import {
  formatDisiplinLabel,
  formatMemberCompactLabel,
  getMemberStatusLabel,
} from '@/lib/utils/payrollSlipExcelBuilder';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildGroupSlipWaText(g: ShiftTeamGroup, periodLabel: string): string {
  const members = g.membersAttendance;
  const lines = [
    `SLIP GAJI KELOMPOK SHIFT — UKM WIRAMART UNPERBA`,
    `Shift ${g.hari} ${g.sesi} (${g.waktuLabel} WIB)`,
    `Periode: ${periodLabel} (${g.totalShiftCount}x pertemuan)`,
    `Omzet: ${formatRupiah(g.totalOmzet)} | Laba Kotor: ${formatRupiah(g.totalLabaKotor)}`,
    ...(g.totalShortageDeduction > 0
      ? [`Potongan Tekor: -${formatRupiah(g.totalShortageDeduction)}`]
      : []),
    `TOTAL UPAH SHIFT: ${formatRupiah(g.upahBersih)} (utuh untuk kelompok)`,
    ``,
    `Kehadiran Tim (${members.length} orang):`,
    ...members.map((m, idx) => {
      const status = getMemberStatusLabel(m);
      const tag = status !== 'Aktif' ? ` [${status}]` : '';
      return `${idx + 1}. ${m.fullName}${tag} — ${m.hadir}x hadir (${formatDisiplinLabel(m.telatCount, m.telatMenit)})`;
    }),
    ``,
    `Rincian Per Tanggal:`,
    ...g.sessions.map(
      (s) =>
        `- ${formatShortDate(s.tanggal)}: Omzet ${formatRupiah(s.omzet)} -> Upah ${formatRupiah(s.upahBersih)}${s.shortageDeduction > 0 ? ` (tekor -${formatRupiah(s.shortageDeduction)})` : ''}`,
    ),
  ];
  return lines.join('\n');
}

export function buildAllShiftsWaText(
  groups: readonly ShiftTeamGroup[],
  periodLabel: string,
  totalPool: number,
): string {
  const lines: string[] = [
    `REKAP GAJI PER SHIFT — UKM WIRAMART UNPERBA`,
    `Periode: ${periodLabel}`,
    `Skema: Pembagian Utuh Per Shift (50% Kehadiran Tim / 50% Laba Shift)`,
    `Total Pool Gaji Mahasiswa (50%): ${formatRupiah(totalPool)}`,
    `----------------------------------------`,
  ];
  for (const g of groups) {
    const memberSummary =
      g.membersAttendance.length > 0
        ? g.membersAttendance.map((m) => formatMemberCompactLabel(m)).join(', ')
        : g.anggotaShift.map((m) => m.fullName).join(', ') || '-';
    lines.push(`\n[${g.hari} ${g.sesi}] ${g.totalShiftCount}x shift | Omzet ${formatRupiah(g.totalOmzet)}`);
    lines.push(
      `Total Upah Shift: ${formatRupiah(g.upahBersih)}${g.totalShortageDeduction > 0 ? ` (potong tekor -${formatRupiah(g.totalShortageDeduction)})` : ''}`,
    );
    lines.push(`Tim Hadir: ${memberSummary}`);
  }
  return lines.join('\n');
}

const PRINT_STYLES = `
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body {
    font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif;
    color: #0f172a;
    background: #ffffff;
    margin: 0;
    padding: 20px;
    font-size: 12px;
    line-height: 1.45;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .doc-wrap { max-width: 760px; margin: 0 auto; }
  .toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px 14px;
    margin-bottom: 18px;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #f8fafc;
  }
  .toolbar button {
    padding: 7px 14px;
    background: #14532d;
    color: #ffffff;
    border: none;
    border-radius: 5px;
    font-weight: 600;
    font-size: 12px;
    cursor: pointer;
  }
  .slip-page {
    padding-bottom: 22px;
    margin-bottom: 26px;
    border-bottom: 1px dashed #94a3b8;
    page-break-after: always;
  }
  .slip-page:last-child {
    border-bottom: none;
    page-break-after: auto;
    margin-bottom: 0;
  }
  .kop {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    padding-bottom: 10px;
    border-bottom: 2px solid #0f172a;
  }
  .kop-org {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #475569;
  }
  .kop-title {
    font-size: 17px;
    font-weight: 800;
    margin: 2px 0 0;
    color: #0f172a;
  }
  .kop-meta {
    text-align: right;
    font-size: 11px;
    color: #334155;
  }
  .summary-strip {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    border: 1px solid #cbd5e1;
    margin: 12px 0 14px;
  }
  .summary-cell {
    padding: 9px 11px;
    border-right: 1px solid #cbd5e1;
  }
  .summary-cell:last-child {
    border-right: none;
    background: #f8fafc;
  }
  .summary-lbl {
    font-size: 9.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #64748b;
  }
  .summary-val {
    font-size: 13.5px;
    font-weight: 700;
    margin-top: 2px;
    font-variant-numeric: tabular-nums;
    color: #0f172a;
  }
  .summary-val--total {
    font-size: 15px;
    font-weight: 800;
    color: #14532d;
  }
  h2 {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #334155;
    margin: 14px 0 6px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 11.5px;
  }
  th, td {
    border: 1px solid #cbd5e1;
    padding: 6px 8px;
  }
  th {
    background: #f1f5f9;
    font-weight: 700;
    color: #1e293b;
    text-align: left;
    font-size: 10.5px;
  }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .ctr { text-align: center; }
  .tot-row td {
    background: #f8fafc;
    font-weight: 700;
    border-top: 2px solid #0f172a;
  }
  .status-nonaktif { color: #64748b; font-weight: 600; }
  .status-pengganti { color: #b45309; font-weight: 600; }
  .note {
    margin-top: 10px;
    font-size: 10.5px;
    color: #475569;
  }
  .sig {
    margin-top: 28px;
    display: flex;
    justify-content: space-between;
    font-size: 11.5px;
  }
  .sig-box { width: 250px; text-align: center; }
  .sig-line {
    margin-top: 50px;
    border-top: 1px solid #0f172a;
    padding-top: 4px;
    font-size: 10.5px;
    color: #475569;
  }
  @media print {
    body { padding: 0; }
    .toolbar { display: none; }
    .slip-page { border-bottom: none; margin-bottom: 0; padding-bottom: 0; }
  }
`;

function buildVoucherBodyHtml(
  g: ShiftTeamGroup,
  periodLabel: string,
  slipIndex: number,
  slipTotal: number,
): string {
  const members = g.membersAttendance;
  const slipNo = `${String(slipIndex + 1).padStart(2, '0')} / ${String(slipTotal).padStart(2, '0')}`;

  const sessHtml = g.sessions
    .map(
      (s, i) => `
      <tr>
        <td class="ctr">${i + 1}</td>
        <td>${escapeHtml(formatShortDate(s.tanggal))}</td>
        <td class="ctr">${escapeHtml(formatTime(s.clockIn))} – ${s.clockOut ? escapeHtml(formatTime(s.clockOut)) : 'Aktif'}</td>
        <td class="ctr">${s.txCount} tx / ${s.unitsSold} pcs</td>
        <td class="num">${escapeHtml(formatRupiah(s.omzet))}</td>
        <td class="num">${escapeHtml(formatRupiah(s.labaKotor))}</td>
        <td class="num" style="font-weight:700">${escapeHtml(formatRupiah(s.upahBersih))}</td>
      </tr>`,
    )
    .join('');

  const membersHtml = members
    .map((m, i) => {
      const status = getMemberStatusLabel(m);
      const cls =
        status === 'Nonaktif'
          ? 'status-nonaktif'
          : status === 'Pengganti'
            ? 'status-pengganti'
            : '';
      return `
      <tr>
        <td class="ctr">${i + 1}</td>
        <td>${escapeHtml(m.fullName)}</td>
        <td class="ctr">${escapeHtml(m.nim || '-')}</td>
        <td class="ctr ${cls}">${escapeHtml(status)}</td>
        <td class="ctr">${m.hadir}x</td>
        <td>${escapeHtml(formatDisiplinLabel(m.telatCount, m.telatMenit))}</td>
      </tr>`;
    })
    .join('');

  return `
    <div class="slip-page">
      <div class="kop">
        <div>
          <div class="kop-org">UKM Wiramart · Universitas Perwira Purbalingga</div>
          <div class="kop-title">SLIP GAJI SHIFT ${escapeHtml(g.hari.toUpperCase())} ${escapeHtml(g.sesi.toUpperCase())}</div>
        </div>
        <div class="kop-meta">
          <div><strong>Slip #${escapeHtml(slipNo)}</strong> · ${escapeHtml(g.waktuLabel)} WIB</div>
          <div>Periode: ${escapeHtml(periodLabel)} (${g.totalShiftCount}x Pertemuan)</div>
        </div>
      </div>

      <div class="summary-strip">
        <div class="summary-cell">
          <div class="summary-lbl">Total Omzet</div>
          <div class="summary-val">${escapeHtml(formatRupiah(g.totalOmzet))}</div>
        </div>
        <div class="summary-cell">
          <div class="summary-lbl">Laba Kotor</div>
          <div class="summary-val">${escapeHtml(formatRupiah(g.totalLabaKotor))}</div>
        </div>
        <div class="summary-cell">
          <div class="summary-lbl">Potongan Tekor</div>
          <div class="summary-val" style="color:${g.totalShortageDeduction > 0 ? '#b91c1c' : '#64748b'}">
            ${g.totalShortageDeduction > 0 ? `-${escapeHtml(formatRupiah(g.totalShortageDeduction))}` : 'Rp 0'}
          </div>
        </div>
        <div class="summary-cell">
          <div class="summary-lbl">Total Upah Shift (Utuh)</div>
          <div class="summary-val summary-val--total">${escapeHtml(formatRupiah(g.upahBersih))}</div>
        </div>
      </div>

      <h2>A. Rincian Pertemuan &amp; Perolehan Upah</h2>
      <table>
        <thead>
          <tr>
            <th class="ctr" style="width:32px">No</th>
            <th>Tanggal</th>
            <th class="ctr">Jam (WIB)</th>
            <th class="ctr">Trx / Unit</th>
            <th class="num">Omzet</th>
            <th class="num">Laba Kotor</th>
            <th class="num">Upah Shift</th>
          </tr>
        </thead>
        <tbody>
          ${sessHtml}
        </tbody>
        <tfoot>
          <tr class="tot-row">
            <td colspan="4">TOTAL (${g.totalShiftCount}x Pertemuan · ${g.totalTx} tx · ${g.totalUnitsSold} pcs)</td>
            <td class="num">${escapeHtml(formatRupiah(g.totalOmzet))}</td>
            <td class="num">${escapeHtml(formatRupiah(g.totalLabaKotor))}</td>
            <td class="num" style="color:#14532d">${escapeHtml(formatRupiah(g.upahBersih))}</td>
          </tr>
        </tfoot>
      </table>

      <h2>B. Daftar Kehadiran &amp; Status Tim (${members.length} Personel)</h2>
      <table>
        <thead>
          <tr>
            <th class="ctr" style="width:32px">No</th>
            <th>Nama Mahasiswa</th>
            <th class="ctr">NIM</th>
            <th class="ctr">Status</th>
            <th class="ctr">Hadir</th>
            <th>Kedisiplinan</th>
          </tr>
        </thead>
        <tbody>
          ${membersHtml || '<tr><td colspan="6" class="ctr">Tidak ada catatan absensi.</td></tr>'}
        </tbody>
      </table>

      <div class="note">
        Skema Pembagian Utuh Per Shift (50% Kehadiran Tim / 50% Laba Shift). Nominal diserahkan utuh kepada perwakilan kelompok shift tanpa pemecahan per nama.
      </div>

      <div class="sig">
        <div class="sig-box">
          <div>Diserahkan oleh,<br/>Pengelola Wiramart UNPERBA</div>
          <div class="sig-line">Tanda Tangan &amp; Nama Terang</div>
        </div>
        <div class="sig-box">
          <div>Diterima utuh untuk kelompok,<br/>Perwakilan Shift ${escapeHtml(g.hari)} ${escapeHtml(g.sesi)}</div>
          <div class="sig-line">Tanda Tangan &amp; Nama Terang</div>
        </div>
      </div>
    </div>
  `;
}

export function openPrintSingleSlip(g: ShiftTeamGroup, periodLabel: string): void {
  const html = `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Slip Gaji Shift ${escapeHtml(g.hari)} ${escapeHtml(g.sesi)}</title><style>${PRINT_STYLES}</style></head><body><div class="doc-wrap"><div class="toolbar"><span><strong>Slip Gaji Shift ${escapeHtml(g.hari)} ${escapeHtml(g.sesi)}</strong> · ${escapeHtml(periodLabel)}</span><button onclick="window.print()">Cetak / Simpan PDF</button></div>${buildVoucherBodyHtml(g, periodLabel, 0, 1)}</div></body></html>`;
  const win = window.open('', '_blank', 'width=840,height=780');
  if (win) {
    win.document.write(html);
    win.document.close();
  }
}

export function openPrintAllSlips(groups: readonly ShiftTeamGroup[], periodLabel: string): void {
  if (groups.length === 0) return;
  const body = groups.map((g, idx) => buildVoucherBodyHtml(g, periodLabel, idx, groups.length)).join('');
  const html = `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Semua Slip Gaji Shift — ${escapeHtml(periodLabel)}</title><style>${PRINT_STYLES}</style></head><body><div class="doc-wrap"><div class="toolbar"><span><strong>${groups.length} Slip Gaji Kelompok Shift</strong> siap cetak (1 halaman A4 per shift)</span><button onclick="window.print()">Cetak / Simpan Semua PDF</button></div>${body}</div></body></html>`;
  const win = window.open('', '_blank', 'width=860,height=800');
  if (win) {
    win.document.write(html);
    win.document.close();
  }
}
