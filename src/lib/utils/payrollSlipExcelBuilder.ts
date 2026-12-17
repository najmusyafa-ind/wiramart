// =============================================================
// Isomorphic Excel Builder — Penggajian & Semua Slip Gaji Per Shift
// Berjalan di Server (Node) maupun Browser (ExcelJS):
//   - Sheet: Ringkasan Bagi Hasil
//   - Sheet: Rekap Gaji Per Shift
//   - Sheet: Semua Slip Gaji (1 sheet ber-page-break A4 per shift!)
//   - Sheet: Log Pertemuan & Audit Kas
// Standar Akuntansi Korporat: Freeze Panes, Print Titles, Formula Asli,
// AutoFilter di luar baris TOTAL, anti-formula injection.
// =============================================================

import type ExcelJS from 'exceljs';
import {
  EXCEL_BORDER,
  EXCEL_FILL,
  EXCEL_FMT,
  EXCEL_FONT,
  applySheetLayout,
  calcWrapRowHeight,
  colLetter,
  formatWibDateTime,
  sanitizeExcelText,
  styleBannerBlock,
  toSafeExcelNum,
} from '@/lib/utils/exportSelectedExcel';

export interface PayrollSlipMemberInput {
  fullName: string;
  nim: string;
  jabatan: string;
  hadir: number;
  telatCount: number;
  telatMenit: number;
  isActive: boolean;
  isSubstitute: boolean;
}

export interface PayrollSlipSessionInput {
  shiftId: string;
  tanggal: string;
  hari: string;
  sesi: 'Pagi' | 'Siang';
  clockIn: string;
  clockOut: string | null;
  kasirName: string;
  txCount: number;
  unitsSold: number;
  omzet: number;
  labaKotor: number;
  modalAwal: number;
  cashSales: number;
  cashIn: number;
  cashOut: number;
  actualCash: number | null;
  shortageDeduction: number;
  upahBersih: number;
  personnel: ReadonlyArray<{
    fullName: string;
    lateMinutes: number;
    isActive?: boolean;
    isSubstitute?: boolean;
  }>;
}

export interface PayrollSlipGroupInput {
  groupKey: string;
  hari: string;
  sesi: 'Pagi' | 'Siang';
  waktuLabel: string;
  totalShiftCount: number;
  totalTx: number;
  totalUnitsSold: number;
  totalOmzet: number;
  totalLabaKotor: number;
  totalShortageDeduction: number;
  upahBersih: number;
  members: readonly PayrollSlipMemberInput[];
  sessions: readonly PayrollSlipSessionInput[];
}

export interface PayrollWorkbookInput {
  range: {
    startDate: string;
    endDate: string;
    label: string;
  };
  grandTotal: {
    txCount: number;
    omzet: number;
    labaKotor: number;
    biayaOperasional: number;
    biayaAtkToko?: number;
    labaOperasionalBersih: number;
    poolGaji: number;
    labaBersihToko: number;
    totalShortageDeduction: number;
    totalDistributed: number;
    sisaPool: number;
  };
  groups: readonly PayrollSlipGroupInput[];
  shifts: readonly PayrollSlipSessionInput[];
}

const SLIP_HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF0F172A' },
};

const SLIP_SUB_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F5F9' },
};

const SLIP_ACCENT_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF8FAFC' },
};

const SLIP_KPI_TOTAL_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFECFDF5' },
};

const BULAN_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

function fmtShortDateId(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  return `${d} ${BULAN_SHORT[m - 1] ?? ''} ${y}`;
}

function fmtWibTime(iso: string | null): string {
  if (!iso) return 'Berjalan';
  return new Date(iso).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  });
}

export function getMemberStatusLabel(m: { isActive?: boolean; isSubstitute?: boolean }): 'Nonaktif' | 'Pengganti' | 'Aktif' {
  if (m.isActive === false) return 'Nonaktif';
  if (m.isSubstitute) return 'Pengganti';
  return 'Aktif';
}

export function formatMemberCompactLabel(m: {
  fullName: string;
  hadir: number;
  telatMenit: number;
  isActive?: boolean;
  isSubstitute?: boolean;
}): string {
  const parts: string[] = [`${m.hadir}x`];
  if (m.telatMenit > 0) parts.push(`telat ${m.telatMenit}m`);
  const status = getMemberStatusLabel(m);
  if (status !== 'Aktif') parts.push(status);
  return `${m.fullName} (${parts.join(', ')})`;
}

export function formatSessionMemberCompact(p: {
  fullName: string;
  lateMinutes: number;
  isActive?: boolean;
  isSubstitute?: boolean;
}): string {
  const parts: string[] = [];
  if (p.lateMinutes > 0) parts.push(`telat ${p.lateMinutes}m`);
  const status = getMemberStatusLabel(p);
  if (status !== 'Aktif') parts.push(status);
  return parts.length > 0 ? `${p.fullName} (${parts.join(', ')})` : p.fullName;
}

export function formatDisiplinLabel(telatCount: number, telatMenit: number): string {
  if (telatCount <= 0 || telatMenit <= 0) return 'Tepat Waktu';
  return `${telatCount}x Telat (${telatMenit} mnt)`;
}

/**
 * Sheet 1: Ringkasan Bagi Hasil & Pedoman Rumus 50:50
 */
export function appendPayrollSummarySheet(
  wb: ExcelJS.Workbook,
  input: PayrollWorkbookInput,
  printedWib: string,
): ExcelJS.Worksheet {
  const ws = wb.addWorksheet('Ringkasan Bagi Hasil');
  const cols = [
    { header: 'Pos Finansial', width: 36, align: 'left' as const },
    { header: 'Nilai (Rp / Satuan)', width: 24, align: 'right' as const },
    { header: 'Keterangan Sistem', width: 58, align: 'left' as const },
  ];
  cols.forEach((c, i) => {
    ws.getColumn(i + 1).width = c.width;
  });

  const subtitlePeriod = `Periode: ${input.range.label} (${input.range.startDate} s/d ${input.range.endDate} WIB) | Dicetak: ${printedWib} WIB`;
  styleBannerBlock(ws, {
    title: 'RINGKASAN BAGI HASIL & PENGGAJIAN SHIFT — WIRAMART UNPERBA',
    subtitle: `${subtitlePeriod} | Skema 50% Kehadiran Tim / 50% Laba Shift`,
    endCol: cols.length,
    titleRow: 1,
    subtitleRow: 2,
  });
  ws.getRow(3).height = 8;

  const head = ws.getRow(4);
  head.height = 26;
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.header;
    cell.font = EXCEL_FONT.HEADER;
    cell.fill = EXCEL_FILL.HEADER;
    cell.border = EXCEL_BORDER.HEADER;
    cell.alignment = { vertical: 'middle', horizontal: c.align, wrapText: true };
  });

  const gt = input.grandTotal;
  const biayaAtkToko = Math.round(toSafeExcelNum(gt.biayaAtkToko ?? 0));
  const hasBiayaAtk = biayaAtkToko > 0;
  const rows: Array<{
    pos: string;
    val: number | { formula: string; result: number };
    fmt: string;
    desc: string;
    highlight?: boolean;
  }> = [
    { pos: 'Total Transaksi Kasir (COMPLETED)', val: Math.round(toSafeExcelNum(gt.txCount)), fmt: EXCEL_FMT.INT, desc: 'Jumlah transaksi penjualan sukses non-testing' },
    { pos: 'Total Omzet Penjualan', val: Math.round(toSafeExcelNum(gt.omzet)), fmt: EXCEL_FMT.RUPIAH, desc: 'Total penerimaan kotor penjualan produk (Cash + QRIS)' },
    { pos: 'Laba Kotor Operasional', val: Math.round(toSafeExcelNum(gt.labaKotor)), fmt: EXCEL_FMT.RUPIAH, desc: 'Selisih omzet terhadap HPP barang terjual terverifikasi' },
    { pos: 'Beban Operasional + Biaya Paten', val: Math.round(toSafeExcelNum(gt.biayaOperasional)), fmt: EXCEL_FMT.RUPIAH, desc: 'Biaya operasional input harian + alokasi paten Rp 50.000/bulan aktif' },
    { pos: 'Laba Bersih Operasional', val: { formula: 'MAX(0,B7-B8)', result: Math.round(toSafeExcelNum(gt.labaOperasionalBersih)) }, fmt: EXCEL_FMT.RUPIAH, desc: 'Laba Kotor dikurangi Beban Operasional Toko', highlight: true },
    { pos: 'Alokasi Hak Mahasiswa (50%)', val: Math.round(toSafeExcelNum(gt.poolGaji)), fmt: EXCEL_FMT.RUPIAH, desc: 'Plafon total bagi hasil seluruh kelompok shift', highlight: true },
    ...(hasBiayaAtk
      ? [{ pos: 'Beban ATK / Kebutuhan Toko Kasir (100% Wiramart)', val: biayaAtkToko, fmt: EXCEL_FMT.RUPIAH, desc: 'Kas keluar BIAYA_ATK shift — 100% beban laba toko, 0% potong bagi hasil 50:50' }]
      : []),
    {
      pos: 'Alokasi Kas Toko Wiramart (50%)',
      val: Math.round(toSafeExcelNum(gt.labaBersihToko)),
      fmt: EXCEL_FMT.RUPIAH,
      desc: hasBiayaAtk
        ? 'Laba Kotor - Biaya Operasional - Alokasi Bagi Hasil - Biaya ATK Kasir (100% Wiramart) + potongan tekor terkonfirmasi'
        : 'Bagian kas bersih toko (termasuk potongan tekor terkonfirmasi bila ada)',
      highlight: true,
    },
    { pos: 'Potongan Tekor Laci Terkonfirmasi', val: Math.round(toSafeExcelNum(gt.totalShortageDeduction)), fmt: EXCEL_FMT.RUPIAH, desc: 'Potongan tekor yang dikembalikan ke Kas Toko' },
    { pos: 'Total Upah Terdistribusi ke Shift', val: Math.round(toSafeExcelNum(gt.totalDistributed)), fmt: EXCEL_FMT.RUPIAH, desc: 'Akumulasi upah utuh seluruh kelompok shift pada periode ini' },
    { pos: 'Sisa Saldo Pool (Selisih Pembulatan)', val: { formula: hasBiayaAtk ? 'B10-B13-B14' : 'B10-B12-B13', result: Math.round(toSafeExcelNum(gt.sisaPool)) }, fmt: EXCEL_FMT.RUPIAH, desc: 'Metode pembulatan Hamilton memastikan sisa pembulatan Rp 0' },
  ];

  rows.forEach((item, idx) => {
    const r = ws.getRow(5 + idx);
    const vals: Array<string | number | { formula: string; result: number }> = [item.pos, item.val, item.desc];
    vals.forEach((v, cIdx) => {
      const cell = r.getCell(cIdx + 1);
      cell.value = v;
      cell.font = item.highlight ? EXCEL_FONT.BOLD : EXCEL_FONT.BODY;
      cell.border = EXCEL_BORDER.THIN;
      cell.alignment = {
        vertical: 'middle',
        horizontal: cIdx === 1 ? 'right' : 'left',
        wrapText: cIdx === 2,
      };
      if (cIdx === 1) cell.numFmt = item.fmt;
      if (item.highlight) cell.fill = EXCEL_FILL.TOTAL;
      else if (idx % 2 === 1) cell.fill = EXCEL_FILL.ZEBRA;
    });
    r.height = calcWrapRowHeight([{ text: item.desc, width: cols[2]!.width }], 21, 14);
  });

  const noteStart = 5 + rows.length + 2;
  ws.mergeCells(`A${noteStart}:C${noteStart}`);
  const noteTitle = ws.getCell(`A${noteStart}`);
  noteTitle.value = 'PEDOMAN & FORMULA PENGGAJIAN PER SHIFT WIRAMART';
  noteTitle.font = EXCEL_FONT.SECTION;
  noteTitle.fill = EXCEL_FILL.SECTION;
  noteTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  noteTitle.border = EXCEL_BORDER.THIN;
  ws.getRow(noteStart).height = 24;

  const rules = [
    ['1. Rasio 50% : 50%', 'Laba Operasional Bersih dibagi 50% untuk Kas Toko dan 50% untuk Pool Upah Shift Mahasiswa.'],
    ['2. Pembobotan Antar-Shift', '50% berdasarkan kehadiran & ketepatan waktu tim shift; 50% proporsional berdasarkan laba kotor shift.'],
    ['3. Toleransi Kedisiplinan', 'Shift Pagi 07:30 (toleransi s/d 08:00), Shift Siang 11:30 (toleransi s/d 12:00). Penalti -3% per blok 5 menit (maks 50%).'],
    ['4. Pembagian Utuh Per Shift', 'Upah diserahkan utuh kepada perwakilan kelompok shift (rincian tiap kelompok tersedia pada lembar "Semua Slip Gaji").'],
    ['5. Status Personel', 'Label "Pengganti" menandakan mahasiswa aktif lintas shift; label "Nonaktif" menandakan mantan anggota yang sempat bertugas pada periode berjalan.'],
  ];

  const mergedW = cols[1]!.width + cols[2]!.width;
  rules.forEach(([rule, detail], idx) => {
    const rNum = noteStart + 1 + idx;
    const r = ws.getRow(rNum);
    ws.mergeCells(`B${rNum}:C${rNum}`);
    const c1 = ws.getCell(`A${rNum}`);
    c1.value = rule;
    c1.font = EXCEL_FONT.BOLD;
    c1.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    c1.border = EXCEL_BORDER.THIN;

    const c2 = ws.getCell(`B${rNum}`);
    c2.value = detail;
    c2.font = EXCEL_FONT.BODY;
    c2.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    c2.border = EXCEL_BORDER.THIN;
    ws.getCell(`C${rNum}`).border = EXCEL_BORDER.THIN;

    if (idx % 2 === 1) {
      c1.fill = EXCEL_FILL.ZEBRA;
      c2.fill = EXCEL_FILL.ZEBRA;
    }
    r.height = calcWrapRowHeight(
      [
        { text: rule ?? '', width: cols[0]!.width },
        { text: detail ?? '', width: mergedW },
      ],
      21,
      14,
    );
  });

  applySheetLayout(ws, { freezeRow: 4, orientation: 'landscape' });
  return ws;
}

/**
 * Sheet 2: Rekap Gaji Per Shift (Tabel Ringkas 10 Kelompok Shift + Kolom TTD)
 */
export function appendShiftPayrollRecapSheet(
  wb: ExcelJS.Workbook,
  input: PayrollWorkbookInput,
  printedWib: string,
): ExcelJS.Worksheet {
  const ws = wb.addWorksheet('Rekap Gaji Per Shift');
  const cols = [
    { header: 'No', width: 5, align: 'center' as const, fmt: EXCEL_FMT.INT },
    { header: 'Hari', width: 10, align: 'center' as const },
    { header: 'Sesi', width: 8, align: 'center' as const },
    { header: 'Jam (WIB)', width: 13, align: 'center' as const },
    { header: 'Tim', width: 7, align: 'right' as const, fmt: EXCEL_FMT.INT },
    { header: 'Shift', width: 7, align: 'right' as const, fmt: EXCEL_FMT.INT },
    { header: 'Trx', width: 8, align: 'right' as const, fmt: EXCEL_FMT.INT },
    { header: 'Unit', width: 8, align: 'right' as const, fmt: EXCEL_FMT.INT },
    { header: 'Omzet (Rp)', width: 15, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Laba Kotor (Rp)', width: 15, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Pot. Tekor (Rp)', width: 14, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Total Upah (Rp)', width: 16, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Rata / Shift (Rp)', width: 15, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Daftar Personel Hadir & Status', width: 38, align: 'left' as const },
    { header: 'Tanda Tangan', width: 18, align: 'center' as const },
  ];
  cols.forEach((c, i) => {
    ws.getColumn(i + 1).width = c.width;
  });

  const subtitlePeriod = `Periode: ${input.range.label} (${input.range.startDate} s/d ${input.range.endDate} WIB) | Dicetak: ${printedWib} WIB`;
  styleBannerBlock(ws, {
    title: 'REKAPITULASI GAJI UTUH PER KELOMPOK SHIFT — UKM WIRAMART UNPERBA',
    subtitle: `${subtitlePeriod} | Total ${input.groups.length} Kelompok Shift | Skema 50% Kehadiran Tim / 50% Laba Shift`,
    endCol: cols.length,
    titleRow: 1,
    subtitleRow: 2,
  });
  ws.getRow(3).height = 8;

  const head = ws.getRow(4);
  head.height = 26;
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.header;
    cell.font = EXCEL_FONT.HEADER;
    cell.fill = EXCEL_FILL.HEADER;
    cell.border = EXCEL_BORDER.HEADER;
    cell.alignment = { vertical: 'middle', horizontal: c.align, wrapText: true };
  });

  let sumPersonel = 0;
  let sumFreq = 0;
  let sumTx = 0;
  let sumUnits = 0;
  let sumOmzet = 0;
  let sumLaba = 0;
  let sumShortage = 0;
  let sumUpah = 0;

  if (input.groups.length === 0) {
    const r = ws.getRow(5);
    r.getCell(1).value = '-';
    r.getCell(2).value = 'Belum ada kelompok shift tercatat pada periode ini';
    r.height = 22;
    applySheetLayout(ws, { freezeRow: 4, freezeCol: 4, orientation: 'landscape' });
    return ws;
  }

  input.groups.forEach((g, idx) => {
    const rowNum = 5 + idx;
    const r = ws.getRow(rowNum);
    const pCount = g.members.length;
    const freq = Math.round(toSafeExcelNum(g.totalShiftCount));
    const tx = Math.round(toSafeExcelNum(g.totalTx));
    const units = Math.round(toSafeExcelNum(g.totalUnitsSold));
    const omzet = Math.round(toSafeExcelNum(g.totalOmzet));
    const laba = Math.round(toSafeExcelNum(g.totalLabaKotor));
    const shortage = Math.round(toSafeExcelNum(g.totalShortageDeduction));
    const upah = Math.round(toSafeExcelNum(g.upahBersih));
    const avg = freq > 0 ? Math.round(upah / freq) : 0;

    sumPersonel += pCount;
    sumFreq += freq;
    sumTx += tx;
    sumUnits += units;
    sumOmzet += omzet;
    sumLaba += laba;
    sumShortage += shortage;
    sumUpah += upah;

    const detailTim = sanitizeExcelText(g.members.map((m) => formatMemberCompactLabel(m)).join(', ')) || '—';
    const values: Array<string | number | { formula: string; result: number }> = [
      idx + 1,
      sanitizeExcelText(g.hari),
      sanitizeExcelText(g.sesi),
      sanitizeExcelText(g.waktuLabel),
      pCount,
      freq,
      tx,
      units,
      omzet,
      laba,
      shortage,
      upah,
      { formula: `IF(F${rowNum}>0,ROUND(L${rowNum}/F${rowNum},0),0)`, result: avg },
      detailTim,
      '',
    ];

    values.forEach((val, cIdx) => {
      const cell = r.getCell(cIdx + 1);
      const meta = cols[cIdx]!;
      cell.value = val;
      cell.font = cIdx === 11 ? EXCEL_FONT.BOLD : EXCEL_FONT.BODY;
      cell.border = EXCEL_BORDER.THIN;
      cell.alignment = {
        vertical: 'middle',
        horizontal: meta.align,
        wrapText: cIdx === 13,
      };
      if (meta.fmt) cell.numFmt = meta.fmt;
      if (idx % 2 === 1) cell.fill = EXCEL_FILL.ZEBRA;
    });
    r.height = calcWrapRowHeight([{ text: detailTim, width: cols[13]!.width }], 24, 14);
  });

  const endRow = 5 + input.groups.length - 1;
  const totRowNum = endRow + 1;
  const rTot = ws.getRow(totRowNum);
  rTot.height = 25;

  const sumMap: Record<number, number> = {
    4: sumPersonel,
    5: sumFreq,
    6: sumTx,
    7: sumUnits,
    8: sumOmzet,
    9: sumLaba,
    10: sumShortage,
    11: sumUpah,
  };
  const avgAll = sumFreq > 0 ? Math.round(sumUpah / sumFreq) : 0;

  ws.mergeCells(`B${totRowNum}:D${totRowNum}`);
  cols.forEach((c, cIdx) => {
    const cell = rTot.getCell(cIdx + 1);
    const colChar = colLetter(cIdx + 1);
    if (cIdx === 1) {
      cell.value = 'TOTAL KESELURUHAN';
    } else if (cIdx === 12) {
      cell.value = { formula: `IF(F${totRowNum}>0,ROUND(L${totRowNum}/F${totRowNum},0),0)`, result: avgAll };
    } else if (cIdx === 13) {
      cell.value = sanitizeExcelText(`Total Upah Per Shift: Rp ${sumUpah.toLocaleString('id-ID')}`);
    } else if (cIdx in sumMap) {
      cell.value = { formula: `SUM(${colChar}5:${colChar}${endRow})`, result: sumMap[cIdx]! };
    } else if (cIdx < 1 || cIdx > 3) {
      cell.value = '';
    }
    cell.font = EXCEL_FONT.BOLD;
    cell.fill = EXCEL_FILL.TOTAL;
    cell.border = EXCEL_BORDER.TOTAL;
    cell.alignment = {
      vertical: 'middle',
      horizontal: cIdx >= 1 && cIdx <= 3 ? 'center' : c.align,
    };
    if (c.fmt) cell.numFmt = c.fmt;
  });

  // Blok Tanda Tangan Resmi di bagian bawah Rekap Gaji Per Shift
  const sigStart = totRowNum + 2;
  ws.mergeCells(`B${sigStart}:F${sigStart}`);
  ws.mergeCells(`K${sigStart}:O${sigStart}`);
  ws.getCell(`B${sigStart}`).value = 'Mengetahui,';
  ws.getCell(`K${sigStart}`).value = 'Disusun oleh,';
  ws.getCell(`B${sigStart}`).font = EXCEL_FONT.BODY;
  ws.getCell(`K${sigStart}`).font = EXCEL_FONT.BODY;
  ws.getCell(`B${sigStart}`).alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getCell(`K${sigStart}`).alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(sigStart).height = 18;

  ws.mergeCells(`B${sigStart + 1}:F${sigStart + 1}`);
  ws.mergeCells(`K${sigStart + 1}:O${sigStart + 1}`);
  ws.getCell(`B${sigStart + 1}`).value = 'Dosen Pembina / Manager Wiramart UNPERBA';
  ws.getCell(`K${sigStart + 1}`).value = 'Pengelola Keuangan UKM Wiramart UNPERBA';
  ws.getCell(`B${sigStart + 1}`).font = EXCEL_FONT.BOLD;
  ws.getCell(`K${sigStart + 1}`).font = EXCEL_FONT.BOLD;
  ws.getCell(`B${sigStart + 1}`).alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getCell(`K${sigStart + 1}`).alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(sigStart + 1).height = 18;

  ws.getRow(sigStart + 2).height = 22;
  ws.getRow(sigStart + 3).height = 22;

  ws.mergeCells(`B${sigStart + 4}:F${sigStart + 4}`);
  ws.mergeCells(`K${sigStart + 4}:O${sigStart + 4}`);
  ws.getCell(`B${sigStart + 4}`).value = '( .................................................... )';
  ws.getCell(`K${sigStart + 4}`).value = '( .................................................... )';
  ws.getCell(`B${sigStart + 4}`).font = EXCEL_FONT.BOLD;
  ws.getCell(`K${sigStart + 4}`).font = EXCEL_FONT.BOLD;
  ws.getCell(`B${sigStart + 4}`).alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getCell(`K${sigStart + 4}`).alignment = { vertical: 'middle', horizontal: 'center' };
  ws.getRow(sigStart + 4).height = 20;

  applySheetLayout(ws, {
    freezeRow: 4,
    freezeCol: 4,
    autoFilter: { from: { row: 4, column: 1 }, to: { row: endRow, column: cols.length } },
    orientation: 'landscape',
  });
  return ws;
}

/**
 * Sheet 3: SEMUA SLIP GAJI (A4 Portrait — 1 Halaman per Kelompok Shift dengan Page Break)
 */
export function appendAllShiftSlipsSheet(
  wb: ExcelJS.Workbook,
  input: PayrollWorkbookInput,
  printedWib: string,
): ExcelJS.Worksheet {
  const ws = wb.addWorksheet('Semua Slip Gaji');

  // 7 kolom seimbang untuk A4 Portrait (total width ~110 -> pas 1 halaman penuh tanpa teks terpotong)
  const colWidths = [6, 17, 15, 14, 17, 17, 22];
  colWidths.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  styleBannerBlock(ws, {
    title: 'SLIP GAJI KELOMPOK SHIFT — UKM WIRAMART UNPERBA',
    subtitle: `Periode: ${input.range.label} (${input.range.startDate} s/d ${input.range.endDate} WIB) | Total ${input.groups.length} Kelompok Shift`,
    endCol: 7,
    titleRow: 1,
    subtitleRow: 2,
  });
  ws.getRow(3).height = 10;

  if (input.groups.length === 0) {
    ws.mergeCells('A4:G4');
    const emptyCell = ws.getCell('A4');
    emptyCell.value = 'Tidak ada slip gaji kelompok shift pada periode ini.';
    emptyCell.font = EXCEL_FONT.BODY;
    emptyCell.alignment = { vertical: 'middle', horizontal: 'center' };
    ws.getRow(4).height = 24;
    applySheetLayout(ws, { freezeRow: 2, orientation: 'portrait', printTitlesRow: '1:2' });
    return ws;
  }

  let cur = 4;

  input.groups.forEach((g, gIdx) => {
    const slipNo = String(gIdx + 1).padStart(2, '0');

    // 1. Kop Voucher Slip (Baris Navy Profesional)
    ws.mergeCells(`A${cur}:E${cur}`);
    const kopLeft = ws.getCell(`A${cur}`);
    kopLeft.value = sanitizeExcelText(`SLIP GAJI KELOMPOK SHIFT — ${g.hari.toUpperCase()} ${g.sesi.toUpperCase()}`);
    kopLeft.font = { name: 'Calibri', size: 11.5, bold: true, color: { argb: 'FFFFFFFF' } };
    kopLeft.fill = SLIP_HEADER_FILL;
    kopLeft.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    ws.mergeCells(`F${cur}:G${cur}`);
    const kopRight = ws.getCell(`F${cur}`);
    kopRight.value = sanitizeExcelText(`SLIP #${slipNo} / ${String(input.groups.length).padStart(2, '0')}  ·  ${g.waktuLabel} WIB`);
    kopRight.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFE2E8F0' } };
    kopRight.fill = SLIP_HEADER_FILL;
    kopRight.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };
    ws.getRow(cur).height = 26;
    cur += 1;

    // 2. Baris Metadata Periode (ringkas & wrapText agar tidak pernah terpotong kanan)
    ws.mergeCells(`A${cur}:G${cur}`);
    const metaCell = ws.getCell(`A${cur}`);
    metaCell.value = sanitizeExcelText(
      `UKM Wiramart UNPERBA | Periode: ${input.range.label} | ${g.totalShiftCount}x Pertemuan | Dicetak: ${printedWib} WIB`,
    );
    metaCell.font = EXCEL_FONT.SUBTITLE;
    metaCell.fill = SLIP_SUB_FILL;
    metaCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
    for (let c = 1; c <= 7; c++) ws.getRow(cur).getCell(c).border = EXCEL_BORDER.THIN;
    ws.getRow(cur).height = 22;
    cur += 1;

    // 3. Ringkasan 4 Kolom (Label row + Value row — referensi rumus langsung ke tabel pertemuan di bawah)
    const kpiLabelRow = cur;
    const kpiValRow = cur + 1;
    ws.mergeCells(`A${kpiLabelRow}:B${kpiLabelRow}`);
    ws.mergeCells(`C${kpiLabelRow}:D${kpiLabelRow}`);
    ws.mergeCells(`A${kpiValRow}:B${kpiValRow}`);
    ws.mergeCells(`C${kpiValRow}:D${kpiValRow}`);

    const kpiLabels: Array<[number, string]> = [
      [1, 'TOTAL OMZET SHIFT'],
      [3, 'LABA KOTOR SHIFT'],
      [5, 'POTONGAN TEKOR'],
      [6, 'RATA-RATA / SHIFT'],
      [7, 'TOTAL UPAH SHIFT (UTUH)'],
    ];
    kpiLabels.forEach(([col, text]) => {
      const cell = ws.getRow(kpiLabelRow).getCell(col);
      cell.value = text;
      cell.font = { name: 'Calibri', size: 8.5, bold: true, color: { argb: col === 7 ? 'FF166534' : 'FF475569' } };
      cell.fill = col === 7 ? SLIP_KPI_TOTAL_FILL : SLIP_ACCENT_FILL;
      cell.alignment = { vertical: 'middle', horizontal: col === 7 ? 'right' : 'left', indent: col === 7 ? 0 : 1 };
    });
    for (let c = 1; c <= 7; c++) {
      ws.getRow(kpiLabelRow).getCell(c).border = EXCEL_BORDER.THIN;
      if (c === 2 || c === 4) ws.getRow(kpiLabelRow).getCell(c).fill = SLIP_ACCENT_FILL;
    }
    ws.getRow(kpiLabelRow).height = 19;

    // Hitung baris tabel pertemuan terlebih dahulu agar KPI row memakai formula hidup!
    const sessTitleRow = kpiValRow + 2;
    const sessHeadRow = sessTitleRow + 1;
    const sessStartRow = sessHeadRow + 1;
    const sessEndRow = sessStartRow + Math.max(1, g.sessions.length) - 1;
    const sessTotRow = sessEndRow + 1;

    const omzetG = Math.round(toSafeExcelNum(g.totalOmzet));
    const labaG = Math.round(toSafeExcelNum(g.totalLabaKotor));
    const shortageG = Math.round(toSafeExcelNum(g.totalShortageDeduction));
    const upahG = Math.round(toSafeExcelNum(g.upahBersih));
    const avgG = g.totalShiftCount > 0 ? Math.round(upahG / g.totalShiftCount) : 0;

    const kpiVals: Array<[number, ExcelJS.CellValue]> = [
      [1, g.sessions.length > 0 ? { formula: `E${sessTotRow}`, result: omzetG } : omzetG],
      [3, g.sessions.length > 0 ? { formula: `F${sessTotRow}`, result: labaG } : labaG],
      [5, shortageG],
      [6, g.totalShiftCount > 0 ? { formula: `ROUND(G${kpiValRow}/${g.totalShiftCount},0)`, result: avgG } : 0],
      [7, g.sessions.length > 0 ? { formula: `G${sessTotRow}`, result: upahG } : upahG],
    ];
    kpiVals.forEach(([col, val]) => {
      const cell = ws.getRow(kpiValRow).getCell(col);
      cell.value = val;
      cell.numFmt = EXCEL_FMT.RUPIAH;
      cell.font = {
        name: 'Calibri',
        size: col === 7 ? 12 : 10.5,
        bold: true,
        color: { argb: col === 7 ? 'FF15803D' : 'FF0F172A' },
      };
      cell.fill = col === 7 ? SLIP_KPI_TOTAL_FILL : { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
      cell.alignment = { vertical: 'middle', horizontal: col === 7 ? 'right' : 'left', indent: col === 7 ? 0 : 1 };
    });
    for (let c = 1; c <= 7; c++) ws.getRow(kpiValRow).getCell(c).border = EXCEL_BORDER.THIN;
    ws.getRow(kpiValRow).height = 26;

    // Spacer lega agar nomor baris Excel tidak tampak terjepit
    ws.getRow(kpiValRow + 1).height = 10;

    // 4. Sub-tabel A: Rincian Pertemuan & Upah Shift
    ws.mergeCells(`A${sessTitleRow}:G${sessTitleRow}`);
    const sTitleCell = ws.getCell(`A${sessTitleRow}`);
    sTitleCell.value = `A. RINCIAN PERTEMUAN & PEROLEHAN UPAH (${g.sessions.length}x Pertemuan)`;
    sTitleCell.font = EXCEL_FONT.SECTION;
    sTitleCell.fill = SLIP_SUB_FILL;
    sTitleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    for (let c = 1; c <= 7; c++) ws.getRow(sessTitleRow).getCell(c).border = EXCEL_BORDER.THIN;
    ws.getRow(sessTitleRow).height = 20;

    const sessHeaders = [
      { label: 'No', align: 'center' as const },
      { label: 'Tanggal', align: 'left' as const },
      { label: 'Jam Shift (WIB)', align: 'center' as const },
      { label: 'Trx / Unit', align: 'center' as const },
      { label: 'Omzet (Rp)', align: 'right' as const },
      { label: 'Laba Kotor (Rp)', align: 'right' as const },
      { label: 'Upah Shift (Rp)', align: 'right' as const },
    ];
    sessHeaders.forEach((h, i) => {
      const cell = ws.getRow(sessHeadRow).getCell(i + 1);
      cell.value = h.label;
      cell.font = EXCEL_FONT.HEADER;
      cell.fill = EXCEL_FILL.HEADER;
      cell.border = EXCEL_BORDER.HEADER;
      cell.alignment = { vertical: 'middle', horizontal: h.align };
    });
    ws.getRow(sessHeadRow).height = 22;

    if (g.sessions.length === 0) {
      ws.mergeCells(`A${sessStartRow}:G${sessStartRow}`);
      const c0 = ws.getCell(`A${sessStartRow}`);
      c0.value = 'Tidak ada sesi pertemuan tercatat.';
      c0.font = EXCEL_FONT.BODY;
      c0.alignment = { vertical: 'middle', horizontal: 'center' };
      for (let c = 1; c <= 7; c++) ws.getRow(sessStartRow).getCell(c).border = EXCEL_BORDER.THIN;
      ws.getRow(sessStartRow).height = 20;
    } else {
      g.sessions.forEach((s, sIdx) => {
        const rNum = sessStartRow + sIdx;
        const r = ws.getRow(rNum);
        const jamStr = `${fmtWibTime(s.clockIn)} - ${fmtWibTime(s.clockOut)}`;
        const trxUnit = `${Math.round(toSafeExcelNum(s.txCount))} tx / ${Math.round(toSafeExcelNum(s.unitsSold))} pcs`;
        const rowVals: Array<string | number> = [
          sIdx + 1,
          fmtShortDateId(s.tanggal),
          jamStr,
          trxUnit,
          Math.round(toSafeExcelNum(s.omzet)),
          Math.round(toSafeExcelNum(s.labaKotor)),
          Math.round(toSafeExcelNum(s.upahBersih)),
        ];
        rowVals.forEach((v, cIdx) => {
          const cell = r.getCell(cIdx + 1);
          cell.value = v;
          cell.font = cIdx === 6 ? EXCEL_FONT.BOLD : EXCEL_FONT.BODY;
          cell.border = EXCEL_BORDER.THIN;
          cell.alignment = { vertical: 'middle', horizontal: sessHeaders[cIdx]!.align };
          if (cIdx >= 4) cell.numFmt = EXCEL_FMT.RUPIAH;
          if (sIdx % 2 === 1) cell.fill = EXCEL_FILL.ZEBRA;
        });
        r.height = 20;
      });
    }

    // Baris TOTAL pertemuan dengan rumus =SUM()
    ws.mergeCells(`A${sessTotRow}:D${sessTotRow}`);
    const sTot = ws.getRow(sessTotRow);
    sTot.getCell(1).value = `TOTAL (${g.sessions.length}x Pertemuan · ${g.totalTx} tx · ${g.totalUnitsSold} pcs)`;
    sTot.getCell(5).value =
      g.sessions.length > 0 ? { formula: `SUM(E${sessStartRow}:E${sessEndRow})`, result: omzetG } : omzetG;
    sTot.getCell(6).value =
      g.sessions.length > 0 ? { formula: `SUM(F${sessStartRow}:F${sessEndRow})`, result: labaG } : labaG;
    sTot.getCell(7).value =
      g.sessions.length > 0 ? { formula: `SUM(G${sessStartRow}:G${sessEndRow})`, result: upahG } : upahG;
    for (let c = 1; c <= 7; c++) {
      const cell = sTot.getCell(c);
      cell.font = EXCEL_FONT.BOLD;
      cell.fill = EXCEL_FILL.TOTAL;
      cell.border = EXCEL_BORDER.TOTAL;
      cell.alignment = { vertical: 'middle', horizontal: c >= 5 ? 'right' : 'left', indent: c === 1 ? 1 : 0 };
      if (c >= 5) cell.numFmt = EXCEL_FMT.RUPIAH;
    }
    sTot.height = 22;

    cur = sessTotRow + 1;
    ws.getRow(cur).height = 6;
    cur += 1;

    // 5. Sub-tabel B: Daftar Kehadiran & Status Personel Tim Shift
    ws.mergeCells(`A${cur}:G${cur}`);
    const mTitle = ws.getCell(`A${cur}`);
    mTitle.value = `B. DAFTAR KEHADIRAN & STATUS TIM SHIFT (${g.members.length} Personel Hadir)`;
    mTitle.font = EXCEL_FONT.SECTION;
    mTitle.fill = SLIP_SUB_FILL;
    mTitle.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    for (let c = 1; c <= 7; c++) ws.getRow(cur).getCell(c).border = EXCEL_BORDER.THIN;
    ws.getRow(cur).height = 20;
    cur += 1;

    // Merge B:C untuk Nama Lengkap agar lega
    ws.mergeCells(`B${cur}:C${cur}`);
    ws.mergeCells(`F${cur}:G${cur}`);
    const mHead = ws.getRow(cur);
    const mHeaderSpecs: Array<[number, string, 'left' | 'center' | 'right']> = [
      [1, 'No', 'center'],
      [2, 'Nama Mahasiswa', 'left'],
      [4, 'NIM', 'center'],
      [5, 'Status', 'center'],
      [6, 'Kehadiran & Kedisiplinan', 'left'],
    ];
    mHeaderSpecs.forEach(([col, text, align]) => {
      const cell = mHead.getCell(col);
      cell.value = text;
      cell.alignment = { vertical: 'middle', horizontal: align };
    });
    for (let c = 1; c <= 7; c++) {
      const cell = mHead.getCell(c);
      cell.font = EXCEL_FONT.HEADER;
      cell.fill = EXCEL_FILL.HEADER;
      cell.border = EXCEL_BORDER.HEADER;
    }
    mHead.height = 22;
    cur += 1;

    if (g.members.length === 0) {
      ws.mergeCells(`A${cur}:G${cur}`);
      const c0 = ws.getCell(`A${cur}`);
      c0.value = 'Belum ada catatan kehadiran personel pada periode ini.';
      c0.font = EXCEL_FONT.BODY;
      c0.alignment = { vertical: 'middle', horizontal: 'center' };
      for (let c = 1; c <= 7; c++) ws.getRow(cur).getCell(c).border = EXCEL_BORDER.THIN;
      ws.getRow(cur).height = 20;
      cur += 1;
    } else {
      g.members.forEach((m, mIdx) => {
        ws.mergeCells(`B${cur}:C${cur}`);
        ws.mergeCells(`F${cur}:G${cur}`);
        const r = ws.getRow(cur);
        const statusLbl = getMemberStatusLabel(m);
        const hadirDisiplin = `${m.hadir}x hadir  ·  ${formatDisiplinLabel(m.telatCount, m.telatMenit)}`;

        r.getCell(1).value = mIdx + 1;
        r.getCell(2).value = sanitizeExcelText(m.fullName);
        r.getCell(4).value = sanitizeExcelText(m.nim || '-');
        r.getCell(5).value = statusLbl;
        r.getCell(6).value = hadirDisiplin;

        for (let c = 1; c <= 7; c++) {
          const cell = r.getCell(c);
          cell.font =
            c === 5 && statusLbl !== 'Aktif'
              ? { name: 'Calibri', size: 9.5, bold: true, color: { argb: statusLbl === 'Nonaktif' ? 'FF64748B' : 'FFB45309' } }
              : EXCEL_FONT.BODY;
          cell.border = EXCEL_BORDER.THIN;
          if (mIdx % 2 === 1) cell.fill = EXCEL_FILL.ZEBRA;
        }
        r.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
        r.getCell(2).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
        r.getCell(4).alignment = { vertical: 'middle', horizontal: 'center' };
        r.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };
        r.getCell(6).alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
        r.height = 20;
        cur += 1;
      });
    }

    // 6. Catatan & Blok Tanda Tangan Serah Terima Utuh
    ws.getRow(cur).height = 8;
    cur += 1;

    ws.mergeCells(`A${cur}:G${cur}`);
    const noteRowCell = ws.getCell(`A${cur}`);
    noteRowCell.value =
      'Catatan: Upah diserahkan utuh kepada perwakilan kelompok shift (50% Kehadiran Tim · 50% Laba Shift) tanpa pemecahan nominal per nama.';
    noteRowCell.font = { name: 'Calibri', size: 8.5, italic: true, color: { argb: 'FF475569' } };
    noteRowCell.alignment = { vertical: 'middle', horizontal: 'left' };
    ws.getRow(cur).height = 16;
    cur += 1;

    ws.mergeCells(`A${cur}:C${cur}`);
    ws.mergeCells(`E${cur}:G${cur}`);
    const sigTop = ws.getRow(cur);
    sigTop.getCell(1).value = 'Diserahkan oleh, Pengelola Wiramart UNPERBA';
    sigTop.getCell(5).value = sanitizeExcelText(`Diterima utuh untuk kelompok, Perwakilan Shift ${g.hari} ${g.sesi}`);
    sigTop.getCell(1).font = { name: 'Calibri', size: 9.5, color: { argb: 'FF334155' } };
    sigTop.getCell(5).font = { name: 'Calibri', size: 9.5, color: { argb: 'FF334155' } };
    sigTop.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
    sigTop.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };
    sigTop.height = 18;
    cur += 1;

    // Ruang tanda tangan (2 baris kosong)
    ws.getRow(cur).height = 18;
    ws.getRow(cur + 1).height = 18;
    cur += 2;

    ws.mergeCells(`A${cur}:C${cur}`);
    ws.mergeCells(`E${cur}:G${cur}`);
    const sigLine = ws.getRow(cur);
    sigLine.getCell(1).value = '( .................................................... )';
    sigLine.getCell(5).value = '( .................................................... )';
    sigLine.getCell(1).font = EXCEL_FONT.BOLD;
    sigLine.getCell(5).font = EXCEL_FONT.BOLD;
    sigLine.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
    sigLine.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };
    sigLine.height = 18;

    // Page break antar slip agar 1 kali Ctrl+P mencetak tepat 1 slip per halaman A4!
    if (gIdx < input.groups.length - 1) {
      ws.getRow(cur).addPageBreak();
      cur += 1;
      ws.getRow(cur).height = 12;
      cur += 1;
    } else {
      cur += 1;
    }
  });

  applySheetLayout(ws, {
    freezeRow: 2,
    orientation: 'portrait',
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: '1:2',
  });
  return ws;
}

/**
 * Sheet 4: Log Pertemuan Shift & Audit Kas Laci (dengan Rumus Kas Ekspektasi & Selisih)
 */
export function appendShiftLogSheet(
  wb: ExcelJS.Workbook,
  input: PayrollWorkbookInput,
  printedWib: string,
): ExcelJS.Worksheet {
  const ws = wb.addWorksheet('Log Pertemuan & Audit Kas');
  const cols = [
    { header: 'No', width: 5, align: 'center' as const, fmt: EXCEL_FMT.INT },
    { header: 'Tanggal', width: 11, align: 'center' as const },
    { header: 'Hari', width: 9, align: 'center' as const },
    { header: 'Sesi', width: 8, align: 'center' as const },
    { header: 'Kasir Bertugas', width: 19, align: 'left' as const },
    { header: 'Buka', width: 8, align: 'center' as const },
    { header: 'Tutup', width: 8, align: 'center' as const },
    { header: 'Trx', width: 6, align: 'right' as const, fmt: EXCEL_FMT.INT },
    { header: 'Unit', width: 7, align: 'right' as const, fmt: EXCEL_FMT.INT },
    { header: 'Omzet (Rp)', width: 14, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Laba Kotor (Rp)', width: 14, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Modal (Rp)', width: 13, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Cash POS (Rp)', width: 13, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Kas Msk (Rp)', width: 12, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Kas Klr (Rp)', width: 12, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Ekspektasi (Rp)', width: 14, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Fisik Laci (Rp)', width: 13, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Selisih (Rp)', width: 13, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Pot. Tekor (Rp)', width: 13, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Upah Shift (Rp)', width: 14, align: 'right' as const, fmt: EXCEL_FMT.RUPIAH },
    { header: 'Personel Hadir & Status', width: 34, align: 'left' as const },
  ];
  cols.forEach((c, i) => {
    ws.getColumn(i + 1).width = c.width;
  });

  const subtitlePeriod = `Periode: ${input.range.label} (${input.range.startDate} s/d ${input.range.endDate} WIB) | Dicetak: ${printedWib} WIB`;
  styleBannerBlock(ws, {
    title: 'LOG PERTEMUAN SHIFT, AUDIT KAS LACI & UPAH — WIRAMART UNPERBA',
    subtitle: `${subtitlePeriod} | Total ${input.shifts.length} Pertemuan Shift | Kas Ekspektasi = Modal + Cash POS + Kas Masuk - Kas Keluar`,
    endCol: cols.length,
    titleRow: 1,
    subtitleRow: 2,
  });
  ws.getRow(3).height = 8;

  const head = ws.getRow(4);
  head.height = 26;
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.header;
    cell.font = EXCEL_FONT.HEADER;
    cell.fill = EXCEL_FILL.HEADER;
    cell.border = EXCEL_BORDER.HEADER;
    cell.alignment = { vertical: 'middle', horizontal: c.align, wrapText: true };
  });

  let sumTx = 0;
  let sumUnits = 0;
  let sumOmzet = 0;
  let sumLaba = 0;
  let sumCashPos = 0;
  let sumCashIn = 0;
  let sumCashOut = 0;
  let sumShortage = 0;
  let sumUpah = 0;

  input.shifts.forEach((s, idx) => {
    const rNum = 5 + idx;
    const txN = Math.round(toSafeExcelNum(s.txCount));
    const unitsN = Math.round(toSafeExcelNum(s.unitsSold));
    const omzN = Math.round(toSafeExcelNum(s.omzet));
    const labaN = Math.round(toSafeExcelNum(s.labaKotor));
    const modalN = Math.round(toSafeExcelNum(s.modalAwal));
    const cashPosN = Math.round(toSafeExcelNum(s.cashSales));
    const cashInN = Math.round(toSafeExcelNum(s.cashIn));
    const cashOutN = Math.round(toSafeExcelNum(s.cashOut));
    const expectedN = modalN + cashPosN + cashInN - cashOutN;
    const actualN = s.actualCash !== null && s.actualCash !== undefined ? Math.round(toSafeExcelNum(s.actualCash)) : null;
    const diffN = actualN !== null ? actualN - expectedN : null;
    const shortageN = Math.round(toSafeExcelNum(s.shortageDeduction));
    const upahN = Math.round(toSafeExcelNum(s.upahBersih));

    sumTx += txN;
    sumUnits += unitsN;
    sumOmzet += omzN;
    sumLaba += labaN;
    sumCashPos += cashPosN;
    sumCashIn += cashInN;
    sumCashOut += cashOutN;
    sumShortage += shortageN;
    sumUpah += upahN;

    const personelText =
      sanitizeExcelText(s.personnel.map((p) => formatSessionMemberCompact(p)).join(', ')) || 'Hanya Kasir';
    const kasirText = sanitizeExcelText(s.kasirName) || '—';

    const vals: Array<string | number | { formula: string; result: number }> = [
      idx + 1,
      sanitizeExcelText(s.tanggal),
      sanitizeExcelText(s.hari),
      sanitizeExcelText(s.sesi),
      kasirText,
      fmtWibTime(s.clockIn),
      fmtWibTime(s.clockOut),
      txN,
      unitsN,
      omzN,
      labaN,
      modalN,
      cashPosN,
      cashInN,
      cashOutN,
      { formula: `L${rNum}+M${rNum}+N${rNum}-O${rNum}`, result: expectedN },
      actualN !== null ? actualN : '-',
      diffN !== null ? { formula: `Q${rNum}-P${rNum}`, result: diffN } : '-',
      shortageN,
      upahN,
      personelText,
    ];

    const r = ws.getRow(rNum);
    vals.forEach((val, cIdx) => {
      const cell = r.getCell(cIdx + 1);
      const meta = cols[cIdx]!;
      const isDash = val === '-' || val === '—';
      cell.value = val;
      cell.font = cIdx === 19 ? EXCEL_FONT.BOLD : EXCEL_FONT.BODY;
      cell.border = EXCEL_BORDER.THIN;
      cell.alignment = {
        vertical: 'middle',
        horizontal: isDash ? 'center' : meta.align,
        wrapText: cIdx === 4 || cIdx === 20,
      };
      if (meta.fmt && !isDash) cell.numFmt = meta.fmt;
      if (idx % 2 === 1) cell.fill = EXCEL_FILL.ZEBRA;
    });

    r.height = calcWrapRowHeight(
      [
        { text: kasirText, width: cols[4]!.width },
        { text: personelText, width: cols[20]!.width },
      ],
      22,
      14,
    );
  });

  if (input.shifts.length > 0) {
    const endRow = 5 + input.shifts.length - 1;
    const totNum = endRow + 1;
    const rTot = ws.getRow(totNum);
    rTot.height = 25;
    const sumMap: Record<number, number> = {
      7: sumTx,
      8: sumUnits,
      9: sumOmzet,
      10: sumLaba,
      12: sumCashPos,
      13: sumCashIn,
      14: sumCashOut,
      18: sumShortage,
      19: sumUpah,
    };

    ws.mergeCells(`B${totNum}:D${totNum}`);
    cols.forEach((c, cIdx) => {
      const cell = rTot.getCell(cIdx + 1);
      const colChar = colLetter(cIdx + 1);
      if (cIdx === 1) {
        cell.value = 'TOTAL KESELURUHAN';
      } else if (cIdx === 4) {
        cell.value = `${input.shifts.length} Pertemuan Shift`;
      } else if (cIdx in sumMap) {
        cell.value = { formula: `SUM(${colChar}5:${colChar}${endRow})`, result: sumMap[cIdx]! };
      } else if (cIdx !== 2 && cIdx !== 3) {
        cell.value = '';
      }
      cell.font = EXCEL_FONT.BOLD;
      cell.fill = EXCEL_FILL.TOTAL;
      cell.border = EXCEL_BORDER.TOTAL;
      cell.alignment = {
        vertical: 'middle',
        horizontal: cIdx >= 1 && cIdx <= 3 ? 'center' : c.align,
      };
      if (c.fmt && cIdx in sumMap) cell.numFmt = c.fmt;
    });
  }

  const filterEnd = Math.max(4, 5 + input.shifts.length - 1);
  applySheetLayout(ws, {
    freezeRow: 4,
    freezeCol: 4,
    autoFilter: { from: { row: 4, column: 1 }, to: { row: filterEnd, column: cols.length } },
    orientation: 'landscape',
  });
  return ws;
}

/**
 * Mengisi workbook 4-Sheet lengkap Penggajian & Semua Slip Gaji dalam 1 file Excel.
 */
export function appendFullPayrollWorkbookSheets(
  wb: ExcelJS.Workbook,
  input: PayrollWorkbookInput,
  printedWib: string = formatWibDateTime(),
): void {
  appendPayrollSummarySheet(wb, input, printedWib);
  appendShiftPayrollRecapSheet(wb, input, printedWib);
  appendAllShiftSlipsSheet(wb, input, printedWib);
  appendShiftLogSheet(wb, input, printedWib);
}
