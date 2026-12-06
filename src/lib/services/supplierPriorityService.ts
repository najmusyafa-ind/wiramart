// =============================================================
// src/lib/services/supplierPriorityService.ts
// Domain Logic: Prioritas Stok Supplier Luar (Opsi A)
//   - 1 Produk Master + 1 Barcode Pabrik
//   - Penjualan mendahulukan batch supplier luar (supplier_id IS NOT NULL)
//     lalu FEFO (expiry_date terdekat), baru stok milik Wiramart (NULL)
//   - Rekap Terjual & Setoran per Supplier akurat (exclude VOID & is_test)
// SECURITY: ProductSupplierPriorityInfo TIDAK pernah memuat costPrice / HPP
// =============================================================

import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import {
  products,
  stockBatches,
  suppliers,
  transactionItemBatches,
  transactions,
} from '@/lib/db/schema';
import { AppError, getTodayWib } from '@/lib/utils/helpers';

export interface PrioritizableBatch {
  id: string;
  currentQty: number;
  expiryDate: string | null;
  createdAt: Date | string;
  supplierId: string | null;
  costPrice: string | number;
}

export interface BatchDeductionEntry {
  batchId: string | null;
  supplierId: string | null;
  supplierName: string | null;
  qtyDeducted: number;
  unitCostPrice: number;
  unitSellPrice: number;
  remainingAfter: number;
}

export interface SupplierTransitionAlert {
  productId: string;
  productName: string;
  unit: string;
  supplierId: string;
  supplierName: string;
  kind: 'DEPLETED' | 'SPLIT_AND_DEPLETED';
  supplierQtyUsed: number;
  ownQtyUsed: number;
  remainingOwnQty: number;
  message: string;
}

/**
 * Informasi prioritas stok supplier untuk tampilan POS Kasir & Gudang.
 * SECURITY: Sengaja TIDAK memuat costPrice / HPP.
 */
export interface ProductSupplierPriorityInfo {
  externalSupplierQty: number;
  ownStockQty: number;
  primarySupplierName: string | null;
  externalSuppliers: Array<{
    supplierId: string;
    supplierName: string;
    qty: number;
  }>;
}

function toTimestampMs(value: Date | string): number {
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function compareExpiryAscNullsLast(a: string | null, b: string | null): number {
  if (a && b) return a.localeCompare(b);
  if (a && !b) return -1;
  if (!a && b) return 1;
  return 0;
}

/**
 * Urutkan batch layak jual secara deterministik:
 * - Penjualan dengan diskon resmi (targetDiscountBatchId): batch target promo pertama.
 * - Penjualan reguler:
 *   1. Batch non-diskon sebelum batch yang sedang di-lock promo diskon
 *   2. Batch titipan / supplier luar (supplierId !== null) SEBELUM stok Wiramart (null)
 *   3. FEFO: tanggal kedaluwarsa terdekat lebih dulu (NULL di akhir)
 *   4. FIFO: createdAt terlama lebih dulu, tie-breaker id ASC
 */
export function sortBatchesWithSupplierPriority<T extends PrioritizableBatch>(
  batches: ReadonlyArray<T>,
  options?: {
    targetDiscountBatchId?: string | null;
    discountedBatchIds?: ReadonlySet<string>;
  },
): T[] {
  const targetDiscountBatchId = options?.targetDiscountBatchId ?? null;
  const discountedBatchIds = options?.discountedBatchIds ?? new Set<string>();

  return [...batches].sort((a, b) => {
    if (targetDiscountBatchId) {
      const aMatch = a.id === targetDiscountBatchId ? 0 : 1;
      const bMatch = b.id === targetDiscountBatchId ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
    } else {
      const aDisc = discountedBatchIds.has(a.id) ? 1 : 0;
      const bDisc = discountedBatchIds.has(b.id) ? 1 : 0;
      if (aDisc !== bDisc) return aDisc - bDisc;
    }

    // Prioritas utama: stok supplier luar (titipan) keluar lebih dulu dari stok Wiramart
    const aSupplierRank = a.supplierId ? 0 : 1;
    const bSupplierRank = b.supplierId ? 0 : 1;
    if (aSupplierRank !== bSupplierRank) return aSupplierRank - bSupplierRank;

    // FEFO: expiryDate terdekat lebih dulu, tanpa expiry di belakang
    const expCmp = compareExpiryAscNullsLast(a.expiryDate, b.expiryDate);
    if (expCmp !== 0) return expCmp;

    // FIFO: batch yang lebih lama masuk lebih dulu
    const createdCmp = toTimestampMs(a.createdAt) - toTimestampMs(b.createdAt);
    if (createdCmp !== 0) return createdCmp;

    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * Rencanakan deduksi stok per batch secara deterministik beserta HPP aktual & notifikasi
 * transisi saat stok supplier luar habis (atau terpecah ke stok Wiramart).
 */
export function planBatchDeductions<T extends PrioritizableBatch>(params: {
  productId: string;
  productName: string;
  unit: string;
  qty: number;
  sortedBatches: ReadonlyArray<T>;
  unbatchedOwnQty: number;
  fallbackUnitCost: number;
  unitSellPrice: number;
  supplierNameMap: ReadonlyMap<string, string>;
}): {
  deductions: BatchDeductionEntry[];
  actualSubtotalCost: number;
  actualWeightedUnitCost: number;
  supplierAlerts: SupplierTransitionAlert[];
} {
  const {
    productId,
    productName,
    unit,
    qty,
    sortedBatches,
    unbatchedOwnQty,
    fallbackUnitCost,
    unitSellPrice,
    supplierNameMap,
  } = params;

  const deductions: BatchDeductionEntry[] = [];
  let needed = qty;
  let actualSubtotalCost = 0;

  // Hitung saldo awal per supplier luar & total stok milik Wiramart sebelum deduksi
  const supplierRemaining = new Map<string, number>();
  const supplierUsed = new Map<string, number>();
  let totalOwnAvailable = Math.max(0, unbatchedOwnQty);
  let ownQtyUsed = 0;

  for (const b of sortedBatches) {
    if (b.supplierId) {
      supplierRemaining.set(b.supplierId, (supplierRemaining.get(b.supplierId) ?? 0) + b.currentQty);
    } else {
      totalOwnAvailable += b.currentQty;
    }
  }

  for (const b of sortedBatches) {
    if (needed <= 0) break;
    if (b.currentQty <= 0) continue;

    const deduct = Math.min(b.currentQty, needed);
    const parsedBatchCost = Number(b.costPrice);
    const unitCostPrice =
      Number.isFinite(parsedBatchCost) && parsedBatchCost > 0
        ? parsedBatchCost
        : Math.max(0, fallbackUnitCost);
    const remainingAfter = b.currentQty - deduct;
    const supplierName = b.supplierId ? (supplierNameMap.get(b.supplierId) ?? 'Supplier Luar') : null;

    deductions.push({
      batchId: b.id,
      supplierId: b.supplierId,
      supplierName,
      qtyDeducted: deduct,
      unitCostPrice,
      unitSellPrice,
      remainingAfter,
    });

    actualSubtotalCost += deduct * unitCostPrice;
    if (b.supplierId) {
      supplierUsed.set(b.supplierId, (supplierUsed.get(b.supplierId) ?? 0) + deduct);
      supplierRemaining.set(b.supplierId, Math.max(0, (supplierRemaining.get(b.supplierId) ?? 0) - deduct));
    } else {
      ownQtyUsed += deduct;
    }

    needed -= deduct;
  }

  // Sisa qty yang berasal dari stok legacy tanpa baris stock_batches (dianggap milik Wiramart)
  if (needed > 0) {
    const safeCost = Math.max(0, fallbackUnitCost);
    deductions.push({
      batchId: null,
      supplierId: null,
      supplierName: null,
      qtyDeducted: needed,
      unitCostPrice: safeCost,
      unitSellPrice,
      remainingAfter: Math.max(0, unbatchedOwnQty - needed),
    });
    actualSubtotalCost += needed * safeCost;
    ownQtyUsed += needed;
    needed = 0;
  }

  const remainingOwnQty = Math.max(0, totalOwnAvailable - ownQtyUsed);
  const supplierAlerts: SupplierTransitionAlert[] = [];

  for (const [supplierId, usedQty] of supplierUsed.entries()) {
    const leftForSupplier = supplierRemaining.get(supplierId) ?? 0;
    if (leftForSupplier > 0) continue;

    const supplierName = supplierNameMap.get(supplierId) ?? 'Supplier Luar';
    const isSplit = ownQtyUsed > 0;
    let message: string;

    if (isSplit) {
      message =
        remainingOwnQty > 0
          ? `Stok "${productName}" milik ${supplierName} HABIS (${usedQty} ${unit} dari ${supplierName} + ${ownQtyUsed} ${unit} dari stok Wiramart). Keluarkan sisa stok Wiramart (${remainingOwnQty} ${unit}) ke rak depan.`
          : `Stok "${productName}" milik ${supplierName} HABIS (${usedQty} ${unit} dari ${supplierName} + ${ownQtyUsed} ${unit} dari stok Wiramart).`;
    } else if (remainingOwnQty > 0) {
      message = `Stok "${productName}" milik ${supplierName} HABIS. Keluarkan stok Wiramart (${remainingOwnQty} ${unit}) ke rak depan.`;
    } else {
      message = `Stok "${productName}" milik ${supplierName} HABIS terjual.`;
    }

    supplierAlerts.push({
      productId,
      productName,
      unit,
      supplierId,
      supplierName,
      kind: isSplit ? 'SPLIT_AND_DEPLETED' : 'DEPLETED',
      supplierQtyUsed: usedQty,
      ownQtyUsed,
      remainingOwnQty,
      message,
    });
  }

  const roundedSubtotalCost = Math.round(actualSubtotalCost * 100) / 100;
  const actualWeightedUnitCost =
    qty > 0 ? Math.round((roundedSubtotalCost / qty) * 100) / 100 : Math.max(0, fallbackUnitCost);

  return {
    deductions,
    actualSubtotalCost: roundedSubtotalCost,
    actualWeightedUnitCost,
    supplierAlerts,
  };
}

/**
 * Ambil ringkasan stok supplier luar aktif (layak jual / belum kedaluwarsa) per produk.
 * Dipakai oleh POS Kasir & Portal Gudang untuk menampilkan lencana "JUAL DULU: [Supplier]".
 * SECURITY: Tidak pernah menyertakan costPrice / HPP.
 */
export async function getActiveSupplierPriorityByProducts(
  productIds: ReadonlyArray<string>,
  stockQtyByProduct: ReadonlyMap<string, number>,
  todayWibOverride?: string,
): Promise<Map<string, ProductSupplierPriorityInfo>> {
  const result = new Map<string, ProductSupplierPriorityInfo>();
  if (productIds.length === 0) return result;

  const uniqueIds = Array.from(new Set(productIds)).slice(0, 600);
  const todayWib = todayWibOverride ?? getTodayWib();

  const batchRows = await db
    .select({
      productId: stockBatches.productId,
      supplierId: stockBatches.supplierId,
      supplierName: suppliers.name,
      currentQty: stockBatches.currentQty,
      expiryDate: stockBatches.expiryDate,
      createdAt: stockBatches.createdAt,
    })
    .from(stockBatches)
    .innerJoin(suppliers, eq(stockBatches.supplierId, suppliers.id))
    .where(
      and(
        inArray(stockBatches.productId, uniqueIds),
        isNotNull(stockBatches.supplierId),
        gt(stockBatches.currentQty, 0),
        isNull(suppliers.deletedAt),
        or(isNull(stockBatches.expiryDate), gte(stockBatches.expiryDate, todayWib)),
      ),
    )
    .orderBy(asc(stockBatches.expiryDate), asc(stockBatches.createdAt));

  // Kelompokkan per productId, pertahankan urutan FEFO supplier pertama sebagai primarySupplierName
  const grouped = new Map<
    string,
    {
      totalExternalQty: number;
      primarySupplierName: string | null;
      bySupplier: Map<string, { supplierId: string; supplierName: string; qty: number }>;
    }
  >();

  for (const row of batchRows) {
    if (!row.supplierId) continue;
    let entry = grouped.get(row.productId);
    if (!entry) {
      entry = {
        totalExternalQty: 0,
        primarySupplierName: row.supplierName,
        bySupplier: new Map(),
      };
      grouped.set(row.productId, entry);
    }

    entry.totalExternalQty += row.currentQty;
    const existingSup = entry.bySupplier.get(row.supplierId);
    if (existingSup) {
      existingSup.qty += row.currentQty;
    } else {
      entry.bySupplier.set(row.supplierId, {
        supplierId: row.supplierId,
        supplierName: row.supplierName,
        qty: row.currentQty,
      });
    }
  }

  for (const [productId, entry] of grouped.entries()) {
    const totalProductStock = stockQtyByProduct.get(productId) ?? entry.totalExternalQty;
    const clampedExternal = Math.min(entry.totalExternalQty, Math.max(0, totalProductStock));
    const ownStockQty = Math.max(0, totalProductStock - clampedExternal);

    result.set(productId, {
      externalSupplierQty: clampedExternal,
      ownStockQty,
      primarySupplierName: entry.primarySupplierName,
      externalSuppliers: Array.from(entry.bySupplier.values()),
    });
  }

  return result;
}

// =============================================================
// REKAP TERJUAL & SETORAN PER SUPPLIER (Manager / Admin)
// =============================================================

export interface SupplierRecapRow {
  supplierId: string;
  supplierName: string;
  productId: string;
  productName: string;
  unit: string;
  qtyMasukPeriode: number;
  qtyMasukTotal: number;
  qtyTerjual: number;
  qtySisaSekarang: number;
  avgUnitCostRp: number;
  totalSetorRp: number;
  totalOmzetRp: number;
  totalMarginRp: number;
  txCount: number;
}

export interface SupplierRecapBySupplier {
  supplierId: string;
  supplierName: string;
  productCount: number;
  qtyMasukPeriode: number;
  qtyTerjual: number;
  qtySisaSekarang: number;
  totalSetorRp: number;
  totalOmzetRp: number;
  totalMarginRp: number;
  txCount: number;
}

export interface SupplierSalesRecapResult {
  startDate: string;
  endDate: string;
  summary: {
    totalSuppliers: number;
    totalProducts: number;
    totalQtyTerjual: number;
    totalQtySisaSekarang: number;
    totalSetorRp: number;
    totalOmzetRp: number;
    totalMarginRp: number;
  };
  bySupplier: SupplierRecapBySupplier[];
  rows: SupplierRecapRow[];
  suppliersList: Array<{ id: string; name: string }>;
}

function addOneDayIso(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return dt.toISOString().slice(0, 10);
}

export async function getSupplierSalesRecap(options: {
  startDate?: string;
  endDate?: string;
  supplierId?: string;
  search?: string;
  limit?: number;
}): Promise<SupplierSalesRecapResult> {
  const todayWib = getTodayWib();
  const startDate = options.startDate ?? `${todayWib.slice(0, 7)}-01`;
  const endDate = options.endDate ?? todayWib;

  if (startDate > endDate) {
    throw new AppError('BAD_REQUEST', 'Tanggal awal tidak boleh lebih besar dari tanggal akhir.', 422);
  }

  const startMs = Date.parse(`${startDate}T00:00:00+07:00`);
  const endNextDayIso = addOneDayIso(endDate);
  const endExclusiveMs = Date.parse(`${endNextDayIso}T00:00:00+07:00`);
  const diffDays = Math.round((endExclusiveMs - startMs) / (1000 * 60 * 60 * 24));
  if (!Number.isFinite(diffDays) || diffDays > 366) {
    throw new AppError('BAD_REQUEST', 'Rentang tanggal maksimal 366 hari per pencarian.', 422);
  }

  const startTs = new Date(`${startDate}T00:00:00+07:00`);
  const endExclusiveTs = new Date(`${endNextDayIso}T00:00:00+07:00`);
  const startIso = startTs.toISOString();
  const endExclusiveIso = endExclusiveTs.toISOString();
  const cleanSearch = options.search?.trim().toLowerCase() ?? '';
  const safeLimit = Math.min(Math.max(1, options.limit ?? 300), 500);

  const [salesRows, batchRows, activeSuppliers] = await Promise.all([
    // A. Penjualan batch supplier yang sah (COMPLETED & bukan transaksi test)
    db
      .select({
        supplierId: transactionItemBatches.supplierId,
        supplierName: suppliers.name,
        productId: transactionItemBatches.productId,
        productName: products.name,
        unit: products.unit,
        qtyTerjual: sql<number>`COALESCE(SUM(${transactionItemBatches.qtyDeducted}), 0)::int`,
        totalSetorRp: sql<number>`COALESCE(SUM(${transactionItemBatches.qtyDeducted}::numeric * ${transactionItemBatches.unitCostPrice}), 0)::double precision`,
        totalOmzetRp: sql<number>`COALESCE(SUM(${transactionItemBatches.qtyDeducted}::numeric * ${transactionItemBatches.unitSellPrice}), 0)::double precision`,
        txCount: sql<number>`COUNT(DISTINCT ${transactionItemBatches.transactionId})::int`,
      })
      .from(transactionItemBatches)
      .innerJoin(transactions, eq(transactionItemBatches.transactionId, transactions.id))
      .innerJoin(suppliers, eq(transactionItemBatches.supplierId, suppliers.id))
      .innerJoin(products, eq(transactionItemBatches.productId, products.id))
      .where(
        and(
          isNotNull(transactionItemBatches.supplierId),
          eq(transactions.status, 'COMPLETED'),
          eq(transactions.isTest, false),
          gte(transactions.createdAt, startTs),
          lt(transactions.createdAt, endExclusiveTs),
          options.supplierId ? eq(transactionItemBatches.supplierId, options.supplierId) : undefined,
        ),
      )
      .groupBy(
        transactionItemBatches.supplierId,
        suppliers.name,
        transactionItemBatches.productId,
        products.name,
        products.unit,
      )
      .limit(safeLimit),

    // B. Posisi stok batch milik supplier luar (masuk & sisa terkini)
    db
      .select({
        supplierId: stockBatches.supplierId,
        supplierName: suppliers.name,
        productId: stockBatches.productId,
        productName: products.name,
        unit: products.unit,
        qtyMasukPeriode: sql<number>`COALESCE(SUM(${stockBatches.initialQty}) FILTER (WHERE ${stockBatches.receivedAt} >= ${startIso}::timestamptz AND ${stockBatches.receivedAt} < ${endExclusiveIso}::timestamptz), 0)::int`,
        qtyMasukTotal: sql<number>`COALESCE(SUM(${stockBatches.initialQty}), 0)::int`,
        qtySisaSekarang: sql<number>`COALESCE(SUM(${stockBatches.currentQty}), 0)::int`,
        avgBatchCost: sql<number>`COALESCE(AVG(NULLIF(${stockBatches.costPrice}, 0)), 0)::double precision`,
      })
      .from(stockBatches)
      .innerJoin(suppliers, eq(stockBatches.supplierId, suppliers.id))
      .innerJoin(products, eq(stockBatches.productId, products.id))
      .where(
        and(
          isNotNull(stockBatches.supplierId),
          isNull(suppliers.deletedAt),
          isNull(products.deletedAt),
          options.supplierId ? eq(stockBatches.supplierId, options.supplierId) : undefined,
        ),
      )
      .groupBy(
        stockBatches.supplierId,
        suppliers.name,
        stockBatches.productId,
        products.name,
        products.unit,
      )
      .limit(safeLimit),

    // C. Daftar supplier aktif untuk dropdown filter
    db
      .select({ id: suppliers.id, name: suppliers.name })
      .from(suppliers)
      .where(and(eq(suppliers.isActive, true), isNull(suppliers.deletedAt)))
      .orderBy(asc(suppliers.name))
      .limit(200),
  ]);

  const merged = new Map<string, SupplierRecapRow>();

  for (const b of batchRows) {
    if (!b.supplierId) continue;
    // Hanya tampilkan kombinasi yang masih punya sisa stok ATAU ada barang masuk pada periode ini
    // (yang terjual pada periode ini akan selalu digabungkan di loop salesRows di bawah)
    if (b.qtySisaSekarang <= 0 && b.qtyMasukPeriode <= 0) continue;

    const key = `${b.supplierId}::${b.productId}`;
    merged.set(key, {
      supplierId: b.supplierId,
      supplierName: b.supplierName,
      productId: b.productId,
      productName: b.productName,
      unit: b.unit,
      qtyMasukPeriode: b.qtyMasukPeriode,
      qtyMasukTotal: b.qtyMasukTotal,
      qtyTerjual: 0,
      qtySisaSekarang: b.qtySisaSekarang,
      avgUnitCostRp: Math.round(b.avgBatchCost),
      totalSetorRp: 0,
      totalOmzetRp: 0,
      totalMarginRp: 0,
      txCount: 0,
    });
  }

  for (const s of salesRows) {
    if (!s.supplierId) continue;
    const key = `${s.supplierId}::${s.productId}`;
    const existing = merged.get(key);
    const totalSetorRp = Math.round(s.totalSetorRp);
    const totalOmzetRp = Math.round(s.totalOmzetRp);
    const totalMarginRp = totalOmzetRp - totalSetorRp;
    const avgUnitCostRp = s.qtyTerjual > 0 ? Math.round(totalSetorRp / s.qtyTerjual) : 0;

    if (existing) {
      existing.qtyTerjual = s.qtyTerjual;
      existing.totalSetorRp = totalSetorRp;
      existing.totalOmzetRp = totalOmzetRp;
      existing.totalMarginRp = totalMarginRp;
      existing.txCount = s.txCount;
      if (avgUnitCostRp > 0) existing.avgUnitCostRp = avgUnitCostRp;
    } else {
      const matchingBatch = batchRows.find(
        (b) => b.supplierId === s.supplierId && b.productId === s.productId,
      );
      merged.set(key, {
        supplierId: s.supplierId,
        supplierName: s.supplierName,
        productId: s.productId,
        productName: s.productName,
        unit: s.unit,
        qtyMasukPeriode: matchingBatch?.qtyMasukPeriode ?? 0,
        qtyMasukTotal: matchingBatch?.qtyMasukTotal ?? 0,
        qtyTerjual: s.qtyTerjual,
        qtySisaSekarang: matchingBatch?.qtySisaSekarang ?? 0,
        avgUnitCostRp,
        totalSetorRp,
        totalOmzetRp,
        totalMarginRp,
        txCount: s.txCount,
      });
    }
  }

  let rows = Array.from(merged.values());
  if (cleanSearch) {
    rows = rows.filter(
      (r) =>
        r.supplierName.toLowerCase().includes(cleanSearch) ||
        r.productName.toLowerCase().includes(cleanSearch),
    );
  }

  rows.sort((a, b) => {
    if (b.totalSetorRp !== a.totalSetorRp) return b.totalSetorRp - a.totalSetorRp;
    if (b.qtyTerjual !== a.qtyTerjual) return b.qtyTerjual - a.qtyTerjual;
    const supCmp = a.supplierName.localeCompare(b.supplierName, 'id');
    return supCmp !== 0 ? supCmp : a.productName.localeCompare(b.productName, 'id');
  });

  const bySupplierMap = new Map<string, SupplierRecapBySupplier>();
  let totalQtyTerjual = 0;
  let totalQtySisaSekarang = 0;
  let totalSetorRp = 0;
  let totalOmzetRp = 0;

  for (const r of rows) {
    totalQtyTerjual += r.qtyTerjual;
    totalQtySisaSekarang += r.qtySisaSekarang;
    totalSetorRp += r.totalSetorRp;
    totalOmzetRp += r.totalOmzetRp;

    const existing = bySupplierMap.get(r.supplierId);
    if (existing) {
      existing.productCount += 1;
      existing.qtyMasukPeriode += r.qtyMasukPeriode;
      existing.qtyTerjual += r.qtyTerjual;
      existing.qtySisaSekarang += r.qtySisaSekarang;
      existing.totalSetorRp += r.totalSetorRp;
      existing.totalOmzetRp += r.totalOmzetRp;
      existing.totalMarginRp += r.totalMarginRp;
      existing.txCount += r.txCount;
    } else {
      bySupplierMap.set(r.supplierId, {
        supplierId: r.supplierId,
        supplierName: r.supplierName,
        productCount: 1,
        qtyMasukPeriode: r.qtyMasukPeriode,
        qtyTerjual: r.qtyTerjual,
        qtySisaSekarang: r.qtySisaSekarang,
        totalSetorRp: r.totalSetorRp,
        totalOmzetRp: r.totalOmzetRp,
        totalMarginRp: r.totalMarginRp,
        txCount: r.txCount,
      });
    }
  }

  const bySupplier = Array.from(bySupplierMap.values()).sort((a, b) => {
    if (b.totalSetorRp !== a.totalSetorRp) return b.totalSetorRp - a.totalSetorRp;
    return a.supplierName.localeCompare(b.supplierName, 'id');
  });

  return {
    startDate,
    endDate,
    summary: {
      totalSuppliers: bySupplier.length,
      totalProducts: rows.length,
      totalQtyTerjual,
      totalQtySisaSekarang,
      totalSetorRp,
      totalOmzetRp,
      totalMarginRp: totalOmzetRp - totalSetorRp,
    },
    bySupplier,
    rows,
    suppliersList: activeSuppliers,
  };
}
