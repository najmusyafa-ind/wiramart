// =============================================================
// /api/kasir/shift/kas-gerak — Pencatatan Kas Laci (Uang Keluar & Masuk)
// Auth: Employee JWT required
// Mendukung pencatatan pada:
//   1. Shift ACTIVE berjalan
//   2. Shift CLOSED yang masih dalam Jeda 5 Menit (PENDING_GRACE) -> ditandai isGraceCorrection = true
// =============================================================

import { z } from 'zod';
import { eq, and, desc, isNull, gt, gte, inArray } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { db } from '@/lib/db/client';
import {
  employees,
  shifts,
  shiftCashMovements,
  dailyClosings,
  auditLogs,
  attendances,
  transactions,
} from '@/lib/db/schema';
import { getKasirSession } from '@/lib/utils/auth';
import { apiOk, apiError, getTodayWib } from '@/lib/utils/helpers';
import { resolveActiveDrawerShift, getWibDateStr } from '@/lib/services/activeShiftService';
import {
  findActiveGraceShift,
  recalculateGraceShiftShortage,
  writeGraceAuditLog,
} from '@/lib/services/shiftShortageService';
import {
  findRecentDuplicateKasGerak,
  KAS_GERAK_DUPLICATE_WINDOW_MS,
  type DuplicateKasGerakMatch,
} from '@/lib/services/shiftGuardService';
import {
  PRODUCTION_TEST_BLOCK_CODE,
  PRODUCTION_TEST_BLOCK_MESSAGE,
  shouldBlockTestMutationInProduction,
} from '@/lib/utils/testAccountGuard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

const kasGerakSchema = z.object({
  movementType: z.enum(['CASH_OUT', 'CASH_IN'], {
    message: 'Tipe arus kas harus CASH_OUT atau CASH_IN',
  }),
  category: z.string().min(2, 'Kategori wajib diisi').max(50),
  amount: z
    .number()
    .finite('Nominal tidak valid')
    .int('Nominal harus bilangan bulat Rupiah')
    .min(100, 'Nominal minimal Rp 100')
    .max(5_000_000, 'Nominal maksimal Rp 5.000.000'),
  notes: z
    .string()
    .min(3, 'Catatan minimal 3 karakter')
    .max(500, 'Catatan maksimal 500 karakter'),
  allowDuplicate: z.boolean().optional().default(false),
});

type KasGerakContextResult =
  | {
      ok: true;
      employee: { id: string; fullName: string; nim: string; isTestAccount: boolean };
      shiftId: string;
      shiftOwnerId: string;
      isPeerShared: boolean;
      isGraceMode: boolean;
      graceUntil: string | null;
    }
  | {
      ok: false;
      response: Response;
    };

async function resolveKasGerakContext(req: NextRequest): Promise<KasGerakContextResult> {
  const payload = await getKasirSession();
  if (!payload || payload.role !== 'employee') {
    return { ok: false, response: apiError('Unauthorized', 'UNAUTHORIZED', 401) };
  }

  const employee = await db.query.employees.findFirst({
    where: and(
      eq(employees.id, payload.sub as string),
      eq(employees.isActive, true),
      isNull(employees.deletedAt),
    ),
    columns: { id: true, fullName: true, nim: true, isTestAccount: true },
  });

  if (!employee) {
    return {
      ok: false,
      response: apiError('Akun kasir tidak aktif atau tidak ditemukan', 'FORBIDDEN', 403),
    };
  }

  const resolution = await resolveActiveDrawerShift({
    employeeId: employee.id,
    employeeName: employee.fullName,
    employeeNim: employee.nim,
    isTestAccount: employee.isTestAccount,
    host: req.headers.get('host'),
  });

  if (resolution.activeShift) {
    return {
      ok: true,
      employee,
      shiftId: resolution.activeShift.id,
      shiftOwnerId: resolution.activeShift.employeeId,
      isPeerShared: resolution.activeShift.isPeerShared,
      isGraceMode: false,
      graceUntil: null,
    };
  }

  // Cek apakah ada shift yang baru ditutup dan masih dalam Jeda 5 Menit (PENDING_GRACE)
  const graceShift = await findActiveGraceShift();
  if (graceShift) {
    if (resolution.isTestingMode && graceShift.employeeId !== employee.id) {
      return {
        ok: false,
        response: apiError(
          'Tidak dapat mengakses shift koreksi milik akun lain pada mode testing.',
          'FORBIDDEN',
          403,
        ),
      };
    }
    return {
      ok: true,
      employee,
      shiftId: graceShift.id,
      shiftOwnerId: graceShift.employeeId,
      isPeerShared: graceShift.employeeId !== employee.id,
      isGraceMode: true,
      graceUntil: graceShift.shortageGraceUntil.toISOString(),
    };
  }

  const msg =
    resolution.otherActiveShifts.length > 0
      ? 'Shift sebelumnya menunggu serah terima. Buka shift baru terlebih dahulu.'
      : 'Tidak ada shift aktif yang berjalan';
  return { ok: false, response: apiError(msg, 'NO_ACTIVE_SHIFT', 404) };
}

// GET: Ambil riwayat Kas Laci untuk shift aktif atau jeda 5 menit
export async function GET(req: NextRequest): Promise<Response> {
  const ctx = await resolveKasGerakContext(req);
  if (!ctx.ok) return ctx.response;

  const movements = await db
    .select({
      id: shiftCashMovements.id,
      movementType: shiftCashMovements.movementType,
      category: shiftCashMovements.category,
      amount: shiftCashMovements.amount,
      notes: shiftCashMovements.notes,
      isGraceCorrection: shiftCashMovements.isGraceCorrection,
      consignmentEntryId: shiftCashMovements.consignmentEntryId,
      createdAt: shiftCashMovements.createdAt,
      employeeId: shiftCashMovements.employeeId,
      employeeName: employees.fullName,
    })
    .from(shiftCashMovements)
    .leftJoin(employees, eq(shiftCashMovements.employeeId, employees.id))
    .where(eq(shiftCashMovements.shiftId, ctx.shiftId))
    .orderBy(desc(shiftCashMovements.createdAt));

  let totalCashOut = 0;
  let totalCashIn = 0;

  for (const m of movements) {
    const val = Number(m.amount);
    if (m.movementType === 'CASH_OUT') totalCashOut += val;
    else if (m.movementType === 'CASH_IN') totalCashIn += val;
  }

  return apiOk({
    shiftId: ctx.shiftId,
    isPeerShared: ctx.isPeerShared,
    isGraceMode: ctx.isGraceMode,
    graceUntil: ctx.graceUntil,
    movements,
    totalCashOut,
    totalCashIn,
    count: movements.length,
  });
}

// POST: Tambah Uang Keluar / Uang Masuk Kas Laci
export async function POST(req: NextRequest): Promise<Response> {
  const ctx = await resolveKasGerakContext(req);
  if (!ctx.ok) return ctx.response;

  if (
    shouldBlockTestMutationInProduction({
      host: req.headers.get('host'),
      fullName: ctx.employee.fullName,
      nim: ctx.employee.nim,
      isTestAccount: ctx.employee.isTestAccount,
    })
  ) {
    return apiError(PRODUCTION_TEST_BLOCK_MESSAGE, PRODUCTION_TEST_BLOCK_CODE, 403);
  }

  // IDOR Guard pada mode jeda koreksi 5 menit: hanya pemilik atau anggota shift terkait
  if (ctx.isGraceMode && ctx.employee.id !== ctx.shiftOwnerId) {
    const [attRow, txRow] = await Promise.all([
      db
        .select({ id: attendances.id })
        .from(attendances)
        .where(
          and(
            eq(attendances.shiftId, ctx.shiftId),
            eq(attendances.employeeId, ctx.employee.id),
          ),
        )
        .limit(1),
      db
        .select({ id: transactions.id })
        .from(transactions)
        .where(
          and(
            eq(transactions.shiftId, ctx.shiftId),
            eq(transactions.employeeId, ctx.employee.id),
          ),
        )
        .limit(1),
    ]);
    if (attRow.length === 0 && txRow.length === 0) {
      return apiError(
        'Hanya kasir pemilik atau anggota shift terkait yang dapat mencatat koreksi pada masa jeda 5 menit.',
        'FORBIDDEN',
        403,
      );
    }
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError('Format JSON tidak valid', 'INVALID_JSON', 400);
  }

  const parsed = kasGerakSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(
      parsed.error.issues[0]?.message ?? 'Data kas laci tidak valid',
      'VALIDATION_ERROR',
      422,
    );
  }

  const { movementType, category, amount, notes, allowDuplicate } = parsed.data;
  const now = new Date();
  const normalizedCategory = category.trim().toUpperCase();
  if (normalizedCategory === 'BIAYA_ATK' && movementType !== 'CASH_OUT') {
    return apiError('Kategori Biaya ATK hanya boleh dicatat sebagai Uang Keluar (CASH_OUT).', 'VALIDATION_ERROR', 422);
  }
  const cleanNotes = ctx.isGraceMode ? `[Koreksi Jeda 5m] ${notes.trim()}` : notes.trim();
  const duplicateWindowStart = new Date(now.getTime() - KAS_GERAK_DUPLICATE_WINDOW_MS);

  type KasGerakTxOutcome =
    | { kind: 'CLOSED' }
    | { kind: 'PERIOD_LOCKED'; closingDate: string; closingStatus: string }
    | { kind: 'DUPLICATE'; duplicate: DuplicateKasGerakMatch }
    | {
        kind: 'CREATED';
        row: {
          id: string;
          movementType: string;
          category: string;
          amount: string;
          notes: string;
          isGraceCorrection: boolean;
          createdAt: Date;
          employeeId: string;
        };
      };

  const txResult: KasGerakTxOutcome = await db.transaction(async (tx): Promise<KasGerakTxOutcome> => {
    const [lockedShift] = await tx
      .select({
        id: shifts.id,
        clockIn: shifts.clockIn,
        status: shifts.status,
        shortageStatus: shifts.shortageStatus,
        shortageGraceUntil: shifts.shortageGraceUntil,
      })
      .from(shifts)
      .where(
        ctx.isGraceMode
          ? and(
              eq(shifts.id, ctx.shiftId),
              eq(shifts.status, 'CLOSED'),
              eq(shifts.shortageStatus, 'PENDING_GRACE'),
              gt(shifts.shortageGraceUntil, now),
            )
          : and(eq(shifts.id, ctx.shiftId), eq(shifts.status, 'ACTIVE'), isNull(shifts.clockOut)),
      )
      .limit(1)
      .for('update');

    if (!lockedShift) return { kind: 'CLOSED' };

    if (normalizedCategory === 'BIAYA_ATK') {
      const todayWib = getTodayWib(now);
      const shiftDateWib = getWibDateStr(new Date(lockedShift.clockIn));
      const targetDates = Array.from(new Set([todayWib, shiftDateWib]));
      const [lockedClosing] = await tx
        .select({
          id: dailyClosings.id,
          closingDate: dailyClosings.closingDate,
          status: dailyClosings.status,
        })
        .from(dailyClosings)
        .where(
          and(
            inArray(dailyClosings.closingDate, targetDates),
            inArray(dailyClosings.status, ['LOCKED', 'AUDITED']),
          ),
        )
        .limit(1);

      if (lockedClosing) {
        return {
          kind: 'PERIOD_LOCKED',
          closingDate: lockedClosing.closingDate,
          closingStatus: lockedClosing.status,
        };
      }
    }

    if (!allowDuplicate) {
      const recentRows = await tx
        .select({
          id: shiftCashMovements.id,
          movementType: shiftCashMovements.movementType,
          category: shiftCashMovements.category,
          amount: shiftCashMovements.amount,
          notes: shiftCashMovements.notes,
          createdAt: shiftCashMovements.createdAt,
        })
        .from(shiftCashMovements)
        .where(
          and(
            eq(shiftCashMovements.shiftId, lockedShift.id),
            gte(shiftCashMovements.createdAt, duplicateWindowStart),
          ),
        )
        .orderBy(desc(shiftCashMovements.createdAt))
        .limit(20);

      const dup = findRecentDuplicateKasGerak(
        recentRows,
        {
          movementType,
          category: normalizedCategory,
          amount,
          notes: cleanNotes,
        },
        now.getTime(),
      );
      if (dup) {
        return { kind: 'DUPLICATE', duplicate: dup };
      }
    }

    const [created] = await tx
      .insert(shiftCashMovements)
      .values({
        shiftId: lockedShift.id,
        employeeId: ctx.employee.id,
        movementType,
        category: normalizedCategory,
        amount: amount.toString(),
        notes: cleanNotes,
        isGraceCorrection: ctx.isGraceMode,
        createdAt: now,
      })
      .returning({
        id: shiftCashMovements.id,
        movementType: shiftCashMovements.movementType,
        category: shiftCashMovements.category,
        amount: shiftCashMovements.amount,
        notes: shiftCashMovements.notes,
        isGraceCorrection: shiftCashMovements.isGraceCorrection,
        createdAt: shiftCashMovements.createdAt,
        employeeId: shiftCashMovements.employeeId,
      });

    if (normalizedCategory === 'BIAYA_ATK') {
      await tx.insert(auditLogs).values({
        tableName: 'shift_cash_movements',
        recordId: created.id,
        action: 'INSERT',
        actorType: 'EMPLOYEE',
        actorId: ctx.employee.id,
        newValues: JSON.stringify({
          tag: ctx.isGraceMode ? 'BIAYA_ATK_KASIR_KOREKSI_JEDA_5M' : 'BIAYA_ATK_KASIR',
          shiftId: lockedShift.id,
          movementType,
          category: normalizedCategory,
          amount,
          notes: cleanNotes,
          isGraceCorrection: ctx.isGraceMode,
        }),
      });
    }

    return { kind: 'CREATED', row: created };
  });

  if (txResult.kind === 'CLOSED') {
    return apiError(
      ctx.isGraceMode
        ? 'Waktu koreksi jeda 5 menit sudah habis.'
        : 'Shift aktif sudah ditutup sebelum kas laci dicatat.',
      'SHIFT_ALREADY_CLOSED',
      409,
    );
  }

  if (txResult.kind === 'PERIOD_LOCKED') {
    return apiError(
      `Tanggal ${txResult.closingDate} telah dikunci oleh Tutup Buku Harian (${txResult.closingStatus}). Biaya ATK tidak dapat dicatat.`,
      'PERIOD_LOCKED',
      409,
    );
  }

  if (txResult.kind === 'DUPLICATE') {
    const dup = txResult.duplicate;
    return apiError(
      `Catatan identik (Rp ${dup.amount.toLocaleString('id-ID')} - ${dup.notes}) baru tersimpan ${dup.secondsAgo} detik lalu. Cek Riwayat Shift dulu.`,
      'DUPLICATE_KAS_GERAK',
      409,
    );
  }

  const inserted = txResult.row;

  let graceUpdate = null;
  if (ctx.isGraceMode) {
    if (normalizedCategory !== 'BIAYA_ATK') {
      await writeGraceAuditLog({
        tableName: 'shift_cash_movements',
        recordId: inserted.id,
        actorType: 'EMPLOYEE',
        actorId: ctx.employee.id,
        newValues: {
          tag: 'KOREKSI_JEDA_5M',
          shiftId: ctx.shiftId,
          movementType,
          category: normalizedCategory,
          amount,
          notes: cleanNotes,
        },
      });
    }
    graceUpdate = await recalculateGraceShiftShortage(ctx.shiftId);
  }

  const label = movementType === 'CASH_OUT' ? 'Uang keluar' : 'Uang masuk';

  return apiOk(
    {
      message: `${label} Rp ${amount.toLocaleString('id-ID')} berhasil dicatat.`,
      movement: {
        ...inserted,
        employeeName: ctx.employee.fullName,
      },
      graceUpdate,
    },
    undefined,
    201,
  );
}
