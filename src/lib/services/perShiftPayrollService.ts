// =============================================================
// Service Layer — Perhitungan Gaji & Audit Per Shift (SSOT)
// Dipakai bersama oleh:
//   1. GET /api/admin/laporan/per-shift
//   2. GET /api/admin/export?type=sales_report (9-Sheet Lengkap)
//   3. GET /api/admin/export?type=payroll_slips (4-Sheet Payroll & Slip)
// =============================================================

import { db } from '@/lib/db/client';
import {
  transactions,
  transactionItems,
  shifts,
  employees,
  attendances,
  shiftSchedules,
  shiftCashMovements,
  transactionPayments,
  consignmentEntries,
} from '@/lib/db/schema';
import { and, asc, desc, eq, gte, lte, lt, inArray, isNull, sql } from 'drizzle-orm';
import { resolveShiftSessionsBatch } from '@/lib/services/activeShiftService';
import {
  getFinancialReport,
  allocateProportional,
  KETUA_UMKM_NIM,
  KETUA_UMKM_CANONICAL_ID,
  KETUA_UMKM_DUPLICATE_ID,
  PAYROLL_ATTENDANCE_RATIO,
  PAYROLL_PERFORMANCE_RATIO,
  extractRoleFromNotes,
  computePersonnelWeight,
  type PeriodKey,
  type ReportRange,
} from '@/lib/finance/report';
import { finalizeExpiredGraceShifts } from '@/lib/services/shiftShortageService';
import { isExcludedTestAccountIdentity } from '@/lib/utils/testAccountGuard';

const MAX_SHIFTS_LIMIT = 5_000;
const MAX_ATTENDANCES_LIMIT = 10_000;
const SQL_IN_CHUNK_SIZE = 1_500;

function chunkArray<T>(items: readonly T[], size = SQL_IN_CHUNK_SIZE): T[][] {
  if (items.length === 0) return [];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/** Akun admin/testing/dosen yang DILARANG menerima bagi hasil upah mahasiswa */
export function isExcludedPayrollAccount(
  name?: string | null,
  nim?: string | null,
  isTestAccount?: boolean | null,
): boolean {
  return isExcludedTestAccountIdentity(name, nim, isTestAccount);
}

function wibDateOf(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
}

function wibDayOfWeek(wibDateStr: string): number {
  return new Date(`${wibDateStr}T12:00:00Z`).getUTCDay();
}

export interface ShiftCashMovementDetail {
  id: string;
  movementType: string;
  category: string;
  amount: number;
  notes: string;
  isGraceCorrection: boolean;
  employeeName: string | null;
  createdAt: string;
}

export interface PerShiftAttendeeRow {
  employeeId: string;
  fullName: string;
  nim: string;
  programStudi: string;
  jabatan: string;
  isActive: boolean;
  isSubstitute: boolean;
  status: string;
  lateMinutes: number;
  penaltyPercent: number;
  roleWeight: number;
  sessionWeight: number;
  totalWeight: number;
  nominalBagiHasil: number;
}

export interface PerShiftRow {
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
  unitsSold: number;
  omzet: number;
  labaKotor: number;
  poolGaji: number;
  modalAwal: number;
  cashSales: number;
  cashOut: number;
  cashIn: number;
  actualCash: number | null;
  expectedCash: number;
  discrepancy: number | null;
  shortageStatus: string;
  shortageGraceUntil: string | null;
  shortageOverrideReason: string | null;
  shortageDeduction: number;
  gajiBersih: number;
  auditFlags: string | null;
  notes: string | null;
  cashMovements: ShiftCashMovementDetail[];
  consignmentSummary: {
    settledCount: number;
    openCount: number;
    totalPayout: number;
    totalDiscrepancyQty: number;
  } | null;
  personnelCount: number;
  nominalPerOrang: number;
  personnel: PerShiftAttendeeRow[];
}

export interface ShiftGroupMemberAttendance {
  employeeId: string;
  fullName: string;
  nim: string;
  jabatan: string;
  isActive: boolean;
  isSubstitute: boolean;
  totalHadir: number;
  totalLateMinutes: number;
}

export interface ShiftGroupSummary {
  groupKey: string;
  hari: string;
  sesi: 'Pagi' | 'Siang';
  slotLabel: string;
  totalShiftCount: number;
  txCount: number;
  unitsSold: number;
  omzet: number;
  labaKotor: number;
  poolGaji: number;
  shortageDeduction: number;
  gajiBersih: number;
  rataRataPerShift: number;
  tanggalList: string[];
  anggotaTim: ShiftGroupMemberAttendance[];
}

export interface ScheduleTeamMember {
  employeeId: string;
  fullName: string;
  nim: string;
  programStudi: string;
  jabatan: string;
}

export interface PerShiftPayrollReport {
  range: {
    startDate: string;
    endDate: string;
    label: string;
    period: string;
  };
  formula: {
    payrollMode: 'PER_SHIFT';
    attendancePct: number;
    performancePct: number;
    equalRoleWeight: boolean;
  };
  grandTotal: {
    omzet: number;
    labaKotor: number;
    biayaOperasional: number;
    biayaAtkToko: number;
    labaOperasionalBersih: number;
    poolGaji: number;
    tunjanganKetua: number;
    poolShiftMahasiswa: number;
    txCount: number;
    totalUnitsSold: number;
    totalShortageDeduction: number;
    totalDistributed: number;
    sisaPool: number;
    labaBersihToko: number;
  };
  shifts: PerShiftRow[];
  summaryPerShiftGroup: ShiftGroupSummary[];
  summaryPerEmployee: never[];
  scheduleTeams: Record<string, ScheduleTeamMember[]>;
  availableMonths: string[];
}

export async function computePerShiftPayrollReport(
  range: ReportRange,
  period: PeriodKey | null = null,
  options?: { readOnly?: boolean },
): Promise<PerShiftPayrollReport> {
  const financial = await getFinancialReport(range);

  const availableMonthsRaw = await db
    .select({
      month: sql<string>`TO_CHAR(${shifts.clockIn} AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM')`,
    })
    .from(shifts)
    .groupBy(sql`TO_CHAR(${shifts.clockIn} AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM')`)
    .orderBy(sql`TO_CHAR(${shifts.clockIn} AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM') DESC`)
    .limit(60);
  const availableMonths = availableMonthsRaw.map((m) => m.month).filter(Boolean);

  const DAY_ENUM_TO_HARI: Record<string, string> = {
    SENIN: 'Senin',
    SELASA: 'Selasa',
    RABU: 'Rabu',
    KAMIS: 'Kamis',
    JUMAT: 'Jumat',
    SABTU: 'Sabtu',
    MINGGU: 'Minggu',
  };

  const scheduleRows = await db
    .select({
      dayOfWeek: shiftSchedules.dayOfWeek,
      slotStart: shiftSchedules.slotStart,
      orderInSlot: shiftSchedules.orderInSlot,
      employeeId: employees.id,
      fullName: employees.fullName,
      nim: employees.nim,
      programStudi: employees.programStudi,
      jabatan: employees.jabatan,
      isTestAccount: employees.isTestAccount,
    })
    .from(shiftSchedules)
    .innerJoin(
      employees,
      and(
        eq(shiftSchedules.employeeId, employees.id),
        isNull(employees.deletedAt),
        eq(employees.isActive, true),
      ),
    )
    .where(eq(shiftSchedules.isActive, true))
    .orderBy(asc(shiftSchedules.dayOfWeek), asc(shiftSchedules.slotStart), asc(shiftSchedules.orderInSlot))
    .limit(500);

  const scheduleTeams: Record<string, ScheduleTeamMember[]> = {};

  for (const sr of scheduleRows) {
    if (isExcludedPayrollAccount(sr.fullName, sr.nim, sr.isTestAccount)) continue;
    const hari = DAY_ENUM_TO_HARI[sr.dayOfWeek] ?? sr.dayOfWeek;
    const slotH = parseInt(sr.slotStart.split(':')[0] ?? '7', 10);
    const sesi = slotH >= 11 ? 'Siang' : 'Pagi';
    const key = `${hari}-${sesi}`;
    const list = scheduleTeams[key] ?? [];
    const empId =
      sr.employeeId === KETUA_UMKM_DUPLICATE_ID || sr.nim === KETUA_UMKM_NIM
        ? KETUA_UMKM_CANONICAL_ID
        : sr.employeeId;
    if (!list.some((x) => x.employeeId === empId)) {
      list.push({
        employeeId: empId,
        fullName: empId === KETUA_UMKM_CANONICAL_ID ? 'Gita Aprilianingrum' : sr.fullName,
        nim: empId === KETUA_UMKM_CANONICAL_ID ? KETUA_UMKM_NIM : sr.nim,
        programStudi: sr.programStudi,
        jabatan: empId === KETUA_UMKM_CANONICAL_ID ? 'Ketua UMKM / Admin Shift' : sr.jabatan,
      });
    }
    scheduleTeams[key] = list;
  }

  const scheduleTeamIdSetByGroup = new Map<string, Set<string>>();
  for (const [key, list] of Object.entries(scheduleTeams)) {
    scheduleTeamIdSetByGroup.set(key, new Set(list.map((m) => m.employeeId)));
  }

  if (!options?.readOnly) {
    await finalizeExpiredGraceShifts();
  }

  const rawShiftRows = await db
    .select({
      id: shifts.id,
      clockIn: shifts.clockIn,
      clockOut: shifts.clockOut,
      status: shifts.status,
      modalAwal: shifts.modalAwal,
      actualCash: shifts.actualCash,
      serahTerimaDiff: shifts.serahTerimaDiff,
      auditFlags: shifts.auditFlags,
      shortageStatus: shifts.shortageStatus,
      shortageGraceUntil: shifts.shortageGraceUntil,
      shortageAmount: shifts.shortageAmount,
      shortageOverrideReason: shifts.shortageOverrideReason,
      notes: shifts.notes,
      sessionType: shifts.sessionType,
      employeeId: shifts.employeeId,
      kasirName: employees.fullName,
      kasirNim: employees.nim,
      kasirProdi: employees.programStudi,
      kasirJabatan: employees.jabatan,
      kasirIsActive: employees.isActive,
      kasirIsTestAccount: employees.isTestAccount,
    })
    .from(shifts)
    .innerJoin(employees, eq(shifts.employeeId, employees.id))
    .where(and(gte(shifts.clockIn, range.start), lt(shifts.clockIn, range.endExclusive)))
    .orderBy(shifts.clockIn)
    .limit(MAX_SHIFTS_LIMIT);

  const shiftRows = rawShiftRows.filter((s) => {
    const wib = wibDateOf(s.clockIn);
    const dow = wibDayOfWeek(wib);
    return dow !== 0 && dow !== 6;
  });

  const fs = financial.summary;
  const labaOperasionalBersih = Math.max(0, fs.labaKotor - fs.biayaOperasional);
  const poolHakMahasiswa = fs.alokasiGajiKaryawan;

  if (shiftRows.length === 0) {
    return {
      range: {
        startDate: range.startDate,
        endDate: range.endDate,
        label: range.label,
        period: period ?? range.period ?? 'custom',
      },
      formula: {
        payrollMode: 'PER_SHIFT',
        attendancePct: Math.round(PAYROLL_ATTENDANCE_RATIO * 100),
        performancePct: Math.round(PAYROLL_PERFORMANCE_RATIO * 100),
        equalRoleWeight: true,
      },
      shifts: [],
      summaryPerShiftGroup: [],
      summaryPerEmployee: [],
      scheduleTeams,
      availableMonths,
      grandTotal: {
        omzet: fs.omzet,
        labaKotor: fs.labaKotor,
        biayaOperasional: fs.biayaOperasional,
        biayaAtkToko: fs.biayaAtkToko,
        labaOperasionalBersih,
        poolGaji: poolHakMahasiswa,
        tunjanganKetua: 0,
        poolShiftMahasiswa: poolHakMahasiswa,
        txCount: fs.txCount,
        totalUnitsSold: 0,
        totalShortageDeduction: 0,
        totalDistributed: 0,
        sisaPool: poolHakMahasiswa,
        labaBersihToko: fs.labaBersih,
      },
    };
  }

  for (const s of shiftRows) {
    if (s.employeeId === KETUA_UMKM_DUPLICATE_ID || s.kasirNim === KETUA_UMKM_NIM) {
      s.employeeId = KETUA_UMKM_CANONICAL_ID;
      s.kasirName = 'Gita Aprilianingrum';
      s.kasirNim = KETUA_UMKM_NIM;
      s.kasirProdi = 'Akuntansi';
      s.kasirJabatan = 'Ketua UMKM / Admin Shift';
      s.kasirIsActive = true;
    }
  }

  const shiftIds = shiftRows.map((s) => s.id);
  const shiftIdChunks = chunkArray(shiftIds);

  const finByShift = new Map<string, { omzet: number; labaKotor: number; txCount: number; unitsSold: number }>();
  const txCashiersByShift = new Map<
    string,
    Array<{
      employeeId: string;
      fullName: string;
      nim: string;
      programStudi: string;
      jabatan: string;
      isActive: boolean;
      isTestAccount: boolean;
      txCount: number;
    }>
  >();

  for (const idChunk of shiftIdChunks) {
    const [shiftFinancials, shiftTxCashiers] = await Promise.all([
      db
        .select({
          shiftId: transactions.shiftId,
          omzet: sql<string>`ROUND(COALESCE(SUM(${transactionItems.subtotalSell}), 0))`,
          labaKotor: sql<string>`ROUND(COALESCE(SUM(CASE WHEN ${transactionItems.costPriceSnapshot} > 0 THEN ${transactionItems.subtotalSell} - ${transactionItems.subtotalCost} ELSE 0 END), 0))`,
          txCount: sql<number>`COUNT(DISTINCT ${transactions.id})::int`,
          unitsSold: sql<number>`COALESCE(SUM(${transactionItems.qty}), 0)::int`,
        })
        .from(transactionItems)
        .innerJoin(transactions, eq(transactionItems.transactionId, transactions.id))
        .where(
          and(
            eq(transactions.status, 'COMPLETED'),
            eq(transactions.isTest, false),
            inArray(transactions.shiftId, idChunk),
          ),
        )
        .groupBy(transactions.shiftId),
      db
        .select({
          shiftId: transactions.shiftId,
          employeeId: employees.id,
          fullName: employees.fullName,
          nim: employees.nim,
          programStudi: employees.programStudi,
          jabatan: employees.jabatan,
          isActive: employees.isActive,
          isTestAccount: employees.isTestAccount,
          txCount: sql<number>`COUNT(*)::int`,
        })
        .from(transactions)
        .innerJoin(employees, eq(transactions.employeeId, employees.id))
        .where(
          and(
            eq(transactions.status, 'COMPLETED'),
            eq(transactions.isTest, false),
            inArray(transactions.shiftId, idChunk),
          ),
        )
        .groupBy(
          transactions.shiftId,
          employees.id,
          employees.fullName,
          employees.nim,
          employees.programStudi,
          employees.jabatan,
          employees.isActive,
          employees.isTestAccount,
        ),
    ]);

    for (const f of shiftFinancials) {
      if (!f.shiftId) continue;
      const prev = finByShift.get(f.shiftId) ?? { omzet: 0, labaKotor: 0, txCount: 0, unitsSold: 0 };
      finByShift.set(f.shiftId, {
        omzet: prev.omzet + parseFloat(f.omzet || '0'),
        labaKotor: prev.labaKotor + parseFloat(f.labaKotor || '0'),
        txCount: prev.txCount + f.txCount,
        unitsSold: prev.unitsSold + Number(f.unitsSold ?? 0),
      });
    }

    for (const c of shiftTxCashiers) {
      if (!c.shiftId) continue;
      const list = txCashiersByShift.get(c.shiftId) ?? [];
      const empId =
        c.employeeId === KETUA_UMKM_DUPLICATE_ID || c.nim === KETUA_UMKM_NIM
          ? KETUA_UMKM_CANONICAL_ID
          : c.employeeId;
      list.push({
        employeeId: empId,
        fullName: empId === KETUA_UMKM_CANONICAL_ID ? 'Gita Aprilianingrum' : c.fullName,
        nim: empId === KETUA_UMKM_CANONICAL_ID ? KETUA_UMKM_NIM : c.nim,
        programStudi: c.programStudi,
        jabatan: c.jabatan,
        isActive: empId === KETUA_UMKM_CANONICAL_ID ? true : c.isActive,
        isTestAccount: c.isTestAccount,
        txCount: c.txCount,
      });
      txCashiersByShift.set(c.shiftId, list);
    }
  }

  const cashOutMap = new Map<string, number>();
  const cashInMap = new Map<string, number>();
  const cashSalesMap = new Map<string, number>();
  const cashMovementsByShift = new Map<string, ShiftCashMovementDetail[]>();

  for (const idChunk of shiftIdChunks) {
    const cashMovementRows = await db
      .select({
        id: shiftCashMovements.id,
        shiftId: shiftCashMovements.shiftId,
        movementType: shiftCashMovements.movementType,
        category: shiftCashMovements.category,
        amount: shiftCashMovements.amount,
        notes: shiftCashMovements.notes,
        isGraceCorrection: shiftCashMovements.isGraceCorrection,
        createdAt: shiftCashMovements.createdAt,
        employeeName: employees.fullName,
      })
      .from(shiftCashMovements)
      .leftJoin(employees, eq(shiftCashMovements.employeeId, employees.id))
      .where(inArray(shiftCashMovements.shiftId, idChunk))
      .orderBy(desc(shiftCashMovements.createdAt));

    for (const m of cashMovementRows) {
      const val = parseFloat(m.amount || '0');
      if (m.movementType === 'CASH_OUT') cashOutMap.set(m.shiftId, (cashOutMap.get(m.shiftId) ?? 0) + val);
      else if (m.movementType === 'CASH_IN') cashInMap.set(m.shiftId, (cashInMap.get(m.shiftId) ?? 0) + val);

      const list = cashMovementsByShift.get(m.shiftId) ?? [];
      list.push({
        id: m.id,
        movementType: m.movementType,
        category: m.category,
        amount: Math.round(val),
        notes: m.notes,
        isGraceCorrection: Boolean(m.isGraceCorrection),
        employeeName: m.employeeName ?? null,
        createdAt: m.createdAt.toISOString(),
      });
      cashMovementsByShift.set(m.shiftId, list);
    }

    const splitCash = await db
      .select({
        shiftId: transactions.shiftId,
        total: sql<string>`COALESCE(SUM(${transactionPayments.amount}), 0)`,
      })
      .from(transactionPayments)
      .innerJoin(transactions, eq(transactionPayments.transactionId, transactions.id))
      .where(
        and(
          inArray(transactions.shiftId, idChunk),
          eq(transactions.status, 'COMPLETED'),
          eq(transactionPayments.paymentMethod, 'CASH'),
          eq(transactions.isTest, false),
        ),
      )
      .groupBy(transactions.shiftId);

    for (const s of splitCash) {
      if (s.shiftId) {
        cashSalesMap.set(s.shiftId, (cashSalesMap.get(s.shiftId) ?? 0) + parseFloat(s.total || '0'));
      }
    }

    const directCash = await db
      .select({
        shiftId: transactions.shiftId,
        total: sql<string>`COALESCE(SUM(${transactions.grossAmount}), 0)`,
      })
      .from(transactions)
      .where(
        and(
          inArray(transactions.shiftId, idChunk),
          eq(transactions.status, 'COMPLETED'),
          eq(transactions.paymentMethod, 'CASH'),
          eq(transactions.isTest, false),
          sql`NOT EXISTS (SELECT 1 FROM transaction_payments tp WHERE tp.transaction_id = transactions.id)`,
        ),
      )
      .groupBy(transactions.shiftId);

    for (const d of directCash) {
      if (d.shiftId) {
        cashSalesMap.set(d.shiftId, (cashSalesMap.get(d.shiftId) ?? 0) + parseFloat(d.total || '0'));
      }
    }
  }

  const sesiByShift = await resolveShiftSessionsBatch(shiftRows);

  const canonicalShiftIdOf = new Map<string, string>();
  const consolidatedShifts: typeof shiftRows = [];
  const sessionGroupMap = new Map<string, typeof shiftRows>();

  for (const s of shiftRows) {
    const sesi = sesiByShift.get(s.id) ?? 'Pagi';
    const sKey = `${wibDateOf(s.clockIn)}__${sesi}`;
    const arr = sessionGroupMap.get(sKey) ?? [];
    arr.push(s);
    sessionGroupMap.set(sKey, arr);
  }

  for (const [, group] of sessionGroupMap) {
    const primary = [...group].sort((a, b) => {
      const txDiff = (finByShift.get(b.id)?.txCount ?? 0) - (finByShift.get(a.id)?.txCount ?? 0);
      if (txDiff !== 0) return txDiff;
      return a.clockIn.getTime() - b.clockIn.getTime();
    })[0]!;

    let aggOmzet = 0;
    let aggLaba = 0;
    let aggTx = 0;
    let aggUnitsSold = 0;
    let aggCashSales = 0;
    let aggCashOut = 0;
    let aggCashIn = 0;
    let earliestIn = group[0]!.clockIn;
    let earliestModalAwal = group[0]!.modalAwal;
    let latestOut: Date | null = group[0]!.clockOut;
    let latestActualCash = group[0]!.actualCash;
    let combinedFlags = primary.auditFlags;
    let combinedNotes = primary.notes;
    let combinedShortageStatus = primary.shortageStatus;
    let combinedShortageGraceUntil = primary.shortageGraceUntil;
    let combinedShortageAmount = primary.shortageAmount;
    let combinedShortageOverrideReason = primary.shortageOverrideReason;
    const mergedCashMovements: ShiftCashMovementDetail[] = [];
    const mergedTxCashiersMap = new Map<
      string,
      {
        employeeId: string;
        fullName: string;
        nim: string;
        programStudi: string;
        jabatan: string;
        isActive: boolean;
        isTestAccount: boolean;
        txCount: number;
      }
    >();

    for (const item of group) {
      canonicalShiftIdOf.set(item.id, primary.id);
      const f = finByShift.get(item.id);
      if (f) {
        aggOmzet += f.omzet;
        aggLaba += f.labaKotor;
        aggTx += f.txCount;
        aggUnitsSold += f.unitsSold;
      }
      aggCashSales += cashSalesMap.get(item.id) ?? 0;
      aggCashOut += cashOutMap.get(item.id) ?? 0;
      aggCashIn += cashInMap.get(item.id) ?? 0;
      mergedCashMovements.push(...(cashMovementsByShift.get(item.id) ?? []));
      for (const c of txCashiersByShift.get(item.id) ?? []) {
        const prev = mergedTxCashiersMap.get(c.employeeId);
        if (prev) prev.txCount += c.txCount;
        else mergedTxCashiersMap.set(c.employeeId, { ...c });
      }
      if (item.clockIn.getTime() < earliestIn.getTime()) {
        earliestIn = item.clockIn;
        earliestModalAwal = item.modalAwal;
      }
      if (item.clockOut && (!latestOut || item.clockOut.getTime() > latestOut.getTime())) {
        latestOut = item.clockOut;
      }
      if (item.actualCash !== null) latestActualCash = item.actualCash;
      if (item.auditFlags && item.auditFlags !== 'NORMAL') combinedFlags = item.auditFlags;
      if (item.notes && !combinedNotes) combinedNotes = item.notes;
      if (item.shortageStatus && item.shortageStatus !== 'NONE') {
        combinedShortageStatus = item.shortageStatus;
        combinedShortageGraceUntil = item.shortageGraceUntil;
        combinedShortageAmount = item.shortageAmount;
        combinedShortageOverrideReason = item.shortageOverrideReason;
      }
    }

    finByShift.set(primary.id, { omzet: aggOmzet, labaKotor: aggLaba, txCount: aggTx, unitsSold: aggUnitsSold });
    cashSalesMap.set(primary.id, aggCashSales);
    cashOutMap.set(primary.id, aggCashOut);
    cashInMap.set(primary.id, aggCashIn);
    cashMovementsByShift.set(
      primary.id,
      mergedCashMovements.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
    );
    txCashiersByShift.set(primary.id, [...mergedTxCashiersMap.values()]);

    consolidatedShifts.push({
      ...primary,
      clockIn: earliestIn,
      clockOut: latestOut,
      modalAwal: earliestModalAwal ?? primary.modalAwal,
      actualCash: latestActualCash,
      auditFlags: combinedFlags,
      shortageStatus: combinedShortageStatus,
      shortageGraceUntil: combinedShortageGraceUntil,
      shortageAmount: combinedShortageAmount,
      shortageOverrideReason: combinedShortageOverrideReason,
      notes: combinedNotes,
    });
  }
  consolidatedShifts.sort((a, b) => a.clockIn.getTime() - b.clockIn.getTime());
  const effectiveShifts = consolidatedShifts;

  const attRows = await db.query.attendances.findMany({
    where: and(
      gte(attendances.attendanceDate, range.startDate),
      lte(attendances.attendanceDate, range.endDate),
      inArray(attendances.status, ['HADIR', 'TELAT', 'PENGGANTI']),
    ),
    orderBy: [asc(attendances.attendanceDate), asc(attendances.createdAt)],
    limit: MAX_ATTENDANCES_LIMIT,
    with: {
      employee: {
        columns: { id: true, fullName: true, nim: true, programStudi: true, jabatan: true, isActive: true, isTestAccount: true },
      },
      schedule: {
        columns: { slotStart: true, slotEnd: true, dayOfWeek: true },
      },
    },
  });

  for (const att of attRows) {
    if (att.employeeId === KETUA_UMKM_DUPLICATE_ID || att.employee.nim === KETUA_UMKM_NIM) {
      att.employeeId = KETUA_UMKM_CANONICAL_ID;
      att.employee.id = KETUA_UMKM_CANONICAL_ID;
      att.employee.fullName = 'Gita Aprilianingrum';
      att.employee.nim = KETUA_UMKM_NIM;
      att.employee.programStudi = 'Akuntansi';
      att.employee.jabatan = 'Ketua UMKM / Admin Shift';
      att.employee.isActive = true;
    }
  }

  const attByShift = new Map<string, typeof attRows>();
  const attOrphan: typeof attRows = [];

  for (const att of attRows) {
    if (att.shiftId) {
      const canonId = canonicalShiftIdOf.get(att.shiftId) ?? att.shiftId;
      const list = attByShift.get(canonId) ?? [];
      list.push(att);
      attByShift.set(canonId, list);
    } else {
      attOrphan.push(att);
    }
  }

  const sesiOfSlot = (slotStart?: string | null): 'Pagi' | 'Siang' | null => {
    if (!slotStart) return null;
    const h = parseInt(slotStart.split(':')[0] ?? '', 10);
    if (Number.isNaN(h)) return null;
    return h >= 11 ? 'Siang' : 'Pagi';
  };

  const wibHourOf = (d: Date): number =>
    parseInt(
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Jakarta',
        hour: 'numeric',
        hour12: false,
      }).format(d),
      10,
    );

  for (const att of attOrphan) {
    const attDate = att.attendanceDate;
    const candidates = effectiveShifts.filter((s) => wibDateOf(s.clockIn) === attDate);
    if (candidates.length === 0) continue;

    const attSesi = sesiOfSlot(att.schedule?.slotStart);
    const sameSessionCandidates = attSesi
      ? candidates.filter((s) => sesiByShift.get(s.id) === attSesi)
      : candidates;

    let matched: (typeof candidates)[0] | undefined;

    if (sameSessionCandidates.length > 0) {
      matched = sameSessionCandidates.find((s) => s.employeeId === att.employeeId);
      if (!matched && att.clockInActual) {
        const attMs = new Date(att.clockInActual).getTime();
        matched = sameSessionCandidates.find((s) => {
          const sIn = s.clockIn.getTime();
          const sOut = s.clockOut ? s.clockOut.getTime() : sIn + 4 * 3600 * 1000;
          return attMs >= sIn - 45 * 60 * 1000 && attMs <= sOut + 30 * 60 * 1000;
        });
      }
      if (!matched) {
        matched = sameSessionCandidates[0];
      }
    } else if (!attSesi) {
      matched = candidates.find((s) => s.employeeId === att.employeeId);
      if (!matched && att.clockInActual) {
        const attMs = new Date(att.clockInActual).getTime();
        matched = candidates.find((s) => {
          const sIn = s.clockIn.getTime();
          const sOut = s.clockOut ? s.clockOut.getTime() : sIn + 4 * 3600 * 1000;
          return attMs >= sIn - 30 * 60 * 1000 && attMs <= sOut + 30 * 60 * 1000;
        });
      }
      if (!matched && candidates.length === 1) {
        matched = candidates[0];
      }
    } else if (candidates.length === 1) {
      const onlyShift = candidates[0]!;
      const closedAfternoon = !onlyShift.clockOut || wibHourOf(onlyShift.clockOut) >= 13;
      if (attSesi === 'Siang' && closedAfternoon) {
        matched = onlyShift;
      }
    }

    if (matched) {
      const list = attByShift.get(matched.id) ?? [];
      list.push(att);
      attByShift.set(matched.id, list);
    }
  }

  const attendedSessionsByEmpDate = new Map<string, Set<'Pagi' | 'Siang'>>();
  for (const s of effectiveShifts) {
    const sesi = sesiByShift.get(s.id) ?? 'Pagi';
    const dt = wibDateOf(s.clockIn);
    for (const att of attByShift.get(s.id) ?? []) {
      const key = `${att.employee.id}__${dt}`;
      const set = attendedSessionsByEmpDate.get(key) ?? new Set<'Pagi' | 'Siang'>();
      set.add(sesi);
      attendedSessionsByEmpDate.set(key, set);
    }
  }

  for (const s of effectiveShifts) {
    const sesi = sesiByShift.get(s.id) ?? 'Pagi';
    const oppositeSesi: 'Pagi' | 'Siang' = sesi === 'Pagi' ? 'Siang' : 'Pagi';
    const dt = wibDateOf(s.clockIn);
    const rawList = attByShift.get(s.id) ?? [];
    const deduped: typeof attRows = [];
    const seenEmp = new Set<string>();
    for (const att of rawList) {
      if (!isExcludedPayrollAccount(att.employee.fullName, att.employee.nim, att.employee.isTestAccount) && !seenEmp.has(att.employee.id)) {
        seenEmp.add(att.employee.id);
        deduped.push(att);
      }
    }

    const actualTxCashiers = txCashiersByShift.get(s.id) ?? [];
    const ownerTxCount = actualTxCashiers.find((c) => c.employeeId === s.employeeId)?.txCount ?? 0;
    const ownerAttendedOpposite = attendedSessionsByEmpDate.get(`${s.employeeId}__${dt}`)?.has(oppositeSesi) ?? false;

    for (const tc of actualTxCashiers) {
      if (isExcludedPayrollAccount(tc.fullName, tc.nim, tc.isTestAccount) || seenEmp.has(tc.employeeId)) continue;
      const tcAttendedOpposite = attendedSessionsByEmpDate.get(`${tc.employeeId}__${dt}`)?.has(oppositeSesi) ?? false;
      if (tcAttendedOpposite && seenEmp.size > 0) continue;
      seenEmp.add(tc.employeeId);
      deduped.push({
        id: `shift-tx-kasir-${s.id}-${tc.employeeId}`,
        employeeId: tc.employeeId,
        scheduleId: '',
        shiftId: s.id,
        attendanceDate: dt,
        clockInActual: s.clockIn,
        clockOutActual: s.clockOut,
        status: 'HADIR',
        lateMinutes: 0,
        roleTask: 'Kasir',
        verificationSource: 'LOGIN_AUTO',
        isSubstitute: false,
        notes: 'Peran: Kasir | Tercatat dari transaksi POS',
        recordedByAdminId: null,
        fromSwapRequestId: null,
        createdAt: s.clockIn,
        updatedAt: s.clockIn,
        employee: {
          id: tc.employeeId,
          fullName: tc.fullName,
          nim: tc.nim,
          programStudi: tc.programStudi,
          jabatan: tc.jabatan || 'Kasir',
          isActive: tc.isActive,
          isTestAccount: tc.isTestAccount,
        },
        schedule: {
          slotStart: sesi === 'Siang' ? '11:30' : '07:30',
          slotEnd: sesi === 'Siang' ? '15:00' : '11:30',
          dayOfWeek: 'SENIN',
        },
      });
    }

    const hasOtherActualCashier = actualTxCashiers.some((c) => c.employeeId !== s.employeeId);
    const shouldIncludeOwner =
      !isExcludedPayrollAccount(s.kasirName, s.kasirNim, s.kasirIsTestAccount) &&
      !seenEmp.has(s.employeeId) &&
      !ownerAttendedOpposite &&
      (ownerTxCount > 0 || !hasOtherActualCashier);

    if (shouldIncludeOwner) {
      deduped.push({
        id: `shift-kasir-${s.id}`,
        employeeId: s.employeeId,
        scheduleId: '',
        shiftId: s.id,
        attendanceDate: dt,
        clockInActual: s.clockIn,
        clockOutActual: s.clockOut,
        status: 'HADIR',
        lateMinutes: 0,
        roleTask: 'Kasir',
        verificationSource: 'LOGIN_AUTO',
        isSubstitute: false,
        notes: 'Peran: Kasir | Kasir Shift',
        recordedByAdminId: null,
        fromSwapRequestId: null,
        createdAt: s.clockIn,
        updatedAt: s.clockIn,
        employee: {
          id: s.employeeId,
          fullName: s.kasirName,
          nim: s.kasirNim,
          programStudi: s.kasirProdi,
          jabatan: s.kasirJabatan || 'Kasir',
          isActive: s.kasirIsActive,
          isTestAccount: s.kasirIsTestAccount,
        },
        schedule: {
          slotStart: sesi === 'Siang' ? '11:30' : '07:30',
          slotEnd: sesi === 'Siang' ? '15:00' : '11:30',
          dayOfWeek: 'SENIN',
        },
      });
    }
    attByShift.set(s.id, deduped);
  }

  const poolShiftMahasiswa = poolHakMahasiswa;
  const ATTENDANCE_RATIO = PAYROLL_ATTENDANCE_RATIO;
  const PERFORMANCE_RATIO = PAYROLL_PERFORMANCE_RATIO;

  const consignmentRows = await db
    .select({
      entryDate: consignmentEntries.entryDate,
      settledCount: sql<number>`COUNT(*) FILTER (WHERE ${consignmentEntries.status} = 'SETTLED')::int`,
      openCount: sql<number>`COUNT(*) FILTER (WHERE ${consignmentEntries.status} IN ('OPEN', 'CARRYOVER'))::int`,
      totalPayout: sql<string>`COALESCE(SUM(${consignmentEntries.totalPayout}) FILTER (WHERE ${consignmentEntries.status} = 'SETTLED'), 0)`,
      totalDiscrepancyQty: sql<number>`COALESCE(SUM(ABS(${consignmentEntries.qtyDiscrepancy})) FILTER (WHERE ${consignmentEntries.status} = 'SETTLED'), 0)::int`,
    })
    .from(consignmentEntries)
    .where(
      and(
        gte(consignmentEntries.entryDate, range.startDate),
        lte(consignmentEntries.entryDate, range.endDate),
      ),
    )
    .groupBy(consignmentEntries.entryDate);

  const consignmentByDate = new Map(
    consignmentRows.map((c) => [
      c.entryDate,
      {
        settledCount: Number(c.settledCount ?? 0),
        openCount: Number(c.openCount ?? 0),
        totalPayout: Math.round(parseFloat(c.totalPayout || '0')),
        totalDiscrepancyQty: Number(c.totalDiscrepancyQty ?? 0),
      },
    ]),
  );

  const shiftAttPoints: number[] = effectiveShifts.map((s) => {
    const atts = attByShift.get(s.id) ?? [];
    if (atts.length === 0) return 0;
    let sum = 0;
    for (const att of atts) {
      const wInfo = computePersonnelWeight({
        role: extractRoleFromNotes(att.notes, att.employee.jabatan),
        sesi: sesiByShift.get(s.id) ?? 'Pagi',
        attendanceDate: wibDateOf(s.clockIn),
        lateMinutes: att.lateMinutes,
      });
      sum += wInfo.totalWeight;
    }
    return sum;
  });
  const totalAttPoints = shiftAttPoints.reduce((a, b) => a + b, 0);

  const shiftLabaKotor: number[] = effectiveShifts.map((s) => {
    const atts = attByShift.get(s.id) ?? [];
    if (atts.length === 0) return 0;
    return Math.max(0, finByShift.get(s.id)?.labaKotor ?? 0);
  });
  const totalLabaKotorAllShifts = shiftLabaKotor.reduce((a, b) => a + b, 0);

  const shiftWeights = effectiveShifts.map((_, idx) => {
    const att = shiftAttPoints[idx] ?? 0;
    const lk = shiftLabaKotor[idx] ?? 0;
    if (att === 0) return 0;
    const attendancePart = ATTENDANCE_RATIO * att * (totalLabaKotorAllShifts > 0 ? totalLabaKotorAllShifts : 1);
    const performancePart = PERFORMANCE_RATIO * lk * (totalAttPoints > 0 ? totalAttPoints : 1);
    return attendancePart + performancePart;
  });

  const shiftShares = allocateProportional(poolShiftMahasiswa, shiftWeights);
  const poolByShift = new Map<string, number>();
  effectiveShifts.forEach((s, idx) => {
    poolByShift.set(s.id, shiftShares[idx] ?? 0);
  });

  const HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const HARI_SORT_ORDER: Record<string, number> = {
    Senin: 1,
    Selasa: 2,
    Rabu: 3,
    Kamis: 4,
    Jumat: 5,
  };

  const groupAggMap = new Map<
    string,
    {
      groupKey: string;
      hari: string;
      sesi: 'Pagi' | 'Siang';
      slotLabel: string;
      datesSet: Set<string>;
      txCount: number;
      unitsSold: number;
      omzet: number;
      labaKotor: number;
      poolGaji: number;
      shortageDeduction: number;
      gajiBersih: number;
      membersMap: Map<string, ShiftGroupMemberAttendance>;
    }
  >();

  const builtShifts: PerShiftRow[] = [];
  let totalShortageDeduction = 0;

  for (const s of effectiveShifts) {
    const attendeesRaw = attByShift.get(s.id) ?? [];
    const count = attendeesRaw.length;
    if (count === 0 && isExcludedPayrollAccount(s.kasirName, s.kasirNim, s.kasirIsTestAccount)) {
      continue;
    }

    const wibDate = wibDateOf(s.clockIn);
    const sesi = sesiByShift.get(s.id) ?? 'Pagi';
    const slotLabel = sesi === 'Siang' ? '11:30-15:00' : '07:30-11:30';

    const fin = finByShift.get(s.id) ?? { omzet: 0, labaKotor: 0, txCount: 0, unitsSold: 0 };
    const poolGaji = poolByShift.get(s.id) ?? 0;

    const rawModal = s.modalAwal !== null && s.modalAwal !== undefined ? parseFloat(s.modalAwal) : 100_000;
    const modalAwal = Number.isFinite(rawModal) && rawModal >= 0 ? rawModal : 100_000;
    const actualCash = s.actualCash ? parseFloat(s.actualCash) : null;
    const cashSales = Math.round(cashSalesMap.get(s.id) ?? 0);
    const cashOut = Math.round(cashOutMap.get(s.id) ?? 0);
    const cashIn = Math.round(cashInMap.get(s.id) ?? 0);
    const expectedCash = Math.round(modalAwal + cashSales - cashOut + cashIn);
    const discrepancy = actualCash !== null ? Math.round(actualCash - expectedCash) : null;
    const rawShortage = discrepancy !== null && discrepancy < -2000 ? Math.abs(discrepancy) : 0;

    const sStatus = s.shortageStatus || 'NONE';
    const lockedShortage =
      sStatus === 'AUTO_LOCKED'
        ? Math.max(rawShortage, Math.round(parseFloat(s.shortageAmount || '0')))
        : 0;
    const shortageDeduction = sStatus === 'AUTO_LOCKED' ? Math.min(poolGaji, lockedShortage) : 0;
    totalShortageDeduction += shortageDeduction;
    const gajiBersih = Math.max(0, poolGaji - shortageDeduction);

    const dayOfWeek = wibDayOfWeek(wibDate);
    const hariStr = HARI[dayOfWeek] ?? wibDate;

    const evaluated = attendeesRaw.map((att) => {
      let roleTask = extractRoleFromNotes(att.notes, att.employee.jabatan);
      if (att.employee.id === KETUA_UMKM_CANONICAL_ID || att.employee.nim === KETUA_UMKM_NIM) {
        roleTask = 'Ketua UMKM / Admin Shift';
      } else if (att.employee.id === s.employeeId && !att.notes?.startsWith('Peran: ')) {
        const rLower = roleTask.toLowerCase();
        if (!rLower.includes('admin') && !rLower.includes('kasir')) {
          roleTask = 'Kasir';
        }
      }
      const wInfo = computePersonnelWeight({
        role: roleTask,
        sesi,
        attendanceDate: wibDate,
        lateMinutes: att.lateMinutes,
      });
      return { att, roleTask, wInfo };
    });

    const groupKey = `${hariStr}-${sesi}`;
    let gAgg = groupAggMap.get(groupKey);
    if (!gAgg) {
      gAgg = {
        groupKey,
        hari: hariStr,
        sesi,
        slotLabel,
        datesSet: new Set<string>(),
        txCount: 0,
        unitsSold: 0,
        omzet: 0,
        labaKotor: 0,
        poolGaji: 0,
        shortageDeduction: 0,
        gajiBersih: 0,
        membersMap: new Map<string, ShiftGroupMemberAttendance>(),
      };
      groupAggMap.set(groupKey, gAgg);
    }

    gAgg.datesSet.add(wibDate);
    gAgg.txCount += fin.txCount;
    gAgg.unitsSold += fin.unitsSold;
    gAgg.omzet += fin.omzet;
    gAgg.labaKotor += fin.labaKotor;
    gAgg.poolGaji += poolGaji;
    gAgg.shortageDeduction += shortageDeduction;
    gAgg.gajiBersih += gajiBersih;

    const rosterIds = scheduleTeamIdSetByGroup.get(groupKey);
    const personnel: PerShiftAttendeeRow[] = evaluated.map(({ att, roleTask, wInfo }) => {
      const empId = att.employee.id;
      const isActive = att.employee.isActive !== false;
      const isSubstitute =
        Boolean(att.isSubstitute) ||
        att.status === 'PENGGANTI' ||
        (isActive && Boolean(rosterIds && rosterIds.size > 0 && !rosterIds.has(empId)));
      const displayJabatan =
        empId === KETUA_UMKM_CANONICAL_ID || att.employee.nim === KETUA_UMKM_NIM
          ? 'Ketua UMKM / Admin Shift'
          : att.employee.jabatan;

      if (!isExcludedPayrollAccount(att.employee.fullName, att.employee.nim, att.employee.isTestAccount)) {
        const existingMember = gAgg.membersMap.get(empId) ?? {
          employeeId: empId,
          fullName: att.employee.fullName,
          nim: att.employee.nim,
          jabatan: displayJabatan,
          isActive,
          isSubstitute,
          totalHadir: 0,
          totalLateMinutes: 0,
        };
        existingMember.isActive = existingMember.isActive && isActive;
        existingMember.isSubstitute = existingMember.isSubstitute || isSubstitute;
        existingMember.totalHadir += 1;
        existingMember.totalLateMinutes += wInfo.effectiveLateMinutes;
        gAgg.membersMap.set(empId, existingMember);
      }

      return {
        employeeId: empId,
        fullName: att.employee.fullName,
        nim: att.employee.nim,
        programStudi: att.employee.programStudi,
        jabatan: roleTask,
        isActive,
        isSubstitute,
        status: wInfo.effectiveLateMinutes > 0 ? 'TELAT' : 'HADIR',
        lateMinutes: wInfo.effectiveLateMinutes,
        penaltyPercent: wInfo.penaltyPercent,
        roleWeight: wInfo.roleWeight,
        sessionWeight: wInfo.sessionWeight,
        totalWeight: wInfo.totalWeight,
        nominalBagiHasil: 0,
      };
    });

    builtShifts.push({
      shiftId: s.id,
      tanggal: wibDate,
      hari: hariStr,
      sesi,
      slotLabel,
      clockIn: s.clockIn.toISOString(),
      clockOut: s.clockOut?.toISOString() ?? null,
      kasirName: s.kasirName,
      kasirNim: s.kasirNim,
      txCount: fin.txCount,
      unitsSold: fin.unitsSold,
      omzet: fin.omzet,
      labaKotor: fin.labaKotor,
      poolGaji,
      modalAwal,
      cashSales,
      cashOut,
      cashIn,
      actualCash,
      expectedCash,
      discrepancy,
      shortageStatus: sStatus,
      shortageGraceUntil: s.shortageGraceUntil ? s.shortageGraceUntil.toISOString() : null,
      shortageOverrideReason: s.shortageOverrideReason ?? null,
      shortageDeduction,
      gajiBersih,
      auditFlags: s.auditFlags ?? null,
      notes: s.notes ?? null,
      cashMovements: cashMovementsByShift.get(s.id) ?? [],
      consignmentSummary: consignmentByDate.get(wibDate) ?? null,
      personnelCount: count,
      nominalPerOrang: 0,
      personnel,
    });
  }

  const summaryPerShiftGroup: ShiftGroupSummary[] = Array.from(groupAggMap.values())
    .map((g) => {
      const tanggalList = Array.from(g.datesSet).sort();
      const totalShiftCount = tanggalList.length;
      return {
        groupKey: g.groupKey,
        hari: g.hari,
        sesi: g.sesi,
        slotLabel: g.slotLabel,
        totalShiftCount,
        txCount: g.txCount,
        unitsSold: g.unitsSold,
        omzet: g.omzet,
        labaKotor: g.labaKotor,
        poolGaji: g.poolGaji,
        shortageDeduction: g.shortageDeduction,
        gajiBersih: g.gajiBersih,
        rataRataPerShift: totalShiftCount > 0 ? Math.round(g.gajiBersih / totalShiftCount) : 0,
        tanggalList,
        anggotaTim: Array.from(g.membersMap.values()).sort(
          (a, b) => b.totalHadir - a.totalHadir || a.fullName.localeCompare(b.fullName),
        ),
      };
    })
    .sort((a, b) => {
      const hDiff = (HARI_SORT_ORDER[a.hari] ?? 99) - (HARI_SORT_ORDER[b.hari] ?? 99);
      if (hDiff !== 0) return hDiff;
      return a.sesi === 'Pagi' ? -1 : 1;
    });

  const totalDistributed = builtShifts.reduce((acc, s) => acc + s.gajiBersih, 0);
  const sisaPool = Math.max(0, poolShiftMahasiswa - totalShortageDeduction - totalDistributed);
  const labaBersihToko = fs.labaBersih + totalShortageDeduction;

  return {
    range: {
      startDate: range.startDate,
      endDate: range.endDate,
      label: range.label,
      period: period ?? range.period ?? 'custom',
    },
    formula: {
      payrollMode: 'PER_SHIFT',
      attendancePct: Math.round(PAYROLL_ATTENDANCE_RATIO * 100),
      performancePct: Math.round(PAYROLL_PERFORMANCE_RATIO * 100),
      equalRoleWeight: true,
    },
    grandTotal: {
      omzet: fs.omzet,
      labaKotor: fs.labaKotor,
      biayaOperasional: fs.biayaOperasional,
      biayaAtkToko: fs.biayaAtkToko,
      labaOperasionalBersih,
      poolGaji: poolHakMahasiswa,
      tunjanganKetua: 0,
      poolShiftMahasiswa,
      txCount: fs.txCount,
      totalUnitsSold: builtShifts.reduce((acc, sh) => acc + sh.unitsSold, 0),
      totalShortageDeduction,
      totalDistributed,
      sisaPool,
      labaBersihToko,
    },
    shifts: builtShifts,
    summaryPerShiftGroup,
    summaryPerEmployee: [],
    scheduleTeams,
    availableMonths,
  };
}
