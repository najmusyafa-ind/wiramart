// =============================================================
// src/lib/services/stockMutationReportService.ts
// Service Layer: Laporan Rekonsiliasi Mutasi Stok Terintegrasi (Fase 5)
// Wiramart v3.0: Sistem Manajemen Terintegrasi
// STANDAR: NASA-Grade Decoupling, Vectorized Aggregation, Zero Defect
// =============================================================

import { eq, and, or, gte, lt, sql, ilike, isNull, inArray } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import {
  products,
  categories,
  stockBatches,
  stockAdjustments,
  stockReceiveDrafts,
  stockReceiveItems,
  transactions,
  transactionItems,
  productConditionReports,
} from '@/lib/db/schema';
import { getWibDate } from '@/lib/services/managerDutyService';

export type ProductMutationRow = {
  productId: string;
  productName: string;
  categoryName: string;
  unit: string;
  isDeleted?: boolean;
  initialStock: number;
  qtyIn: number;
  totalHppIn: number;
  qtyOut: number;
  totalGrossOut: number;
  discountedQtyOut: number;
  qtyDestroyed: number;
  lossAmountDestroyed: number;
  qtyReturned: number;
  qtyAdjustment: number;
  finalStock: number;
};

export type StockMutationReportResult = {
  period: {
    startDate: string;
    endDate: string;
  };
  summary: {
    totalProducts: number;
    totalInitialStock: number;
    totalQtyIn: number;
    totalHppIn: number;
    totalQtyOut: number;
    totalGrossOut: number;
    totalDiscountedQtyOut: number;
    totalDestroyedQty: number;
    totalLossAmount: number;
    totalReturnedQty: number;
    totalQtyAdjustment: number;
    totalFinalStock: number;
  };
  items: ProductMutationRow[];
};

export type StockMutationReportFilter = {
  startDate?: string;
  endDate?: string;
  categoryId?: string;
  search?: string;
};

export class StockMutationReportService {
  static async getReport(filter: StockMutationReportFilter = {}): Promise<StockMutationReportResult> {
    const today = getWibDate();
    const startDate = filter.startDate || today;
    const endDate = filter.endDate || today;

    // Zona waktu Asia/Jakarta (WIB = UTC+7)
    const start = new Date(`${startDate}T00:00:00+07:00`);
    const nextEndDate = new Date(new Date(`${endDate}T12:00:00+07:00`).getTime() + 24 * 60 * 60 * 1000);
    const nextDateStr = nextEndDate.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
    const endExclusive = new Date(`${nextDateStr}T00:00:00+07:00`);

    const startIso = start.toISOString();
    const endExclusiveIso = endExclusive.toISOString();
    const effectiveActionAt = sql`COALESCE(${productConditionReports.executedAt}, ${productConditionReports.decidedAt})`;
    const effectiveQty = sql`COALESCE(${productConditionReports.executedQty}, ${productConditionReports.qtyAtAlert})`;

    // Kondisi pengecualian stock_adjustments yang SUDAH dihitung melalui stock_receive_drafts
    // (APPROVED) atau product_condition_reports (EXECUTED) agar nol double-counting,
    // sembari tetap menyertakan write-off Manager ([WRITE-OFF:...]) dan edit langsung Gudang
    // ([EDIT PRODUK GUDANG • ...]) meskipun menarget batch asal penerimaan supplier.
    const nonDuplicateAdjFilter = and(
      sql`COALESCE(${stockAdjustments.reason}, '') NOT LIKE '[RESTOCK GUDANG • PENERIMAAN ACC%'`,
      sql`COALESCE(${stockAdjustments.reason}, '') NOT LIKE '[RESTOCK GUDANG • PRODUK BARU]%'`,
      sql`COALESCE(${stockAdjustments.reason}, '') NOT LIKE 'Pemusnahan barang kedaluwarsa%'`,
      sql`COALESCE(${stockAdjustments.reason}, '') NOT LIKE 'Retur ke pemasok%'`,
      sql`NOT (
        ${stockBatches.receiveItemId} IS NOT NULL
        AND ${stockAdjustments.qtyDiff} > 0
        AND ${stockAdjustments.qtyDiff} = ${stockBatches.initialQty}
        AND COALESCE(${stockAdjustments.reason}, '') NOT LIKE '[EDIT PRODUK GUDANG%'
      )`,
    );

    const needPostPeriod = endExclusive.getTime() < Date.now();

    // Jalankan agregasi mutasi periode, mutasi pasca-periode (untuk rekonstruksi stok historis),
    // dan stok terkini secara paralel.
    const [
      incomingData,
      outgoingData,
      fefoData,
      adjustmentData,
      postIncomingData,
      postOutgoingData,
      postFefoData,
      postAdjustmentData,
      currentStockData,
    ] = await Promise.all([
      // 1. Stok Masuk dari Penerimaan Supplier APPROVED (non-deleted)
      db
        .select({
          productId: stockReceiveItems.productId,
          qtyIn: sql<string>`COALESCE(SUM(${stockReceiveItems.qty}), 0)`,
          totalHppIn: sql<string>`COALESCE(SUM(${stockReceiveItems.qty} * CAST(${stockReceiveItems.costPrice} AS NUMERIC)), 0)`,
        })
        .from(stockReceiveItems)
        .innerJoin(stockReceiveDrafts, eq(stockReceiveItems.draftId, stockReceiveDrafts.id))
        .where(
          and(
            eq(stockReceiveDrafts.status, 'APPROVED'),
            isNull(stockReceiveDrafts.deletedAt),
            gte(stockReceiveDrafts.approvedAt, start),
            lt(stockReceiveDrafts.approvedAt, endExclusive),
          ),
        )
        .groupBy(stockReceiveItems.productId),

      // 2. Stok Keluar dari Transaksi Kasir COMPLETED non-test
      db
        .select({
          productId: transactionItems.productId,
          qtyOut: sql<string>`COALESCE(SUM(${transactionItems.qty}), 0)`,
          totalGrossOut: sql<string>`COALESCE(SUM(CAST(${transactionItems.subtotalSell} AS NUMERIC)), 0)`,
          discountedQtyOut: sql<string>`COALESCE(SUM(CASE WHEN ${transactionItems.discountPolicyId} IS NOT NULL THEN ${transactionItems.qty} ELSE 0 END), 0)`,
        })
        .from(transactionItems)
        .innerJoin(transactions, eq(transactionItems.transactionId, transactions.id))
        .where(
          and(
            eq(transactions.status, 'COMPLETED'),
            eq(transactions.isTest, false),
            gte(transactions.createdAt, start),
            lt(transactions.createdAt, endExclusive),
          ),
        )
        .groupBy(transactionItems.productId),

      // 3. Tindakan Kedaluwarsa FEFO (EXECUTED: DESTROY & RETURN_SUPPLIER)
      db
        .select({
          productId: stockBatches.productId,
          decision: productConditionReports.managerDecision,
          qty: sql<string>`COALESCE(SUM(${effectiveQty}), 0)`,
          lossAmount: sql<string>`COALESCE(SUM(${effectiveQty} * CAST(${stockBatches.costPrice} AS NUMERIC)), 0)`,
        })
        .from(productConditionReports)
        .innerJoin(stockBatches, eq(productConditionReports.batchId, stockBatches.id))
        .where(
          and(
            eq(productConditionReports.status, 'EXECUTED'),
            inArray(productConditionReports.managerDecision, ['DESTROY', 'RETURN_SUPPLIER']),
            sql`${effectiveActionAt} >= ${startIso}::timestamptz`,
            sql`${effectiveActionAt} < ${endExclusiveIso}::timestamptz`,
          ),
        )
        .groupBy(stockBatches.productId, productConditionReports.managerDecision),

      // 4. Penyesuaian Stok Non-Penerimaan / Non-FEFO (opname, edit manual, restock cepat/barcode,
      //    titipan, sisa makanan, write-off, stok awal produk)
      db
        .select({
          productId: stockAdjustments.productId,
          qtyAdjustment: sql<string>`COALESCE(SUM(${stockAdjustments.qtyDiff}), 0)`,
        })
        .from(stockAdjustments)
        .leftJoin(stockBatches, eq(stockAdjustments.batchId, stockBatches.id))
        .where(
          and(
            nonDuplicateAdjFilter,
            gte(stockAdjustments.createdAt, start),
            lt(stockAdjustments.createdAt, endExclusive),
          ),
        )
        .groupBy(stockAdjustments.productId),

      // 5a-d. Mutasi Pasca-Periode (>= endExclusive) untuk rekonstruksi finalStock historis akurat
      needPostPeriod
        ? db
            .select({
              productId: stockReceiveItems.productId,
              qtyIn: sql<string>`COALESCE(SUM(${stockReceiveItems.qty}), 0)`,
            })
            .from(stockReceiveItems)
            .innerJoin(stockReceiveDrafts, eq(stockReceiveItems.draftId, stockReceiveDrafts.id))
            .where(
              and(
                eq(stockReceiveDrafts.status, 'APPROVED'),
                isNull(stockReceiveDrafts.deletedAt),
                gte(stockReceiveDrafts.approvedAt, endExclusive),
              ),
            )
            .groupBy(stockReceiveItems.productId)
        : Promise.resolve([]),

      needPostPeriod
        ? db
            .select({
              productId: transactionItems.productId,
              qtyOut: sql<string>`COALESCE(SUM(${transactionItems.qty}), 0)`,
            })
            .from(transactionItems)
            .innerJoin(transactions, eq(transactionItems.transactionId, transactions.id))
            .where(
              and(
                eq(transactions.status, 'COMPLETED'),
                eq(transactions.isTest, false),
                gte(transactions.createdAt, endExclusive),
              ),
            )
            .groupBy(transactionItems.productId)
        : Promise.resolve([]),

      needPostPeriod
        ? db
            .select({
              productId: stockBatches.productId,
              qtyFefo: sql<string>`COALESCE(SUM(${effectiveQty}), 0)`,
            })
            .from(productConditionReports)
            .innerJoin(stockBatches, eq(productConditionReports.batchId, stockBatches.id))
            .where(
              and(
                eq(productConditionReports.status, 'EXECUTED'),
                inArray(productConditionReports.managerDecision, ['DESTROY', 'RETURN_SUPPLIER']),
                sql`${effectiveActionAt} >= ${endExclusiveIso}::timestamptz`,
              ),
            )
            .groupBy(stockBatches.productId)
        : Promise.resolve([]),

      needPostPeriod
        ? db
            .select({
              productId: stockAdjustments.productId,
              qtyAdjustment: sql<string>`COALESCE(SUM(${stockAdjustments.qtyDiff}), 0)`,
            })
            .from(stockAdjustments)
            .leftJoin(stockBatches, eq(stockAdjustments.batchId, stockBatches.id))
            .where(and(nonDuplicateAdjFilter, gte(stockAdjustments.createdAt, endExclusive)))
            .groupBy(stockAdjustments.productId)
        : Promise.resolve([]),

      // 6. Stok Fisik Terkini (SUM stock_batches.current_qty per produk)
      db
        .select({
          productId: stockBatches.productId,
          currentStock: sql<string>`COALESCE(SUM(${stockBatches.currentQty}), 0)`,
        })
        .from(stockBatches)
        .groupBy(stockBatches.productId),
    ]);

    const incomingMap = new Map<string, { qtyIn: number; totalHppIn: number }>();
    for (const row of incomingData) {
      incomingMap.set(row.productId, {
        qtyIn: Number(row.qtyIn) || 0,
        totalHppIn: Math.round(Number(row.totalHppIn) || 0),
      });
    }

    const outgoingMap = new Map<
      string,
      { qtyOut: number; totalGrossOut: number; discountedQtyOut: number }
    >();
    for (const row of outgoingData) {
      outgoingMap.set(row.productId, {
        qtyOut: Number(row.qtyOut) || 0,
        totalGrossOut: Math.round(Number(row.totalGrossOut) || 0),
        discountedQtyOut: Number(row.discountedQtyOut) || 0,
      });
    }

    const fefoMap = new Map<
      string,
      { qtyDestroyed: number; lossAmountDestroyed: number; qtyReturned: number }
    >();
    for (const row of fefoData) {
      const existing = fefoMap.get(row.productId) || {
        qtyDestroyed: 0,
        lossAmountDestroyed: 0,
        qtyReturned: 0,
      };
      if (row.decision === 'DESTROY') {
        existing.qtyDestroyed += Number(row.qty) || 0;
        existing.lossAmountDestroyed += Math.round(Number(row.lossAmount) || 0);
      } else if (row.decision === 'RETURN_SUPPLIER') {
        existing.qtyReturned += Number(row.qty) || 0;
      }
      fefoMap.set(row.productId, existing);
    }

    const adjustmentMap = new Map<string, number>();
    for (const row of adjustmentData) {
      adjustmentMap.set(row.productId, Number(row.qtyAdjustment) || 0);
    }

    // Agregasi delta bersih pasca-periode (>= endExclusive):
    // postDelta = +postIn + postAdj - postOut - postFefo
    const postDeltaMap = new Map<string, number>();
    const addPostDelta = (productId: string, delta: number) => {
      if (!delta) return;
      postDeltaMap.set(productId, (postDeltaMap.get(productId) ?? 0) + delta);
    };
    for (const row of postIncomingData) addPostDelta(row.productId, Number(row.qtyIn) || 0);
    for (const row of postAdjustmentData) addPostDelta(row.productId, Number(row.qtyAdjustment) || 0);
    for (const row of postOutgoingData) addPostDelta(row.productId, -(Number(row.qtyOut) || 0));
    for (const row of postFefoData) addPostDelta(row.productId, -(Number(row.qtyFefo) || 0));

    const currentStockMap = new Map<string, number>();
    for (const row of currentStockData) {
      currentStockMap.set(row.productId, Number(row.currentStock) || 0);
    }

    // Kumpulkan ID produk yang punya aktivitas/mutasi pada periode laporan
    // agar produk soft-deleted yang pernah bertransaksi di periode ini tetap masuk laporan.
    const activeInPeriodIds = new Set<string>();
    for (const [pid, v] of incomingMap) if (v.qtyIn !== 0) activeInPeriodIds.add(pid);
    for (const [pid, v] of outgoingMap) if (v.qtyOut !== 0) activeInPeriodIds.add(pid);
    for (const [pid, v] of fefoMap) {
      if (v.qtyDestroyed !== 0 || v.qtyReturned !== 0) activeInPeriodIds.add(pid);
    }
    for (const [pid, v] of adjustmentMap) if (v !== 0) activeInPeriodIds.add(pid);

    const periodMutatedIdList = Array.from(activeInPeriodIds);

    // 7. Ambil daftar produk aktif + produk soft-deleted yang bertransaksi/mutasi di periode laporan
    const productWhere = [
      periodMutatedIdList.length > 0
        ? or(isNull(products.deletedAt), inArray(products.id, periodMutatedIdList))
        : isNull(products.deletedAt),
    ];
    if (filter.categoryId) {
      productWhere.push(eq(products.categoryId, filter.categoryId));
    }
    if (filter.search && filter.search.trim()) {
      productWhere.push(ilike(products.name, `%${filter.search.trim()}%`));
    }

    const productList = await db
      .select({
        id: products.id,
        name: products.name,
        unit: products.unit,
        stockQty: products.stockQty,
        deletedAt: products.deletedAt,
        categoryId: products.categoryId,
        categoryName: categories.name,
      })
      .from(products)
      .leftJoin(categories, eq(products.categoryId, categories.id))
      .where(and(...productWhere))
      .orderBy(products.name);

    if (productList.length === 0) {
      return {
        period: { startDate, endDate },
        summary: {
          totalProducts: 0,
          totalInitialStock: 0,
          totalQtyIn: 0,
          totalHppIn: 0,
          totalQtyOut: 0,
          totalGrossOut: 0,
          totalDiscountedQtyOut: 0,
          totalDestroyedQty: 0,
          totalLossAmount: 0,
          totalReturnedQty: 0,
          totalQtyAdjustment: 0,
          totalFinalStock: 0,
        },
        items: [],
      };
    }

    // 8. Susun Rincian Per Produk & Rekonstruksi Stok Historis (100% Seimbang)
    const items: ProductMutationRow[] = [];

    let totalInitialStock = 0;
    let totalQtyIn = 0;
    let totalHppIn = 0;
    let totalQtyOut = 0;
    let totalGrossOut = 0;
    let totalDiscountedQtyOut = 0;
    let totalDestroyedQty = 0;
    let totalLossAmount = 0;
    let totalReturnedQty = 0;
    let totalQtyAdjustment = 0;
    let totalFinalStock = 0;

    for (const p of productList) {
      const inInfo = incomingMap.get(p.id) || { qtyIn: 0, totalHppIn: 0 };
      const outInfo = outgoingMap.get(p.id) || { qtyOut: 0, totalGrossOut: 0, discountedQtyOut: 0 };
      const fefoInfo = fefoMap.get(p.id) || {
        qtyDestroyed: 0,
        lossAmountDestroyed: 0,
        qtyReturned: 0,
      };
      const rawAdjustment = adjustmentMap.get(p.id) ?? 0;

      // Stok terkini: SUM(stock_batches.current_qty), fallback products.stock_qty jika belum ber-batch
      const currentStockNow = currentStockMap.has(p.id)
        ? currentStockMap.get(p.id)!
        : Number(p.stockQty) || 0;

      // Rekonstruksi stok akhir periode (per endDate 23:59:59 WIB)
      const postDelta = postDeltaMap.get(p.id) ?? 0;
      const finalStock = Math.max(0, currentStockNow - postDelta);

      // Persamaan Mutasi Stok:
      //   finalStock = initialStock + qtyIn + qtyAdjustment - qtyOut - qtyDestroyed - qtyReturned
      // Sehingga:
      //   rawInitial = finalStock - qtyIn - rawAdjustment + qtyOut + qtyDestroyed + qtyReturned
      // Jika rawInitial < 0 (misal legacy pre-audit tanpa jejak mutasi), initialStock = 0 dan
      // residu diserap ke qtyAdjustment agar persamaan seimbang 100% (0 produk patah) tanpa
      // menyentuh qtyIn/qtyOut/qtyDestroyed/qtyReturned yang faktual.
      const rawInitial =
        finalStock -
        inInfo.qtyIn -
        rawAdjustment +
        outInfo.qtyOut +
        fefoInfo.qtyDestroyed +
        fefoInfo.qtyReturned;

      const initialStock = rawInitial >= 0 ? rawInitial : 0;
      const qtyAdjustment = rawInitial >= 0 ? rawAdjustment : rawAdjustment + rawInitial;

      const isDeleted = p.deletedAt !== null;
      const displayName =
        isDeleted && !p.name.toLowerCase().includes('(nonaktif)')
          ? `${p.name} (Nonaktif)`
          : p.name;

      items.push({
        productId: p.id,
        productName: displayName,
        categoryName: p.categoryName || 'Umum',
        unit: p.unit || 'pcs',
        isDeleted,
        initialStock,
        qtyIn: inInfo.qtyIn,
        totalHppIn: inInfo.totalHppIn,
        qtyOut: outInfo.qtyOut,
        totalGrossOut: outInfo.totalGrossOut,
        discountedQtyOut: outInfo.discountedQtyOut,
        qtyDestroyed: fefoInfo.qtyDestroyed,
        lossAmountDestroyed: fefoInfo.lossAmountDestroyed,
        qtyReturned: fefoInfo.qtyReturned,
        qtyAdjustment,
        finalStock,
      });

      totalInitialStock += initialStock;
      totalQtyIn += inInfo.qtyIn;
      totalHppIn += inInfo.totalHppIn;
      totalQtyOut += outInfo.qtyOut;
      totalGrossOut += outInfo.totalGrossOut;
      totalDiscountedQtyOut += outInfo.discountedQtyOut;
      totalDestroyedQty += fefoInfo.qtyDestroyed;
      totalLossAmount += fefoInfo.lossAmountDestroyed;
      totalReturnedQty += fefoInfo.qtyReturned;
      totalQtyAdjustment += qtyAdjustment;
      totalFinalStock += finalStock;
    }

    return {
      period: {
        startDate,
        endDate,
      },
      summary: {
        totalProducts: items.length,
        totalInitialStock,
        totalQtyIn,
        totalHppIn,
        totalQtyOut,
        totalGrossOut,
        totalDiscountedQtyOut,
        totalDestroyedQty,
        totalLossAmount,
        totalReturnedQty,
        totalQtyAdjustment,
        totalFinalStock,
      },
      items,
    };
  }
}
