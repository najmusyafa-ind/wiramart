// =============================================================
// Smartkasir Perwira — Transaction Payment Toggle Service
// Domain: Ubah metode pembayaran (CASH <-> QRIS) untuk transaksi
//         COMPLETED non-split pada shift aktif saat ini (atomic + audit).
// =============================================================

import { z } from 'zod';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import {
  auditLogs,
  dailyClosings,
  employees,
  shifts,
  transactionPayments,
  transactions,
} from '@/lib/db/schema';
import { AppError } from '@/lib/utils/helpers';
import { getWibDateStr, resolveActiveDrawerShift } from '@/lib/services/activeShiftService';
import {
  PRODUCTION_TEST_BLOCK_CODE,
  PRODUCTION_TEST_BLOCK_MESSAGE,
  shouldBlockTestMutationInProduction,
} from '@/lib/utils/testAccountGuard';

export const TogglePaymentMethodInputSchema = z.object({
  transactionId: z.string().uuid('ID transaksi tidak valid.'),
  paymentMethod: z.enum(['CASH', 'QRIS'], {
    message: 'Metode pembayaran harus CASH atau QRIS.',
  }),
});

export type TogglePaymentMethodResult = {
  transactionId: string;
  invoiceNumber: string;
  shiftId: string;
  previousPaymentMethod: 'CASH' | 'QRIS';
  paymentMethod: 'CASH' | 'QRIS';
  grossAmount: number;
  cashReceived: number | null;
  changeAmount: number | null;
  payments: Array<{
    paymentMethod: 'CASH' | 'QRIS';
    amount: number;
    cashReceived: number | null;
    changeAmount: number | null;
  }>;
  message: string;
};

export async function toggleTransactionPaymentMethod(params: {
  employeeId: string;
  host?: string | null;
  transactionId: string;
  paymentMethod: unknown;
}): Promise<TogglePaymentMethodResult> {
  const parsed = TogglePaymentMethodInputSchema.safeParse({
    transactionId: params.transactionId,
    paymentMethod: params.paymentMethod,
  });

  if (!parsed.success) {
    throw new AppError(
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message ?? 'Data perubahan metode pembayaran tidak valid.',
      422,
    );
  }

  const targetMethod = parsed.data.paymentMethod;

  // 1. Verifikasi karyawan aktif & belum soft-delete
  const employee = await db.query.employees.findFirst({
    where: and(
      eq(employees.id, params.employeeId),
      eq(employees.isActive, true),
      isNull(employees.deletedAt),
    ),
    columns: { id: true, fullName: true, nim: true, isTestAccount: true },
  });

  if (!employee) {
    throw new AppError('FORBIDDEN', 'Akun karyawan tidak ditemukan atau tidak aktif.', 403);
  }

  if (
    shouldBlockTestMutationInProduction({
      host: params.host,
      fullName: employee.fullName,
      nim: employee.nim,
      isTestAccount: employee.isTestAccount,
    })
  ) {
    throw new AppError(PRODUCTION_TEST_BLOCK_CODE, PRODUCTION_TEST_BLOCK_MESSAGE, 403);
  }

  // 2. Resolusi shift laci kas aktif (mendukung shared drawer dalam shift yang sama)
  const drawerResolution = await resolveActiveDrawerShift({
    employeeId: employee.id,
    employeeName: employee.fullName,
    employeeNim: employee.nim,
    isTestAccount: employee.isTestAccount,
    host: params.host,
  });

  if (!drawerResolution.activeShift) {
    throw new AppError(
      'NO_ACTIVE_SHIFT',
      'Tidak ada shift aktif. Metode pembayaran hanya bisa diubah saat shift masih berjalan.',
      409,
    );
  }

  const activeShiftId = drawerResolution.activeShift.id;

  // 3. Mutasi atomik dengan row-level lock FOR UPDATE (shift -> transaksi -> pecahan pembayaran)
  return db.transaction(async (tx) => {
    const [lockedShift] = await tx
      .select({
        id: shifts.id,
        employeeId: shifts.employeeId,
        status: shifts.status,
        clockOut: shifts.clockOut,
      })
      .from(shifts)
      .where(
        and(
          eq(shifts.id, activeShiftId),
          eq(shifts.status, 'ACTIVE'),
          isNull(shifts.clockOut),
        ),
      )
      .limit(1)
      .for('update');

    if (!lockedShift) {
      throw new AppError(
        'SHIFT_ALREADY_CLOSED',
        'Shift sudah ditutup. Metode pembayaran tidak dapat diubah lagi.',
        409,
      );
    }

    const [lockedTx] = await tx
      .select({
        id: transactions.id,
        invoiceNumber: transactions.invoiceNumber,
        shiftId: transactions.shiftId,
        employeeId: transactions.employeeId,
        paymentMethod: transactions.paymentMethod,
        status: transactions.status,
        grossAmount: transactions.grossAmount,
        cashReceived: transactions.cashReceived,
        changeAmount: transactions.changeAmount,
        isTest: transactions.isTest,
        createdAt: transactions.createdAt,
      })
      .from(transactions)
      .where(eq(transactions.id, parsed.data.transactionId))
      .limit(1)
      .for('update');

    if (!lockedTx) {
      throw new AppError('NOT_FOUND', 'Transaksi tidak ditemukan.', 404);
    }

    if (lockedTx.shiftId !== lockedShift.id) {
      throw new AppError('FORBIDDEN', 'Transaksi bukan bagian dari shift aktif saat ini.', 403);
    }

    if (lockedTx.employeeId !== employee.id && lockedShift.employeeId !== employee.id) {
      throw new AppError(
        'FORBIDDEN',
        'Hanya kasir transaksi atau pemegang shift aktif yang dapat mengubah metode bayar.',
        403,
      );
    }

    if (lockedTx.status !== 'COMPLETED') {
      throw new AppError(
        'INVALID_STATUS',
        'Hanya transaksi berstatus selesai (COMPLETED) yang dapat diubah metode pembayarannya.',
        409,
      );
    }

    if (lockedTx.isTest) {
      throw new AppError('TEST_TRANSACTION', 'Transaksi uji coba tidak dapat diubah.', 400);
    }

    if (lockedTx.paymentMethod === targetMethod) {
      throw new AppError(
        'SAME_PAYMENT_METHOD',
        `Metode pembayaran transaksi ini sudah tercatat sebagai ${targetMethod === 'CASH' ? 'Tunai (CASH)' : 'QRIS'}.`,
        400,
      );
    }

    // 4. Financial Integrity Guard: Cek lock Tutup Buku Harian (daily_closings)
    const txDateWib = getWibDateStr(new Date(lockedTx.createdAt));
    const [lockedClosing] = await tx
      .select({ id: dailyClosings.id, status: dailyClosings.status })
      .from(dailyClosings)
      .where(
        and(
          eq(dailyClosings.closingDate, txDateWib),
          inArray(dailyClosings.status, ['LOCKED', 'AUDITED']),
        ),
      )
      .limit(1);

    if (lockedClosing) {
      throw new AppError(
        'PERIOD_LOCKED',
        `Tanggal ${txDateWib} telah dikunci oleh Tutup Buku Harian (${lockedClosing.status}).`,
        409,
      );
    }

    // 5. Lock pecahan pembayaran dan blokir transaksi SPLIT (> 1 baris) atau nominal tidak sinkron
    const payRows = await tx
      .select({
        id: transactionPayments.id,
        amount: transactionPayments.amount,
      })
      .from(transactionPayments)
      .where(eq(transactionPayments.transactionId, lockedTx.id))
      .for('update');

    if (payRows.length > 1) {
      throw new AppError(
        'SPLIT_PAYMENT_NOT_ALLOWED',
        'Transaksi pembayaran campuran (SPLIT) tidak dapat diubah.',
        400,
      );
    }

    if (
      payRows.length === 1 &&
      Math.abs(parseFloat(payRows[0]!.amount) - parseFloat(lockedTx.grossAmount)) > 0.01
    ) {
      throw new AppError(
        'INVALID_PAYMENT_RECORD',
        'Nominal rincian pembayaran tidak sesuai dengan total transaksi.',
        400,
      );
    }

    const now = new Date();
    const nextCashReceived: string | null =
      targetMethod === 'CASH' ? lockedTx.grossAmount : null;
    const nextChangeAmount: string | null = targetMethod === 'CASH' ? '0.00' : null;

    await tx
      .update(transactions)
      .set({
        paymentMethod: targetMethod,
        cashReceived: nextCashReceived,
        changeAmount: nextChangeAmount,
        updatedAt: now,
      })
      .where(eq(transactions.id, lockedTx.id));

    let updatedPayments: TogglePaymentMethodResult['payments'] = [];
    if (payRows.length === 1) {
      const singlePay = payRows[0]!;
      await tx
        .update(transactionPayments)
        .set({
          paymentMethod: targetMethod,
          cashReceived: nextCashReceived,
          changeAmount: nextChangeAmount,
        })
        .where(eq(transactionPayments.id, singlePay.id));

      updatedPayments = [
        {
          paymentMethod: targetMethod,
          amount: Math.round(parseFloat(singlePay.amount)),
          cashReceived: nextCashReceived !== null ? Math.round(parseFloat(nextCashReceived)) : null,
          changeAmount: nextChangeAmount !== null ? Math.round(parseFloat(nextChangeAmount)) : null,
        },
      ];
    }

    await tx.insert(auditLogs).values({
      tableName: 'transactions',
      recordId: lockedTx.id,
      action: 'UPDATE',
      oldValues: JSON.stringify({
        tag: 'TOGGLE_PAYMENT_METHOD',
        invoiceNumber: lockedTx.invoiceNumber,
        shiftId: lockedTx.shiftId,
        paymentMethod: lockedTx.paymentMethod,
        cashReceived: lockedTx.cashReceived,
        changeAmount: lockedTx.changeAmount,
      }),
      newValues: JSON.stringify({
        tag: 'TOGGLE_PAYMENT_METHOD',
        invoiceNumber: lockedTx.invoiceNumber,
        shiftId: lockedTx.shiftId,
        paymentMethod: targetMethod,
        cashReceived: nextCashReceived,
        changeAmount: nextChangeAmount,
      }),
      actorType: 'EMPLOYEE',
      actorId: employee.id,
    });

    const grossAmountNum = Math.round(parseFloat(lockedTx.grossAmount));
    const cashReceivedNum =
      nextCashReceived !== null ? Math.round(parseFloat(nextCashReceived)) : null;
    const changeAmountNum =
      nextChangeAmount !== null ? Math.round(parseFloat(nextChangeAmount)) : null;

    return {
      transactionId: lockedTx.id,
      invoiceNumber: lockedTx.invoiceNumber,
      shiftId: lockedTx.shiftId,
      previousPaymentMethod: lockedTx.paymentMethod,
      paymentMethod: targetMethod,
      grossAmount: grossAmountNum,
      cashReceived: cashReceivedNum,
      changeAmount: changeAmountNum,
      payments: updatedPayments,
      message: `Metode pembayaran ${lockedTx.invoiceNumber} berhasil diubah ke ${
        targetMethod === 'CASH' ? 'Tunai (CASH)' : 'QRIS'
      }.`,
    };
  });
}
