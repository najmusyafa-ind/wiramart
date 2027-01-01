/**
 * Read-Only Production Invariants & Schema Verification Suite — Smartkasir Perwira
 *
 * Seluruh query database bersifat READ-ONLY (hanya SELECT) dan aman dijalankan terhadap
 * database Production (.env.local / ref pzppldiswknbihondojq).
 *
 * Pengujian write / rollback / race-condition tetap diisolasi pada script:
 *   `npm run test:staging` -> `src/__tests__/transaksi-tcl-and-invariants.test.ts` (.env.staging)
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { db } from '@/lib/db/client';
import { sql } from 'drizzle-orm';
import { evaluateShiftCashState } from '@/lib/services/shiftShortageService';
import {
  resolveShiftSessionWithContext,
  isCrossSessionPersistedShift,
} from '@/lib/services/activeShiftService';
import {
  computeAttendanceLateness,
  shouldSkipAutoAlphaForScheduleUpdate,
} from '@/lib/services/attendanceLatenessService';
import {
  getLateDisciplineFactor,
  computeAttendanceDisciplineScore,
  classifyShiftDrawerAudit,
} from '@/lib/finance/report';
import { isWithinDuplicateRestockWindow } from '@/lib/services/warehouseService';
import {
  filterSweepablePerishableProducts,
  isBatchProtectedForToday,
} from '@/lib/services/perishableSweepService';
import {
  canSkipExpiryForCategory,
  requiresExpiryDate,
  canCategoryBePerishable,
} from '@/lib/utils/expiryPolicy';
import { ProposeNewProductSchema } from '@/lib/services/stockReceiveService';
import {
  evaluateOpeningSerahTerima,
  findRecentDuplicateKasGerak,
} from '@/lib/services/shiftGuardService';
import {
  buildSeasonalPrePaintScript,
  isIdulfitriWindow,
  msUntilNextWibMidnight,
  resolveActiveSeason,
  resolveSeasonalVisualMode,
  SEASON_CONFIGS,
  toWibYmd,
} from '@/lib/utils/seasonalTheme';
import {
  buildWiramartJsonLd,
  getPublicSiteUrl,
  isIndexingEnabled,
  isPublicIndexablePath,
} from '@/lib/utils/seo';
import {
  getActiveSupplierPriorityByProducts,
  getSupplierSalesRecap,
  planBatchDeductions,
  sortBatchesWithSupplierPriority,
} from '@/lib/services/supplierPriorityService';
import { StockMutationReportService } from '@/lib/services/stockMutationReportService';
import { TEST_ACCOUNT_NIMS } from '@/lib/utils/testAccountGuard';

const dbUrl = process.env.DATABASE_URL || '';
if (!dbUrl) {
  throw new Error('FATAL GUARD: DATABASE_URL kosong — pastikan menjalankan dengan --env-file=.env.local');
}
if (!dbUrl.includes('pzppldiswknbihondojq')) {
  throw new Error(
    'FATAL GUARD: `npm test` harus mengarah ke database PRODUCTION (pzppldiswknbihondojq). Gunakan `npm run test:staging` untuk Staging.',
  );
}

function hashRequest(
  items: ReadonlyArray<{ productId: string; qty: number; discountPolicyId?: string }>,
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

function deriveFailedStep(msg: string): string {
  if (msg.startsWith('INSUFFICIENT_STOCK')) return 'KURANGI_STOK';
  if (msg.startsWith('PRODUCT_NOT_FOUND')) return 'VALIDASI_PRODUK';
  if (msg.includes('transaction_items')) return 'INSERT_ITEM';
  if (msg.includes('transaction_payments')) return 'INSERT_PAYMENT';
  if (msg.includes('stock_batches')) return 'UPDATE_BATCH';
  if (msg.includes('transactions')) return 'INSERT_TX';
  return 'UNKNOWN';
}

describe('1. Unit Tests — Idempotensi & Klasifikasi TCL', () => {
  it('menghasilkan SHA-256 hash identik meskipun urutan item dibalik', () => {
    const h1 = hashRequest(
      [
        { productId: 'prod-b', qty: 2 },
        { productId: 'prod-a', qty: 1 },
      ],
      [{ paymentMethod: 'CASH', amount: 15000, cashReceived: 20000 }],
    );
    const h2 = hashRequest(
      [
        { productId: 'prod-a', qty: 1 },
        { productId: 'prod-b', qty: 2 },
      ],
      [{ paymentMethod: 'CASH', amount: 15000, cashReceived: 20000 }],
    );
    assert.equal(h1, h2);
    assert.equal(h1.length, 64);
  });

  it('menghasilkan hash berbeda jika kuantitas atau metode bayar berubah', () => {
    const h1 = hashRequest(
      [{ productId: 'prod-a', qty: 1 }],
      [{ paymentMethod: 'QRIS', amount: 5000 }],
    );
    const h2 = hashRequest(
      [{ productId: 'prod-a', qty: 2 }],
      [{ paymentMethod: 'QRIS', amount: 5000 }],
    );
    assert.notEqual(h1, h2);
  });

  it('memetakan pesan error ke kode failed_step dengan akurat', () => {
    assert.equal(deriveFailedStep('INSUFFICIENT_STOCK:Aqua:0'), 'KURANGI_STOK');
    assert.equal(deriveFailedStep('PRODUCT_NOT_FOUND:123'), 'VALIDASI_PRODUK');
    assert.equal(deriveFailedStep('insert into "transaction_items" failed'), 'INSERT_ITEM');
    assert.equal(deriveFailedStep('something else'), 'UNKNOWN');
  });

  it('Opsi A presensi: toleransi 30 mnt (07:30 -> batas 08:00), telat dihitung setelah batas & -3% per blok 5 mnt (maks 50%)', () => {
    const cases = [
      { hhmm: 7 * 60 + 30, status: 'HADIR', late: 0, penalty: 0 },
      { hhmm: 8 * 60 + 0, status: 'HADIR', late: 0, penalty: 0 },
      { hhmm: 8 * 60 + 1, status: 'TELAT', late: 1, penalty: 3 },
      { hhmm: 8 * 60 + 5, status: 'TELAT', late: 5, penalty: 3 },
      { hhmm: 8 * 60 + 6, status: 'TELAT', late: 6, penalty: 6 },
      { hhmm: 8 * 60 + 10, status: 'TELAT', late: 10, penalty: 6 },
      { hhmm: 8 * 60 + 15, status: 'TELAT', late: 15, penalty: 9 },
      { hhmm: 8 * 60 + 30, status: 'TELAT', late: 30, penalty: 18 },
      { hhmm: 9 * 60 + 0, status: 'TELAT', late: 60, penalty: 36 },
      { hhmm: 9 * 60 + 25, status: 'TELAT', late: 85, penalty: 50 },
    ] as const;

    for (const tc of cases) {
      const att = computeAttendanceLateness({
        clockInMinutesWib: tc.hhmm,
        slotStart: '07:30',
        toleranceMinutes: 30,
      });
      assert.equal(att.status, tc.status);
      assert.equal(att.lateMinutes, tc.late);
      const disc = getLateDisciplineFactor('2026-11-24', att.lateMinutes);
      assert.equal(disc.penaltyPercent, tc.penalty);
    }

    // Pelindung serah terima Shift Siang: Shift Pagi tutup 11:45 -> batas Siang bergeser 11:45 + 30 = 12:15
    const siangOnTime = computeAttendanceLateness({
      clockInMinutesWib: 12 * 60 + 15,
      slotStart: '11:30',
      toleranceMinutes: 30,
      morningShiftClockOutMinutes: [11 * 60 + 45],
    });
    assert.equal(siangOnTime.status, 'HADIR');
    assert.equal(siangOnTime.lateMinutes, 0);

    // Pengganti (Badal) tidak pernah dihitung telat
    const badal = computeAttendanceLateness({
      clockInMinutesWib: 9 * 60 + 0,
      slotStart: '07:30',
      toleranceMinutes: 30,
      isSubstitute: true,
    });
    assert.equal(badal.status, 'PENGGANTI');
    assert.equal(badal.lateMinutes, 0);

    // Kompatibilitas historis Era 2 (Oktober < 2026-11-01) tetap floor(m/5) * 3%
    const era2 = getLateDisciplineFactor('2026-10-30', 16);
    assert.equal(era2.penaltyPercent, 9);
  });

  it('resolusi sesi Shift Siang buka awal (09:45–11:14 WIB) tidak bentrok dengan Shift Pagi', () => {
    // 07:44 WIB -> pasti Pagi
    assert.equal(
      resolveShiftSessionWithContext({ clockIn: new Date('2026-11-24T07:44:00+07:00') }),
      'Pagi',
    );
    // 10:56 WIB milik kasir jadwal Siang (11:30) -> Siang (kasus Tisya 24 Nov)
    assert.equal(
      resolveShiftSessionWithContext({
        clockIn: new Date('2026-11-24T10:56:25+07:00'),
        ownerScheduledSlotStart: '11:30',
        hasClosedMorningShiftEarlier: true,
      }),
      'Siang',
    );
    // 10:47 WIB milik kasir jadwal Pagi (07:30) -> tetap Pagi meski Shift Pagi utama sudah tutup
    assert.equal(
      resolveShiftSessionWithContext({
        clockIn: new Date('2026-11-24T10:47:40+07:00'),
        ownerScheduledSlotStart: '07:30',
        hasClosedMorningShiftEarlier: true,
      }),
      'Pagi',
    );
    // 10:56 WIB kasir badal tanpa jadwal hari itu setelah Shift Pagi tutup -> Siang
    assert.equal(
      resolveShiftSessionWithContext({
        clockIn: new Date('2026-11-24T10:56:25+07:00'),
        ownerScheduledSlotStart: null,
        hasClosedMorningShiftEarlier: true,
      }),
      'Siang',
    );
    // 11:20 WIB -> pasti Siang
    assert.equal(
      resolveShiftSessionWithContext({ clockIn: new Date('2026-11-24T11:20:00+07:00') }),
      'Siang',
    );
    // Kolom eksplisit sessionType ('PAGI' | 'SIANG') selalu menjadi SSOT utama
    assert.equal(
      resolveShiftSessionWithContext({
        clockIn: new Date('2026-11-25T10:18:46+07:00'),
        sessionType: 'SIANG',
      }),
      'Siang',
    );
    assert.equal(
      resolveShiftSessionWithContext({
        clockIn: new Date('2026-11-25T11:25:00+07:00'),
        sessionType: 'PAGI',
      }),
      'Pagi',
    );
    // Oper shift 2 Nov (10:47–15:04, ada shift pagi lebih awal & tutup >= 14:00) -> Siang
    assert.equal(
      resolveShiftSessionWithContext({
        clockIn: new Date('2026-11-02T10:47:47+07:00'),
        clockOut: new Date('2026-11-02T15:04:55+07:00'),
        ownerScheduledSlotStart: '07:30',
        hasClosedMorningShiftEarlier: true,
      }),
      'Siang',
    );
  });

  it('isCrossSessionPersistedShift tidak menutup paksa Shift Siang buka awal (< 11:15 WIB) saat rekan siang masuk', async () => {
    // Shift Siang dibuka awal 10:45 WIB -> rekan siang login 10:55 WIB (sebelum 11:15) -> BUKAN lintas sesi
    assert.equal(
      await isCrossSessionPersistedShift(
        {
          employeeId: 'emp-a',
          clockIn: new Date('2026-11-27T10:45:00+07:00'),
          sessionType: 'SIANG',
        },
        new Date('2026-11-27T10:55:00+07:00'),
      ),
      false,
    );
    // Shift Siang dibuka awal 10:45 WIB -> rekan siang login 12:10 WIB -> BUKAN lintas sesi
    assert.equal(
      await isCrossSessionPersistedShift(
        {
          employeeId: 'emp-a',
          clockIn: new Date('2026-11-27T10:45:00+07:00'),
          sessionType: 'SIANG',
        },
        new Date('2026-11-27T12:10:00+07:00'),
      ),
      false,
    );
    // Shift Pagi buka 07:45 WIB lupa tutup -> kasir siang login 11:20 WIB -> LINTAS SESI
    assert.equal(
      await isCrossSessionPersistedShift(
        {
          employeeId: 'emp-a',
          clockIn: new Date('2026-11-27T07:45:00+07:00'),
          sessionType: 'PAGI',
        },
        new Date('2026-11-27T11:20:00+07:00'),
      ),
      true,
    );
    // Shift Pagi buka 07:45 WIB lupa tutup -> kasir siang buka awal eksplisit 'SIANG' jam 11:00 -> LINTAS SESI
    assert.equal(
      await isCrossSessionPersistedShift(
        {
          employeeId: 'emp-a',
          clockIn: new Date('2026-11-27T07:45:00+07:00'),
          sessionType: 'PAGI',
        },
        new Date('2026-11-27T11:00:00+07:00'),
        'SIANG',
      ),
      true,
    );
  });

  it('penjaga cron PASS 2 mencegah jadwal baru yang diinput malam hari memberi TIDAK_HADIR surut', () => {
    const slotEnd19Nov = new Date('2026-11-19T11:30:00+07:00').getTime();
    const slotEnd26Nov = new Date('2026-11-26T11:30:00+07:00').getTime();
    const updated19NovEvening = new Date('2026-11-19T20:28:46+07:00');
    const created19NovEvening = new Date('2026-11-19T20:28:46+07:00');

    // Jadwal Kamis Pagi baru dimasukkan 19 Nov 20:28 WIB -> WAJIB di-skip untuk 19 Nov
    assert.equal(
      shouldSkipAutoAlphaForScheduleUpdate({
        slotEndEpoch: slotEnd19Nov,
        createdAt: created19NovEvening,
        updatedAt: updated19NovEvening,
      }),
      true,
    );
    // Untuk minggu berikutnya (26 Nov 11:30 WIB), jadwal sudah berlaku sebelumnya -> TIDAK di-skip
    assert.equal(
      shouldSkipAutoAlphaForScheduleUpdate({
        slotEndEpoch: slotEnd26Nov,
        createdAt: created19NovEvening,
        updatedAt: updated19NovEvening,
      }),
      false,
    );
  });

  it('sapu makanan harian melindungi stok chiller resmi (expiryDate >= todayWib) dan menyapu sisa kedaluwarsa', () => {
    const todayWib = '2026-11-27';
    assert.equal(isBatchProtectedForToday('2026-11-27', todayWib), true);
    assert.equal(isBatchProtectedForToday('2026-11-28', todayWib), true);
    assert.equal(isBatchProtectedForToday('2026-11-26', todayWib), false);
    assert.equal(isBatchProtectedForToday(null, todayWib), false);

    const candidates = [
      { id: 'roti-chiller', stockQty: 2, unit: 'pcs', perishableType: 'KONSINYASI' },
      { id: 'dimsum-expired', stockQty: 2, unit: 'pcs', perishableType: 'KONSINYASI' },
      { id: 'klepon-nobatch', stockQty: 3, unit: 'pcs', perishableType: 'KONSINYASI' },
    ];
    const activeBatches = [
      { productId: 'roti-chiller', currentQty: 2, expiryDate: '2026-11-27' },
      { productId: 'dimsum-expired', currentQty: 2, expiryDate: '2026-11-26' },
      { productId: 'klepon-nobatch', currentQty: 0, expiryDate: '2026-11-27' },
    ];

    const sweepIds = filterSweepablePerishableProducts(candidates, activeBatches, todayWib).map((c) => c.id);
    assert.deepEqual(sweepIds, ['dimsum-expired', 'klepon-nobatch']);
  });
});

describe('2. Invarian & Normalisasi Database Production (Read-Only)', () => {
  it('tidak ada produk atau batch dengan stok negatif', async () => {
    const res = await db.execute<{ neg_prod: number; neg_batch: number }>(sql`
      SELECT
        (SELECT count(*)::int FROM public.products WHERE stock_qty < 0) AS neg_prod,
        (SELECT count(*)::int FROM public.stock_batches WHERE current_qty < 0) AS neg_batch
    `);
    assert.equal(res[0].neg_prod, 0, 'Tidak boleh ada produk dengan stock_qty < 0');
    assert.equal(res[0].neg_batch, 0, 'Tidak boleh ada stock_batches dengan current_qty < 0');
  });

  it('tidak ada orphan foreign key di transaction_items, transaction_payments, dan transaction_logs', async () => {
    const res = await db.execute<{
      orphan_items: number;
      orphan_payments: number;
      orphan_log_tx: number;
      orphan_log_shift: number;
    }>(sql`
      SELECT
        (SELECT count(*)::int FROM public.transaction_items ti LEFT JOIN public.transactions t ON t.id = ti.transaction_id WHERE t.id IS NULL) AS orphan_items,
        (SELECT count(*)::int FROM public.transaction_payments tp LEFT JOIN public.transactions t ON t.id = tp.transaction_id WHERE t.id IS NULL) AS orphan_payments,
        (SELECT count(*)::int FROM public.transaction_logs tl LEFT JOIN public.transactions t ON t.id = tl.transaction_id WHERE tl.transaction_id IS NOT NULL AND t.id IS NULL) AS orphan_log_tx,
        (SELECT count(*)::int FROM public.transaction_logs tl LEFT JOIN public.shifts s ON s.id = tl.shift_id WHERE tl.shift_id IS NOT NULL AND s.id IS NULL) AS orphan_log_shift
    `);
    assert.equal(res[0].orphan_items, 0);
    assert.equal(res[0].orphan_payments, 0);
    assert.equal(res[0].orphan_log_tx, 0);
    assert.equal(res[0].orphan_log_shift, 0);
  });

  it('konsistensi 3NF: gross_amount header selalu sama dengan SUM(transaction_items.subtotal_sell)', async () => {
    const res = await db.execute<{ mismatch_count: number }>(sql`
      SELECT count(*)::int AS mismatch_count
      FROM (
        SELECT t.id, t.gross_amount, COALESCE(SUM(ti.subtotal_sell), 0) AS sum_items
        FROM public.transactions t
        JOIN public.transaction_items ti ON ti.transaction_id = t.id
        GROUP BY t.id, t.gross_amount
        HAVING ABS(t.gross_amount - COALESCE(SUM(ti.subtotal_sell), 0)) > 1
      ) sub
    `);
    assert.equal(res[0].mismatch_count, 0, 'gross_amount harus selalu konsisten dengan jumlah subtotal item');
  });
});

describe('3. Public Schema v4.5, RLS Security, Index & Delivery Buckets (Read-Only)', () => {
  it('seluruh 36 tabel berada di schema public dan 0 tabel tersisa di schema domain lama', async () => {
    const counts = await db.execute<{ schemaname: string; table_count: number }>(sql`
      SELECT schemaname, count(*)::int AS table_count
      FROM pg_tables
      WHERE schemaname IN ('public', 'core', 'hr', 'gudang', 'pos', 'finance', 'delivery')
      GROUP BY schemaname
      ORDER BY schemaname
    `);
    const map = new Map(counts.map((r) => [r.schemaname, r.table_count]));
    assert.equal(map.get('public') ?? 0, 36, 'Seluruh 36 tabel aplikasi wajib berada di schema public');
    for (const oldSchema of ['core', 'hr', 'gudang', 'pos', 'finance', 'delivery']) {
      assert.equal(map.get(oldSchema) ?? 0, 0, `Schema lama ${oldSchema} harus kosong`);
    }
  });

  it('ke-36 tabel mengaktifkan RLS serta memiliki policy deny anon & authenticated', async () => {
    const weakTables = await db.execute<{ schemaname: string; tablename: string }>(sql`
      SELECT t.schemaname, t.tablename
      FROM pg_tables t
      WHERE t.schemaname = 'public'
        AND (
          t.rowsecurity = false
          OR NOT EXISTS (
            SELECT 1 FROM pg_policies p
            WHERE p.schemaname = t.schemaname AND p.tablename = t.tablename AND 'anon'::name = ANY(p.roles)
          )
          OR NOT EXISTS (
            SELECT 1 FROM pg_policies p
            WHERE p.schemaname = t.schemaname AND p.tablename = t.tablename AND 'authenticated'::name = ANY(p.roles)
          )
        )
    `);
    assert.equal(weakTables.length, 0, `Tabel tanpa RLS lengkap: ${JSON.stringify(weakTables)}`);
  });

  it('kolom redundan 3NF telah dibersihkan & FK gudang tidak memiliki orphan', async () => {
    const droppedCols = await db.execute<{ table_name: string; column_name: string }>(sql`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (table_name = 'stock_receive_drafts' AND column_name = 'supplier_name')
          OR (table_name = 'stock_receive_items' AND column_name = 'product_name')
          OR (table_name = 'product_condition_reports' AND column_name IN ('product_id', 'expiry_date'))
          OR (table_name = 'discount_barcodes' AND column_name IN ('product_id', 'discounted_price', 'discount_pct', 'valid_until'))
        )
    `);
    assert.equal(droppedCols.length, 0, `Kolom 3NF redundan masih ada: ${JSON.stringify(droppedCols)}`);

    const orphanFks = await db.execute<{
      orphan_batch_supplier: number;
      orphan_batch_receive_item: number;
      orphan_adj_batch: number;
    }>(sql`
      SELECT
        (SELECT count(*)::int FROM public.stock_batches sb LEFT JOIN public.suppliers s ON s.id = sb.supplier_id WHERE sb.supplier_id IS NOT NULL AND s.id IS NULL) AS orphan_batch_supplier,
        (SELECT count(*)::int FROM public.stock_batches sb LEFT JOIN public.stock_receive_items sri ON sri.id = sb.receive_item_id WHERE sb.receive_item_id IS NOT NULL AND sri.id IS NULL) AS orphan_batch_receive_item,
        (SELECT count(*)::int FROM public.stock_adjustments sa LEFT JOIN public.stock_batches sb ON sb.id = sa.batch_id WHERE sa.batch_id IS NOT NULL AND sb.id IS NULL) AS orphan_adj_batch
    `);
    assert.equal(orphanFks[0].orphan_batch_supplier, 0);
    assert.equal(orphanFks[0].orphan_batch_receive_item, 0);
    assert.equal(orphanFks[0].orphan_adj_batch, 0);
  });

  it('unique index shift aktif & seluruh bucket Storage Delivery (v2.5) tersedia', async () => {
    const idx = await db.execute<{ indexname: string }>(sql`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'shifts'
        AND indexname = 'idx_shifts_one_active_per_employee'
    `);
    assert.equal(idx.length, 1, 'Index idx_shifts_one_active_per_employee wajib ada di public.shifts');

    const buckets = await db.execute<{ id: string }>(sql`
      SELECT id FROM storage.buckets WHERE id IN ('qris', 'product-images', 'payment-proofs', 'purchase-receipts')
    `);
    assert.equal(
      buckets.length,
      4,
      `Bucket storage kurang: ditemukan ${JSON.stringify(buckets.map((b) => b.id))}`,
    );
  });

  it('anti hitung ganda 2x: evaluateShiftCashState cocok persis dengan SUM(transaction_payments) tanpa duplikasi legacy', async () => {
    const shiftId = '6517e16a-87a0-4bf3-a056-07bc1d709c32';
    const [rawPay] = await db.execute<{ pay_cash: string }>(sql`
      SELECT COALESCE(SUM(tp.amount), 0)::text AS pay_cash
      FROM public.transaction_payments tp
      JOIN public.transactions t ON t.id = tp.transaction_id
      WHERE t.shift_id = ${shiftId}
        AND t.status = 'COMPLETED'
        AND t.is_test = false
        AND tp.payment_method = 'CASH'
    `);
    const state = await evaluateShiftCashState(shiftId);
    assert.ok(state, 'Shift 23 Nov Pagi harus ditemukan');
    assert.equal(
      state.cashSales,
      Math.round(Number(rawPay?.pay_cash ?? 0)),
      'cashSales dari evaluateShiftCashState tidak boleh terhitung ganda 2x',
    );
  });

  it('Opsi 1 invariants: anti restok ganda 30 detik, skor disiplin alpha != 100%, & auto-close laci belum hitung = PERLU AUDIT', () => {
    // 1. Guard double-restock 30 detik (insiden Klepon +5 dalam 15 detik)
    const t0 = new Date('2026-11-27T08:02:51+07:00');
    const t15s = new Date('2026-11-27T08:03:06+07:00');
    const t35s = new Date('2026-11-27T08:03:26+07:00');
    assert.equal(isWithinDuplicateRestockWindow({ lastCreatedAt: t0, now: t15s }), true);
    assert.equal(isWithinDuplicateRestockWindow({ lastCreatedAt: t0, now: t35s }), false);
    assert.equal(isWithinDuplicateRestockWindow({ lastCreatedAt: t15s, now: t0 }), false);

    // 2. Skor disiplin TIDAK_HADIR (Alpha): tidak boleh pernah 100% / SANGAT_DISIPLIN
    const allAlpha = computeAttendanceDisciplineScore({
      hadir: 0,
      telat: 0,
      pengganti: 0,
      ijin: 0,
      tidakHadir: 3,
      disciplineScoreSum: 0,
    });
    assert.equal(allAlpha.persenKehadiran, 0);
    assert.equal(allAlpha.skorDisiplin, 0);
    assert.equal(allAlpha.statusDisiplin, 'PERLU_PERHATIAN');

    const mixedAlpha = computeAttendanceDisciplineScore({
      hadir: 3,
      telat: 0,
      pengganti: 0,
      ijin: 0,
      tidakHadir: 1,
      disciplineScoreSum: 300,
    });
    assert.equal(mixedAlpha.persenKehadiran, 75);
    assert.equal(mixedAlpha.skorDisiplin, 75);
    assert.equal(mixedAlpha.statusDisiplin, 'CUKUP');

    const withOfficialLeave = computeAttendanceDisciplineScore({
      hadir: 3,
      telat: 0,
      pengganti: 0,
      ijin: 1,
      tidakHadir: 0,
      disciplineScoreSum: 300,
    });
    assert.equal(withOfficialLeave.persenKehadiran, 75);
    assert.equal(withOfficialLeave.skorDisiplin, 100);
    assert.equal(withOfficialLeave.statusDisiplin, 'SANGAT_DISIPLIN');

    // 3. Klasifikasi audit laci shift auto-close tanpa hitung fisik (actualCash === null)
    const autoClosedUncounted = classifyShiftDrawerAudit({
      status: 'CLOSED',
      actualCash: null,
      expectedCash: 250_000,
    });
    assert.equal(autoClosedUncounted.statusLaci, 'UNCOUNTED');
    assert.equal(autoClosedUncounted.discrepancyTier, 'KUNING');
    assert.equal(autoClosedUncounted.harianAuditLabel, 'PERLU AUDIT');

    const balanced = classifyShiftDrawerAudit({
      status: 'CLOSED',
      actualCash: 249_500,
      expectedCash: 250_000,
    });
    assert.equal(balanced.statusLaci, 'BALANCED');
    assert.equal(balanced.discrepancyTier, 'HIJAU');

    const majorShortage = classifyShiftDrawerAudit({
      status: 'CLOSED',
      actualCash: 220_000,
      expectedCash: 250_000,
    });
    assert.equal(majorShortage.statusLaci, 'SHORTAGE');
    assert.equal(majorShortage.discrepancyTier, 'MERAH');
    assert.equal(majorShortage.harianAuditLabel, 'KURANG');
  });

  it('Invariant #18: Kebijakan Tanggal Kedaluwarsa (expiryPolicy) — konsumsi & obat WAJIB, non-kuliner/ATK opsional, fail-closed', () => {
    // Konsumsi & obat wajib memiliki tanggal kedaluwarsa (tidak boleh skip)
    for (const mandatory of ['Makanan', 'Minuman', 'Jajanan', 'Obat & Kesehatan', 'Obat Harian', '', null, undefined, 'Kategori Asing']) {
      assert.equal(canSkipExpiryForCategory(mandatory), false, `Kategori "${String(mandatory)}" harus fail-closed wajib expired`);
      assert.equal(requiresExpiryDate({ categoryName: mandatory, isPerishable: false }), true);
    }

    // Non-kuliner & ATK diperbolehkan tanpa tanggal kedaluwarsa kecuali ditandai isPerishable
    for (const optional of ['ATK & Perlengkapan', 'Non Kuliner & Harian', 'Lainnya']) {
      assert.equal(canSkipExpiryForCategory(optional), true, `Kategori "${optional}" harus boleh tanpa expired`);
      assert.equal(requiresExpiryDate({ categoryName: optional, isPerishable: false }), false);
      assert.equal(requiresExpiryDate({ categoryName: optional, isPerishable: true }), true);
    }

    // Skema Zod ProposeNewProductSchema menerima null / string kosong -> ternormalisasi null, dan menolak format salah
    const basePayload = {
      name: 'Dompet Kanvas Kampus',
      categoryId: '11111111-1111-4111-8111-111111111111',
      costPrice: 15000,
      sellingPrice: 25000,
      initialQty: 5,
    };
    const parsedNull = ProposeNewProductSchema.parse({ ...basePayload, expiryDate: null });
    assert.equal(parsedNull.expiryDate, null);
    const parsedEmpty = ProposeNewProductSchema.parse({ ...basePayload, expiryDate: '' });
    assert.equal(parsedEmpty.expiryDate, null);
    const parsedValidDate = ProposeNewProductSchema.parse({ ...basePayload, expiryDate: '2027-04-29' });
    assert.equal(parsedValidDate.expiryDate, '2027-04-29');
    assert.equal(ProposeNewProductSchema.safeParse({ ...basePayload, expiryDate: '29/04/2027' }).success, false);

    // Guard anti-salah-centang isPerishable (kasus Jedai): hanya kategori konsumsi/pangan yang diizinkan
    for (const allowed of [
      'Makanan',
      'Makanan Berat',
      'Jajanan',
      'Snack',
      'Cemilan',
      'Minuman',
      'Kue',
      'Roti',
      'Konsumsi',
      'Titipan Harian',
    ]) {
      assert.equal(
        canCategoryBePerishable(allowed),
        true,
        `Kategori "${allowed}" harus diizinkan sebagai Makanan Harian (Perishable)`,
      );
    }
    for (const disallowed of [
      'ATK',
      'ATK & Perlengkapan',
      'Lainnya',
      'Aksesoris',
      'Obat & Kesehatan',
      'Non Kuliner & Harian',
      'Non-Makanan',
      'Non Makanan',
      'Non-Minuman',
      'Non Jajanan',
      '',
      '   ',
      null,
      undefined,
    ]) {
      assert.equal(
        canCategoryBePerishable(disallowed),
        false,
        `Kategori "${String(disallowed)}" wajib ditolak sebagai Makanan Harian (Perishable)`,
      );
    }
  });

  it('Invariant #19: Kebijakan SEO Publik (Paket 1) — hanya / dan /order yang terindeks pada produksi', () => {
    assert.equal(isPublicIndexablePath('/'), true);
    assert.equal(isPublicIndexablePath('/order'), true);
    assert.equal(isPublicIndexablePath('/order/'), true);

    for (const privatePath of [
      '/admin',
      '/admin/dashboard',
      '/manager/laporan',
      '/kasir/pos',
      '/gudang',
      '/api/kasir/produk',
      '/login',
      '/daftar',
      '/setup',
      '/maintenance',
      '/order/login',
      '/order/checkout',
      '/order/profile',
      '/order/status/ORD-20261206-0001',
    ]) {
      assert.equal(
        isPublicIndexablePath(privatePath),
        false,
        `Path internal/privat "${privatePath}" wajib noindex`,
      );
    }

    assert.equal(
      isIndexingEnabled({ VERCEL_ENV: 'production', NODE_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://wiramart.vercel.app' }),
      true,
    );
    // Regresi produksi Vercel: VERCEL_ENV=production tetap terindeks meski NEXT_PUBLIC_APP_URL lama masih localhost
    assert.equal(
      isIndexingEnabled({ VERCEL_ENV: 'production', NODE_ENV: 'production', NEXT_PUBLIC_APP_URL: 'http://localhost:3000' }),
      true,
    );
    assert.equal(
      isIndexingEnabled({ VERCEL_ENV: 'production', NODE_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://wiramart-staging.vercel.app' }),
      false,
    );
    assert.equal(
      isIndexingEnabled({ VERCEL_ENV: 'preview', NODE_ENV: 'production', NEXT_PUBLIC_APP_URL: 'https://wiramart-staging.vercel.app' }),
      false,
    );
    assert.equal(
      isIndexingEnabled({ VERCEL_ENV: 'development', NODE_ENV: 'development', NEXT_PUBLIC_APP_URL: 'http://localhost:3000' }),
      false,
    );
    assert.equal(
      isIndexingEnabled({ NODE_ENV: 'production', NEXT_PUBLIC_APP_URL: 'http://localhost:3000' }),
      false,
    );
    assert.equal(
      getPublicSiteUrl({ NEXT_PUBLIC_APP_URL: 'http://localhost:3000' }),
      'https://wiramart.vercel.app',
    );

    const jsonLd = buildWiramartJsonLd('https://wiramart.vercel.app');
    const serialized = JSON.stringify(jsonLd);
    assert.equal(serialized.includes('Universitas Perwira Purbalingga'), true);
    assert.equal(serialized.includes('Universitas Perwira M. Purbalingga'), false);
    assert.equal(serialized.includes('ConvenienceStore'), true);
  });

  it('Invariant #20: Prioritas Stok Supplier Luar (Paket 2) — supplier duluan, FEFO, HPP aktual & alert transisi', () => {
    const batches = [
      {
        id: 'batch-own-early',
        currentQty: 10,
        expiryDate: '2027-01-10',
        createdAt: '2026-11-01T01:00:00Z',
        supplierId: null,
        costPrice: '4000',
      },
      {
        id: 'batch-sup-late',
        currentQty: 3,
        expiryDate: '2027-05-20',
        createdAt: '2026-12-02T01:00:00Z',
        supplierId: 'sup-a',
        costPrice: '4500',
      },
      {
        id: 'batch-sup-early',
        currentQty: 2,
        expiryDate: '2027-03-15',
        createdAt: '2026-12-01T01:00:00Z',
        supplierId: 'sup-a',
        costPrice: '4500',
      },
    ];

    const sorted = sortBatchesWithSupplierPriority(batches);
    assert.deepEqual(
      sorted.map((b) => b.id),
      ['batch-sup-early', 'batch-sup-late', 'batch-own-early'],
    );

    const supplierNames = new Map<string, string>([['sup-a', 'Bu Siti']]);

    // 1. Jual sebagian (2 dari 5 unit supplier) -> 0 alert (tidak mengganggu kasir), HPP pakai batch supplier
    const partial = planBatchDeductions({
      productId: 'prod-1',
      productName: 'Air Mineral 600ml',
      unit: 'botol',
      qty: 2,
      sortedBatches: sorted,
      unbatchedOwnQty: 0,
      fallbackUnitCost: 4000,
      unitSellPrice: 5000,
      supplierNameMap: supplierNames,
    });
    assert.equal(partial.deductions.length, 1);
    assert.equal(partial.deductions[0]?.batchId, 'batch-sup-early');
    assert.equal(partial.actualSubtotalCost, 9000);
    assert.equal(partial.supplierAlerts.length, 0);

    // 2. Jual pas menghabiskan seluruh stok supplier (5 unit) -> 1 alert DEPLETED untuk keluarkan stok Wiramart
    const exactDeplete = planBatchDeductions({
      productId: 'prod-1',
      productName: 'Air Mineral 600ml',
      unit: 'botol',
      qty: 5,
      sortedBatches: sorted,
      unbatchedOwnQty: 0,
      fallbackUnitCost: 4000,
      unitSellPrice: 5000,
      supplierNameMap: supplierNames,
    });
    assert.equal(exactDeplete.deductions.length, 2);
    assert.equal(exactDeplete.actualSubtotalCost, 22500);
    assert.equal(exactDeplete.supplierAlerts.length, 1);
    assert.equal(exactDeplete.supplierAlerts[0]?.kind, 'DEPLETED');
    assert.equal(exactDeplete.supplierAlerts[0]?.remainingOwnQty, 10);

    // 3. Jual lintas batch (5 supplier @4500 + 3 Wiramart @4000 = 8 unit) -> HPP aktual 34500 & alert SPLIT_AND_DEPLETED
    const splitSale = planBatchDeductions({
      productId: 'prod-1',
      productName: 'Air Mineral 600ml',
      unit: 'botol',
      qty: 8,
      sortedBatches: sorted,
      unbatchedOwnQty: 0,
      fallbackUnitCost: 4000,
      unitSellPrice: 5000,
      supplierNameMap: supplierNames,
    });
    assert.equal(splitSale.deductions.length, 3);
    assert.equal(splitSale.actualSubtotalCost, 34500);
    assert.equal(splitSale.actualWeightedUnitCost, 4312.5);
    assert.equal(splitSale.supplierAlerts.length, 1);
    assert.equal(splitSale.supplierAlerts[0]?.kind, 'SPLIT_AND_DEPLETED');
    assert.equal(splitSale.supplierAlerts[0]?.supplierQtyUsed, 5);
    assert.equal(splitSale.supplierAlerts[0]?.ownQtyUsed, 3);
    assert.equal(splitSale.supplierAlerts[0]?.remainingOwnQty, 7);
  });

  it('Invariant #21: Read-only live query getSupplierSalesRecap & getActiveSupplierPriorityByProducts berjalan bersih di DB Production', async () => {
    const recap = await getSupplierSalesRecap({});
    assert.equal(typeof recap.startDate, 'string');
    assert.equal(typeof recap.endDate, 'string');
    assert.equal(Array.isArray(recap.rows), true);
    assert.equal(Array.isArray(recap.bySupplier), true);
    assert.equal(recap.summary.totalSetorRp >= 0, true);

    const sample = await db.execute<{ id: string; stock_qty: number }>(sql`
      SELECT id, stock_qty FROM public.products WHERE is_active = true AND deleted_at IS NULL LIMIT 30
    `);
    const pMap = await getActiveSupplierPriorityByProducts(
      sample.map((r) => r.id),
      new Map(sample.map((r) => [r.id, r.stock_qty])),
    );
    assert.equal(pMap instanceof Map, true);
  });

  it('Invariant #22: Guard anti-duplikat Kas Laci (120 dtk) & evaluasi modal awal lintas vs sesama hari WIB', () => {
    const baseTime = new Date('2026-12-07T09:36:35+07:00').getTime();
    const existing = [
      {
        id: 'mv-1',
        movementType: 'CASH_OUT',
        category: 'BAYAR_SUPPLIER',
        amount: '24000.00',
        notes: 'Roti Kopi OK',
        createdAt: new Date(baseTime),
      },
    ];

    // 1. Double-klik identik dalam 27 detik (meski beda huruf besar/spasi) harus terblokir
    const dup27s = findRecentDuplicateKasGerak(
      existing,
      {
        movementType: 'CASH_OUT',
        category: 'bayar_supplier',
        amount: 24000,
        notes: '  roti  kopi ok ',
      },
      baseTime + 27_000,
    );
    assert.notEqual(dup27s, null);
    assert.equal(dup27s?.secondsAgo, 27);

    // 2. Setelah lewat 120 detik (mis. 180 detik) diizinkan
    const after180s = findRecentDuplicateKasGerak(
      existing,
      {
        movementType: 'CASH_OUT',
        category: 'BAYAR_SUPPLIER',
        amount: 24000,
        notes: 'Roti Kopi OK',
      },
      baseTime + 180_000,
    );
    assert.equal(after180s, null);

    // 3. Supplier berbeda dalam 27 detik diizinkan
    const diffSupplier = findRecentDuplicateKasGerak(
      existing,
      {
        movementType: 'CASH_OUT',
        category: 'BAYAR_SUPPLIER',
        amount: 24000,
        notes: 'Pangsit Kencur',
      },
      baseTime + 27_000,
    );
    assert.equal(diffSupplier, null);

    // 4. Sesama hari WIB (Senin Pagi 11:25 -> Senin Siang 11:30): input 100.000 vs sisa 336.000 WAJIB terdeteksi selisih
    const sameDayMistake = evaluateOpeningSerahTerima({
      finalModalAwal: 100_000,
      prevActualCash: 336_000,
      prevClockOut: new Date('2026-12-07T11:25:00+07:00'),
      now: new Date('2026-12-07T11:30:00+07:00'),
      isTestingMode: false,
    });
    assert.equal(sameDayMistake.isSameDayHandover, true);
    assert.equal(sameDayMistake.serahTerimaDiff, -236_000);
    assert.equal(sameDayMistake.auditFlags, 'SERAH_TERIMA_SELISIH');

    // 5. Sesama hari WIB cocok 336.000 -> 336.000 => NORMAL, diff 0
    const sameDayMatch = evaluateOpeningSerahTerima({
      finalModalAwal: 336_000,
      prevActualCash: 336_000,
      prevClockOut: new Date('2026-12-07T11:25:00+07:00'),
      now: new Date('2026-12-07T11:30:00+07:00'),
      isTestingMode: false,
    });
    assert.equal(sameDayMatch.serahTerimaDiff, 0);
    assert.equal(sameDayMatch.auditFlags, 'NORMAL');

    // 6. Lintas hari WIB (Jumat 15:10 -> Senin 07:45): reset standar Rp 100.000 tetap NORMAL (tanpa false positive)
    const crossDayReset = evaluateOpeningSerahTerima({
      finalModalAwal: 100_000,
      prevActualCash: 174_500,
      prevClockOut: new Date('2026-12-04T15:10:00+07:00'),
      now: new Date('2026-12-07T07:45:00+07:00'),
      isTestingMode: false,
    });
    assert.equal(crossDayReset.isSameDayHandover, false);
    assert.equal(crossDayReset.serahTerimaDiff, null);
    assert.equal(crossDayReset.auditFlags, 'NORMAL');
  });

  it('Invariant #23: Tema musiman otomatis WIB (5 musim, prioritas Idulfitri > Imlek, UTC+7 deterministik, & aset stiker lengkap)', () => {
    // 1. Natal: 10 Des – 26 Des
    assert.equal(resolveActiveSeason('2026-12-09'), 'normal');
    assert.equal(resolveActiveSeason('2026-12-10'), 'natal');
    assert.equal(resolveActiveSeason('2026-12-25'), 'natal');
    assert.equal(resolveActiveSeason('2026-12-26'), 'natal');

    // 2. Tahun Baru: 27 Des – 3 Jan
    assert.equal(resolveActiveSeason('2026-12-27'), 'tahun-baru');
    assert.equal(resolveActiveSeason('2026-12-31'), 'tahun-baru');
    assert.equal(resolveActiveSeason('2027-01-01'), 'tahun-baru');
    assert.equal(resolveActiveSeason('2027-01-03'), 'tahun-baru');
    assert.equal(resolveActiveSeason('2027-01-04'), 'normal');

    // 3. Imlek, Ramadan & 17 Agustus (termasuk batas 2027–2035)
    assert.equal(resolveActiveSeason('2027-02-05'), 'imlek');
    assert.equal(resolveActiveSeason('2027-02-15'), 'ramadan');
    assert.equal(resolveActiveSeason('2027-08-17'), 'agustus');
    assert.equal(resolveActiveSeason('2027-08-21'), 'normal');
    assert.equal(resolveActiveSeason('2034-02-19'), 'imlek');

    // 4. Bugfix C4: 2029 & 2030 Hari Raya Idulfitri WAJIB menang atas Imlek
    assert.equal(resolveActiveSeason('2029-02-14'), 'ramadan');
    assert.equal(resolveActiveSeason('2029-02-15'), 'ramadan');
    assert.equal(resolveActiveSeason('2030-02-04'), 'ramadan');
    assert.equal(isIdulfitriWindow('2027-02-15'), false);
    assert.equal(isIdulfitriWindow('2027-03-10'), true);
    assert.equal(isIdulfitriWindow('2029-02-14'), true);

    // 5. Bugfix M2: toWibYmd UTC+7 deterministik & anti-input rusak
    assert.equal(toWibYmd(new Date('2026-12-09T16:59:59.000Z')), '2026-12-09');
    assert.equal(toWibYmd(new Date('2026-12-09T17:00:00.000Z')), '2026-12-10');
    assert.equal(resolveActiveSeason('invalid-date'), 'normal');

    // 6. Bugfix M1 & C3: timer tengah malam & pre-paint script valid
    const msLeft = msUntilNextWibMidnight(new Date('2026-12-10T12:00:00+07:00'));
    assert.ok(msLeft > 11 * 3600 * 1000 && msLeft < 13 * 3600 * 1000);
    const script = buildSeasonalPrePaintScript();
    assert.ok(script.includes('data-season') && script.includes('previewSeason'));

    // 7. Kelengkapan 3 stiker 3D pada seluruh 5 musim aktif
    for (const sid of ['natal', 'tahun-baru', 'imlek', 'ramadan', 'agustus'] as const) {
      assert.ok(SEASON_CONFIGS[sid].mascotSrc, `${sid} harus punya mascotSrc`);
      assert.ok(SEASON_CONFIGS[sid].companionSrc, `${sid} harus punya companionSrc`);
      assert.ok(SEASON_CONFIGS[sid].charmSrc, `${sid} harus punya charmSrc`);
    }

    // 8. Mode visual: publik/login festive, POS/Gudang/Manager subtle
    assert.equal(resolveSeasonalVisualMode('/'), 'festive');
    assert.equal(resolveSeasonalVisualMode('/order'), 'festive');
    assert.equal(resolveSeasonalVisualMode('/kasir/login'), 'festive');
    assert.equal(resolveSeasonalVisualMode('/kasir/pos'), 'subtle');
    assert.equal(resolveSeasonalVisualMode('/gudang'), 'subtle');
    assert.equal(resolveSeasonalVisualMode('/manager/laporan'), 'subtle');
  });

  it('Invariant #24: Isolasi akun uji (is_test_account SSOT) & keseimbangan persamaan mutasi stok Des 2026', async () => {
    // 1. Kolom public.employees.is_test_account wajib ada di skema produksi
    const colCheck = await db.execute<{ column_name: string }>(sql`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'employees'
        AND column_name = 'is_test_account'
    `);
    assert.equal(colCheck.length, 1, 'Kolom public.employees.is_test_account wajib ada');

    // 2. Tidak boleh ada karyawan aktif non-test (is_test_account = false) yang memiliki NIM di TEST_ACCOUNT_NIMS
    const nimListSql = sql.join(
      TEST_ACCOUNT_NIMS.map((nim) => sql`${nim}`),
      sql`, `,
    );
    const unflaggedTestAccounts = await db.execute<{ id: string; nim: string; full_name: string }>(sql`
      SELECT id, nim, full_name
      FROM public.employees
      WHERE is_active = true
        AND deleted_at IS NULL
        AND is_test_account = false
        AND TRIM(nim) IN (${nimListSql})
    `);
    assert.equal(
      unflaggedTestAccounts.length,
      0,
      `Karyawan aktif dengan NIM uji belum bertanda is_test_account=true: ${JSON.stringify(unflaggedTestAccounts)}`,
    );

    // 3. Keseimbangan persamaan mutasi stok Des 2026: initial + in + adj - out - destroyed - returned === final (100% item)
    const report = await StockMutationReportService.getReport({
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });
    assert.ok(report.items.length > 0, 'Laporan mutasi stok 2026-12 harus memuat item produk');

    const brokenItems = report.items.filter(
      (item) =>
        item.initialStock +
          item.qtyIn +
          item.qtyAdjustment -
          item.qtyOut -
          item.qtyDestroyed -
          item.qtyReturned !==
        item.finalStock,
    );
    const eqBroken = brokenItems.length;
    assert.equal(
      eqBroken,
      0,
      `Persamaan mutasi stok tidak seimbang pada ${eqBroken} item: ${JSON.stringify(brokenItems.slice(0, 5))}`,
    );
  });
});
