// =============================================================
// Smartkasir Perwira — Self-Service Izin / Sakit Service
// Domain: Pengajuan izin mandiri di Kiosk Presensi (/kasir/login)
//         dengan verifikasi PIN wajib (atomic lockout 5x/15m + bcrypt) & audit log.
// =============================================================

import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { and, eq, gte, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { attendances, auditLogs, employees, shiftSchedules, shifts } from '@/lib/db/schema';
import {
  AppError,
  isStrictNameMatch,
  isStrictProdiMatch,
  normalizeIdentityNim,
} from '@/lib/utils/helpers';
import { selfIzinLimiter } from '@/lib/utils/rate-limit';
import { getWibDateStr, getWibMinutes } from '@/lib/services/activeShiftService';
import {
  PRODUCTION_TEST_BLOCK_CODE,
  PRODUCTION_TEST_BLOCK_MESSAGE,
  shouldBlockTestMutationInProduction,
} from '@/lib/utils/testAccountGuard';

export const SELF_IZIN_CATEGORIES = ['SAKIT', 'KULIAH', 'ACARA', 'LAINNYA'] as const;
export type SelfIzinCategory = (typeof SELF_IZIN_CATEGORIES)[number];

const CATEGORY_LABELS: Record<SelfIzinCategory, string> = {
  SAKIT: 'Sakit',
  KULIAH: 'Kuliah',
  ACARA: 'Acara',
  LAINNYA: 'Lainnya',
};

const HARI_WIB_ENUM: Record<number, 'MINGGU' | 'SENIN' | 'SELASA' | 'RABU' | 'KAMIS' | 'JUMAT' | 'SABTU'> = {
  0: 'MINGGU',
  1: 'SENIN',
  2: 'SELASA',
  3: 'RABU',
  4: 'KAMIS',
  5: 'JUMAT',
  6: 'SABTU',
};

const PIN_REGEX = /^\d{6,8}$/;
const MAX_PIN_ATTEMPTS = 5;
const PIN_LOCK_MINUTES = 15;
const SELF_IZIN_CUTOFF_MINUTES = 23 * 60 + 30; // 23:30 WIB

export const SelfIzinInputSchema = z
  .object({
    employeeId: z.string().uuid('ID karyawan tidak valid.'),
    scheduleId: z.string().uuid('ID jadwal shift tidak valid.'),
    setupPin: z.boolean().optional().default(false),
    pin: z.string().trim().optional(),
    nim: z.string().trim().max(20, 'NIM terlalu panjang.').optional(),
    fullName: z.string().trim().max(200, 'Nama lengkap terlalu panjang.').optional(),
    programStudi: z.string().trim().max(100, 'Program studi terlalu panjang.').optional(),
    newPin: z.string().trim().optional(),
    confirmNewPin: z.string().trim().optional(),
    category: z.enum(SELF_IZIN_CATEGORIES, {
      message: 'Kategori izin tidak valid.',
    }),
    notes: z
      .string()
      .trim()
      .min(3, 'Alasan izin minimal 3 karakter.')
      .max(200, 'Alasan izin maksimal 200 karakter.'),
  })
  .superRefine((data, ctx) => {
    if (data.setupPin) {
      if (data.pin) {
        ctx.addIssue({
          code: 'custom',
          path: ['pin'],
          message: 'Permintaan tidak valid: pilih verifikasi PIN atau pembuatan PIN baru.',
        });
      }
      if (!data.nim || !data.fullName || !data.programStudi) {
        ctx.addIssue({
          code: 'custom',
          path: ['nim'],
          message: 'Verifikasi identitas wajib diisi lengkap: NIM, Nama Lengkap, dan Program Studi.',
        });
      }
      if (!data.newPin || !PIN_REGEX.test(data.newPin)) {
        ctx.addIssue({
          code: 'custom',
          path: ['newPin'],
          message: 'PIN baru harus terdiri dari 6 sampai 8 digit angka.',
        });
      } else if (data.newPin !== (data.confirmNewPin ?? '')) {
        ctx.addIssue({
          code: 'custom',
          path: ['confirmNewPin'],
          message: 'Konfirmasi PIN baru tidak cocok.',
        });
      }
      return;
    }

    if (!data.pin || !PIN_REGEX.test(data.pin)) {
      ctx.addIssue({
        code: 'custom',
        path: ['pin'],
        message: 'PIN harus terdiri dari 6 sampai 8 digit angka.',
      });
    }
  });

export type SelfIzinResult = {
  id: string;
  employeeId: string;
  fullName: string;
  attendanceDate: string;
  status: 'IJIN';
  notes: string;
  pinCreated: boolean;
  message: string;
};

export async function submitSelfIzin(params: {
  rawBody: unknown;
  clientIp: string;
  host?: string | null;
}): Promise<SelfIzinResult> {
  const parsed = SelfIzinInputSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    throw new AppError(
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Data pengajuan izin tidak valid.',
      422,
    );
  }

  const {
    employeeId,
    scheduleId,
    setupPin,
    pin,
    nim,
    fullName,
    programStudi,
    newPin,
    category,
    notes,
  } = parsed.data;
  const cleanIp = params.clientIp.trim();

  // 1. Konsumsi rate limiter secara sinkron SEBELUM await apa pun (anti-burst)
  const empCheck = selfIzinLimiter.check(`izin:emp:${employeeId}`, true);
  const ipCheck = cleanIp ? selfIzinLimiter.check(`izin:ip:${cleanIp}`, true) : null;
  if (!empCheck.allowed || (ipCheck && !ipCheck.allowed)) {
    const retrySec = Math.max(empCheck.retryAfterSeconds, ipCheck?.retryAfterSeconds ?? 0);
    const menitLagi = Math.max(1, Math.ceil(retrySec / 60));
    throw new AppError(
      'RATE_LIMITED',
      `Terlalu banyak percobaan pengajuan izin. Coba lagi dalam ±${menitLagi} menit.`,
      429,
    );
  }

  // 1b. Blokir akun testing/pengembang di server produksi live sebelum menyentuh jadwal/PIN
  const identityRow = await db.query.employees.findFirst({
    where: and(
      eq(employees.id, employeeId),
      eq(employees.isActive, true),
      isNull(employees.deletedAt),
    ),
    columns: { fullName: true, nim: true, isTestAccount: true },
  });

  if (
    identityRow &&
    shouldBlockTestMutationInProduction({
      host: params.host,
      fullName: identityRow.fullName,
      nim: identityRow.nim,
      isTestAccount: identityRow.isTestAccount,
    })
  ) {
    throw new AppError(PRODUCTION_TEST_BLOCK_CODE, PRODUCTION_TEST_BLOCK_MESSAGE, 403);
  }

  // 2. Batas waktu harian 23:30 WIB (sebelum menyentuh PIN/lockout)
  const now = new Date();
  if (getWibMinutes(now) >= SELF_IZIN_CUTOFF_MINUTES) {
    throw new AppError(
      'CUTOFF_PASSED',
      'Pengajuan izin mandiri ditutup pukul 23:30 WIB. Hubungi Pengelola.',
      400,
    );
  }

  // 3. Validasi jadwal shift aktif hari ini (WIB) sebelum menyentuh PIN/lockout
  const todayWib = getWibDateStr(now);
  const dow = new Date(`${todayWib}T12:00:00Z`).getUTCDay();
  const todayWibDay = HARI_WIB_ENUM[dow] ?? 'SENIN';

  const [schedule] = await db
    .select({ id: shiftSchedules.id })
    .from(shiftSchedules)
    .where(
      and(
        eq(shiftSchedules.id, scheduleId),
        eq(shiftSchedules.employeeId, employeeId),
        eq(shiftSchedules.isActive, true),
        eq(shiftSchedules.dayOfWeek, todayWibDay),
      ),
    )
    .limit(1);

  if (!schedule) {
    throw new AppError(
      'INVALID_SCHEDULE',
      'Jadwal shift tidak cocok dengan jadwal aktif Anda hari ini.',
      400,
    );
  }

  // 4. Fast-fail pre-check presensi & shift hari ini sebelum menyentuh PIN/lockout
  const dayStartUtc = new Date(`${todayWib}T00:00:00.000+07:00`);
  const dayEndUtc = new Date(`${todayWib}T23:59:59.999+07:00`);

  const [preAttendance, preShift] = await Promise.all([
    db.query.attendances.findFirst({
      where: and(
        eq(attendances.employeeId, employeeId),
        eq(attendances.attendanceDate, todayWib),
      ),
      columns: { id: true, status: true },
    }),
    db.query.shifts.findFirst({
      where: and(
        eq(shifts.employeeId, employeeId),
        gte(shifts.clockIn, dayStartUtc),
        lte(shifts.clockIn, dayEndUtc),
      ),
      columns: { id: true },
    }),
  ]);

  if (preAttendance) {
    throw new AppError(
      'ALREADY_ATTENDED',
      `Anda sudah memiliki catatan presensi hari ini (${preAttendance.status}).`,
      409,
    );
  }

  if (preShift) {
    throw new AppError(
      'ALREADY_WORKING_TODAY',
      'Anda sudah membuka sesi shift POS hari ini sehingga tidak dapat mengajukan izin.',
      409,
    );
  }

  let verifiedEmployee: { id: string; fullName: string };
  let hashedNewPin: string | null = null;

  if (setupPin) {
    // 5a. Jalur buat PIN perdana + izin mandiri (khusus akun tanpa PIN, mis. CS Pelayan)
    const targetEmp = await db.query.employees.findFirst({
      where: and(
        eq(employees.id, employeeId),
        eq(employees.isActive, true),
        isNull(employees.deletedAt),
      ),
      columns: {
        id: true,
        fullName: true,
        nim: true,
        programStudi: true,
        pinHash: true,
      },
    });

    if (!targetEmp) {
      throw new AppError('NOT_FOUND', 'Karyawan tidak ditemukan atau tidak aktif.', 404);
    }

    if (targetEmp.pinHash) {
      throw new AppError(
        'PIN_ALREADY_SET',
        'Akun Anda sudah memiliki PIN keamanan. Masukkan PIN Anda untuk mengajukan izin.',
        409,
      );
    }

    const isNimMatch =
      Boolean(nim) &&
      normalizeIdentityNim(nim!) !== '' &&
      normalizeIdentityNim(nim!) === normalizeIdentityNim(targetEmp.nim);
    const isNameOk = Boolean(fullName) && isStrictNameMatch(fullName!, targetEmp.fullName);
    const isProdiOk =
      Boolean(programStudi) && isStrictProdiMatch(programStudi!, targetEmp.programStudi ?? '');

    if (!isNimMatch || !isNameOk || !isProdiOk) {
      throw new AppError(
        'INVALID_CREDENTIALS',
        'Data verifikasi (NIM, Nama Lengkap, atau Program Studi) tidak cocok dengan data terdaftar.',
        401,
      );
    }

    hashedNewPin = await bcrypt.hash(newPin!, 12);
    verifiedEmployee = { id: targetEmp.id, fullName: targetEmp.fullName };
  } else {
    // 5b. Atomic conditional UPDATE untuk counter gagal PIN & lockout SEBELUM bcrypt.compare
    const nowIso = now.toISOString();
    const lockUntil = new Date(now.getTime() + PIN_LOCK_MINUTES * 60 * 1000);
    const lockUntilIso = lockUntil.toISOString();

    const [attemptRow] = await db
      .update(employees)
      .set({
        pinFailedAttempts: sql<number>`CASE WHEN ${employees.pinLockedUntil} IS NOT NULL AND ${employees.pinLockedUntil} <= ${nowIso}::timestamptz THEN 1 ELSE COALESCE(${employees.pinFailedAttempts}, 0) + 1 END`,
        pinLockedUntil: sql<Date | null>`CASE WHEN (CASE WHEN ${employees.pinLockedUntil} IS NOT NULL AND ${employees.pinLockedUntil} <= ${nowIso}::timestamptz THEN 1 ELSE COALESCE(${employees.pinFailedAttempts}, 0) + 1 END) >= ${MAX_PIN_ATTEMPTS} THEN ${lockUntilIso}::timestamptz ELSE NULL END`,
        updatedAt: now,
      })
      .where(
        and(
          eq(employees.id, employeeId),
          eq(employees.isActive, true),
          isNull(employees.deletedAt),
          isNotNull(employees.pinHash),
          or(isNull(employees.pinLockedUntil), lte(employees.pinLockedUntil, now)),
        ),
      )
      .returning({
        id: employees.id,
        fullName: employees.fullName,
        nim: employees.nim,
        pinHash: employees.pinHash,
        pinFailedAttempts: employees.pinFailedAttempts,
        pinLockedUntil: employees.pinLockedUntil,
      });

    if (!attemptRow) {
      const existingEmp = await db.query.employees.findFirst({
        where: and(
          eq(employees.id, employeeId),
          eq(employees.isActive, true),
          isNull(employees.deletedAt),
        ),
        columns: { id: true, pinHash: true, pinLockedUntil: true },
      });

      if (!existingEmp) {
        throw new AppError('NOT_FOUND', 'Karyawan tidak ditemukan atau tidak aktif.', 404);
      }
      if (!existingEmp.pinHash) {
        throw new AppError(
          'PIN_NOT_SET',
          'Akun Anda belum memiliki PIN keamanan. Buat PIN baru terlebih dahulu langsung di formulir ini.',
          400,
        );
      }
      const remainingMins =
        existingEmp.pinLockedUntil && new Date(existingEmp.pinLockedUntil) > now
          ? Math.max(1, Math.ceil((new Date(existingEmp.pinLockedUntil).getTime() - now.getTime()) / 60000))
          : 1;
      throw new AppError(
        'PIN_LOCKED',
        `Akun terkunci sementara karena salah PIN ${MAX_PIN_ATTEMPTS} kali. Coba lagi dalam ${remainingMins} menit atau minta Dosen/Pengelola mereset PIN.`,
        423,
      );
    }

    if (!attemptRow.pinHash) {
      throw new AppError(
        'PIN_NOT_SET',
        'Akun Anda belum memiliki PIN keamanan. Buat PIN baru terlebih dahulu langsung di formulir ini.',
        400,
      );
    }

    const isPinMatch = await bcrypt.compare(pin!, attemptRow.pinHash);
    if (!isPinMatch) {
      if (attemptRow.pinFailedAttempts >= MAX_PIN_ATTEMPTS) {
        throw new AppError(
          'PIN_LOCKED',
          `PIN salah ${MAX_PIN_ATTEMPTS} kali berturut-turut. Akses dikunci ${PIN_LOCK_MINUTES} menit demi keamanan. Hubungi Dosen/Pengelola jika lupa PIN.`,
          423,
        );
      }
      throw new AppError(
        'INVALID_PIN',
        `PIN salah. Sisa ${MAX_PIN_ATTEMPTS - attemptRow.pinFailedAttempts} kesempatan sebelum terkunci sementara.`,
        401,
      );
    }

    // PIN cocok -> segera reset counter gagal & lockout
    await db
      .update(employees)
      .set({ pinFailedAttempts: 0, pinLockedUntil: null, updatedAt: new Date() })
      .where(eq(employees.id, attemptRow.id));

    verifiedEmployee = { id: attemptRow.id, fullName: attemptRow.fullName };
  }

  const formattedNotes = `[${CATEGORY_LABELS[category]}] ${notes}`;

  // 6. Simpan izin (dan PIN baru jika setupPin) secara atomik dengan advisory lock & onConflictDoNothing
  return db.transaction(async (tx) => {
    const empDayLockKey = `presensi:emp:${verifiedEmployee.id}:${todayWib}`;
    const empSchedLockKey = `presensi:emp:${verifiedEmployee.id}:${schedule.id}:${todayWib}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${empDayLockKey}))`);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${empSchedLockKey}))`);

    const existingAttendance = await tx.query.attendances.findFirst({
      where: and(
        eq(attendances.employeeId, verifiedEmployee.id),
        eq(attendances.attendanceDate, todayWib),
      ),
      columns: { id: true, status: true },
    });

    if (existingAttendance) {
      throw new AppError(
        'ALREADY_ATTENDED',
        `Anda sudah memiliki catatan presensi hari ini (${existingAttendance.status}).`,
        409,
      );
    }

    const existingShift = await tx.query.shifts.findFirst({
      where: and(
        eq(shifts.employeeId, verifiedEmployee.id),
        gte(shifts.clockIn, dayStartUtc),
        lte(shifts.clockIn, dayEndUtc),
      ),
      columns: { id: true },
    });

    if (existingShift) {
      throw new AppError(
        'ALREADY_WORKING_TODAY',
        'Anda sudah membuka sesi shift POS hari ini sehingga tidak dapat mengajukan izin.',
        409,
      );
    }

    if (hashedNewPin) {
      const [boundPin] = await tx
        .update(employees)
        .set({
          pinHash: hashedNewPin,
          pinFailedAttempts: 0,
          pinLockedUntil: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(employees.id, verifiedEmployee.id),
            eq(employees.isActive, true),
            isNull(employees.deletedAt),
            isNull(employees.pinHash),
          ),
        )
        .returning({ id: employees.id });

      if (!boundPin) {
        throw new AppError(
          'PIN_ALREADY_SET',
          'PIN keamanan baru saja disetel pada sesi lain. Masukkan PIN Anda untuk mengajukan izin.',
          409,
        );
      }

      await tx.insert(auditLogs).values({
        tableName: 'employees',
        recordId: verifiedEmployee.id,
        action: 'UPDATE',
        oldValues: JSON.stringify({ hasPin: false }),
        newValues: JSON.stringify({ event: 'SELF_IZIN_PIN_SETUP', hasPin: true }),
        actorType: 'EMPLOYEE',
        actorId: verifiedEmployee.id,
      });
    }

    const [saved] = await tx
      .insert(attendances)
      .values({
        employeeId: verifiedEmployee.id,
        scheduleId: schedule.id,
        attendanceDate: todayWib,
        status: 'IJIN',
        lateMinutes: 0,
        verificationSource: 'SELF_IJIN',
        isSubstitute: false,
        notes: formattedNotes,
      })
      .onConflictDoNothing({
        target: [attendances.employeeId, attendances.scheduleId, attendances.attendanceDate],
      })
      .returning({ id: attendances.id });

    if (!saved) {
      throw new AppError(
        'ALREADY_ATTENDED',
        'Anda sudah memiliki catatan presensi hari ini.',
        409,
      );
    }

    await tx.insert(auditLogs).values({
      tableName: 'attendances',
      recordId: saved.id,
      action: 'INSERT',
      oldValues: null,
      newValues: JSON.stringify({
        employeeId: verifiedEmployee.id,
        scheduleId: schedule.id,
        attendanceDate: todayWib,
        status: 'IJIN',
        verificationSource: 'SELF_IJIN',
        category,
        notes: formattedNotes,
        pinCreated: Boolean(hashedNewPin),
      }),
      actorType: 'EMPLOYEE',
      actorId: verifiedEmployee.id,
    });

    const pinCreated = Boolean(hashedNewPin);
    return {
      id: saved.id,
      employeeId: verifiedEmployee.id,
      fullName: verifiedEmployee.fullName,
      attendanceDate: todayWib,
      status: 'IJIN',
      notes: formattedNotes,
      pinCreated,
      message: pinCreated
        ? `PIN keamanan berhasil dibuat dan izin (${CATEGORY_LABELS[category]}) untuk ${verifiedEmployee.fullName} berhasil dicatat.`
        : `Izin (${CATEGORY_LABELS[category]}) untuk ${verifiedEmployee.fullName} berhasil dicatat.`,
    };
  });
}
