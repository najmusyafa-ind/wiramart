// =============================================================
// src/lib/services/fefoAlertService.ts
// Domain Logic: FEFO Early Warning System & To-Do List Gudang
// Transaksi ACID & Validasi FEFO
// =============================================================

import { z } from 'zod';
import { db } from '@/lib/db/client';
import {
  stockBatches,
  products,
  productConditionReports,
  discountPolicies,
  discountBarcodes,
  stockAdjustments,
  admins,
  employees,
  auditLogs,
} from '@/lib/db/schema';
import { eq, and, gt, lt, lte, isNull, isNotNull, desc, asc, count, or, ilike, inArray, notInArray, sql } from 'drizzle-orm';
import {
  AppError,
  getTodayWib,
  getOffsetDateWib,
  computeFefoDiscountedPrice,
} from '@/lib/utils/helpers';
import { computeExpiryClass } from '@/lib/services/stockReceiveService';

// ── TIPE DOMAIN STATUS & ENUMS ─────────────────────────────────

export type AlertLevel = 'H1_KRITIS' | 'H3_URGENT' | 'H5_WARNING' | 'H7_WATCH';
export type ConditionReportStatus =
  | 'ALERT_ONLY'
  | 'SUBMITTED'
  | 'MANAGER_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'EXECUTED'
  | 'CLOSED';
export type ManagerDecision = 'DISCOUNT' | 'DISPLAY_FRONT' | 'DESTROY' | 'RETURN_SUPPLIER' | 'HOLD';

// ── ZOD SCHEMAS (100% Runtime Validation) ──────────────────────

export const SubmitConditionReportSchema = z.object({
  physicalCondition: z
    .string()
    .trim()
    .min(5, 'Deskripsi kondisi fisik minimal 5 karakter')
    .max(500, 'Deskripsi kondisi fisik maksimal 500 karakter'),
  gudangSuggestion: z.string().trim().max(500, 'Saran gudang maksimal 500 karakter').optional().nullable(),
  suggestedDiscountPct: z
    .number()
    .min(1, 'Diskon minimal 1%')
    .max(100, 'Diskon maksimal 100%')
    .optional()
    .nullable(),
});

export function isValidCalendarDate(
  dateStr: string,
  opts?: { minYear?: number; maxYear?: number },
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (opts?.minYear !== undefined && y < opts.minYear) return false;
  if (opts?.maxYear !== undefined && y > opts.maxYear) return false;
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export const ManagerDecisionSchema = z
  .object({
    decision: z.enum(['DISCOUNT', 'DISPLAY_FRONT', 'DESTROY', 'RETURN_SUPPLIER', 'HOLD']),
    approvedDiscountPct: z.number().min(1, 'Diskon minimal 1%').max(100, 'Diskon maksimal 100%').optional(),
    managerNote: z.string().trim().max(500, 'Catatan pengelola maksimal 500 karakter').optional().nullable(),
    executeImmediately: z.boolean().optional().default(false),
    executedQty: z.number().int('Jumlah unit harus bilangan bulat').min(1, 'Jumlah unit minimal 1').optional(),
    remainingExpiryDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal kedaluwarsa harus YYYY-MM-DD')
      .refine(isValidCalendarDate, 'Tanggal kedaluwarsa sisa stok tidak valid')
      .optional()
      .nullable(),
    executionNote: z.string().trim().max(500, 'Catatan pelaksanaan maksimal 500 karakter').optional().nullable(),
  })
  .refine(
    (data) => data.decision !== 'DISCOUNT' || (data.approvedDiscountPct !== undefined && data.approvedDiscountPct > 0),
    {
      message: 'Persentase diskon wajib diisi jika keputusan adalah Diskon Cepat',
      path: ['approvedDiscountPct'],
    },
  )
  .refine(
    (data) =>
      !data.executeImmediately ||
      data.decision === 'DESTROY' ||
      data.decision === 'RETURN_SUPPLIER',
    {
      message: 'Pelaksanaan langsung hanya berlaku untuk keputusan Musnahkan atau Retur ke Pemasok.',
      path: ['executeImmediately'],
    },
  );

export const ExecuteConditionReportSchema = z.object({
  executionNote: z
    .string()
    .trim()
    .min(5, 'Catatan pelaksanaan di lapangan minimal 5 karakter')
    .max(500, 'Catatan pelaksanaan maksimal 500 karakter'),
  executedQty: z.number().int('Jumlah unit harus bilangan bulat').min(1, 'Jumlah unit minimal 1').optional(),
  remainingExpiryDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal kedaluwarsa harus YYYY-MM-DD')
    .refine(isValidCalendarDate, 'Tanggal kedaluwarsa sisa stok tidak valid')
    .optional()
    .nullable(),
});

export type SubmitConditionReportInput = z.infer<typeof SubmitConditionReportSchema>;
export type ManagerDecisionInput = z.input<typeof ManagerDecisionSchema>;
export type ExecuteConditionReportInput = z.input<typeof ExecuteConditionReportSchema>;

// ── HELPER: Hitung Hari & Klasifikasi Alert FEFO ───────────────

export function classifyAlertLevel(daysRemaining: number): AlertLevel {
  if (daysRemaining <= 1) return 'H1_KRITIS';
  if (daysRemaining <= 3) return 'H3_URGENT';
  if (daysRemaining <= 5) return 'H5_WARNING';
  return 'H7_WATCH';
}

function calculateDaysDifference(expiryDateStr: string, todayStr: string): number {
  const exp = new Date(expiryDateStr);
  const now = new Date(todayStr);
  const diffTime = exp.getTime() - now.getTime();
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
}

// =============================================================
// 1. ENGINE: Scan & Generate FEFO Alerts (On-Demand / Cron)
// =============================================================

export async function scanAndGenerateFEFOAlerts(): Promise<{
  scannedBatches: number;
  newAlerts: number;
  updatedAlerts: number;
  truncated: boolean;
}> {
  const now = new Date();
  const todayStr = getTodayWib(now);
  const in7Days = getOffsetDateWib(7, now);
  const CHUNK = 500;
  const MAX_CHUNKS = 20;
  const MAX_SCAN = 5000;
  const EXPIRED_REVOKE_NOTE =
    '[BLOKIR OTOMATIS KEDALUWARSA] Batch melewati tanggal kedaluwarsa. Diskon dinonaktifkan otomatis; wajib ditarik dan dimusnahkan atau diretur ke pemasok.';

  // 0A. Auto-nonaktifkan seluruh kebijakan & barcode diskon yang sudah melewati masa berlaku (validUntil < todayStr)
  const expiredPolicies = await db
    .update(discountPolicies)
    .set({ isActive: false, updatedAt: now })
    .where(and(eq(discountPolicies.isActive, true), lt(discountPolicies.validUntil, todayStr)))
    .returning({ id: discountPolicies.id });

  if (expiredPolicies.length > 0) {
    await db
      .update(discountBarcodes)
      .set({ isActive: false, remainingQty: 0 })
      .where(
        and(
          inArray(
            discountBarcodes.policyId,
            expiredPolicies.map((p) => p.id),
          ),
          eq(discountBarcodes.isActive, true),
        ),
      );
  }

  // 0B. Tutup otomatis (CLOSED) alert terbuka yang batch-nya sudah berstok 0 (hapus alert hantu) — chunked
  let zeroChunkCount = 0;
  while (zeroChunkCount < MAX_CHUNKS) {
    const zeroQtyReports = await db
      .select({ id: productConditionReports.id })
      .from(productConditionReports)
      .innerJoin(stockBatches, eq(productConditionReports.batchId, stockBatches.id))
      .where(
        and(
          lte(stockBatches.currentQty, 0),
          notInArray(productConditionReports.status, ['EXECUTED', 'CLOSED']),
        ),
      )
      .limit(CHUNK);

    if (zeroQtyReports.length === 0) break;

    await db
      .update(productConditionReports)
      .set({ status: 'CLOSED', updatedAt: now })
      .where(
        inArray(
          productConditionReports.id,
          zeroQtyReports.map((r) => r.id),
        ),
      );

    zeroChunkCount++;
    if (zeroQtyReports.length < CHUNK) break;
  }

  // 0C. Tutup otomatis (CLOSED) alert ALERT_ONLY yang tanggal expired-nya diperpanjang > 7 hari / dikosongkan — chunked
  let oowChunkCount = 0;
  while (oowChunkCount < MAX_CHUNKS) {
    const outOfWindowReports = await db
      .select({ id: productConditionReports.id })
      .from(productConditionReports)
      .innerJoin(stockBatches, eq(productConditionReports.batchId, stockBatches.id))
      .where(
        and(
          eq(productConditionReports.status, 'ALERT_ONLY'),
          or(isNull(stockBatches.expiryDate), gt(stockBatches.expiryDate, in7Days)),
        ),
      )
      .limit(CHUNK);

    if (outOfWindowReports.length === 0) break;

    await db
      .update(productConditionReports)
      .set({ status: 'CLOSED', updatedAt: now })
      .where(
        inArray(
          productConditionReports.id,
          outOfWindowReports.map((r) => r.id),
        ),
      );

    oowChunkCount++;
    if (outOfWindowReports.length < CHUNK) break;
  }

  // Cari seluruh batch aktif dengan sisa stok > 0 yang expired dalam <= 7 hari (atau sudah lewat)
  // Keyset pagination pada (expiry_date ASC, id ASC) dengan safety cap MAX_SCAN
  let scannedBatches = 0;
  let newAlerts = 0;
  let updatedAlerts = 0;
  let truncated = false;
  let cursor: { expiryDate: string; id: string } | null = null;

  while (scannedBatches < MAX_SCAN) {
    const remaining = MAX_SCAN - scannedBatches;
    const fetchLimit = remaining <= CHUNK ? remaining + 1 : CHUNK;

    const whereConditions = [
      gt(stockBatches.currentQty, 0),
      isNotNull(stockBatches.expiryDate),
      lte(stockBatches.expiryDate, in7Days),
      isNull(products.deletedAt),
      eq(products.isActive, true),
    ];

    if (cursor !== null) {
      const cursorCond = or(
        gt(stockBatches.expiryDate, cursor.expiryDate),
        and(eq(stockBatches.expiryDate, cursor.expiryDate), gt(stockBatches.id, cursor.id)),
      );
      if (cursorCond) whereConditions.push(cursorCond);
    }

    const rawChunk = await db
      .select({
        batchId: stockBatches.id,
        productId: stockBatches.productId,
        currentQty: stockBatches.currentQty,
        expiryDate: stockBatches.expiryDate,
        productName: products.name,
      })
      .from(stockBatches)
      .innerJoin(products, eq(stockBatches.productId, products.id))
      .where(and(...whereConditions))
      .orderBy(asc(stockBatches.expiryDate), asc(stockBatches.id))
      .limit(fetchLimit);

    if (rawChunk.length === 0) break;

    let hitCap = false;
    let expiringBatches = rawChunk;
    if (rawChunk.length > remaining) {
      expiringBatches = rawChunk.slice(0, remaining);
      truncated = true;
      hitCap = true;
      console.warn(
        `[FEFO Scan] Batas aman pemindaian tercapai (${MAX_SCAN} batch). Sisa batch akan dipindai pada siklus berikutnya.`,
      );
    }

    scannedBatches += expiringBatches.length;

    const lastRow = expiringBatches[expiringBatches.length - 1];
    if (lastRow?.expiryDate) {
      cursor = { expiryDate: lastRow.expiryDate, id: lastRow.batchId };
    }

    const validBatches = expiringBatches.filter(
      (b): b is typeof b & { expiryDate: string } => Boolean(b.expiryDate),
    );

    if (validBatches.length > 0) {
      const batchIds = validBatches.map((b) => b.batchId);

      // Bulk-prefetch openReports & executedReports per chunk (2 query pengganti 2 * N)
      const [openReports, executedReports] = await Promise.all([
        db
          .select({
            id: productConditionReports.id,
            batchId: productConditionReports.batchId,
            status: productConditionReports.status,
            managerDecision: productConditionReports.managerDecision,
            alertLevel: productConditionReports.alertLevel,
            qtyAtAlert: productConditionReports.qtyAtAlert,
            daysRemainingAtAlert: productConditionReports.daysRemainingAtAlert,
          })
          .from(productConditionReports)
          .where(
            and(
              inArray(productConditionReports.batchId, batchIds),
              notInArray(productConditionReports.status, ['EXECUTED', 'CLOSED']),
            ),
          ),
        db
          .select({
            id: productConditionReports.id,
            batchId: productConditionReports.batchId,
            managerDecision: productConditionReports.managerDecision,
          })
          .from(productConditionReports)
          .where(
            and(
              inArray(productConditionReports.batchId, batchIds),
              eq(productConditionReports.status, 'EXECUTED'),
            ),
          )
          .orderBy(desc(productConditionReports.executedAt), desc(productConditionReports.createdAt)),
      ]);

      const openReportByBatch = new Map<string, (typeof openReports)[number]>();
      for (const r of openReports) {
        if (!openReportByBatch.has(r.batchId)) {
          openReportByBatch.set(r.batchId, r);
        }
      }

      const latestExecutedByBatch = new Map<string, (typeof executedReports)[number]>();
      const hasExecutedPromoByBatch = new Set<string>();
      for (const r of executedReports) {
        if (!latestExecutedByBatch.has(r.batchId)) {
          latestExecutedByBatch.set(r.batchId, r);
        }
        if (r.managerDecision === 'DISCOUNT' || r.managerDecision === 'DISPLAY_FRONT') {
          hasExecutedPromoByBatch.add(r.batchId);
        }
      }

      const batchIdsToDeactivatePolicies: string[] = [];
      const alertOnlyUpdates: Array<{
        id: string;
        alertLevel: AlertLevel;
        qtyAtAlert: number;
        daysRemainingAtAlert: number;
      }> = [];
      const expiredApprovedRevokes: Array<{
        id: string;
        qtyAtAlert: number;
        daysRemainingAtAlert: number;
      }> = [];
      const newAlertValues: Array<{
        batchId: string;
        alertLevel: AlertLevel;
        qtyAtAlert: number;
        daysRemainingAtAlert: number;
        status: 'ALERT_ONLY';
        managerNote: string | null;
      }> = [];

      for (const b of validBatches) {
        const daysRemaining = calculateDaysDifference(b.expiryDate, todayStr);
        const alertLevel = classifyAlertLevel(daysRemaining);
        const isAlreadyExpired = b.expiryDate < todayStr;
        const openReport = openReportByBatch.get(b.batchId);

        if (openReport) {
          if (openReport.status === 'ALERT_ONLY') {
            // Lewati UPDATE no-op bila seluruh field ALERT_ONLY tidak berubah
            if (
              openReport.alertLevel !== alertLevel ||
              openReport.qtyAtAlert !== b.currentQty ||
              openReport.daysRemainingAtAlert !== daysRemaining
            ) {
              alertOnlyUpdates.push({
                id: openReport.id,
                alertLevel,
                qtyAtAlert: b.currentQty,
                daysRemainingAtAlert: daysRemaining,
              });
            }
          } else if (
            isAlreadyExpired &&
            openReport.status === 'APPROVED' &&
            (openReport.managerDecision === 'DISCOUNT' ||
              openReport.managerDecision === 'DISPLAY_FRONT')
          ) {
            batchIdsToDeactivatePolicies.push(b.batchId);
            expiredApprovedRevokes.push({
              id: openReport.id,
              qtyAtAlert: b.currentQty,
              daysRemainingAtAlert: daysRemaining,
            });
          }
          continue;
        }

        // Tidak ada laporan terbuka pada batch ini
        if (isAlreadyExpired) {
          batchIdsToDeactivatePolicies.push(b.batchId);
          newAlertValues.push({
            batchId: b.batchId,
            alertLevel: 'H1_KRITIS',
            qtyAtAlert: b.currentQty,
            daysRemainingAtAlert: daysRemaining,
            status: 'ALERT_ONLY',
            managerNote: hasExecutedPromoByBatch.has(b.batchId) ? EXPIRED_REVOKE_NOTE : null,
          });
        } else {
          // Cek apakah tindakan EXECUTED terakhir adalah DISKON/PAJANG DEPAN yang masih aktif sebelum kedaluwarsa
          const latestExecuted = latestExecutedByBatch.get(b.batchId);
          if (
            latestExecuted &&
            (latestExecuted.managerDecision === 'DISCOUNT' ||
              latestExecuted.managerDecision === 'DISPLAY_FRONT')
          ) {
            continue;
          }

          newAlertValues.push({
            batchId: b.batchId,
            alertLevel,
            qtyAtAlert: b.currentQty,
            daysRemainingAtAlert: daysRemaining,
            status: 'ALERT_ONLY',
            managerNote: null,
          });
        }
      }

      // Bulk-nonaktifkan kebijakan & barcode diskon pada batch kedaluwarsa (2 query pengganti 2 * N)
      if (batchIdsToDeactivatePolicies.length > 0) {
        const activeBatchPolicies = await db
          .update(discountPolicies)
          .set({ isActive: false, updatedAt: now })
          .where(
            and(
              inArray(discountPolicies.batchId, batchIdsToDeactivatePolicies),
              eq(discountPolicies.isActive, true),
            ),
          )
          .returning({ id: discountPolicies.id });

        if (activeBatchPolicies.length > 0) {
          await db
            .update(discountBarcodes)
            .set({ isActive: false, remainingQty: 0 })
            .where(
              and(
                inArray(
                  discountBarcodes.policyId,
                  activeBatchPolicies.map((p) => p.id),
                ),
                eq(discountBarcodes.isActive, true),
              ),
            );
        }
      }

      // Bulk-update ALERT_ONLY yang berubah nilainya (1 statement)
      if (alertOnlyUpdates.length > 0) {
        const nowIso = now.toISOString();
        const valueTuples = alertOnlyUpdates.map(
          (u) =>
            sql`(${u.id}::uuid, ${u.alertLevel}::public.alert_level, ${u.qtyAtAlert}::integer, ${u.daysRemainingAtAlert}::integer)`,
        );
        const updatedRows = await db.execute(sql`
          UPDATE ${productConditionReports} AS r
          SET
            alert_level = v.alert_level,
            qty_at_alert = v.qty_at_alert,
            days_remaining_at_alert = v.days_remaining_at_alert,
            updated_at = ${nowIso}::timestamptz
          FROM (VALUES ${sql.join(valueTuples, sql`, `)})
            AS v(id, alert_level, qty_at_alert, days_remaining_at_alert)
          WHERE r.id = v.id
            AND r.status = 'ALERT_ONLY'
          RETURNING r.id
        `);
        updatedAlerts += Array.isArray(updatedRows) ? updatedRows.length : alertOnlyUpdates.length;
      }

      // Bulk-revoke APPROVED promo yang sudah melewati kedaluwarsa (1 statement)
      if (expiredApprovedRevokes.length > 0) {
        const nowIso = now.toISOString();
        const revokeTuples = expiredApprovedRevokes.map(
          (u) => sql`(${u.id}::uuid, ${u.qtyAtAlert}::integer, ${u.daysRemainingAtAlert}::integer)`,
        );
        const revokedRows = await db.execute(sql`
          UPDATE ${productConditionReports} AS r
          SET
            status = 'ALERT_ONLY',
            alert_level = 'H1_KRITIS',
            qty_at_alert = v.qty_at_alert,
            days_remaining_at_alert = v.days_remaining_at_alert,
            manager_decision = NULL,
            approved_discount_pct = NULL,
            manager_note = ${EXPIRED_REVOKE_NOTE},
            updated_at = ${nowIso}::timestamptz
          FROM (VALUES ${sql.join(revokeTuples, sql`, `)})
            AS v(id, qty_at_alert, days_remaining_at_alert)
          WHERE r.id = v.id
            AND r.status = 'APPROVED'
          RETURNING r.id
        `);
        updatedAlerts += Array.isArray(revokedRows) ? revokedRows.length : expiredApprovedRevokes.length;
      }

      // Bulk-insert alert baru dalam 1 statement (aman terhadap balapan indeks unik parsial)
      if (newAlertValues.length > 0) {
        const insertedAlerts = await db
          .insert(productConditionReports)
          .values(newAlertValues)
          .onConflictDoNothing()
          .returning({ id: productConditionReports.id });
        newAlerts += insertedAlerts.length;
      }
    }

    if (hitCap || rawChunk.length < fetchLimit) break;
  }

  return {
    scannedBatches,
    newAlerts,
    updatedAlerts,
    truncated,
  };
}

// =============================================================
// ── BIDIRECTIONAL ALERT LEVEL MAPPING ─────────────────────────
export function mapToDbAlertLevel(level?: string): AlertLevel | undefined {
  if (!level || level === 'semua') return undefined;
  const upper = level.toUpperCase().trim();
  if (upper === 'H1' || upper === 'H1_KRITIS') return 'H1_KRITIS';
  if (upper === 'H3' || upper === 'H3_URGENT') return 'H3_URGENT';
  if (upper === 'H5' || upper === 'H5_WARNING') return 'H5_WARNING';
  if (upper === 'H7' || upper === 'H7_WATCH') return 'H7_WATCH';
  return undefined;
}

export function mapToClientAlertLevel(dbLevel: string): 'H1' | 'H3' | 'H5' | 'H7' {
  if (dbLevel.startsWith('H1')) return 'H1';
  if (dbLevel.startsWith('H3')) return 'H3';
  if (dbLevel.startsWith('H5')) return 'H5';
  if (dbLevel.startsWith('H7')) return 'H7';
  return 'H7';
}

// 2. QUERY: To-Do List Gudang & Antrian Laporan Kondisi
// =============================================================

export async function getConditionReports(options: {
  status?: string;
  alertLevel?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  const { status, alertLevel, search, page = 1, limit = 20 } = options;
  const offset = (Math.max(1, page) - 1) * limit;
  const todayStr = getTodayWib(new Date());

  const conditions = [isNull(products.deletedAt), eq(products.isActive, true)];

  if (status === 'PERLU_TINDAKAN') {
    conditions.push(inArray(productConditionReports.status, ['ALERT_ONLY', 'SUBMITTED']));
    conditions.push(gt(stockBatches.currentQty, 0));
  } else if (status && status !== 'semua' && status !== 'ALL') {
    conditions.push(eq(productConditionReports.status, status as ConditionReportStatus));
    if (status !== 'EXECUTED' && status !== 'CLOSED') {
      conditions.push(gt(stockBatches.currentQty, 0));
    }
  } else {
    // Default "semua" hanya tampilkan alert aktif berstok > 0 dan non-CLOSED (hilangkan alert hantu 0 pcs)
    conditions.push(notInArray(productConditionReports.status, ['CLOSED']));
    conditions.push(
      or(
        gt(stockBatches.currentQty, 0),
        eq(productConditionReports.status, 'EXECUTED'),
      )!,
    );
  }

  const dbAlertLevel = mapToDbAlertLevel(alertLevel);
  if (dbAlertLevel) {
    conditions.push(eq(productConditionReports.alertLevel, dbAlertLevel));
  }

  if (search && search.trim()) {
    const q = `%${search.trim()}%`;
    const searchCond = or(ilike(products.name, q), ilike(stockBatches.batchCode, q));
    if (searchCond) conditions.push(searchCond);
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [totalRow] = await db
    .select({ count: count() })
    .from(productConditionReports)
    .innerJoin(stockBatches, eq(productConditionReports.batchId, stockBatches.id))
    .innerJoin(products, eq(stockBatches.productId, products.id))
    .where(whereClause);

  const rows = await db
    .select({
      id: productConditionReports.id,
      batchId: productConditionReports.batchId,
      productId: stockBatches.productId,
      productName: products.name,
      productUnit: products.unit,
      sellingPrice: products.sellingPrice,
      batchCode: stockBatches.batchCode,
      currentBatchQty: stockBatches.currentQty,
      alertLevel: productConditionReports.alertLevel,
      qtyAtAlert: productConditionReports.qtyAtAlert,
      executedQty: productConditionReports.executedQty,
      expiryDate: stockBatches.expiryDate,
      daysRemainingAtAlert: productConditionReports.daysRemainingAtAlert,
      status: productConditionReports.status,
      physicalCondition: productConditionReports.physicalCondition,
      gudangSuggestion: productConditionReports.gudangSuggestion,
      suggestedDiscountPct: productConditionReports.suggestedDiscountPct,
      submittedAt: productConditionReports.submittedAt,
      managerDecision: productConditionReports.managerDecision,
      approvedDiscountPct: productConditionReports.approvedDiscountPct,
      managerNote: productConditionReports.managerNote,
      decidedAt: productConditionReports.decidedAt,
      executedAt: productConditionReports.executedAt,
      executionNote: productConditionReports.executionNote,
      createdAt: productConditionReports.createdAt,
    })
    .from(productConditionReports)
    .innerJoin(stockBatches, eq(productConditionReports.batchId, stockBatches.id))
    .innerJoin(products, eq(stockBatches.productId, products.id))
    .where(whereClause)
    .orderBy(
      // Prioritaskan laporan terbuka sebelum riwayat EXECUTED agar alert aktif tidak tenggelam
      asc(sql`CASE WHEN ${productConditionReports.status} = 'EXECUTED' THEN 1 ELSE 0 END`),
      // Prioritaskan alert terparah H1 -> H3 -> H5 -> H7
      asc(stockBatches.expiryDate),
      desc(productConditionReports.createdAt),
    )
    .limit(limit)
    .offset(offset);

  const reportIds = rows.map((r) => r.id);
  const barcodeRows =
    reportIds.length > 0
      ? await db
          .select({
            conditionReportId: discountPolicies.conditionReportId,
            barcode: discountBarcodes.barcode,
            discountedPrice: discountPolicies.discountedPrice,
          })
          .from(discountPolicies)
          .innerJoin(discountBarcodes, eq(discountBarcodes.policyId, discountPolicies.id))
          .where(inArray(discountPolicies.conditionReportId, reportIds))
          .orderBy(desc(discountBarcodes.createdAt))
      : [];

  const barcodeByReportId = new Map<string, { barcode: string; discountedPrice: number | null }>();
  for (const b of barcodeRows) {
    if (!barcodeByReportId.has(b.conditionReportId)) {
      barcodeByReportId.set(b.conditionReportId, {
        barcode: b.barcode,
        discountedPrice: b.discountedPrice,
      });
    }
  }

  const formattedRows = rows.map((r) => {
    const liveDaysRemaining = r.expiryDate
      ? calculateDaysDifference(r.expiryDate, todayStr)
      : r.daysRemainingAtAlert;
    const isExpired = Boolean(r.expiryDate && r.expiryDate < todayStr);
    const effectiveLevel = isExpired ? 'H1' : mapToClientAlertLevel(r.alertLevel);
    const discInfo = barcodeByReportId.get(r.id);
    return {
      ...r,
      alertLevel: effectiveLevel,
      daysRemainingAtAlert: liveDaysRemaining,
      isExpired,
      discountBarcode: discInfo?.barcode ?? null,
      discountedPrice: discInfo?.discountedPrice ?? null,
    };
  });

  return {
    items: formattedRows,
    total: Number(totalRow?.count ?? 0),
    page,
    limit,
    totalPages: Math.ceil(Number(totalRow?.count ?? 0) / limit),
  };
}

// =============================================================
// 3. GUDANG: Submit Laporan Kondisi Fisik & Usulan Tindakan
// =============================================================

async function resolveFefoFieldActor(
  actorId: string,
  actorRole: 'employee' | 'admin' = 'employee',
): Promise<{ id: string | null; fullName: string }> {
  if (actorRole === 'employee') {
    const [emp] = await db
      .select({ id: employees.id, fullName: employees.fullName })
      .from(employees)
      .where(and(eq(employees.id, actorId), eq(employees.isActive, true), isNull(employees.deletedAt)))
      .limit(1);
    if (!emp) {
      throw new AppError('FORBIDDEN', 'Akun petugas gudang tidak aktif.', 403);
    }
    return emp;
  }

  // Admin Shift / Manager yang bertugas di Portal Gudang
  const [adm] = await db
    .select({ id: admins.id, nidn: admins.nidn, fullName: admins.fullName })
    .from(admins)
    .where(and(eq(admins.id, actorId), eq(admins.isActive, true), isNull(admins.deletedAt)))
    .limit(1);
  if (!adm) {
    throw new AppError('FORBIDDEN', 'Akun pengelola tidak aktif.', 403);
  }
  const [matchedEmp] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.nim, adm.nidn), isNull(employees.deletedAt)))
    .limit(1);

  return { id: matchedEmp?.id ?? null, fullName: adm.fullName };
}

export async function submitConditionReport(
  reportId: string,
  actorId: string,
  rawInput: SubmitConditionReportInput,
  actorRole: 'employee' | 'admin' = 'employee',
) {
  const input = SubmitConditionReportSchema.parse(rawInput);
  const emp = await resolveFefoFieldActor(actorId, actorRole);

  const [report] = await db
    .select()
    .from(productConditionReports)
    .where(eq(productConditionReports.id, reportId))
    .limit(1);

  if (!report) {
    throw new AppError('NOT_FOUND', 'Laporan kondisi FEFO tidak ditemukan.', 404);
  }

  if (report.status !== 'ALERT_ONLY' && report.status !== 'REJECTED') {
    throw new AppError(
      'BAD_REQUEST',
      `Laporan tidak dapat diajukan kembali karena berstatus ${report.status}.`,
      400,
    );
  }

  // Guard Expired: Blokir usulan DISKON / DISPLAY untuk batch yang sudah kedaluwarsa
  const [batch] = await db
    .select({ id: stockBatches.id, currentQty: stockBatches.currentQty, expiryDate: stockBatches.expiryDate })
    .from(stockBatches)
    .where(eq(stockBatches.id, report.batchId))
    .limit(1);

  if (!batch || batch.currentQty <= 0) {
    throw new AppError('BAD_REQUEST', 'Stok batch ini sudah 0 unit sehingga tidak memerlukan pelaporan lagi.', 400);
  }

  const now = new Date();
  const todayStr = getTodayWib(now);
  const isAlreadyExpired = Boolean(batch.expiryDate && batch.expiryDate < todayStr);
  const suggestionUpper = (input.gudangSuggestion || '').trim().toUpperCase();

  if (isAlreadyExpired) {
    if (
      suggestionUpper === 'DISCOUNT' ||
      suggestionUpper === 'RELOCATE' ||
      suggestionUpper === 'DISPLAY_FRONT' ||
      suggestionUpper.includes('DISKON') ||
      suggestionUpper.includes('DISPLAY') ||
      suggestionUpper.includes('RAK DEPAN') ||
      (input.suggestedDiscountPct !== null && input.suggestedDiscountPct !== undefined && input.suggestedDiscountPct > 0)
    ) {
      throw new AppError(
        'BAD_REQUEST',
        'Batch ini sudah kedaluwarsa. Barang kedaluwarsa dilarang diusulkan diskon atau dipajang di rak depan; pilih Musnahkan atau Retur ke Pemasok.',
        400,
      );
    }
  }

  const [updated] = await db
    .update(productConditionReports)
    .set({
      status: 'SUBMITTED',
      physicalCondition: input.physicalCondition.trim(),
      gudangSuggestion: input.gudangSuggestion?.trim() || null,
      suggestedDiscountPct:
        !isAlreadyExpired && input.suggestedDiscountPct
          ? input.suggestedDiscountPct.toString()
          : null,
      submittedByEmployeeId: emp.id,
      submittedAt: now,
      updatedAt: now,
    })
    .where(eq(productConditionReports.id, reportId))
    .returning();

  return updated;
}

// =============================================================
// HELPER INTERNAL TRANSAKSIONAL: Urutan Lock Deterministik & Pemusnahan / Retur Parsial
// Urutan lock: products -> stock_batches -> product_condition_reports (anti-deadlock)
// =============================================================

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function lockReportGraphInTx(tx: DbTx, reportId: string) {
  const [meta] = await tx
    .select({
      reportId: productConditionReports.id,
      batchId: productConditionReports.batchId,
      productId: stockBatches.productId,
    })
    .from(productConditionReports)
    .innerJoin(stockBatches, eq(productConditionReports.batchId, stockBatches.id))
    .where(eq(productConditionReports.id, reportId))
    .limit(1);

  if (!meta) {
    const [existsReport] = await tx
      .select({ id: productConditionReports.id })
      .from(productConditionReports)
      .where(eq(productConditionReports.id, reportId))
      .limit(1);
    if (!existsReport) {
      throw new AppError('NOT_FOUND', 'Laporan kondisi barang tidak ditemukan.', 404);
    }
    throw new AppError('NOT_FOUND', 'Batch terkait tidak ditemukan.', 404);
  }

  // Kunci urut deterministik: products -> stock_batches -> product_condition_reports
  const [prod] = await tx
    .select()
    .from(products)
    .where(eq(products.id, meta.productId))
    .for('update')
    .limit(1);

  if (!prod) {
    throw new AppError('NOT_FOUND', 'Produk terkait tidak ditemukan.', 404);
  }

  const [batch] = await tx
    .select()
    .from(stockBatches)
    .where(eq(stockBatches.id, meta.batchId))
    .for('update')
    .limit(1);

  if (!batch) {
    throw new AppError('NOT_FOUND', 'Batch terkait tidak ditemukan.', 404);
  }

  const [report] = await tx
    .select()
    .from(productConditionReports)
    .where(eq(productConditionReports.id, reportId))
    .for('update')
    .limit(1);

  if (!report) {
    throw new AppError('NOT_FOUND', 'Laporan kondisi barang tidak ditemukan.', 404);
  }

  return { prod, batch, report };
}

async function applyPartialDisposalInTx(
  tx: DbTx,
  params: {
    reportId: string;
    prod: typeof products.$inferSelect;
    batch: typeof stockBatches.$inferSelect;
    decision: 'DESTROY' | 'RETURN_SUPPLIER';
    adjustedByAdminId: string;
    executedByEmployeeId: string | null;
    executorName: string;
    executionNote: string;
    requestedExecutedQty?: number;
    remainingExpiryDate?: string | null;
    now: Date;
    todayStr: string;
    decisionFields?: {
      managerDecision: 'DESTROY' | 'RETURN_SUPPLIER';
      managerNote: string | null;
      decidedByAdminId: string;
      decidedAt: Date;
    };
  },
) {
  const { prod, batch } = params;

  if (batch.currentQty <= 0) {
    throw new AppError(
      'BAD_REQUEST',
      'Stok batch ini sudah 0 unit sehingga tidak dapat diproses lagi.',
      400,
    );
  }

  const qtyToRemove = params.requestedExecutedQty ?? batch.currentQty;
  if (qtyToRemove < 1 || qtyToRemove > batch.currentQty) {
    throw new AppError(
      'BAD_REQUEST',
      `Jumlah unit yang diproses (${qtyToRemove}) melebihi sisa stok batch (${batch.currentQty} unit).`,
      400,
    );
  }

  const newBatchQty = batch.currentQty - qtyToRemove;
  const trimmedRemainingExpiry = params.remainingExpiryDate?.trim() || null;
  const appliedRemainingExpiry =
    newBatchQty > 0 && trimmedRemainingExpiry ? trimmedRemainingExpiry : null;

  if (appliedRemainingExpiry && appliedRemainingExpiry <= params.todayStr) {
    throw new AppError(
      'BAD_REQUEST',
      'Tanggal kedaluwarsa sisa stok harus lebih baru dari hari ini.',
      400,
    );
  }

  const actualDeducted = Math.min(prod.stockQty, qtyToRemove);
  const newProdQty = prod.stockQty - actualDeducted;
  const effectiveExp = appliedRemainingExpiry || batch.expiryDate;
  const in7DaysStr = getOffsetDateWib(7, params.now);

  // Perbarui stock_batches (kurangi qty dan perbarui tanggal + kelas kedaluwarsa sisa stok bila diisi)
  await tx
    .update(stockBatches)
    .set({
      currentQty: newBatchQty,
      ...(appliedRemainingExpiry
        ? {
            expiryDate: appliedRemainingExpiry,
            expiryClass: computeExpiryClass(appliedRemainingExpiry, params.now),
          }
        : {}),
      updatedAt: params.now,
    })
    .where(eq(stockBatches.id, batch.id));

  // Sinkronkan kebijakan diskon & barcode diskon yang menempel pada batch ini
  const batchStillExpired = Boolean(effectiveExp && effectiveExp < params.todayStr);
  const batchNowSafeOutsideWindow = Boolean(
    appliedRemainingExpiry && appliedRemainingExpiry > in7DaysStr,
  );
  if (newBatchQty === 0 || batchStillExpired || batchNowSafeOutsideWindow) {
    const deactivatedPolicies = await tx
      .update(discountPolicies)
      .set({ isActive: false, updatedAt: params.now })
      .where(and(eq(discountPolicies.batchId, batch.id), eq(discountPolicies.isActive, true)))
      .returning({ id: discountPolicies.id });

    if (deactivatedPolicies.length > 0) {
      await tx
        .update(discountBarcodes)
        .set({ isActive: false, remainingQty: 0 })
        .where(
          and(
            inArray(
              discountBarcodes.policyId,
              deactivatedPolicies.map((p) => p.id),
            ),
            eq(discountBarcodes.isActive, true),
          ),
        );
    }
  } else {
    const activePolicies = await tx
      .select({ id: discountPolicies.id })
      .from(discountPolicies)
      .where(and(eq(discountPolicies.batchId, batch.id), eq(discountPolicies.isActive, true)));

    if (activePolicies.length > 0) {
      const activePolicyIds = activePolicies.map((p) => p.id);

      // Sinkronkan kuota allowedQty (dan validUntil jika kedaluwarsa baru lebih awal)
      await tx
        .update(discountPolicies)
        .set({
          allowedQty: sql`LEAST(${discountPolicies.allowedQty}, ${discountPolicies.soldQty} + ${newBatchQty})`,
          ...(appliedRemainingExpiry
            ? {
                validUntil: sql`LEAST(${discountPolicies.validUntil}, ${appliedRemainingExpiry}::date)`,
              }
            : {}),
          updatedAt: params.now,
        })
        .where(inArray(discountPolicies.id, activePolicyIds));

      await tx
        .update(discountBarcodes)
        .set({
          remainingQty: sql`LEAST(${discountBarcodes.remainingQty}, ${newBatchQty})`,
        })
        .where(
          and(
            inArray(discountBarcodes.policyId, activePolicyIds),
            eq(discountBarcodes.isActive, true),
          ),
        );
    }
  }

  // Kurangi total stok produk di products (ter-clamp aman agar tidak minus)
  await tx
    .update(products)
    .set({
      stockQty: newProdQty,
      updatedAt: params.now,
    })
    .where(eq(products.id, batch.productId));

  // Catat penyesuaian stok di stock_adjustments dengan Bahasa Indonesia baku
  const actionLabel =
    params.decision === 'DESTROY' ? 'Pemusnahan barang kedaluwarsa' : 'Retur ke pemasok';
  const qtyDetail =
    actualDeducted !== qtyToRemove
      ? ` (batch berkurang ${qtyToRemove} unit, stok produk disesuaikan ${actualDeducted} unit)`
      : ` (${qtyToRemove} unit)`;
  const expirySuffix = appliedRemainingExpiry
    ? ` | Tanggal kedaluwarsa sisa stok (${newBatchQty} unit) diperbarui menjadi ${appliedRemainingExpiry}`
    : '';
  const noteText = params.executionNote.trim();

  await tx.insert(stockAdjustments).values({
    productId: batch.productId,
    batchId: batch.id,
    qtyBefore: prod.stockQty,
    qtyAfter: newProdQty,
    qtyDiff: -actualDeducted,
    reason: `${actionLabel}${qtyDetail} [Pelaksana: ${params.executorName}]: ${noteText}${expirySuffix}`,
    adjustedByAdminId: params.adjustedByAdminId,
  });

  // Perbarui status laporan saat ini menjadi EXECUTED dengan qty batch fisik yang dipotong (qtyToRemove)
  const [executedReport] = await tx
    .update(productConditionReports)
    .set({
      ...(params.decisionFields
        ? {
            managerDecision: params.decisionFields.managerDecision,
            approvedDiscountPct: null,
            managerNote: params.decisionFields.managerNote,
            decidedByAdminId: params.decisionFields.decidedByAdminId,
            decidedAt: params.decisionFields.decidedAt,
          }
        : {}),
      status: 'EXECUTED',
      executedQty: qtyToRemove,
      executedByEmployeeId: params.executedByEmployeeId,
      executedAt: params.now,
      executionNote: noteText,
      updatedAt: params.now,
    })
    .where(eq(productConditionReports.id, params.reportId))
    .returning();

  // Jika masih ada sisa unit dan tanggal kedaluwarsanya masih dalam jendela <= 7 hari, buat peringatan baru
  let reAlertReportId: string | null = null;
  if (newBatchQty > 0 && effectiveExp && effectiveExp <= in7DaysStr) {
    const daysRemaining = calculateDaysDifference(effectiveExp, params.todayStr);
    const alertLevel = classifyAlertLevel(daysRemaining);
    const insertedReAlert = await tx
      .insert(productConditionReports)
      .values({
        batchId: batch.id,
        alertLevel,
        qtyAtAlert: newBatchQty,
        daysRemainingAtAlert: daysRemaining,
        status: 'ALERT_ONLY',
      })
      .onConflictDoNothing()
      .returning({ id: productConditionReports.id });
    reAlertReportId = insertedReAlert[0]?.id ?? null;
  }

  return {
    executedReport,
    executedQty: qtyToRemove,
    actualDeducted,
    newBatchQty,
    appliedRemainingExpiry,
    reAlertReportId,
  };
}

// =============================================================
// 4. PENGELOLA (ADMIN SHIFT / MANAGER): Tetapkan Keputusan & Diskon
// =============================================================

export async function decideConditionReport(
  reportId: string,
  managerAdminId: string,
  rawInput: ManagerDecisionInput,
) {
  const input = ManagerDecisionSchema.parse(rawInput);

  const [manager] = await db
    .select({ id: admins.id, nidn: admins.nidn, role: admins.role, fullName: admins.fullName })
    .from(admins)
    .where(and(eq(admins.id, managerAdminId), eq(admins.isActive, true), isNull(admins.deletedAt)))
    .limit(1);

  if (!manager || (manager.role !== 'MANAGER' && manager.role !== 'ADMIN_SHIFT')) {
    throw new AppError(
      'FORBIDDEN',
      'Hanya Admin Shift atau Manager yang berwenang menetapkan keputusan penanganan kedaluwarsa.',
      403,
    );
  }

  // Pada jalur 1-langkah, tautkan employee hanya jika NIM cocok (jangan pakai karyawan acak)
  let directExecutedByEmployeeId: string | null = null;
  if (input.executeImmediately) {
    const [matchedEmp] = await db
      .select({ id: employees.id })
      .from(employees)
      .where(and(eq(employees.nim, manager.nidn), isNull(employees.deletedAt)))
      .limit(1);
    directExecutedByEmployeeId = matchedEmp?.id ?? null;
  }

  return await db.transaction(async (tx) => {
    const { prod, batch, report } = await lockReportGraphInTx(tx, reportId);

    if (report.status !== 'SUBMITTED' && report.status !== 'ALERT_ONLY') {
      throw new AppError(
        'BAD_REQUEST',
        `Keputusan tidak dapat ditetapkan karena laporan berstatus ${report.status}.`,
        400,
      );
    }

    const now = new Date();
    const todayStr = getTodayWib(now);

    // JALUR 1 LANGKAH: Setujui dan jalankan langsung (DESTROY / RETURN_SUPPLIER)
    if (
      input.executeImmediately &&
      (input.decision === 'DESTROY' || input.decision === 'RETURN_SUPPLIER')
    ) {
      const defaultNote =
        input.decision === 'DESTROY'
          ? 'Pemusnahan disetujui dan dijalankan langsung oleh pengelola.'
          : 'Retur ke pemasok disetujui dan dijalankan langsung oleh pengelola.';
      const resolvedExecutionNote =
        input.executionNote?.trim() || input.managerNote?.trim() || defaultNote;

      const disposal = await applyPartialDisposalInTx(tx, {
        reportId: report.id,
        prod,
        batch,
        decision: input.decision,
        adjustedByAdminId: manager.id,
        executedByEmployeeId: directExecutedByEmployeeId,
        executorName: manager.fullName,
        executionNote: resolvedExecutionNote,
        requestedExecutedQty: input.executedQty,
        remainingExpiryDate: input.remainingExpiryDate,
        now,
        todayStr,
        decisionFields: {
          managerDecision: input.decision,
          managerNote: input.managerNote?.trim() || null,
          decidedByAdminId: manager.id,
          decidedAt: now,
        },
      });

      await tx.insert(auditLogs).values({
        tableName: 'product_condition_reports',
        recordId: reportId,
        action: 'UPDATE',
        oldValues: JSON.stringify({ status: report.status }),
        newValues: JSON.stringify({
          status: 'EXECUTED',
          decision: input.decision,
          executeImmediately: true,
          executedQty: disposal.executedQty,
          productStockDeducted: disposal.actualDeducted,
          remainingBatchQty: disposal.newBatchQty,
          remainingExpiryDate: disposal.appliedRemainingExpiry,
        }),
        actorType: 'ADMIN',
        actorId: manager.id,
      });

      return {
        report: disposal.executedReport,
        discountPolicyId: undefined,
        discountBarcode: undefined,
        executedImmediately: true,
        executedQty: disposal.executedQty,
        remainingBatchQty: disposal.newBatchQty,
      };
    }

    let createdPolicyId: string | undefined;
    let createdDiscountBarcode: string | undefined;

    // Blokir keputusan DISPLAY_FRONT / DISCOUNT jika batch SUDAH KEDALUWARSA
    if (
      (input.decision === 'DISCOUNT' || input.decision === 'DISPLAY_FRONT') &&
      batch.expiryDate &&
      batch.expiryDate < todayStr
    ) {
      throw new AppError(
        'BAD_REQUEST',
        'Batch sudah melewati tanggal kedaluwarsa dan tidak dapat didiskon atau dipajang di rak depan. Pilih Musnahkan atau Retur ke Pemasok.',
        400,
      );
    }

    // JIKA KEPUTUSAN ADALAH DISCOUNT (Diskon Cepat — batch sudah terkunci FOR UPDATE)
    if (input.decision === 'DISCOUNT' && input.approvedDiscountPct) {
      if (batch.currentQty <= 0) {
        throw new AppError(
          'BAD_REQUEST',
          'Stok batch sudah habis (0 unit) sehingga tidak dapat dibuat kebijakan diskon.',
          400,
        );
      }

      const discountPct = input.approvedDiscountPct;
      const originalPrice = Math.round(Number(prod.sellingPrice));
      const discountedPrice = computeFefoDiscountedPrice(originalPrice, discountPct);
      const validUntil = batch.expiryDate || todayStr;

      // 1. Buat Kebijakan Diskon
      const [policy] = await tx
        .insert(discountPolicies)
        .values({
          conditionReportId: report.id,
          productId: prod.id,
          batchId: batch.id,
          discountPct: discountPct.toString(),
          originalPrice,
          discountedPrice,
          allowedQty: batch.currentQty,
          soldQty: 0,
          validFrom: todayStr,
          validUntil,
          isActive: true,
          createdByAdminId: manager.id,
        })
        .returning();

      createdPolicyId = policy.id;

      // 2. Buat Barcode Diskon Unik (Format: DISC-{PROD6}-{RANDOM4})
      const prodCode = prod.id.replace(/-/g, '').slice(0, 6).toUpperCase();
      const randSuffix = String(Math.floor(1000 + Math.random() * 9000));
      const discountBarcodeStr = `DISC-${prodCode}-${randSuffix}`;

      await tx.insert(discountBarcodes).values({
        policyId: policy.id,
        barcode: discountBarcodeStr,
        remainingQty: batch.currentQty,
        isActive: true,
      });

      createdDiscountBarcode = discountBarcodeStr;
    }

    // Update Status Report ke APPROVED
    const [updatedReport] = await tx
      .update(productConditionReports)
      .set({
        status: 'APPROVED',
        managerDecision: input.decision,
        approvedDiscountPct: input.approvedDiscountPct ? input.approvedDiscountPct.toString() : null,
        managerNote: input.managerNote?.trim() || null,
        decidedByAdminId: manager.id,
        decidedAt: now,
        updatedAt: now,
      })
      .where(eq(productConditionReports.id, reportId))
      .returning();

    // Catat ke Audit Log
    await tx.insert(auditLogs).values({
      tableName: 'product_condition_reports',
      recordId: reportId,
      action: 'UPDATE',
      oldValues: JSON.stringify({ status: report.status }),
      newValues: JSON.stringify({
        status: 'APPROVED',
        decision: input.decision,
        approvedDiscountPct: input.approvedDiscountPct,
        discountBarcode: createdDiscountBarcode,
      }),
      actorType: 'ADMIN',
      actorId: manager.id,
    });

    return {
      report: updatedReport,
      discountPolicyId: createdPolicyId,
      discountBarcode: createdDiscountBarcode,
      executedImmediately: false,
    };
  });
}

// =============================================================
// 5. GUDANG: Pelaksanaan Keputusan di Lapangan
// =============================================================

export async function executeConditionReport(
  reportId: string,
  actorId: string,
  rawInput: ExecuteConditionReportInput,
  actorRole: 'employee' | 'admin' = 'employee',
) {
  const input = ExecuteConditionReportSchema.parse(rawInput);
  const emp = await resolveFefoFieldActor(actorId, actorRole);

  return await db.transaction(async (tx) => {
    const { prod, batch, report } = await lockReportGraphInTx(tx, reportId);

    if (report.status !== 'APPROVED') {
      throw new AppError(
        'BAD_REQUEST',
        'Tindakan hanya dapat dijalankan jika keputusan pengelola telah disetujui.',
        400,
      );
    }

    const now = new Date();
    const todayStrExec = getTodayWib(now);

    // Guard Kedaluwarsa saat Pelaksanaan Lapangan (batch sudah terkunci FOR UPDATE):
    if (report.managerDecision === 'DISCOUNT' || report.managerDecision === 'DISPLAY_FRONT') {
      if (batch.expiryDate && batch.expiryDate < todayStrExec) {
        throw new AppError(
          'BAD_REQUEST',
          `Batch ini telah melewati tanggal kedaluwarsa (${batch.expiryDate}) sejak disetujui. Pelaksanaan diskon atau pajang rak depan diblokir; klik Pindai Ulang lalu ajukan pemusnahan atau retur ke pemasok.`,
          400,
        );
      }
    }

    // JIKA KEPUTUSAN ADALAH DESTROY (Pemusnahan) ATAU RETURN_SUPPLIER (Retur ke Pemasok)
    if (report.managerDecision === 'DESTROY' || report.managerDecision === 'RETURN_SUPPLIER') {
      if (!report.decidedByAdminId) {
        throw new AppError('BAD_REQUEST', 'Admin pemberi keputusan tidak tercatat pada laporan ini.', 400);
      }

      const disposal = await applyPartialDisposalInTx(tx, {
        reportId: report.id,
        prod,
        batch,
        decision: report.managerDecision,
        adjustedByAdminId: report.decidedByAdminId,
        executedByEmployeeId: emp.id,
        executorName: emp.fullName,
        executionNote: input.executionNote.trim(),
        requestedExecutedQty: input.executedQty,
        remainingExpiryDate: input.remainingExpiryDate,
        now,
        todayStr: todayStrExec,
      });

      return disposal.executedReport;
    }

    // Update Status Report ke EXECUTED untuk DISCOUNT / DISPLAY_FRONT / HOLD
    const [executedReport] = await tx
      .update(productConditionReports)
      .set({
        status: 'EXECUTED',
        executedByEmployeeId: emp.id,
        executedAt: now,
        executionNote: input.executionNote.trim(),
        updatedAt: now,
      })
      .where(eq(productConditionReports.id, reportId))
      .returning();

    return executedReport;
  });
}
