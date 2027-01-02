// =============================================================
// POST /api/kasir/transaksi — Buat transaksi baru
// Body: { items: [{productId, qty}], paymentMethod: 'CASH'|'QRIS', cashReceived?: number }
// Header (opsional): Idempotency-Key — 16–64 karakter [A-Za-z0-9_-], 1 kunci per percobaan checkout
// Auth: employee JWT required
//
// v1.2 — RACE CONDITION FIX: Stok di-revalidasi ulang di dalam db.transaction()
// dengan fresh read. Jika stok berubah sejak pre-check, transaksi di-rollback.
// Semua mutasi (insert transaksi + items + update stok) atomic.
//
// v1.3 — Fase 0.4a:
//  • Stok dikurangi lewat UPDATE atomik `stock_qty = stock_qty - n WHERE stock_qty >= n`
//    (bukan nilai JS basi). Baris yang gagal guard → rollback seluruh transaksi.
//  • Item di-update berurutan menurut productId (lock ordering → tanpa deadlock).
//  • Nomor invoice memakai jam WIB (Asia/Jakarta) + acak kriptografis; bentrok → retry.
//
// v1.4 — Fase 0.4b (idempotensi, D17):
//  • Kunci idempotensi unik per karyawan (unique index parsial di DB).
//  • Kunci sama + isi belanja sama  → hasil transaksi yang sama (replay, tanpa stok ganda).
//  • Kunci sama + isi belanja beda  → 409.
//  • Urutan tx: INSERT transaksi dulu (merebut kunci), baru kurangi stok. Dengan begitu
//    request kembar yang kalah balapan mendapat replay, bukan "stok tidak cukup".
//  • Header opsional → klien lama tetap berfungsi selama masa transisi.
// =============================================================

import { createHash, randomInt, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/lib/db/client';
import { products, transactions, transactionItems, transactionItemBatches, transactionPayments, shifts, stockBatches, suppliers, transactionLogs, discountPolicies, discountBarcodes, employees } from '@/lib/db/schema';
import { eq, and, isNull, inArray, gte, gt, asc, desc, sql } from 'drizzle-orm';
import { verifyJwt, apiOk, apiError } from '@/lib/utils/auth';
import { getProductBundleStep, getTodayWib } from '@/lib/utils/helpers';
import { revalidateOrderKatalog } from '@/features/order/katalog.service';
import { isCrossSessionPersistedShift } from '@/lib/services/activeShiftService';
import {
  sortBatchesWithSupplierPriority,
  planBatchDeductions,
  type SupplierTransitionAlert,
} from '@/lib/services/supplierPriorityService';
import {
  isLocalhostHost,
  isTestAccountIdentity,
  PRODUCTION_TEST_BLOCK_CODE,
  PRODUCTION_TEST_BLOCK_MESSAGE,
  shouldBlockTestMutationInProduction,
} from '@/lib/utils/testAccountGuard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

// ─────────────────────────────────────────────────────────────
// Validation Schema
// ─────────────────────────────────────────────────────────────
const PaymentSplitItemSchema = z.object({
  paymentMethod: z.enum(['CASH', 'QRIS']),
  amount: z.number().positive('Nominal pembayaran harus lebih dari 0'),
  cashReceived: z.number().nonnegative().optional(),
});

const TransaksiItemSchema = z.object({
  productId: z.string().uuid(),
  qty: z.number().int().positive(),
  discountPolicyId: z.string().uuid().optional(),
  discountBarcode: z.string().optional(),
});

const TransaksiSchema = z.object({
  items: z.array(TransaksiItemSchema).min(1, 'Minimal 1 item'),
  // paymentMethod tunggal (backward compatibility untuk klien lama)
  paymentMethod: z.enum(['CASH', 'QRIS']).optional(),
  cashReceived: z.number().nonnegative().optional(),
  // Array pembayaran multi-metode (Split Payment baru)
  payments: z.array(PaymentSplitItemSchema).min(1).optional(),
});

// ─────────────────────────────────────────────────────────────
// Invoice Number Generator & WIB Date Helper
// Format: INVYYYYMMDDHHmmssRRR (tanggal + waktu WIB + random 3 digit)
// Server (Vercel) berjalan di UTC, jadi zona waktu WIB dipaksa eksplisit.
// Random suffix (crypto) untuk mencegah collision jika 2 transaksi di detik yang sama;
// jika tetap bentrok (unique violation), transaksi diulang dengan nomor baru.
// ─────────────────────────────────────────────────────────────
const WIB_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function generateInvoiceNumber(): string {
  const p: Record<string, string> = {};
  for (const part of WIB_PARTS.formatToParts(new Date())) {
    if (part.type !== 'literal') p[part.type] = part.value;
  }
  const rand = String(randomInt(0, 1000)).padStart(3, '0');
  return `INV${p.year}${p.month}${p.day}${p.hour}${p.minute}${p.second}${rand}`;
}

const MAX_INVOICE_ATTEMPTS = 3;

// ─────────────────────────────────────────────────────────────
// Idempotensi
// ─────────────────────────────────────────────────────────────
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** Sidik jari isi belanja dan pembayaran (urutan item & metode tidak berpengaruh) → 64 hex, muat di varchar(64). */
function hashRequest(
  items: ReadonlyArray<{ productId: string; qty: number; discountPolicyId?: string; discountBarcode?: string }>,
  payments: ReadonlyArray<{ paymentMethod: 'CASH' | 'QRIS'; amount: number; cashReceived?: number }>,
): string {
  const lines = items
    .map((i): [string, number, string] => [i.productId, i.qty, i.discountPolicyId ?? ''])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : a[1] - b[1]));
  const paymentLines = payments
    .map((p): [string, number, number] => [p.paymentMethod, p.amount, p.cashReceived ?? 0])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return createHash('sha256')
    .update(JSON.stringify({ lines, payments: paymentLines }))
    .digest('hex');
}

/**
 * Ekstrak nama langkah gagal dari pesan error untuk kolom `failed_step`.
 * Nilai pendek ≤ 50 karakter agar muat di varchar(50).
 */
function deriveFailedStep(msg: string): string {
  if (msg.startsWith('INSUFFICIENT_STOCK')) return 'KURANGI_STOK';
  if (msg.startsWith('EXPIRED_PRODUCT')) return 'VALIDASI_EXPIRED';
  if (msg.startsWith('DISCOUNT_DEPLETED')) return 'KUOTA_DISKON';
  if (msg.startsWith('PRODUCT_NOT_FOUND')) return 'VALIDASI_PRODUK';
  if (msg.includes('transaction_items')) return 'INSERT_ITEM';
  if (msg.includes('transaction_payments')) return 'INSERT_PAYMENT';
  if (msg.includes('stock_batches')) return 'UPDATE_BATCH';
  if (msg.includes('transactions')) return 'INSERT_TX';
  return 'UNKNOWN';
}

/**
 * Catat penolakan pra-transaksi (sebelum BEGIN) ke transaction_logs dengan outcome = 'REJECTED'.
 */
async function logRejected(params: {
  employeeId: string;
  shiftId?: string | null;
  itemCount: number;
  failedStep: string;
  reason: string;
  grossAmount?: number;
  paymentMethod?: 'CASH' | 'QRIS';
}) {
  try {
    const now = new Date();
    await db.insert(transactionLogs).values({
      employeeId: params.employeeId,
      shiftId: params.shiftId ?? undefined,
      invoiceAttempt: null,
      attemptNumber: 1,
      itemCount: params.itemCount,
      grossAmount: params.grossAmount !== undefined ? params.grossAmount.toString() : null,
      paymentMethod: params.paymentMethod ?? null,
      outcome: 'REJECTED',
      transactionId: null,
      rollbackReason: params.reason.substring(0, 500),
      failedStep: params.failedStep.substring(0, 50),
      createdAt: now,
      finishedAt: now,
    });
  } catch (err) {
    console.error('  [AUDIT LOG] Gagal mencatat log REJECTED:', err);
  }
}

/** Ambil kode error Postgres, baik langsung maupun terbungkus lewat rantai `cause`. */
function readPgCode(err: unknown): string | undefined {
  let cur: unknown = err;
  for (let depth = 0; depth < 5 && typeof cur === 'object' && cur !== null; depth++) {
    const code = (cur as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    cur = (cur as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Cari transaksi hasil kunci ini. null = belum ada. */
async function findReplay(employeeId: string, key: string, requestHash: string) {
  const [row] = await db
    .select({
      id: transactions.id,
      invoiceNumber: transactions.invoiceNumber,
      grossAmount: transactions.grossAmount,
      changeAmount: transactions.changeAmount,
      paymentMethod: transactions.paymentMethod,
      requestHash: transactions.requestHash,
    })
    .from(transactions)
    .where(and(eq(transactions.employeeId, employeeId), eq(transactions.idempotencyKey, key)))
    .limit(1);

  if (!row) return null;

  if (row.requestHash !== requestHash) {
    return apiError(
      'Kunci transaksi ini sudah dipakai untuk belanja yang berbeda. Muat ulang halaman kasir lalu coba lagi.',
      409,
    );
  }

  const replayPayments = await db
    .select({
      paymentMethod: transactionPayments.paymentMethod,
      amount: transactionPayments.amount,
      cashReceived: transactionPayments.cashReceived,
      changeAmount: transactionPayments.changeAmount,
    })
    .from(transactionPayments)
    .where(eq(transactionPayments.transactionId, row.id));

  return apiOk(
    {
      transactionId: row.id,
      invoiceNumber: row.invoiceNumber,
      grossAmount: Number(row.grossAmount),
      changeAmount: row.changeAmount === null ? null : Number(row.changeAmount),
      paymentMethod: row.paymentMethod,
      payments:
        replayPayments.length > 0
          ? replayPayments.map((p) => ({
              paymentMethod: p.paymentMethod,
              amount: Number(p.amount),
              cashReceived: p.cashReceived !== null ? Number(p.cashReceived) : undefined,
              changeAmount: p.changeAmount !== null ? Number(p.changeAmount) : undefined,
            }))
          : undefined,
      replayed: true,
    },
    200,
  );
}

// ─────────────────────────────────────────────────────────────
// POST Handler
// ─────────────────────────────────────────────────────────────
export async function POST(req: NextRequest) {
  const payload = await verifyJwt(req);
  if (!payload || payload.role !== 'employee') {
    return apiError('Unauthorized', 401);
  }
  const employeeId = payload.sub as string;

  // ── Parse & validasi body ───────────────────────────────────
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError('Format request tidak valid', 400);
  }

  const parsed = TransaksiSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(parsed.error.flatten().fieldErrors, 422);
  }

  const { items, paymentMethod, cashReceived, payments } = parsed.data;

  // Siapkan ringkasan pembayaran awal untuk hash request idempotensi
  const initialPayments: Array<{
    paymentMethod: 'CASH' | 'QRIS';
    amount: number;
    cashReceived?: number;
  }> = payments && payments.length > 0
      ? payments
      : paymentMethod
        ? [{ paymentMethod, amount: 0, cashReceived }]
        : [];

  // ── Idempotensi: replay SEBELUM pre-check stok/shift ────────
  // (setelah sukses, stok sudah berkurang & shift bisa saja sudah ditutup —
  //  replay harus tetap mengembalikan hasil yang sama)
  const rawKey = req.headers.get('idempotency-key');
  let idempotencyKey: string | null = null;
  if (rawKey !== null) {
    if (!IDEMPOTENCY_KEY_RE.test(rawKey)) {
      return apiError('Idempotency-Key tidak valid', 400);
    }
    idempotencyKey = rawKey;
  }
  const requestHash = hashRequest(items, initialPayments);

  try {
    // ── Mode Sandbox / Testing Guard (Localhost Isolation) ──────
    const host = req.headers.get('host') || '';
    const isLocalhost =
      process.env.NODE_ENV !== 'production' ||
      isLocalhostHost(host);

    // ── Pre-fetch paralel (hemat round-trip jaringan DB): replay + shift sendiri + produk + kebijakan diskon aktif ─
    const uniqueProductIds = [...new Set(items.map((i) => i.productId))];
    const todayWibPre = getTodayWib();

    const [replayResult, ownShiftRows, productRows, activeProductPolicies, activeEmpRows] = await Promise.all([
      idempotencyKey ? findReplay(employeeId, idempotencyKey, requestHash) : Promise.resolve(null),
      db
        .select({ id: shifts.id })
        .from(shifts)
        .where(
          and(
            eq(shifts.employeeId, employeeId),
            eq(shifts.status, 'ACTIVE'),
            isNull(shifts.clockOut),
          ),
        )
        .limit(1),
      db
        .select({
          id: products.id,
          name: products.name,
          unit: products.unit,
          costPrice: products.costPrice,
          sellingPrice: products.sellingPrice,
          stockQty: products.stockQty,
        })
        .from(products)
        .where(
          and(
            inArray(products.id, uniqueProductIds),
            eq(products.isActive, true),
            isNull(products.deletedAt),
          ),
        ),
      db
        .select({
          id: discountPolicies.id,
          productId: discountPolicies.productId,
          batchId: discountPolicies.batchId,
          discountPct: discountPolicies.discountPct,
          discountedPrice: discountPolicies.discountedPrice,
          isActive: discountPolicies.isActive,
          validUntil: discountPolicies.validUntil,
        })
        .from(discountPolicies)
        .where(
          and(
            inArray(discountPolicies.productId, uniqueProductIds),
            eq(discountPolicies.isActive, true),
            gte(discountPolicies.validUntil, todayWibPre),
          ),
        ),
      db
        .select({
          id: employees.id,
          fullName: employees.fullName,
          nim: employees.nim,
          isTestAccount: employees.isTestAccount,
        })
        .from(employees)
        .where(and(eq(employees.id, employeeId), eq(employees.isActive, true), isNull(employees.deletedAt)))
        .limit(1),
    ]);

    const activeEmp = activeEmpRows[0];
    if (!activeEmp) {
      return apiError('Akun kasir tidak aktif atau telah dinonaktifkan.', 403);
    }

    if (
      shouldBlockTestMutationInProduction({
        host,
        fullName: activeEmp.fullName,
        nim: activeEmp.nim,
        isTestAccount: activeEmp.isTestAccount,
      })
    ) {
      return NextResponse.json(
        {
          success: false,
          error: PRODUCTION_TEST_BLOCK_MESSAGE,
          code: PRODUCTION_TEST_BLOCK_CODE,
        },
        { status: 403 },
      );
    }

    const isTestingMode: boolean =
      isLocalhost ||
      isTestAccountIdentity({
        fullName: activeEmp.fullName,
        nim: activeEmp.nim,
        isTestAccount: activeEmp.isTestAccount,
      });

    if (replayResult) return replayResult;

    const productIdsWithActiveDiscounts = new Set(activeProductPolicies.map((p) => p.productId));

    // ── Cek shift aktif laci kas (Single Cash Drawer per Shift — Cacat 1 Opsi A) ─
    let activeShiftId: string | null = null;
    const ownShift = ownShiftRows[0];

    if (ownShift) {
      activeShiftId = ownShift.id;
    } else if (isTestingMode) {
      // Di localhost / akun testing: Buat shift sandbox terisolasi otomatis
      // agar 100% TIDAK PERNAH mengadopsi atau menyenggol shift laci toko fisik!
      const [sandboxShift] = await db
        .insert(shifts)
        .values({
          employeeId,
          status: 'ACTIVE',
          modalAwal: '100000.00',
          notes: '[LOCALHOST DEMO SANDBOX] Shift terisolasi khusus pengujian',
          auditFlags: 'NORMAL',
        })
        .returning({ id: shifts.id });
      activeShiftId = sandboxShift.id;
    } else {
      // 2. Cek shift aktif toko yang dibuka oleh rekan shift (<12 jam)
      const [teamShift] = await db
        .select({
          id: shifts.id,
          employeeId: shifts.employeeId,
          clockIn: shifts.clockIn,
          sessionType: shifts.sessionType,
        })
        .from(shifts)
        .where(
          and(
            eq(shifts.status, 'ACTIVE'),
            isNull(shifts.clockOut),
          ),
        )
        .orderBy(desc(shifts.clockIn))
        .limit(1);

      if (teamShift) {
        const shiftClockIn = new Date(teamShift.clockIn);
        const now = new Date();
        const shiftAge = now.getTime() - shiftClockIn.getTime();
        // Ambang batas adopsi shift rekan: maks 4.5 jam DAN tidak boleh lintas sesi Pagi->Siang
        const FOUR_AND_HALF_HOURS = 4.5 * 60 * 60 * 1000;
        const isCrossSession = await isCrossSessionPersistedShift(
          {
            employeeId: teamShift.employeeId,
            clockIn: shiftClockIn,
            sessionType: teamShift.sessionType,
          },
          now,
        );
        if (shiftAge <= FOUR_AND_HALF_HOURS && !isCrossSession) {
          activeShiftId = teamShift.id;
        }
      }
    }

    if (!activeShiftId) {
      await logRejected({
        employeeId,
        itemCount: items.length,
        failedStep: 'PRE_CHECK_SHIFT',
        reason: 'Tidak ada shift kasir yang aktif. Buka shift terlebih dahulu.',
      });
      return apiError('Tidak ada shift kasir yang aktif. Buka shift terlebih dahulu.', 403);
    }

    // ── Validasi produk, kelipatan paket & stok (di luar tx — fail fast sebelum masuk DB tx) ──
    for (const item of items) {
      const prod = productRows.find((p) => p.id === item.productId);
      if (!prod) {
        const msg = `Produk tidak ditemukan: ${item.productId}`;
        await logRejected({ employeeId, shiftId: activeShiftId, itemCount: items.length, failedStep: 'PRE_CHECK_PRODUK', reason: msg });
        return apiError(msg, 400);
      }
      if (!item.discountPolicyId) {
        const step = getProductBundleStep(prod.sellingPrice);
        if (step > 1 && item.qty % step !== 0) {
          const msg = `Produk "${prod.name}" dijual per paket ${step} ${prod.unit} (kelipatan ${step}).`;
          await logRejected({ employeeId, shiftId: activeShiftId, itemCount: items.length, failedStep: 'PRE_CHECK_BUNDLE', reason: msg });
          return apiError(msg, 422);
        }
      }
      if (prod.stockQty < item.qty) {
        const msg = `Stok "${prod.name}" tidak cukup. Tersisa: ${prod.stockQty}`;
        await logRejected({ employeeId, shiftId: activeShiftId, itemCount: items.length, failedStep: 'PRE_CHECK_STOK', reason: msg });
        return apiError(msg, 400);
      }
    }

    // ── Validasi diskon darurat FEFO (jika ada) ──────────────────
    const policyIds = items
      .map((i) => i.discountPolicyId)
      .filter((id): id is string => Boolean(id));

    let activePolicies: Array<{
      id: string;
      productId: string;
      batchId: string | null;
      discountPct: string;
      discountedPrice: number;
      isActive: boolean;
      validUntil: string;
    }> = [];

    if (policyIds.length > 0) {
      const todayWIB = todayWibPre;
      const prefetchedMap = new Map(activeProductPolicies.map((p) => [p.id, p]));
      const missingPolicyIds = policyIds.filter((pid) => !prefetchedMap.has(pid));
      activePolicies =
        missingPolicyIds.length === 0
          ? policyIds.map((pid) => prefetchedMap.get(pid)!)
          : await db
              .select({
                id: discountPolicies.id,
                productId: discountPolicies.productId,
                batchId: discountPolicies.batchId,
                discountPct: discountPolicies.discountPct,
                discountedPrice: discountPolicies.discountedPrice,
                isActive: discountPolicies.isActive,
                validUntil: discountPolicies.validUntil,
              })
              .from(discountPolicies)
              .where(inArray(discountPolicies.id, policyIds));

      for (const item of items) {
        if (item.discountPolicyId) {
          const policy = activePolicies.find((pol) => pol.id === item.discountPolicyId);
          if (!policy) {
            return apiError(`Kebijakan diskon darurat (${item.discountPolicyId}) tidak ditemukan.`, 400);
          }
          if (!policy.isActive) {
            return apiError(`Kebijakan diskon darurat untuk produk ini sudah dinonaktifkan.`, 400);
          }
          if (policy.validUntil < todayWIB) {
            return apiError(`Kebijakan diskon darurat telah kedaluwarsa (${policy.validUntil}).`, 400);
          }
          if (policy.productId !== item.productId) {
            return apiError(`Kebijakan diskon tidak cocok dengan produk yang dipilih.`, 400);
          }
        }
      }
    }

    // ── Hitung total (di luar tx) ──────────────────────────────
    // CATATAN: Harga di sini hanya untuk perhitungan awal / validasi cash.
    // Stok AKAN di-revalidasi ulang di dalam DB transaction (race condition safe).
    let grossAmount = 0;
    let totalHpp = 0;

    // ── Pre-compute effective price per item (termasuk diskon) ──
    // Ini dilakukan di luar .map() agar bisa return apiError jika ada
    // item yang harga efektifnya di bawah HPP (guard nilai minus).
    type EffectiveItem = {
      productId: string;
      productNameSnapshot: string;
      costPriceSnapshot: string;
      sellingPriceSnapshot: string;
      qty: number;
      subtotalCost: number;
      subtotalSell: number;
      discountPolicyId: string | null;
    };

    const effectiveItems: EffectiveItem[] = [];

    for (const item of items) {
      const prod = productRows.find((p) => p.id === item.productId)!;
      const costPrice = parseFloat(String(prod.costPrice));

      let sellingPrice = parseFloat(String(prod.sellingPrice));
      let productName = prod.name;

      let hasOfficialDiscount = false;
      if (item.discountPolicyId) {
        const policy = activePolicies.find((pol) => pol.id === item.discountPolicyId);
        if (policy) {
          hasOfficialDiscount =
            policy.productId === prod.id &&
            policy.isActive &&
            policy.validUntil >= getTodayWib();
          sellingPrice = Number(policy.discountedPrice);
          const pct = Math.round(Number(policy.discountPct));
          productName = `[DISKON ${pct}%] ${prod.name}`;
        }
      }

      // ── GUARD: Harga jual tidak boleh di bawah HPP ─────────────────
      // Root cause nilai minus: kasir menjual produk di bawah harga modal.
      // Aturan Wiramart: sellingPrice >= costPrice (zero-loss policy per unit).
      // Pengecualian: HPP = 0 (produk tanpa HPP terdaftar) atau transaksi memakai
      // Discount Policy resmi yang sudah disetujui Manager/Dosen via Approval Center.
      if (!hasOfficialDiscount && costPrice > 0 && sellingPrice < costPrice) {
        return apiError(
          `Harga jual "${prod.name}" (Rp ${Math.round(sellingPrice).toLocaleString('id-ID')}) ` +
          `tidak memenuhi batas minimum toko. Hubungi Admin Shift atau Manager untuk penyesuaian harga / diskon resmi.`,
          400,
        );
      }

      const subtotalSell = sellingPrice * item.qty;
      const subtotalCost = costPrice * item.qty;

      grossAmount += subtotalSell;
      totalHpp += subtotalCost;

      effectiveItems.push({
        productId: item.productId,
        productNameSnapshot: productName,
        costPriceSnapshot: String(prod.costPrice),
        sellingPriceSnapshot: sellingPrice.toString(),
        qty: item.qty,
        subtotalCost,
        subtotalSell,
        discountPolicyId: item.discountPolicyId ?? null,
      });
    }

    const itemsToInsert = effectiveItems.map((ei) => ({
      ...ei,
      subtotalCost: ei.subtotalCost.toString(),
      subtotalSell: ei.subtotalSell.toString(),
    }));



    const grossProfit = grossAmount - totalHpp;

    // ── Normalisasi & Validasi Pecahan Pembayaran (Split Payment) ──
    let normalizedPayments: Array<{
      paymentMethod: 'CASH' | 'QRIS';
      amount: number;
      cashReceived?: number;
      changeAmount?: number;
    }> = [];

    if (payments && payments.length > 0) {
      normalizedPayments = payments.map((p) => ({ ...p }));
    } else if (paymentMethod) {
      normalizedPayments = [
        {
          paymentMethod,
          amount: grossAmount,
          cashReceived,
        },
      ];
    } else {
      return apiError('Metode pembayaran wajib ditentukan.', 422);
    }

    // 1. Validasi total nominal pembayaran harus tepat sama dengan tagihan (grossAmount)
    const totalPaidAmount = normalizedPayments.reduce((acc, p) => acc + p.amount, 0);
    if (Math.abs(totalPaidAmount - grossAmount) > 0.01) {
      return apiError(
        `Total pembayaran (Rp ${totalPaidAmount.toLocaleString('id-ID')}) tidak cocok dengan tagihan (Rp ${grossAmount.toLocaleString('id-ID')}).`,
        400,
      );
    }

    // 2. Validasi per pecahan metode pembayaran
    let totalCashChange = 0;
    let primaryPaymentMethod: 'CASH' | 'QRIS' = 'CASH';

    const cashPart = normalizedPayments.find((p) => p.paymentMethod === 'CASH');
    const qrisPart = normalizedPayments.find((p) => p.paymentMethod === 'QRIS');

    if (cashPart && !qrisPart) {
      primaryPaymentMethod = 'CASH';
    } else if (qrisPart && !cashPart) {
      primaryPaymentMethod = 'QRIS';
    } else {
      // Kombinasi CASH + QRIS
      primaryPaymentMethod = 'CASH';
    }

    for (const p of normalizedPayments) {
      if (p.paymentMethod === 'QRIS') {
        p.cashReceived = undefined;
        p.changeAmount = undefined;
      } else if (p.paymentMethod === 'CASH') {
        if (p.cashReceived === undefined || p.cashReceived < p.amount) {
          return apiError(
            `Uang tunai diterima (Rp ${(p.cashReceived || 0).toLocaleString('id-ID')}) kurang dari porsi tunai (Rp ${p.amount.toLocaleString('id-ID')}).`,
            400,
          );
        }
        p.changeAmount = p.cashReceived - p.amount;
        totalCashChange += p.changeAmount;
      }
    }

    const changeAmount = cashPart ? totalCashChange : null;
    const cashReceivedTotal = cashPart?.cashReceived ?? null;

    // ─────────────────────────────────────────────────────────────
    // ATOMIC TRANSACTION — semua mutasi dalam satu DB transaction
    // v1.3: Pengurangan stok = satu UPDATE atomik bersyarat per produk.
    // Postgres mengunci baris saat UPDATE; transaksi konkuren menunggu lalu
    // mengevaluasi ulang guard `stock_qty >= qty` terhadap nilai TERBARU.
    // Guard gagal → throw → seluruh transaksi di-rollback (tanpa stok negatif).
    // v1.4: INSERT transaksi lebih dulu agar kunci idempotensi direbut sebelum
    // baris produk dikunci.
    // ─────────────────────────────────────────────────────────────
    // Urutan lock deterministik (by productId) agar 2 transaksi dengan produk
    // sama tetapi urutan scan berbeda tidak saling deadlock.
    const itemsByLockOrder = items
      .map((item, originalIndex) => ({ ...item, originalIndex }))
      .sort((a, b) => {
        if (a.productId !== b.productId) {
          return a.productId < b.productId ? -1 : 1;
        }
        // Prioritaskan item berdiskon agar lebih dulu mengambil batch promonya sebelum item harga normal
        const aDiscountRank = a.discountPolicyId ? 0 : 1;
        const bDiscountRank = b.discountPolicyId ? 0 : 1;
        return aDiscountRank - bDiscountRank;
      });

    const runTransaction = (invoiceNumber: string) =>
      db.transaction(async (tx) => {
        // Step 0: Kunci baris shift (FOR UPDATE) agar transaksi tidak nyelip ke shift yang baru ditutup/di-reset
        const [lockedShift] = await tx
          .select({ id: shifts.id, status: shifts.status })
          .from(shifts)
          .where(eq(shifts.id, activeShiftId))
          .for('update')
          .limit(1);

        if (!lockedShift || lockedShift.status !== 'ACTIVE') {
          throw new Error('SHIFT_CLOSED');
        }

        // Step 1: Insert transaksi (merebut kunci idempotensi bila ada)
        const [newTransaction] = await tx
          .insert(transactions)
          .values({
            invoiceNumber,
            shiftId: activeShiftId,
            employeeId,
            paymentMethod: primaryPaymentMethod,
            status: 'COMPLETED',
            grossAmount: grossAmount.toString(),
            totalHpp: totalHpp.toString(),
            grossProfit: grossProfit.toString(),
            cashReceived: cashReceivedTotal !== null ? cashReceivedTotal.toString() : null,
            changeAmount: changeAmount !== null ? changeAmount.toString() : null,
            idempotencyKey,
            requestHash: idempotencyKey ? requestHash : null,
            isTest: isTestingMode,
          })
          .returning({
            id: transactions.id,
            invoiceNumber: transactions.invoiceNumber,
          });

        // Step 2: Insert semua transaction items (bulk insert) & tangkap ID tiap item untuk audit batch
        const insertedTxItems = await tx
          .insert(transactionItems)
          .values(
            itemsToInsert.map((item) => ({
              ...item,
              transactionId: newTransaction.id,
            })),
          )
          .returning({ id: transactionItems.id });

        // Step 2b: Insert pecahan pembayaran ke transactionPayments (Split Payment)
        await tx.insert(transactionPayments).values(
          normalizedPayments.map((p) => ({
            transactionId: newTransaction.id,
            paymentMethod: p.paymentMethod,
            amount: p.amount.toString(),
            cashReceived: p.cashReceived !== undefined ? p.cashReceived.toString() : null,
            changeAmount: p.changeAmount !== undefined ? p.changeAmount.toString() : null,
          })),
        );

        // Step 2c: Decrement kuota discount_barcodes & increment sold_qty discount_policies
        for (const item of items) {
          if (item.discountPolicyId) {
            const barcodeWhere = item.discountBarcode
              ? and(
                eq(discountBarcodes.policyId, item.discountPolicyId),
                eq(discountBarcodes.barcode, item.discountBarcode),
                gte(discountBarcodes.remainingQty, item.qty),
              )
              : and(
                eq(discountBarcodes.policyId, item.discountPolicyId),
                gte(discountBarcodes.remainingQty, item.qty),
              );

            const updatedBarcode = await tx
              .update(discountBarcodes)
              .set({
                remainingQty: sql`${discountBarcodes.remainingQty} - ${item.qty}`,
              })
              .where(barcodeWhere)
              .returning({ id: discountBarcodes.id });

            if (updatedBarcode.length === 0) {
              throw new Error(`DISCOUNT_DEPLETED:${item.discountPolicyId}`);
            }

            const todayWibPolicy = getTodayWib();
            const updatedPolicy = await tx
              .update(discountPolicies)
              .set({
                soldQty: sql`${discountPolicies.soldQty} + ${item.qty}`,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(discountPolicies.id, item.discountPolicyId),
                  eq(discountPolicies.isActive, true),
                  gte(discountPolicies.validUntil, todayWibPolicy),
                  sql`${discountPolicies.soldQty} + ${item.qty} <= ${discountPolicies.allowedQty}`,
                ),
              )
              .returning({ id: discountPolicies.id });

            if (updatedPolicy.length === 0) {
              throw new Error(`DISCOUNT_DEPLETED:${item.discountPolicyId}`);
            }
          }
        }

        // Step 3: Lock produk & decrement stok atomik lebih dulu (urutan productId deterministik),
        // validasi FEFO + kedaluwarsa (WIB, tanpa bypass PANJANG), prioritaskan stok supplier luar,
        // lalu kurangi batch dengan FOR UPDATE & catat alokasi ke transaction_item_batches
        const todayWib = getTodayWib();
        const txItemBatchRows: Array<{
          transactionItemId: string;
          transactionId: string;
          productId: string;
          batchId: string | null;
          supplierId: string | null;
          qtyDeducted: number;
          unitCostPrice: string;
          unitSellPrice: string;
        }> = [];
        const supplierAlerts: SupplierTransitionAlert[] = [];
        const supplierNameCache = new Map<string, string>();
        let actualTotalHpp = 0;

        for (const item of itemsByLockOrder) {
          const effectiveItem = effectiveItems[item.originalIndex]!;
          const insertedItemRow = insertedTxItems[item.originalIndex]!;
          const itemPolicy = item.discountPolicyId
            ? activePolicies.find((pol) => pol.id === item.discountPolicyId)
            : undefined;

          // 3a. Lock baris produk & decrement total stok secara atomik dengan guard
          const [updatedProd] = await tx
            .update(products)
            .set({
              stockQty: sql`${products.stockQty} - ${item.qty}`,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(products.id, item.productId),
                eq(products.isActive, true),
                isNull(products.deletedAt),
                gte(products.stockQty, item.qty),
              ),
            )
            .returning({
              id: products.id,
              name: products.name,
              unit: products.unit,
              costPrice: products.costPrice,
              stockQty: products.stockQty,
            });

          if (!updatedProd) {
            // Bedakan penyebab agar pesan ke kasir akurat
            const [fresh] = await tx
              .select({ name: products.name, stockQty: products.stockQty })
              .from(products)
              .where(
                and(
                  eq(products.id, item.productId),
                  eq(products.isActive, true),
                  isNull(products.deletedAt),
                ),
              )
              .limit(1);
            if (!fresh) throw new Error(`PRODUCT_NOT_FOUND:${item.productId}`);
            throw new Error(`INSUFFICIENT_STOCK:${fresh.name}:${fresh.stockQty}`);
          }

          // 3b. Ambil seluruh batch aktif produk ini dengan row lock FOR UPDATE
          const allActiveBatches = await tx
            .select({
              id: stockBatches.id,
              currentQty: stockBatches.currentQty,
              expiryDate: stockBatches.expiryDate,
              expiryClass: stockBatches.expiryClass,
              supplierId: stockBatches.supplierId,
              costPrice: stockBatches.costPrice,
              createdAt: stockBatches.createdAt,
            })
            .from(stockBatches)
            .where(
              and(
                eq(stockBatches.productId, item.productId),
                gt(stockBatches.currentQty, 0),
              ),
            )
            .orderBy(asc(stockBatches.expiryDate), asc(stockBatches.createdAt), asc(stockBatches.id))
            .for('update');

          const stockQtyBefore = updatedProd.stockQty + item.qty;
          const totalActiveBatchQty = allActiveBatches.reduce((sum, b) => sum + b.currentQty, 0);
          const unbatchedQty = Math.max(0, stockQtyBefore - totalActiveBatchQty);

          // Blokir seluruh batch yang melewati expiryDate (termasuk class PANJANG tanpa bypass)
          const validBatches = allActiveBatches.filter(
            (b) => !b.expiryDate || b.expiryDate >= todayWib,
          );
          const validBatchQty = validBatches.reduce((sum, b) => sum + b.currentQty, 0);
          const sellableQty = validBatchQty + unbatchedQty;

          if (item.qty > sellableQty) {
            throw new Error(`EXPIRED_PRODUCT:${updatedProd.name}:${sellableQty}`);
          }

          const fallbackUnitCost = Math.max(0, parseFloat(String(updatedProd.costPrice)));
          const unitSellPrice = parseFloat(effectiveItem.sellingPriceSnapshot);

          // 3c. Konsumsi stok dari batch VALID: Prioritas Supplier Luar -> FEFO -> Stok Wiramart
          const validBatchIds = validBatches.map((b) => b.id);
          const discountedBatchIds = new Set<string>();
          const hasPossibleDiscount =
            validBatchIds.length > 0 &&
            (Boolean(itemPolicy) || productIdsWithActiveDiscounts.has(item.productId));
          const activeBatchPolicies = hasPossibleDiscount
            ? await tx
                .select({
                  id: discountPolicies.id,
                  batchId: discountPolicies.batchId,
                  allowedQty: discountPolicies.allowedQty,
                  soldQty: discountPolicies.soldQty,
                })
                .from(discountPolicies)
                .where(
                  and(
                    inArray(discountPolicies.batchId, validBatchIds),
                    eq(discountPolicies.isActive, true),
                    gte(discountPolicies.validUntil, todayWib),
                  ),
                )
            : [];

          for (const row of activeBatchPolicies) {
            if (row.soldQty < row.allowedQty) {
              discountedBatchIds.add(row.batchId);
            }
          }

          const sortedBatches = sortBatchesWithSupplierPriority(validBatches, {
            targetDiscountBatchId: itemPolicy?.batchId ?? null,
            discountedBatchIds,
          });

          // Ambil nama supplier hanya bila ada batch supplier luar aktif & belum ter-cache (zero overhead untuk stok normal)
          const externalSupplierIds = Array.from(
            new Set(
              sortedBatches
                .map((b) => b.supplierId)
                .filter((sid): sid is string => Boolean(sid)),
            ),
          );
          const missingSupplierIds = externalSupplierIds.filter((sid) => !supplierNameCache.has(sid));
          if (missingSupplierIds.length > 0) {
            const supRows = await tx
              .select({ id: suppliers.id, name: suppliers.name })
              .from(suppliers)
              .where(inArray(suppliers.id, missingSupplierIds));
            for (const s of supRows) {
              supplierNameCache.set(s.id, s.name);
            }
          }
          const supplierNameMap = new Map<string, string>();
          for (const sid of externalSupplierIds) {
            const cachedName = supplierNameCache.get(sid);
            if (cachedName) {
              supplierNameMap.set(sid, cachedName);
            }
          }

          const plan = planBatchDeductions({
            productId: item.productId,
            productName: updatedProd.name,
            unit: updatedProd.unit,
            qty: item.qty,
            sortedBatches,
            unbatchedOwnQty: unbatchedQty,
            fallbackUnitCost,
            unitSellPrice,
            supplierNameMap,
          });

          for (const ded of plan.deductions) {
            if (ded.batchId) {
              const [updatedBatch] = await tx
                .update(stockBatches)
                .set({
                  currentQty: sql`${stockBatches.currentQty} - ${ded.qtyDeducted}`,
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(stockBatches.id, ded.batchId),
                    gte(stockBatches.currentQty, ded.qtyDeducted),
                  ),
                )
                .returning({
                  id: stockBatches.id,
                  currentQty: stockBatches.currentQty,
                });

              if (!updatedBatch) {
                throw new Error(`INSUFFICIENT_STOCK:${updatedProd.name}:${updatedProd.stockQty}`);
              }

              // Sinkronkan sisa kuota barcode & policy diskon jika batch terpakai
              const linkedPolicies = activeBatchPolicies.filter((p) => p.batchId === ded.batchId);
              if (linkedPolicies.length > 0) {
                const policyIdsForBatch = linkedPolicies.map((p) => p.id);
                await tx
                  .update(discountBarcodes)
                  .set({
                    remainingQty: sql`LEAST(${discountBarcodes.remainingQty}, ${updatedBatch.currentQty})`,
                    ...(updatedBatch.currentQty <= 0 ? { isActive: false } : {}),
                  })
                  .where(
                    and(
                      inArray(discountBarcodes.policyId, policyIdsForBatch),
                      eq(discountBarcodes.isActive, true),
                    ),
                  );

                if (updatedBatch.currentQty <= 0) {
                  await tx
                    .update(discountPolicies)
                    .set({
                      isActive: false,
                      updatedAt: new Date(),
                    })
                    .where(
                      and(
                        inArray(discountPolicies.id, policyIdsForBatch),
                        eq(discountPolicies.isActive, true),
                      ),
                    );
                } else if (!itemPolicy) {
                  await tx
                    .update(discountPolicies)
                    .set({
                      allowedQty: sql`LEAST(${discountPolicies.allowedQty}, ${discountPolicies.soldQty} + ${updatedBatch.currentQty})`,
                      updatedAt: new Date(),
                    })
                    .where(
                      and(
                        inArray(discountPolicies.id, policyIdsForBatch),
                        eq(discountPolicies.isActive, true),
                      ),
                    );
                }
              }
            }

            txItemBatchRows.push({
              transactionItemId: insertedItemRow.id,
              transactionId: newTransaction.id,
              productId: item.productId,
              batchId: ded.batchId,
              supplierId: ded.supplierId,
              qtyDeducted: ded.qtyDeducted,
              unitCostPrice: ded.unitCostPrice.toFixed(2),
              unitSellPrice: ded.unitSellPrice.toFixed(2),
            });
          }

          actualTotalHpp += plan.actualSubtotalCost;
          if (plan.supplierAlerts.length > 0) {
            supplierAlerts.push(...plan.supplierAlerts);
          }

          // Sinkronkan HPP item jika batch aktual (mis. supplier luar) memiliki HPP berbeda dari master produk
          if (Math.abs(plan.actualSubtotalCost - effectiveItem.subtotalCost) > 0.01) {
            await tx
              .update(transactionItems)
              .set({
                costPriceSnapshot: plan.actualWeightedUnitCost.toFixed(2),
                subtotalCost: plan.actualSubtotalCost.toFixed(2),
              })
              .where(eq(transactionItems.id, insertedItemRow.id));
          }
        }

        // Step 3d: Simpan jejak deduksi per batch (untuk rekap setoran supplier & VOID presisi)
        if (txItemBatchRows.length > 0) {
          await tx.insert(transactionItemBatches).values(txItemBatchRows);
        }

        // Step 3e: Sinkronkan header HPP & laba kotor jika HPP batch aktual berbeda dari master produk
        const roundedActualHpp = Math.round(actualTotalHpp * 100) / 100;
        if (Math.abs(roundedActualHpp - totalHpp) > 0.01) {
          const actualGrossProfit = Math.round((grossAmount - roundedActualHpp) * 100) / 100;
          await tx
            .update(transactions)
            .set({
              totalHpp: roundedActualHpp.toFixed(2),
              grossProfit: actualGrossProfit.toFixed(2),
              updatedAt: new Date(),
            })
            .where(eq(transactions.id, newTransaction.id));
        }

        return {
          ...newTransaction,
          supplierAlerts,
        };
      });

    // ─────────────────────────────────────────────────────────────
    // EKSEKUSI TRANSAKSI + LOG COMMIT / ROLLBACK EKSPLISIT
    //
    // Pola identik dengan Prisma $transaction:
    //   try {
    //     await db.transaction(...)  ← BEGIN otomatis oleh Drizzle/PG
    //     console.log('COMMIT')      ← hanya jika TIDAK ada error
    //   } catch (err) {
    //     console.log('ROLLBACK')    ← hanya jika ADA error (otomatis oleh PG)
    //   }
    // ─────────────────────────────────────────────────────────────
    // ─────────────────────────────────────────────────────────────
    // JEJAK TRANSAKSI (Append-Only Event Log)
    // Mencatat fase STARTED → COMMITTED / ROLLED_BACK sebagai baris terpisah
    // DI LUAR db.transaction() agar bukti STARTED & ROLLED_BACK tetap
    // tersimpan permanen di Supabase (tidak tertimpa atau ikut ter-rollback).
    // ─────────────────────────────────────────────────────────────
    const logId = randomUUID();
    const startedAt = new Date();
    const baseLogFields = {
      employeeId,
      shiftId: activeShiftId ?? undefined,
      itemCount: items.length,
      grossAmount: grossAmount.toString(),
      paymentMethod: primaryPaymentMethod,
      createdAt: startedAt,
    };

    // ── 🟡 STARTED: baris permanen bukti "memulai transaksi" sebelum BEGIN ──
    await db.insert(transactionLogs).values({
      id: logId,
      ...baseLogFields,
      invoiceAttempt: null, // belum punya invoice — dibuat di dalam tx
      attemptNumber: 1,
      outcome: 'STARTED',
      transactionId: null,
      rollbackReason: null,
    });
    console.log(`\n[AUDIT LOG] 🟡 STARTED — baris log awal tercatat di transaction_logs (logId: ${logId})`);

    let result: Awaited<ReturnType<typeof runTransaction>> | undefined;
    for (let attempt = 1; attempt <= MAX_INVOICE_ATTEMPTS; attempt++) {
      const invoiceNumber = generateInvoiceNumber();

      // ── 🟡 BEGIN / START TRANSACTION ────────────────────────────
      // Drizzle/PostgreSQL otomatis mengirim perintah BEGIN ke DB.
      // Semua operasi INSERT + UPDATE di bawah bersifat ATOMIC.
      console.log(`[DB TRANSACTION] 🟡 START TRANSACTION (BEGIN) — memulai blok atomik...`);
      console.log(`  Invoice : ${invoiceNumber}`);
      console.log(`  Items   : ${items.length} produk | Total: Rp ${grossAmount.toLocaleString('id-ID')} | Metode: ${primaryPaymentMethod}`);

      try {
        result = await runTransaction(invoiceNumber);

        // ── ✅ COMMIT ──────────────────────────────────────────────
        // runTransaction() resolve tanpa error → Drizzle/PostgreSQL
        // mengirim perintah COMMIT. Data TERSIMPAN PERMANEN ke DB.
        console.log(`[DB TRANSACTION] ✅ COMMIT — transaksi berhasil!`);
        console.log(`  Transaction ID : ${result.id}`);
        console.log(`  Invoice        : ${result.invoiceNumber}`);
        console.log(`  Status         : COMPLETED — data tersimpan permanen di Supabase`);
        console.log(`  Stok produk    : berhasil dikurangi secara atomik\n`);

        // ── Catat COMMIT sebagai event log baru (tetap mempertahankan baris STARTED) ──
        // Dibungkus try/catch terpisah agar kegagalan tulis log TIDAK memicu ROLLBACK palsu.
        try {
          await db.insert(transactionLogs).values({
            ...baseLogFields,
            outcome: 'COMMITTED',
            transactionId: result.id,
            invoiceAttempt: result.invoiceNumber,
            attemptNumber: attempt,
            rollbackReason: null,
            failedStep: null,
            finishedAt: new Date(),
          });
          console.log(`  [AUDIT LOG] ✅ Dicatat ke tabel transaction_logs (outcome: COMMITTED)\n`);
        } catch (logErr) {
          console.error('  [AUDIT LOG] Gagal mencatat log commit:', logErr);
        }

        break;

      } catch (err) {
        // ── ❌ ROLLBACK ────────────────────────────────────────────
        // runTransaction() throw error → Drizzle/PostgreSQL otomatis
        // mengirim perintah ROLLBACK. SEMUA INSERT + UPDATE dibatalkan.
        // Data transaksi, item, & stok TIDAK JADI tersimpan ke DB.
        const rollbackMsg = (err as { message?: string })?.message ?? 'Error tidak diketahui';
        console.error(`[DB TRANSACTION] ❌ ROLLBACK — transaksi dibatalkan! (percobaan ke-${attempt})`);
        console.error(`  Alasan : ${rollbackMsg}`);
        console.error(`  Status : TIDAK ADA data yang tersimpan ke DB`);
        console.error(`  Stok   : TIDAK BERKURANG — rollback atomik oleh PostgreSQL\n`);

        // ── Catat ROLLBACK sebagai event log baru (tetap mempertahankan baris STARTED) ──
        // Karena tx utama sudah di-rollback, INSERT terpisah ini tetap tersimpan.
        // Bukti nyata di Supabase: SELECT * FROM transaction_logs WHERE outcome='ROLLED_BACK'
        try {
          await db.insert(transactionLogs).values({
            ...baseLogFields,
            outcome: 'ROLLED_BACK',
            invoiceAttempt: invoiceNumber,
            attemptNumber: attempt,
            transactionId: null,
            rollbackReason: rollbackMsg.substring(0, 500),
            failedStep: deriveFailedStep(rollbackMsg),
            finishedAt: new Date(),
          });
          console.error(`  [AUDIT LOG] ❌ Dicatat ke tabel transaction_logs (outcome: ROLLED_BACK)\n`);
        } catch (logErr) {
          console.error('  [AUDIT LOG] Gagal mencatat log rollback:', logErr);
        }

        if (readPgCode(err) === '23505') {
          if (idempotencyKey) {
            const replay = await findReplay(employeeId, idempotencyKey, requestHash);
            if (replay) return replay;
          }
          if (attempt < MAX_INVOICE_ATTEMPTS) continue;
        }
        throw err;
      }
    }
    if (!result) {
      return apiError('Transaksi gagal. Silakan coba lagi.', 500);
    }

    revalidateOrderKatalog();

    return apiOk(
      {
        transactionId: result.id,
        invoiceNumber: result.invoiceNumber,
        grossAmount,
        changeAmount,
        paymentMethod: primaryPaymentMethod,
        payments: normalizedPayments,
        supplierAlerts: result.supplierAlerts,
      },
      201,
    );
  } catch (err) {
    const errObj = err as { code?: string; message?: unknown };
    const errMsg = typeof errObj?.message === 'string' ? errObj.message : '';

    // Deteksi koneksi offline / Wi-Fi mati saat transaksi
    if (
      errObj?.code === 'ENOTFOUND' ||
      errObj?.code === 'ECONNRESET' ||
      errMsg.includes('ENOTFOUND') ||
      errMsg.includes('ECONNRESET') ||
      errMsg.includes('Failed query')
    ) {
      console.warn('[API /kasir/transaksi] Database offline / Network disconnect:', errMsg);
      return apiError('Koneksi internet terputus. Transaksi otomatis dibatalkan.', 503);
    }

    // Unique constraint violation yang tidak terselesaikan (invoice bentrok berulang)
    if (readPgCode(err) === '23505') {
      return apiError('Nomor invoice duplikat. Silakan coba lagi.', 503);
    }

    // Handle race condition: stok berubah di antara pre-check dan tx
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string') {
      if (message.startsWith('SHIFT_CLOSED')) {
        return apiError(
          'Shift kasir sudah ditutup atau di-reset saat transaksi diproses. Muat ulang halaman untuk membuka shift baru.',
          409,
        );
      }
      if (message.startsWith('DISCOUNT_DEPLETED')) {
        return apiError(
          'Kuota barcode diskon darurat untuk item ini sudah habis terpakai oleh transaksi lain.',
          400,
        );
      }
      if (message.startsWith('EXPIRED_PRODUCT')) {
        const parts = message.split(':');
        const prodName = parts[1] ?? 'produk';
        const sellable = parts[2];
        const detail =
          sellable !== undefined
            ? ` (sisa stok layak jual non-kedaluwarsa: ${sellable} unit)`
            : '';
        return apiError(
          `Produk "${prodName}" memiliki stok yang sudah kedaluwarsa${detail} dan diblokir untuk dijual. Segera serahkan ke Kepala Gudang untuk write-off.`,
          400,
        );
      }
      if (message.startsWith('PRODUCT_NOT_FOUND')) {
        return apiError('Produk tidak ditemukan atau sudah dihapus.', 400);
      }
      if (message.startsWith('INSUFFICIENT_STOCK')) {
        const parts = message.split(':');
        const prodName = parts[1] ?? 'produk';
        const remaining = parts[2] ?? '0';
        return apiError(
          `Stok "${prodName}" tidak cukup. Tersisa: ${remaining} (diperbarui real-time).`,
          400,
        );
      }
    }

    console.error('Error saat memproses transaksi:', err);
    return apiError('Transaksi gagal. Silakan coba lagi.', 500);
  }
}
