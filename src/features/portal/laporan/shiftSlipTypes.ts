import type { PeriodKey as ReportPeriodKey } from '@/lib/finance/report';

export type PeriodKey = ReportPeriodKey;

export type AttendeeRow = {
  employeeId: string;
  fullName: string;
  nim: string;
  programStudi: string;
  jabatan: string;
  isActive?: boolean;
  isSubstitute?: boolean;
  status: string;
  lateMinutes: number;
  penaltyPercent?: number;
  roleWeight?: number;
  sessionWeight?: number;
  totalWeight?: number;
  nominalBagiHasil: number;
};

export type ShiftCashMovementDetail = {
  id: string;
  movementType: string;
  category: string;
  amount: number;
  notes: string;
  isGraceCorrection: boolean;
  employeeName: string | null;
  createdAt: string;
};

export type ConsignmentDaySummary = {
  settledCount: number;
  openCount: number;
  totalPayout: number;
  totalDiscrepancyQty: number;
};

export type ShiftRow = {
  shiftId: string;
  tanggal: string;
  hari: string;
  sesi: 'Pagi' | 'Siang';
  slotLabel: string;
  clockIn: string;
  clockOut: string | null;
  kasirName: string;
  kasirNim: string;
  txCount: number;
  unitsSold?: number;
  omzet: number;
  labaKotor: number;
  poolGaji: number;
  modalAwal?: number;
  cashSales?: number;
  cashOut?: number;
  cashIn?: number;
  actualCash?: number | null;
  expectedCash?: number;
  discrepancy?: number | null;
  shortageStatus?: string;
  shortageGraceUntil?: string | null;
  shortageOverrideReason?: string | null;
  shortageDeduction?: number;
  gajiBersih?: number;
  auditFlags?: string | null;
  notes?: string | null;
  cashMovements?: ShiftCashMovementDetail[];
  consignmentSummary?: ConsignmentDaySummary | null;
  personnelCount: number;
  nominalPerOrang: number;
  personnel: AttendeeRow[];
};

export type ScheduleTeamMember = {
  employeeId: string;
  fullName: string;
  nim: string;
  programStudi: string;
  jabatan: string;
};

export type EmpSummary = {
  employeeId: string;
  fullName: string;
  nim: string;
  programStudi: string;
  jabatan: string;
  totalHadir: number;
  nominalShift?: number;
  tunjanganKetua?: number;
  totalNominal: number;
};

export type PerShiftData = {
  range: {
    startDate: string;
    endDate: string;
    label: string;
    period?: string;
  };
  grandTotal: {
    omzet: number;
    labaKotor: number;
    biayaOperasional?: number;
    biayaAtkToko?: number;
    labaOperasionalBersih?: number;
    poolGaji: number;
    tunjanganKetua?: number;
    poolShiftMahasiswa?: number;
    txCount: number;
    totalUnitsSold?: number;
    totalShortageDeduction?: number;
    totalDistributed?: number;
    sisaPool?: number;
    labaBersihToko?: number;
  };
  shifts: ShiftRow[];
  summaryPerEmployee: EmpSummary[];
  scheduleTeams?: Record<string, ScheduleTeamMember[]>;
  availableMonths?: string[];
};

export type RekapShiftProps = {
  period?: PeriodKey;
  dateFrom?: string;
  dateTo?: string;
  externalViewMode?: 'groups' | 'daily_combined';
};

export type DailyShiftSession = {
  sessionKey: string;
  shiftId: string;
  tanggal: string;
  hari: string;
  sesi: 'Pagi' | 'Siang';
  slotLabel: string;
  clockIn: string;
  clockOut: string | null;
  kasirName: string;
  txCount: number;
  unitsSold: number;
  omzet: number;
  labaKotor: number;
  modalAwal?: number;
  cashSales: number;
  cashOut: number;
  cashIn: number;
  actualCash?: number | null;
  expectedCash?: number;
  discrepancy?: number | null;
  shortageStatus: string;
  shortageGraceUntil: string | null;
  shortageOverrideReason: string | null;
  shortageDeduction: number;
  upahBersih: number;
  auditFlags?: string | null;
  notes?: string | null;
  cashMovements: ShiftCashMovementDetail[];
  consignmentSummary: ConsignmentDaySummary | null;
  personnel: AttendeeRow[];
};

export type GroupMemberAttendance = {
  employeeId: string;
  fullName: string;
  nim: string;
  jabatan: string;
  isActive: boolean;
  isSubstitute: boolean;
  hadir: number;
  telatCount: number;
  telatMenit: number;
};

export type ShiftTeamGroup = {
  groupKey: string;
  hari: string;
  dayOrder: number;
  sesi: 'Pagi' | 'Siang';
  waktuLabel: string;
  shiftTglSummary: string;
  anggotaShift: { employeeId: string; fullName: string; nim: string; jabatan: string }[];
  membersAttendance: GroupMemberAttendance[];
  totalPersonel: number;
  totalShiftCount: number;
  upahBersih: number;
  totalTx: number;
  totalUnitsSold: number;
  totalOmzet: number;
  totalLabaKotor: number;
  totalShortageDeduction: number;
  sessions: DailyShiftSession[];
};

export const HARI_ORDER: Record<string, number> = {
  Senin: 1,
  Selasa: 2,
  Rabu: 3,
  Kamis: 4,
  Jumat: 5,
  Sabtu: 6,
  Minggu: 7,
};

const BULAN_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

const CASH_CATEGORY_LABELS: Record<string, string> = {
  BAYAR_TITIPAN: 'Bayar Titipan',
  SETOR_OWNER: 'Diambil Bu Dyah',
  BELANJA_STOK: 'Bayar Supplier',
  OPERASIONAL: 'Operasional',
  BIAYA_ATK: 'Biaya ATK / Kebutuhan Toko',
  UANG_TIP: 'Uang Tip',
  TUKAR_RECEH: 'Tukar Receh',
  TAMBAH_MODAL: 'Tambah Modal / Tukar Receh',
  LAINNYA: 'Lainnya',
};

export function formatCashCategory(cat: string): string {
  return CASH_CATEGORY_LABELS[cat] ?? cat.replace(/_/g, ' ');
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatShortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${d} ${BULAN_SHORT[(m ?? 1) - 1] ?? ''} ${y}`;
}

export function formatGroupedDates(dates: string[]): string {
  if (dates.length === 0) return '—';
  const sorted = [...dates].sort();
  if (sorted.length === 1) return formatShortDate(sorted[0]!);
  const byMonth = new Map<string, number[]>();
  for (const dt of sorted) {
    const [y, m, d] = dt.split('-').map(Number);
    const key = `${BULAN_SHORT[(m ?? 1) - 1] ?? ''} ${y}`;
    const list = byMonth.get(key) ?? [];
    if (d && !list.includes(d)) list.push(d);
    byMonth.set(key, list);
  }
  const parts: string[] = [];
  for (const [mLabel, days] of byMonth.entries()) {
    parts.push(`${days.join(', ')} ${mLabel}`);
  }
  return parts.join(' · ');
}

export function getTodayWib(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
}

export function isExcludedClientAccount(name?: string | null, nim?: string | null): boolean {
  const lname = (name || '').toLowerCase();
  const lnim = (nim || '').trim();
  return (
    lname.includes('testing') ||
    lname.includes('dede') ||
    lnim === '02405013' ||
    lnim === '02405021' ||
    lnim === '02405015' ||
    lnim === '02405016' ||
    lnim === '02405050' ||
    lnim === '00000000'
  );
}

export function computeGroupAttendanceFromSessions(sessions: readonly DailyShiftSession[]): GroupMemberAttendance[] {
  const map = new Map<string, GroupMemberAttendance>();
  for (const sess of sessions) {
    for (const p of sess.personnel) {
      if (isExcludedClientAccount(p.fullName, p.nim)) continue;
      const cur = map.get(p.employeeId) ?? {
        employeeId: p.employeeId,
        fullName: p.fullName,
        nim: p.nim,
        jabatan: p.jabatan,
        isActive: p.isActive !== false,
        isSubstitute: Boolean(p.isSubstitute),
        hadir: 0,
        telatCount: 0,
        telatMenit: 0,
      };
      cur.isActive = cur.isActive && p.isActive !== false;
      cur.isSubstitute = cur.isSubstitute || Boolean(p.isSubstitute);
      cur.hadir += 1;
      const mins = p.lateMinutes || 0;
      if (mins > 0) {
        cur.telatCount += 1;
        cur.telatMenit += mins;
      }
      map.set(p.employeeId, cur);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.hadir - a.hadir || a.fullName.localeCompare(b.fullName));
}
