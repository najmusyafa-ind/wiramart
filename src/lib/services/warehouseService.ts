// =============================================================
// src/lib/services/warehouseService.ts
// Domain Logic Modul Petugas Gudang (Warehouse Management System)
// Proteksi HPP & Transaksi ACID
// =============================================================

import { randomInt } from 'crypto';
import { db } from '@/lib/db/client';
import {
  products,
  categories,
  stockBatches,
  stockAdjustments,
  stockReceiveDrafts,
  stockReceiveItems,
  productConditionReports,
  suppliers,
  admins,
  employees,
  shifts,
  shiftSchedules,
  type ExpiryClass,
} from '@/lib/db/schema';
import {
  eq,
  and,
  isNull,
  isNotNull,
  or,
  ilike,
  desc,
  asc,
  lte,
  gt,
  gte,
  inArray,
  notInArray,
  exists,
  sql,
  type SQL,
} from 'drizzle-orm';
import { AppError, getTodayWib, getOffsetDateWib } from '@/lib/utils/helpers';
import { requiresExpiryDate } from '@/lib/utils/expiryPolicy';
import { getLowStockThreshold } from '@/lib/services/operationalSettingsService';
import { resolveNormalizedSupplierId } from '@/lib/services/supplierResolver';
import {
  getActiveSupplierPriorityByProducts,
  type ProductSupplierPriorityInfo,
} from '@/lib/services/supplierPriorityService';

export const DUPLICATE_RESTOCK_WINDOW_MS = 30_000;

/**
 * Pure helper: deteksi potensi klik dobel restock identik (produk & total qty sama dalam 30 detik).
 */
export function isWithinDuplicateRestockWindow(params: {
  lastCreatedAt: Date;
  now: Date;
  windowMs?: number;
}): boolean {
  const windowMs = params.windowMs ?? DUPLICATE_RESTOCK_WINDOW_MS;
  const elapsed = params.now.getTime() - params.lastCreatedAt.getTime();
  return elapsed >= 0 && elapsed <= windowMs;
}

function deriveExpiryClass(expiryDateStr: string | null | undefined): ExpiryClass {
  if (!expiryDateStr) return 'PANJANG';
  const todayStr = getTodayWib();
  const today = new Date(`${todayStr}T00:00:00Z`);
  const exp = new Date(`${expiryDateStr}T00:00:00Z`);
  const diffDays = Math.ceil((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 2) return 'HARIAN';
  if (diffDays <= 14) return 'PENDEK';
  return 'PANJANG';
}

// ── Tipe Data DTO (Clean Architecture) ─────────────────────────

export interface WarehouseSummaryDto {
  totalSku: number;
  outOfStockSku: number;
  lowStockSku: number;
  lowStockThreshold: number;
  expiringSoonSku: number;
  activeFefoAlertCount: number;
  todayRestockCount: number;
  perishableSku: number;
}

export interface WarehouseProductDto {
  id: string;
  name: string;
  barcode: string | null;
  categoryName: string;
  stockQty: number;
  unit: string;
  photoUrl: string | null;
  isPerishable: boolean;
  perishableType: string | null;
  stockStatus: 'OUT_OF_STOCK' | 'LOW_STOCK' | 'SAFE';
  nearestExpiryDate: string | null;
  expiryUrgency: 'EXPIRED' | 'CRITICAL' | 'WARNING' | 'SAFE' | 'NONE';
  activeBatchesCount: number;
  supplierPriority?: ProductSupplierPriorityInfo | null;
}

export interface RestockInputDto {
  productId: string;
  qtyAdd: number;
  bonusQty?: number;
  unitCostPrice?: number;
  supplierId?: string | null;
  supplierName?: string | null;
  expiryDate?: string | null; // Format YYYY-MM-DD
  batchCode?: string | null;
  notes?: string | null;
  employeeId: string;
  confirmDuplicate?: boolean;
}

export interface RestockResultDto {
  productId: string;
  productName: string;
  qtyBefore: number;
  qtyAfter: number;
  qtyDiff: number;
  bonusQty: number;
  effectiveCostPrice: number;
  supplierId?: string | null;
  supplierName?: string | null;
  batchId?: string;
  adjustmentId: string;
  restockedAt: string;
}

export interface WarehouseActivityDto {
  id: string;
  productId: string;
  productName: string;
  categoryName?: string;
  qtyDiff: number;
  reason: string;
  createdAt: string;
  actorName?: string;
  actorNim?: string;
  shiftInfo?: string;
  batchCode?: string;
  expiryDate?: string | null;
  notes?: string | null;
  formattedDate?: string;
  formattedTime?: string;
}

// =============================================================
// 1. Ringkasan Kesehatan Stok (Dashboard KPI Gudang)
// =============================================================
export async function getWarehouseSummary(): Promise<WarehouseSummaryDto> {
  const nowWib = new Date();
  const todayStr = getTodayWib(nowWib);
  const in7Days = getOffsetDateWib(7, nowWib);
  const lowStockThreshold = await getLowStockThreshold();

  // 1. Total SKU aktif & stok + batch FEFO (<= 7 hari / expired) + alert FEFO terbuka + restock hari ini secara paralel
  const [activeProducts, expiringBatches, [openAlertStats], [todayAdjustmentStats]] = await Promise.all([
    db
      .select({
        id: products.id,
        stockQty: products.stockQty,
        isPerishable: products.isPerishable,
      })
      .from(products)
      .where(and(eq(products.isActive, true), isNull(products.deletedAt))),
    db
      .select({
        productId: stockBatches.productId,
      })
      .from(stockBatches)
      .innerJoin(products, eq(stockBatches.productId, products.id))
      .where(
        and(
          eq(products.isActive, true),
          isNull(products.deletedAt),
          isNotNull(stockBatches.expiryDate),
          gt(stockBatches.currentQty, 0),
          lte(stockBatches.expiryDate, in7Days),
        ),
      ),
    db
      .select({
        count: sql<number>`COALESCE(COUNT(*), 0)::int`,
      })
      .from(productConditionReports)
      .innerJoin(stockBatches, eq(productConditionReports.batchId, stockBatches.id))
      .innerJoin(products, eq(stockBatches.productId, products.id))
      .where(
        and(
          eq(products.isActive, true),
          isNull(products.deletedAt),
          gt(stockBatches.currentQty, 0),
          notInArray(productConditionReports.status, ['EXECUTED', 'CLOSED']),
        ),
      ),
    db
      .select({
        count: sql<number>`COALESCE(COUNT(*), 0)::int`,
      })
      .from(stockAdjustments)
      .where(
        and(
          or(
            ilike(stockAdjustments.reason, '%RESTOCK GUDANG%'),
            ilike(stockAdjustments.reason, '%PENERIMAAN ACC%'),
          ),
          sql`DATE(${stockAdjustments.createdAt} AT TIME ZONE 'Asia/Jakarta') = ${todayStr}::date`,
        ),
      ),
  ]);

  let outOfStockSku = 0;
  let lowStockSku = 0;
  let perishableSku = 0;

  for (const p of activeProducts) {
    // Murni produk yang ditandai is_perishable = true (bukan semua non-barcode)
    if (p.isPerishable) {
      perishableSku++;
    }
    if (p.stockQty <= 0) {
      outOfStockSku++;
    } else if (p.stockQty <= lowStockThreshold) {
      lowStockSku++;
    }
  }

  const uniqueExpiringProductIds = new Set(expiringBatches.map((b) => b.productId));
  const activeFefoAlertCount = openAlertStats?.count ?? 0;

  return {
    totalSku: activeProducts.length,
    outOfStockSku,
    lowStockSku,
    lowStockThreshold,
    expiringSoonSku: Math.max(uniqueExpiringProductIds.size, activeFefoAlertCount),
    activeFefoAlertCount,
    todayRestockCount: todayAdjustmentStats?.count ?? 0,
    perishableSku,
  };
}

export interface WarehouseApprovalNotificationItem {
  id: string;
  receiveNumber: string;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'REVISED';
  deliveryNote: string | null;
  managerNote: string | null;
  isNewProductProposal: boolean;
  productSummary: string;
  updatedAt: string;
}

export interface WarehouseApprovalNotificationsDto {
  rejectedCount: number;
  revisedCount: number;
  pendingCount: number;
  approvedTodayCount: number;
  recentItems: WarehouseApprovalNotificationItem[];
}

export async function getWarehouseApprovalNotifications(
  employeeId?: string,
): Promise<WarehouseApprovalNotificationsDto> {
  const nowWib = new Date();
  const todayStr = getTodayWib(nowWib);
  const sevenDaysAgo = new Date(nowWib.getTime() - 7 * 24 * 60 * 60 * 1000);

  const baseConds: SQL[] = [isNull(stockReceiveDrafts.deletedAt)];
  if (employeeId) {
    baseConds.push(eq(stockReceiveDrafts.createdByEmployeeId, employeeId));
  }

  const recentDrafts = await db
    .select({
      id: stockReceiveDrafts.id,
      receiveNumber: stockReceiveDrafts.receiveNumber,
      status: stockReceiveDrafts.status,
      deliveryNote: stockReceiveDrafts.deliveryNote,
      managerNote: stockReceiveDrafts.managerNote,
      updatedAt: stockReceiveDrafts.updatedAt,
      approvedAt: stockReceiveDrafts.approvedAt,
    })
    .from(stockReceiveDrafts)
    .where(
      and(
        ...baseConds,
        inArray(stockReceiveDrafts.status, ['REJECTED', 'REVISED', 'APPROVED', 'SUBMITTED']),
        gte(stockReceiveDrafts.updatedAt, sevenDaysAgo),
      ),
    )
    .orderBy(desc(stockReceiveDrafts.updatedAt))
    .limit(20);

  const draftIds = recentDrafts.map((d) => d.id);
  const itemsByDraft = new Map<string, string[]>();
  if (draftIds.length > 0) {
    const itemRows = await db
      .select({
        draftId: stockReceiveItems.draftId,
        productName: products.name,
        qty: stockReceiveItems.qty,
      })
      .from(stockReceiveItems)
      .innerJoin(products, eq(stockReceiveItems.productId, products.id))
      .where(inArray(stockReceiveItems.draftId, draftIds));

    for (const row of itemRows) {
      const list = itemsByDraft.get(row.draftId) ?? [];
      list.push(`${row.productName} (+${row.qty})`);
      itemsByDraft.set(row.draftId, list);
    }
  }

  let rejectedCount = 0;
  let revisedCount = 0;
  let pendingCount = 0;
  let approvedTodayCount = 0;

  const recentItems: WarehouseApprovalNotificationItem[] = recentDrafts.map((d) => {
    if (d.status === 'REJECTED') rejectedCount++;
    else if (d.status === 'REVISED') revisedCount++;
    else if (d.status === 'SUBMITTED') pendingCount++;
    else if (d.status === 'APPROVED') {
      const approvedDay = d.approvedAt
        ? new Date(d.approvedAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' })
        : '';
      if (approvedDay === todayStr) approvedTodayCount++;
    }

    const prods = itemsByDraft.get(d.id) ?? [];
    const productSummary =
      prods.length === 0
        ? d.deliveryNote || d.receiveNumber
        : prods.length <= 2
          ? prods.join(', ')
          : `${prods.slice(0, 2).join(', ')} +${prods.length - 2} lainnya`;

    return {
      id: d.id,
      receiveNumber: d.receiveNumber,
      status: d.status,
      deliveryNote: d.deliveryNote,
      managerNote: d.managerNote,
      isNewProductProposal: Boolean(d.deliveryNote?.startsWith('[USULAN PRODUK BARU]')),
      productSummary,
      updatedAt: d.updatedAt.toISOString(),
    };
  });

  return {
    rejectedCount,
    revisedCount,
    pendingCount,
    approvedTodayCount,
    recentItems: recentItems.slice(0, 12),
  };
}

export async function getActiveWarehouseCategories(): Promise<Array<{ id: string; name: string }>> {
  return db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(and(eq(categories.isActive, true), isNull(categories.deletedAt)))
    .orderBy(asc(categories.name));
}

export async function getActiveWarehouseSuppliers(): Promise<Array<{ id: string; name: string }>> {
  return db
    .select({ id: suppliers.id, name: suppliers.name })
    .from(suppliers)
    .where(and(eq(suppliers.isActive, true), isNull(suppliers.deletedAt)))
    .orderBy(asc(suppliers.name))
    .limit(200);
}

// =============================================================
// 2. Daftar Produk Gudang & Radar FEFO
// =============================================================
export async function getWarehouseProducts(options: {
  search?: string;
  filter?: 'semua' | 'kritis' | 'habis' | 'fefo' | 'perishable';
  limit?: number;
  offset?: number;
}): Promise<{ items: WarehouseProductDto[]; total: number; lowStockThreshold: number }> {
  const { search, filter = 'semua', limit = 100, offset = 0 } = options;

  const nowWib = new Date();
  const todayStr = getTodayWib(nowWib);
  const in7DaysStr = getOffsetDateWib(7, nowWib);
  const in30DaysStr = getOffsetDateWib(30, nowWib);
  const lowStockThreshold = await getLowStockThreshold();

  const conditions: SQL[] = [
    eq(products.isActive, true),
    isNull(products.deletedAt),
  ];

  // Search filter (nama / barcode)
  if (search && search.trim()) {
    const q = `%${search.trim()}%`;
    conditions.push(
      or(
        ilike(products.name, q),
        eq(products.barcode, search.trim()),
        ilike(products.barcode, q),
      )!,
    );
  }

  // Filter kondisi stok
  if (filter === 'habis') {
    conditions.push(lte(products.stockQty, 0));
  } else if (filter === 'kritis') {
    conditions.push(
      gt(products.stockQty, 0),
      lte(products.stockQty, lowStockThreshold),
    );
  } else if (filter === 'perishable') {
    conditions.push(eq(products.isPerishable, true));
  } else if (filter === 'fefo') {
    // Dorong filter FEFO ke SQL agar tidak terpotong LIMIT/OFFSET produk abjad awal
    conditions.push(
      exists(
        db
          .select({ id: stockBatches.id })
          .from(stockBatches)
          .where(
            and(
              eq(stockBatches.productId, products.id),
              gt(stockBatches.currentQty, 0),
              isNotNull(stockBatches.expiryDate),
              lte(stockBatches.expiryDate, in30DaysStr),
            ),
          ),
      ),
    );
  }

  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      barcode: products.barcode,
      stockQty: products.stockQty,
      unit: products.unit,
      photoUrl: products.photoUrl,
      isPerishable: products.isPerishable,
      perishableType: products.perishableType,
      categoryName: categories.name,
    })
    .from(products)
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .where(and(...conditions))
    .orderBy(asc(products.name))
    .limit(limit)
    .offset(offset);

  // Ambil data batch aktif untuk produk-produk ini (FEFO radar & prioritas stok supplier luar)
  const productIds = rows.map((r) => r.id);
  const stockQtyMap = new Map<string, number>(rows.map((r) => [r.id, r.stockQty]));
  const batchesByProduct: Record<
    string,
    { expiryDate: string | null; currentQty: number }[]
  > = {};
  let supplierPriorityMap = new Map<string, ProductSupplierPriorityInfo>();

  if (productIds.length > 0) {
    const [activeBatches, supMap] = await Promise.all([
      db
        .select({
          productId: stockBatches.productId,
          expiryDate: stockBatches.expiryDate,
          currentQty: stockBatches.currentQty,
        })
        .from(stockBatches)
        .where(
          and(
            gt(stockBatches.currentQty, 0),
            inArray(stockBatches.productId, productIds),
          ),
        )
        .orderBy(asc(stockBatches.expiryDate)),
      getActiveSupplierPriorityByProducts(productIds, stockQtyMap, todayStr),
    ]);
    supplierPriorityMap = supMap;

    for (const b of activeBatches) {
      if (!batchesByProduct[b.productId]) {
        batchesByProduct[b.productId] = [];
      }
      batchesByProduct[b.productId]!.push(b);
    }
  }

  // Map ke DTO terstruktur dengan urgensi FEFO
  const items: WarehouseProductDto[] = rows.map((r) => {
    const batches = batchesByProduct[r.id] ?? [];
    const nearestBatch = batches.find((b) => b.expiryDate) ?? batches[0];
    const nearestExp = nearestBatch?.expiryDate ?? null;

    let expiryUrgency: WarehouseProductDto['expiryUrgency'] = 'NONE';
    if (nearestExp) {
      if (nearestExp < todayStr) {
        expiryUrgency = 'EXPIRED';
      } else if (nearestExp <= in7DaysStr) {
        expiryUrgency = 'CRITICAL';
      } else if (nearestExp <= in30DaysStr) {
        expiryUrgency = 'WARNING';
      } else {
        expiryUrgency = 'SAFE';
      }
    }

    let stockStatus: WarehouseProductDto['stockStatus'] = 'SAFE';
    if (r.stockQty <= 0) {
      stockStatus = 'OUT_OF_STOCK';
    } else if (r.stockQty <= lowStockThreshold) {
      stockStatus = 'LOW_STOCK';
    }

    return {
      id: r.id,
      name: r.name,
      barcode: r.barcode,
      categoryName: r.categoryName ?? 'Umum',
      stockQty: r.stockQty,
      unit: r.unit,
      photoUrl: r.photoUrl,
      isPerishable: r.isPerishable,
      perishableType: r.perishableType,
      stockStatus,
      nearestExpiryDate: nearestExp,
      expiryUrgency,
      activeBatchesCount: batches.length,
      supplierPriority: supplierPriorityMap.get(r.id) ?? null,
    };
  });

  // Urutkan filter FEFO dari yang paling cepat kedaluwarsa
  let filteredItems = items;
  if (filter === 'fefo') {
    filteredItems = items
      .filter((i) => i.expiryUrgency === 'EXPIRED' || i.expiryUrgency === 'CRITICAL' || i.expiryUrgency === 'WARNING')
      .sort((a, b) => {
        if (!a.nearestExpiryDate) return 1;
        if (!b.nearestExpiryDate) return -1;
        return a.nearestExpiryDate.localeCompare(b.nearestExpiryDate);
      });
  }

  return {
    items: filteredItems,
    total: filteredItems.length,
    lowStockThreshold,
  };
}

// =============================================================
// 3. Inbound Restock Barang Datang (ACID Transaction)
// =============================================================
export async function restockProductByWarehouse(
  input: RestockInputDto,
): Promise<RestockResultDto> {
  const { productId, qtyAdd, expiryDate, batchCode, notes, employeeId } = input;
  const safeBonusQty = Math.max(0, Math.floor(input.bonusQty ?? 0));
  const totalAdded = qtyAdd + safeBonusQty;

  if (!Number.isInteger(qtyAdd) || qtyAdd <= 0) {
    throw new Error('Jumlah restock harus berupa bilangan bulat positif.');
  }

  // 1. Verifikasi Petugas (Gudang, Admin Shift, atau Manager aktif)
  let actorName = '';
  let actorNim = '';
  let callerAdminId: string | null = null;

  const emp = await db.query.employees.findFirst({
    where: and(
      eq(employees.id, employeeId),
      eq(employees.isActive, true),
      isNull(employees.deletedAt),
    ),
    columns: { id: true, fullName: true, nim: true, jabatan: true },
  });

  if (emp) {
    actorName = emp.fullName;
    actorNim = `NIM ${emp.nim}`;
  } else {
    const adm = await db.query.admins.findFirst({
      where: and(
        eq(admins.id, employeeId),
        eq(admins.isActive, true),
        isNull(admins.deletedAt),
      ),
      columns: { id: true, fullName: true, nidn: true, role: true },
    });
    if (adm) {
      actorName = adm.fullName;
      actorNim = adm.nidn ? `ID ${adm.nidn} (${adm.role})` : adm.role;
      callerAdminId = adm.id;
    } else {
      throw new Error('Petugas tidak terdaftar atau tidak aktif.');
    }
  }

  // 2. Cari Admin Aktif untuk FK Audit Trail stockAdjustments
  const auditAdminId =
    callerAdminId ??
    (
      await db.query.admins.findFirst({
        where: and(
          eq(admins.isActive, true),
          isNull(admins.deletedAt),
          eq(admins.role, 'MANAGER'),
        ),
        columns: { id: true },
      })
    )?.id ??
    (
      await db.query.admins.findFirst({
        where: and(eq(admins.isActive, true), isNull(admins.deletedAt)),
        columns: { id: true },
      })
    )?.id;

  if (!auditAdminId) {
    throw new Error('Sistem audit admin tidak tersedia.');
  }

  const nowWib = new Date();
  const todayCompact = getTodayWib(nowWib).replace(/-/g, '');
  const wibShifted = new Date(nowWib.getTime() + 7 * 60 * 60 * 1000);
  const dayNames = ['MINGGU', 'SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU'] as const;
  const currentDay = dayNames[wibShifted.getUTCDay()];
  const hour = String(wibShifted.getUTCHours()).padStart(2, '0');
  const min = String(wibShifted.getUTCMinutes()).padStart(2, '0');
  const timeStr = `${hour}:${min}`;

  const autoBatchCode =
    batchCode?.trim() || `IN-${todayCompact}-${randomInt(1000, 10000)}`;
  const cleanExpiryDate = expiryDate?.trim() || null;
  const todayStrWib = getTodayWib(nowWib);
  if (cleanExpiryDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanExpiryDate)) {
      throw new Error('Format tanggal kedaluwarsa harus YYYY-MM-DD.');
    }
    if (cleanExpiryDate < todayStrWib) {
      throw new Error(`Tanggal kedaluwarsa (${cleanExpiryDate}) sudah terlewat. Tidak dapat menerima barang kedaluwarsa.`);
    }
  }
  const computedExpiryClass = deriveExpiryClass(cleanExpiryDate);

  let productName = '';
  let qtyBefore = 0;
  let qtyAfter = 0;
  let effectiveCostPrice = 0;
  let resolvedSupplierId: string | null = null;
  let resolvedSupplierName: string | null = null;
  let createdBatchId: string | undefined;
  let createdAdjId = '';

  // 3. Transaksi ACID: Lock Produk -> Validasi Kebijakan Expired -> Update Stok -> Insert Batch -> Audit Log
  await db.transaction(async (tx) => {
    const [lockedProduct] = await tx
      .select({
        id: products.id,
        name: products.name,
        categoryId: products.categoryId,
        isPerishable: products.isPerishable,
        stockQty: products.stockQty,
        costPrice: products.costPrice,
        unit: products.unit,
        isActive: products.isActive,
        deletedAt: products.deletedAt,
      })
      .from(products)
      .where(eq(products.id, productId))
      .for('update')
      .limit(1);

    if (!lockedProduct || !lockedProduct.isActive || lockedProduct.deletedAt) {
      throw new Error('Produk tidak ditemukan, nonaktif, atau telah dihapus.');
    }

    const [catRow] = await tx
      .select({ name: categories.name })
      .from(categories)
      .where(eq(categories.id, lockedProduct.categoryId))
      .limit(1);

    if (
      requiresExpiryDate({
        categoryName: catRow?.name,
        isPerishable: lockedProduct.isPerishable,
      }) &&
      !cleanExpiryDate
    ) {
      throw new AppError(
        'BAD_REQUEST',
        `Tanggal kedaluwarsa (Expired Date) wajib diisi untuk produk "${lockedProduct.name}" (Kategori: ${catRow?.name ?? 'Konsumsi'}).`,
        422,
      );
    }

    // Guard anti-dobel submit 30 detik (mencegah klik ganda / stale cache seperti kasus Klepon +5 dobel)
    if (!input.confirmDuplicate) {
      const recentWindowStart = new Date(nowWib.getTime() - DUPLICATE_RESTOCK_WINDOW_MS);
      const [recentIdentical] = await tx
        .select({ id: stockBatches.id, createdAt: stockBatches.createdAt })
        .from(stockBatches)
        .where(
          and(
            eq(stockBatches.productId, productId),
            eq(stockBatches.initialQty, totalAdded),
            gte(stockBatches.createdAt, recentWindowStart),
          ),
        )
        .orderBy(desc(stockBatches.createdAt))
        .limit(1);

      if (
        recentIdentical &&
        isWithinDuplicateRestockWindow({ lastCreatedAt: new Date(recentIdentical.createdAt), now: nowWib })
      ) {
        const secsAgo = Math.max(
          1,
          Math.round((nowWib.getTime() - new Date(recentIdentical.createdAt).getTime()) / 1000),
        );
        throw new AppError(
          'DUPLICATE_RESTOCK',
          `Restock identik (+${totalAdded} ${lockedProduct.unit} ${lockedProduct.name}) baru saja dicatat ${secsAgo} detik lalu.`,
          409,
        );
      }
    }

    productName = lockedProduct.name;
    qtyBefore = lockedProduct.stockQty;
    qtyAfter = qtyBefore + totalAdded;

    const baseUnitCost =
      input.unitCostPrice !== undefined && input.unitCostPrice >= 0
        ? input.unitCostPrice
        : Number(lockedProduct.costPrice ?? 0);
    effectiveCostPrice =
      safeBonusQty > 0 && totalAdded > 0
        ? Math.round((qtyAdd * baseUnitCost) / totalAdded)
        : baseUnitCost;

    // A. Update Master Stok Produk secara atomik pada baris terkunci
    await tx
      .update(products)
      .set({
        stockQty: sql`${products.stockQty} + ${totalAdded}`,
        updatedAt: nowWib,
      })
      .where(eq(products.id, productId));

    const bonusLabel =
      safeBonusQty > 0
        ? ` (${qtyAdd} beli + ${safeBonusQty} bonus gratis supplier; HPP efektif Rp ${effectiveCostPrice.toLocaleString('id-ID')})`
        : '';

    // B. Resolusi Supplier Opsional (NULL = stok milik Wiramart sendiri; terisi = stok titipan / supplier luar)
    resolvedSupplierId = await resolveNormalizedSupplierId(tx, {
      supplierId: input.supplierId ?? null,
      supplierName: input.supplierName ?? null,
      createdByAdminId: auditAdminId,
      autoNote: 'Terdaftar otomatis saat restock cepat gudang',
    });

    if (resolvedSupplierId) {
      const [supRow] = await tx
        .select({ name: suppliers.name })
        .from(suppliers)
        .where(eq(suppliers.id, resolvedSupplierId))
        .limit(1);
      resolvedSupplierName = supRow?.name ?? input.supplierName?.trim() ?? null;
    }

    const supplierLabel = resolvedSupplierName ? ` [Supplier Luar: ${resolvedSupplierName}]` : '';

    // C. Buat Stock Batch baru (FEFO/FIFO + Prioritas Supplier tracking)
    const [batchRecord] = await tx
      .insert(stockBatches)
      .values({
        productId,
        supplierId: resolvedSupplierId,
        batchCode: autoBatchCode,
        costPrice: effectiveCostPrice.toString(),
        initialQty: totalAdded,
        currentQty: totalAdded,
        expiryDate: cleanExpiryDate,
        expiryClass: computedExpiryClass,
        receivedAt: nowWib,
        notes: notes
          ? `Diterima oleh ${actorName} (${actorNim})${supplierLabel}${bonusLabel}: ${notes}`
          : `Restock gudang oleh ${actorName} (${actorNim})${supplierLabel}${bonusLabel}`,
        createdAt: nowWib,
        updatedAt: nowWib,
      })
      .returning({ id: stockBatches.id });

    createdBatchId = batchRecord?.id;

    // C. Deteksi Sesi Shift aktif atau jadwal piket WIB saat restock
    let shiftLabel = '';
    try {
      const activeShift = await tx.query.shifts.findFirst({
        where: and(eq(shifts.status, 'ACTIVE'), isNull(shifts.clockOut)),
        orderBy: [desc(shifts.clockIn)],
        with: {
          employee: {
            columns: { fullName: true, nim: true },
          },
        },
      });

      if (activeShift?.employee) {
        shiftLabel = `Shift Kasir Aktif: ${activeShift.employee.fullName} (NIM ${activeShift.employee.nim})`;
      } else {
        const sched = await tx.query.shiftSchedules.findFirst({
          where: and(
            eq(shiftSchedules.dayOfWeek, currentDay),
            eq(shiftSchedules.isActive, true),
            lte(shiftSchedules.slotStart, timeStr),
            gt(shiftSchedules.slotEnd, timeStr),
          ),
        });

        if (sched) {
          let assignedEmployeeName = '';
          if (sched.employeeId) {
            const empSched = await tx.query.employees.findFirst({
              where: eq(employees.id, sched.employeeId),
              columns: { fullName: true, nim: true },
            });
            if (empSched) {
              assignedEmployeeName = ` (${empSched.fullName})`;
            }
          }
          const koord = sched.coordinatorName ? ` • Koordinator: ${sched.coordinatorName}` : '';
          shiftLabel = `Jadwal ${currentDay} (${sched.slotStart}–${sched.slotEnd} WIB)${assignedEmployeeName}${koord}`;
        } else {
          shiftLabel = `Shift ${currentDay} (${timeStr} WIB)`;
        }
      }
    } catch (err) {
      console.warn('[warehouseService] Gagal mendeteksi shift:', err);
    }

    const shiftInfoText = shiftLabel ? ` • ${shiftLabel}` : '';

    // D. Insert ke Audit Log Stock Adjustments
    const expInfo = cleanExpiryDate ? ` Exp: ${cleanExpiryDate}` : '';
    const bonusInfo =
      safeBonusQty > 0
        ? ` [${qtyAdd} beli + ${safeBonusQty} bonus gratis; HPP efektif Rp ${effectiveCostPrice.toLocaleString('id-ID')}]`
        : '';
    const supplierReasonInfo = resolvedSupplierName ? ` • Supplier: ${resolvedSupplierName}` : '';
    const noteInfo = notes ? ` Catatan: ${notes}` : '';
    const reasonText = `[RESTOCK GUDANG${shiftInfoText}${supplierReasonInfo} • Petugas: ${actorName} (${actorNim}) • ${timeStr} WIB] Masuk +${totalAdded} ${lockedProduct.unit}${bonusInfo} (Batch: ${autoBatchCode}${expInfo}).${noteInfo}`.trim();

    const [adjRecord] = await tx
      .insert(stockAdjustments)
      .values({
        productId,
        batchId: createdBatchId ?? null,
        qtyBefore,
        qtyAfter,
        qtyDiff: totalAdded,
        reason: reasonText,
        adjustedByAdminId: auditAdminId,
        createdAt: nowWib,
      })
      .returning({ id: stockAdjustments.id });

    createdAdjId = adjRecord.id;
  });

  return {
    productId,
    productName,
    qtyBefore,
    qtyAfter,
    qtyDiff: totalAdded,
    bonusQty: safeBonusQty,
    effectiveCostPrice,
    supplierId: resolvedSupplierId,
    supplierName: resolvedSupplierName,
    batchId: createdBatchId,
    adjustmentId: createdAdjId,
    restockedAt: nowWib.toISOString(),
  };
}

// =============================================================
// 4. Log Aktivitas Restock Gudang Terbaru
// =============================================================
export async function getWarehouseActivityLogs(limit = 50): Promise<WarehouseActivityDto[]> {
  const rows = await db
    .select({
      id: stockAdjustments.id,
      productId: stockAdjustments.productId,
      productName: products.name,
      categoryName: categories.name,
      qtyDiff: stockAdjustments.qtyDiff,
      reason: stockAdjustments.reason,
      createdAt: stockAdjustments.createdAt,
    })
    .from(stockAdjustments)
    .leftJoin(products, eq(stockAdjustments.productId, products.id))
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .where(
      or(
        ilike(stockAdjustments.reason, '%RESTOCK GUDANG%'),
        ilike(stockAdjustments.reason, '%PENERIMAAN ACC%'),
      ),
    )
    .orderBy(desc(stockAdjustments.createdAt))
    .limit(limit);

  return rows.map((r) => {
    const dateObj = new Date(r.createdAt);

    const formattedDate = dateObj.toLocaleDateString('id-ID', {
      timeZone: 'Asia/Jakarta',
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });

    const formattedTime = `${dateObj.toLocaleTimeString('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
    })} WIB`;

    const reasonStr = r.reason || '';

    let actorName: string | undefined;
    let actorNim: string | undefined;
    const actorMatch =
      reasonStr.match(/oleh\s+([^(]+)\s*\(([^)]+)\)/i) ||
      reasonStr.match(/Petugas:\s+([^(]+)\s*\(([^)]+)\)/i);
    if (actorMatch) {
      actorName = actorMatch[1].trim();
      actorNim = actorMatch[2].trim();
    }

    let shiftInfo: string | undefined;
    const shiftMatch = reasonStr.match(/(?:Shift[^\•\•\]]+|Jadwal[^\•\•\]]+)/i);
    if (shiftMatch) {
      shiftInfo = shiftMatch[0].trim();
    }

    let batchCode: string | undefined;
    const batchMatch = reasonStr.match(/Batch:\s*([A-Za-z0-9\-]+)/i);
    if (batchMatch) {
      batchCode = batchMatch[1].trim();
    }

    let expiryDate: string | undefined;
    const expMatch = reasonStr.match(/Exp:\s*([0-9\-]+)/i);
    if (expMatch) {
      expiryDate = expMatch[1].trim();
    }

    let notes: string | undefined;
    const noteMatch = reasonStr.match(/Catatan:\s*([^.]+)/i);
    if (noteMatch) {
      notes = noteMatch[1].trim();
    }

    return {
      id: r.id,
      productId: r.productId,
      productName: r.productName ?? 'Produk',
      categoryName: r.categoryName ?? 'Umum',
      qtyDiff: r.qtyDiff,
      reason: r.reason,
      createdAt: r.createdAt.toISOString(),
      actorName,
      actorNim,
      shiftInfo,
      batchCode,
      expiryDate,
      notes,
      formattedDate,
      formattedTime,
    };
  });
}
