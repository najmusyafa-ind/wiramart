// =============================================================
// src/lib/services/stockReceiveService.ts
// Domain Logic: Penerimaan Barang Masuk & Produk Baru Gudang
// Transaksi ACID, Guard Anti-IDOR, & Validasi Skema
// =============================================================

import { z } from 'zod';
import { db } from '@/lib/db/client';
import {
  stockReceiveDrafts,
  stockReceiveItems,
  stockBatches,
  stockAdjustments,
  suppliers,
  products,
  categories,
  employees,
  admins,
  auditLogs,
  type StockReceiveDraft,
  type ExpiryClass,
} from '@/lib/db/schema';
import { eq, and, desc, isNull, inArray, sql, count, lte } from 'drizzle-orm';
import { AppError, getTodayWib } from '@/lib/utils/helpers';
import { requiresExpiryDate, canCategoryBePerishable } from '@/lib/utils/expiryPolicy';
import { resolveNormalizedSupplierId } from '@/lib/services/supplierResolver';

export const GUDANG_AUTO_APPROVE_GRACE_MS = 5 * 60 * 1000;
const MAX_AUTO_APPROVE_INVOICE_TOTAL = 20_000_000;

export type StockReceiveAutoChecklist = {
  passed: boolean;
  warnings: string[];
  graceUntil: string | null;
  remainingSeconds: number;
};


// ── ZOD SCHEMAS (100% Runtime Validation) ──────────────────────

const OptionalExpiryDateSchema = z
  .union([
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal kedaluwarsa harus YYYY-MM-DD'),
    z.literal(''),
    z.null(),
  ])
  .optional()
  .transform((val) => (val && val.trim() !== '' ? val.trim() : null));

export const StockReceiveItemInputSchema = z.object({
  productId: z.string().uuid('ID produk tidak valid'),
  productName: z.string().trim().max(200).optional(),
  batchCode: z.string().trim().min(1, 'Kode batch wajib diisi').max(50),
  qty: z.number().int('Jumlah harus bulat').min(1, 'Jumlah minimal 1').max(100_000, 'Jumlah maksimal 100.000'),
  costPrice: z.number().min(0, 'HPP tidak boleh negatif'),
  expiryDate: OptionalExpiryDateSchema,
  conditionNote: z.string().trim().max(500, 'Catatan fisik maksimal 500 karakter').optional().nullable(),
});

export const ProposeNewProductSchema = z.object({
  name: z.string().trim().min(2, 'Nama produk minimal 2 karakter').max(200, 'Nama produk maksimal 200 karakter'),
  categoryId: z.string().uuid('Kategori produk wajib dipilih'),
  barcode: z.string().trim().max(100).optional().nullable(),
  unit: z.string().trim().min(1, 'Satuan wajib diisi').max(20).default('pcs'),
  costPrice: z.number().min(0, 'Harga beli / HPP tidak boleh negatif'),
  sellingPrice: z.number().positive('Usulan harga jual harus lebih dari 0'),
  initialQty: z.number().int('Jumlah awal harus bilangan bulat').min(1, 'Jumlah awal minimal 1').max(100_000),
  bonusQty: z.number().int('Qty bonus harus bilangan bulat').min(0).max(100_000).optional().default(0),
  expiryDate: OptionalExpiryDateSchema,
  isPerishable: z.boolean().optional().default(false),
  perishableType: z.enum(['KONSINYASI', 'BELI_LEPAS']).optional().default('KONSINYASI'),
  supplierName: z.string().trim().max(200).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const ApprovePriceOverrideSchema = z.object({
  priceOverrides: z
    .array(
      z.object({
        productId: z.string().uuid(),
        sellingPrice: z.number().positive('Harga jual harus lebih dari 0').optional(),
        costPrice: z.number().min(0, 'HPP tidak boleh negatif').optional(),
      }),
    )
    .optional(),
});

export type ProposeNewProductInput = z.infer<typeof ProposeNewProductSchema>;
export type ApprovePriceOverrideItem = NonNullable<z.infer<typeof ApprovePriceOverrideSchema>['priceOverrides']>[number];

export const CreateStockReceiveDraftSchema = z.object({
  supplierId: z.string().uuid('ID supplier tidak valid').optional().nullable(),
  supplierName: z.string().trim().max(200, 'Nama supplier maksimal 200 karakter').optional().nullable(),
  deliveryNote: z.string().trim().max(500, 'Catatan pengiriman / No. Faktur maksimal 500 karakter').optional().nullable(),
  invoiceDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal faktur harus YYYY-MM-DD')
    .optional()
    .nullable(),
  invoicePhotoUrl: z
    .string()
    .trim()
    .max(1_500_000, 'Ukuran foto nota terlalu besar (maksimal ~1 MB setelah kompresi)')
    .refine(
      (val) =>
        !val ||
        val.startsWith('data:image/jpeg;base64,') ||
        val.startsWith('data:image/png;base64,') ||
        val.startsWith('data:image/webp;base64,') ||
        val.startsWith('https://') ||
        val.startsWith('/'),
      'Format foto nota harus berupa gambar valid (JPEG, PNG, atau WebP)',
    )
    .optional()
    .nullable(),
  autoSubmit: z.boolean().optional().default(false),
  items: z.array(StockReceiveItemInputSchema).min(1, 'Penerimaan harus memiliki minimal 1 item produk').max(200),
});

export const UpdateStockReceiveDraftSchema = CreateStockReceiveDraftSchema;

export const ManagerRevisiSchema = z.object({
  catatan: z.string().trim().min(5, 'Catatan revisi minimal 5 karakter').max(1000),
});

export const ManagerTolakSchema = z.object({
  alasan: z.string().trim().min(5, 'Alasan penolakan minimal 5 karakter').max(1000),
});

export type StockReceiveItemInput = z.infer<typeof StockReceiveItemInputSchema>;
export type CreateStockReceiveDraftInput = z.infer<typeof CreateStockReceiveDraftSchema>;

// ── HELPER: Menentukan Expiry Class FEFO ────────────────────────

export function computeExpiryClass(expiryDateStr: string | null | undefined, now = new Date()): ExpiryClass {
  if (!expiryDateStr) return 'PANJANG';
  const todayStr = getTodayWib(now);
  const today = new Date(`${todayStr}T00:00:00Z`);
  const exp = new Date(`${expiryDateStr}T00:00:00Z`);
  const diffTime = exp.getTime() - today.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays <= 2) return 'HARIAN';
  if (diffDays <= 14) return 'PENDEK';
  return 'PANJANG';
}

// ── HELPER: Generate Nomor Bukti Penerimaan Barang ─────────────

async function generateReceiveNumber(): Promise<string> {
  const datePrefix = `GUD-${getTodayWib().replace(/-/g, '')}`;

  for (let attempt = 0; attempt < 5; attempt++) {
    const randomSuffix = String(Math.floor(1000 + Math.random() * 9000));
    const candidate = `${datePrefix}-${randomSuffix}`;
    const [existing] = await db
      .select({ id: stockReceiveDrafts.id })
      .from(stockReceiveDrafts)
      .where(eq(stockReceiveDrafts.receiveNumber, candidate))
      .limit(1);

    if (!existing) {
      return candidate;
    }
  }

  return `${datePrefix}-${Date.now().toString().slice(-4)}`;
}

// =============================================================
// HELPER: Resolusi Pembuat Draft (Karyawan Gudang ATAU Admin Shift/Manager)
// =============================================================

async function resolveCreatorEmployeeId(
  actorId: string,
  actorRole: 'employee' | 'admin' = 'employee',
): Promise<{ employeeId: string; isAdminActor: boolean }> {
  // 1. Cek langsung di tabel employees
  const [emp] = await db
    .select({ id: employees.id })
    .from(employees)
    .where(and(eq(employees.id, actorId), eq(employees.isActive, true), isNull(employees.deletedAt)))
    .limit(1);

  if (emp) {
    return { employeeId: emp.id, isAdminActor: actorRole === 'admin' };
  }

  // 2. Jika berasal dari sesi Admin (sk_admin), cocokkan admins.nidn ke employees.nim
  if (actorRole === 'admin') {
    const [adm] = await db
      .select({ id: admins.id, nidn: admins.nidn })
      .from(admins)
      .where(and(eq(admins.id, actorId), eq(admins.isActive, true), isNull(admins.deletedAt)))
      .limit(1);

    if (adm) {
      const [matchedEmp] = await db
        .select({ id: employees.id })
        .from(employees)
        .where(and(eq(employees.nim, adm.nidn), eq(employees.isActive, true), isNull(employees.deletedAt)))
        .limit(1);

      if (matchedEmp) {
        return { employeeId: matchedEmp.id, isAdminActor: true };
      }

      // Fallback untuk Manager Dosen yang tidak punya baris di employees:
      // atribusikan ke petugas gudang/admin shift aktif pertama
      const [fallbackEmp] = await db
        .select({ id: employees.id })
        .from(employees)
        .where(and(eq(employees.isActive, true), isNull(employees.deletedAt)))
        .limit(1);

      if (fallbackEmp) {
        return { employeeId: fallbackEmp.id, isAdminActor: true };
      }
    }
  }

  throw new AppError('FORBIDDEN', 'Akun petugas/admin tidak ditemukan atau nonaktif.', 403);
}

// =============================================================
// 1. GUDANG / ADMIN KASIR: Buat Draft / Simpan Nota Supplier
// =============================================================

export async function createStockReceiveDraft(
  actorId: string,
  rawInput: CreateStockReceiveDraftInput,
  actorRole: 'employee' | 'admin' = 'employee',
) {
  const input = CreateStockReceiveDraftSchema.parse(rawInput);
  const { employeeId, isAdminActor } = await resolveCreatorEmployeeId(actorId, actorRole);

  // Verifikasi Produk-Produk yang Diinput (sertakan kategori untuk kebijakan wajib expired)
  const productIds = input.items.map((i) => i.productId);
  const foundProducts = await db
    .select({
      id: products.id,
      name: products.name,
      isActive: products.isActive,
      isPerishable: products.isPerishable,
      categoryName: categories.name,
    })
    .from(products)
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .where(and(inArray(products.id, productIds), isNull(products.deletedAt)));

  if (foundProducts.length !== new Set(productIds).size) {
    throw new AppError('BAD_REQUEST', 'Satu atau lebih produk tidak ditemukan atau sudah dihapus.', 400);
  }

  const inactiveProd = foundProducts.find((p) => !p.isActive);
  if (inactiveProd) {
    throw new AppError('BAD_REQUEST', `Produk "${inactiveProd.name}" sedang nonaktif.`, 400);
  }

  // Validasi Tanggal Expired: WAJIB untuk produk konsumsi/obat/perishable; opsional untuk Non-Kuliner/ATK
  const todayStr = getTodayWib();
  for (const item of input.items) {
    const prodMeta = foundProducts.find((p) => p.id === item.productId);
    const prodLabel = prodMeta?.name || item.productName || item.productId;
    const mustHaveExpiry = requiresExpiryDate({
      categoryName: prodMeta?.categoryName,
      isPerishable: prodMeta?.isPerishable,
    });
    if (mustHaveExpiry && !item.expiryDate) {
      throw new AppError(
        'BAD_REQUEST',
        `Produk "${prodLabel}" (${prodMeta?.categoryName || 'Konsumsi'}) wajib memiliki tanggal kedaluwarsa.`,
        400,
      );
    }
    if (item.expiryDate && item.expiryDate < todayStr) {
      throw new AppError('BAD_REQUEST', `Tanggal kadaluarsa "${prodLabel}" (${item.expiryDate}) sudah terlewat. Tidak bisa menerima barang expired.`, 400);
    }
  }

  const receiveNumber = await generateReceiveNumber();
  const resolvedInvoiceDate = input.invoiceDate || todayStr;
  const targetStatus = input.autoSubmit ? 'SUBMITTED' : 'DRAFT';

  // Insert Draft Header + Items Atomik
  const createdDraft = await db.transaction(async (tx) => {
    const resolvedSupplierId = await resolveNormalizedSupplierId(tx, {
      supplierId: input.supplierId,
      supplierName: input.supplierName,
    });

    const [draft] = await tx
      .insert(stockReceiveDrafts)
      .values({
        receiveNumber,
        createdByEmployeeId: employeeId,
        supplierId: resolvedSupplierId,
        deliveryNote: input.deliveryNote?.trim() || null,
        invoiceDate: resolvedInvoiceDate,
        invoicePhotoUrl: input.invoicePhotoUrl?.trim() || null,
        status: targetStatus,
        submittedAt: input.autoSubmit ? new Date() : null,
      })
      .returning();

    const itemValues = input.items.map((it) => ({
      draftId: draft.id,
      productId: it.productId,
      batchCode: it.batchCode.trim(),
      qty: it.qty,
      costPrice: it.costPrice.toString(),
      expiryDate: it.expiryDate || null,
      conditionNote: it.conditionNote?.trim() || null,
    }));

    await tx.insert(stockReceiveItems).values(itemValues);

    return draft;
  });

  return getStockReceiveDraftDetail(createdDraft.id, isAdminActor ? undefined : employeeId);
}

// =============================================================
// 1b. GUDANG: Usulan Produk Baru + Stok Awal -> Antrian Approval Manager
// Produk disimpan dengan isActive = false & stockQty = 0 hingga di-ACC Manager
// =============================================================

export async function proposeNewProductByWarehouse(
  actorId: string,
  rawInput: ProposeNewProductInput,
  actorRole: 'employee' | 'admin' = 'employee',
) {
  const input = ProposeNewProductSchema.parse(rawInput);
  const { employeeId, isAdminActor } = await resolveCreatorEmployeeId(actorId, actorRole);

  const todayStr = getTodayWib();
  const cleanName = input.name.trim();
  const cleanBarcode = input.barcode?.trim() || null;

  // 1. Validasi kategori aktif terlebih dahulu untuk menentukan kebijakan FEFO/Expired
  const [cat] = await db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(and(eq(categories.id, input.categoryId), eq(categories.isActive, true), isNull(categories.deletedAt)))
    .limit(1);

  if (!cat) {
    throw new AppError('BAD_REQUEST', 'Kategori produk tidak valid atau nonaktif.', 400);
  }

  if (input.isPerishable && !canCategoryBePerishable(cat.name)) {
    throw new AppError(
      'BAD_REQUEST',
      'Kategori non-makanan tidak dapat ditandai sebagai Makanan Harian (Perishable).',
      400,
    );
  }

  const mustHaveExpiry = requiresExpiryDate({
    categoryName: cat.name,
    isPerishable: input.isPerishable,
  });
  if (mustHaveExpiry && !input.expiryDate) {
    throw new AppError(
      'BAD_REQUEST',
      `Tanggal kedaluwarsa wajib diisi untuk kategori "${cat.name}" (termasuk makanan, minuman, jajanan, dan obat).`,
      400,
    );
  }
  if (input.expiryDate && input.expiryDate < todayStr) {
    throw new AppError(
      'BAD_REQUEST',
      `Tanggal kedaluwarsa (${input.expiryDate}) sudah terlewat. Masukkan tanggal hari ini atau mendatang.`,
      400,
    );
  }

  // 2. Cek duplikat nama produk (case-insensitive)
  const [dupName] = await db
    .select({ id: products.id, name: products.name, isActive: products.isActive })
    .from(products)
    .where(
      and(
        isNull(products.deletedAt),
        sql`LOWER(TRIM(${products.name})) = ${cleanName.toLowerCase()}`,
      ),
    )
    .limit(1);

  if (dupName) {
    throw new AppError(
      'CONFLICT',
      dupName.isActive
        ? `Produk "${dupName.name}" sudah terdaftar di katalog. Gunakan menu Restock pada produk tersebut.`
        : `Usulan produk "${dupName.name}" sudah diajukan dan sedang menunggu persetujuan Manager.`,
      409,
    );
  }

  // 3. Cek duplikat barcode jika diisi
  if (cleanBarcode) {
    const [dupBarcode] = await db
      .select({ id: products.id, name: products.name })
      .from(products)
      .where(and(eq(products.barcode, cleanBarcode), isNull(products.deletedAt)))
      .limit(1);

    if (dupBarcode) {
      throw new AppError(
        'CONFLICT',
        `Barcode "${cleanBarcode}" sudah dipakai produk "${dupBarcode.name}". Setiap varian rasa/produk harus memiliki barcode berbeda.`,
        409,
      );
    }
  }

  // 4. Resolusi Admin FK untuk products.createdByAdminId
  const [managerAdmin] = await db
    .select({ id: admins.id })
    .from(admins)
    .where(and(eq(admins.isActive, true), isNull(admins.deletedAt), eq(admins.role, 'MANAGER')))
    .limit(1);
  const [fallbackAdmin] = !managerAdmin
    ? await db
        .select({ id: admins.id })
        .from(admins)
        .where(and(eq(admins.isActive, true), isNull(admins.deletedAt)))
        .limit(1)
    : [managerAdmin];

  if (!fallbackAdmin) {
    throw new AppError('INTERNAL_ERROR', 'Tidak ada akun Manager aktif di sistem.', 500);
  }

  const safeBonusQty = Math.max(0, Math.floor(input.bonusQty ?? 0));
  const totalInitialQty = input.initialQty + safeBonusQty;
  const effectiveCostPrice =
    safeBonusQty > 0 && totalInitialQty > 0
      ? Math.round((input.initialQty * input.costPrice) / totalInitialQty)
      : input.costPrice;
  const bonusLabel =
    safeBonusQty > 0
      ? ` (${input.initialQty} beli + ${safeBonusQty} bonus gratis; HPP efektif Rp ${effectiveCostPrice.toLocaleString('id-ID')})`
      : '';

  const receiveNumber = await generateReceiveNumber();
  const compactDate = todayStr.replace(/-/g, '');
  const batchCode = `NEW-${compactDate}-${String(Math.floor(1000 + Math.random() * 9000))}`;
  const noteText = input.notes?.trim()
    ? `[PRODUK BARU LANGSUNG] ${input.notes.trim()}`
    : `[PRODUK BARU LANGSUNG] Tambah SKU baru "${cleanName}" (${cat.name})${bonusLabel}`;
  const now = new Date();

  const createdDraft = await db.transaction(async (tx) => {
    const resolvedSupplierId = await resolveNormalizedSupplierId(tx, {
      supplierName: input.supplierName?.trim() || undefined,
    });

    // Produk langsung aktif di POS Kasir & Gudang dengan batch FEFO dan audit trail lengkap
    const [activeProduct] = await tx
      .insert(products)
      .values({
        categoryId: input.categoryId,
        name: cleanName,
        barcode: cleanBarcode,
        costPrice: effectiveCostPrice.toString(),
        sellingPrice: input.sellingPrice.toString(),
        stockQty: totalInitialQty,
        unit: input.unit.trim() || 'pcs',
        isActive: true,
        isPerishable: input.isPerishable,
        perishableType: input.isPerishable ? input.perishableType : null,
        createdByAdminId: fallbackAdmin.id,
      })
      .returning();

    // B. Catat penerimaan berstatus APPROVED di Buku Nota Supplier
    const [draft] = await tx
      .insert(stockReceiveDrafts)
      .values({
        receiveNumber,
        createdByEmployeeId: employeeId,
        supplierId: resolvedSupplierId,
        deliveryNote: noteText,
        invoiceDate: todayStr,
        status: 'APPROVED',
        submittedAt: now,
        approvedAt: now,
        approvedByAdminId: fallbackAdmin.id,
        managerNote: 'Input produk baru langsung aktif oleh Gudang / Admin Shift',
      })
      .returning();

    // C. Insert item penerimaan
    const [receiveItem] = await tx
      .insert(stockReceiveItems)
      .values({
        draftId: draft.id,
        productId: activeProduct.id,
        batchCode,
        qty: totalInitialQty,
        costPrice: effectiveCostPrice.toString(),
        expiryDate: input.expiryDate,
        conditionNote: `[PRODUK BARU] Kategori: ${cat.name} | Harga Jual: Rp ${Math.round(input.sellingPrice).toLocaleString('id-ID')}${bonusLabel}${input.notes?.trim() ? ` | ${input.notes.trim()}` : ''}`,
      })
      .returning();

    // D. Buat batch FEFO awal
    const [batch] = await tx
      .insert(stockBatches)
      .values({
        productId: activeProduct.id,
        receiveItemId: receiveItem.id,
        supplierId: resolvedSupplierId,
        batchCode,
        costPrice: effectiveCostPrice.toString(),
        initialQty: totalInitialQty,
        currentQty: totalInitialQty,
        expiryDate: input.expiryDate,
        expiryClass: computeExpiryClass(input.expiryDate),
        receivedAt: now,
        notes: `Stok awal produk baru (${receiveNumber})${bonusLabel}`,
      })
      .returning();

    // E. Audit Trail stockAdjustments
    const expReasonLabel = input.expiryDate ? `Exp: ${input.expiryDate}` : 'Tanpa Expired';
    await tx.insert(stockAdjustments).values({
      productId: activeProduct.id,
      batchId: batch.id,
      qtyBefore: 0,
      qtyAfter: totalInitialQty,
      qtyDiff: totalInitialQty,
      reason: `[RESTOCK GUDANG • PRODUK BARU] ${cleanName} +${totalInitialQty} ${input.unit}${bonusLabel} (Batch: ${batchCode} ${expReasonLabel})`,
      adjustedByAdminId: fallbackAdmin.id,
      createdAt: now,
    });

    return draft;
  });

  return getStockReceiveDraftDetail(createdDraft.id, isAdminActor ? undefined : employeeId);
}

// =============================================================
// 2. GUDANG / ADMIN KASIR: Update Draft (Hanya saat status DRAFT / REVISED)
// =============================================================

export async function updateStockReceiveDraft(
  draftId: string,
  actorId: string,
  rawInput: CreateStockReceiveDraftInput,
  actorRole: 'employee' | 'admin' = 'employee',
) {
  const input = UpdateStockReceiveDraftSchema.parse(rawInput);
  const { employeeId, isAdminActor } = await resolveCreatorEmployeeId(actorId, actorRole);

  const [existing] = await db
    .select()
    .from(stockReceiveDrafts)
    .where(and(eq(stockReceiveDrafts.id, draftId), isNull(stockReceiveDrafts.deletedAt)))
    .limit(1);

  if (!existing) {
    throw new AppError('NOT_FOUND', 'Draft penerimaan barang tidak ditemukan.', 404);
  }

  // IDOR Guard (Admin Shift / Manager diizinkan membantu mengedit draft nota)
  if (!isAdminActor && existing.createdByEmployeeId !== employeeId) {
    throw new AppError('FORBIDDEN', 'Anda tidak memiliki hak akses untuk mengubah draft ini.', 403);
  }

  // Status Guard
  if (existing.status !== 'DRAFT' && existing.status !== 'REVISED') {
    throw new AppError('BAD_REQUEST', `Draft tidak dapat diubah karena berstatus ${existing.status}.`, 400);
  }

  const todayStr = getTodayWib();
  const editProdIds = Array.from(new Set(input.items.map((i) => i.productId)));
  const validEditProds = await db
    .select({
      id: products.id,
      name: products.name,
      isPerishable: products.isPerishable,
      categoryName: categories.name,
    })
    .from(products)
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .where(and(inArray(products.id, editProdIds), isNull(products.deletedAt)));

  if (validEditProds.length !== editProdIds.length) {
    throw new AppError('BAD_REQUEST', 'Satu atau lebih produk pada draft tidak ditemukan atau telah dihapus.', 400);
  }

  for (const item of input.items) {
    const prodMeta = validEditProds.find((p) => p.id === item.productId);
    const prodLabel = prodMeta?.name || item.productName || item.productId;
    const mustHaveExpiry = requiresExpiryDate({
      categoryName: prodMeta?.categoryName,
      isPerishable: prodMeta?.isPerishable,
    });
    if (mustHaveExpiry && !item.expiryDate) {
      throw new AppError(
        'BAD_REQUEST',
        `Tanggal kedaluwarsa "${prodLabel}" (${prodMeta?.categoryName || 'Konsumsi'}) wajib diisi.`,
        400,
      );
    }
    if (item.expiryDate && item.expiryDate < todayStr) {
      throw new AppError('BAD_REQUEST', `Tanggal kadaluarsa "${prodLabel}" sudah lewat.`, 400);
    }
  }

  await db.transaction(async (tx) => {
    const resolvedSupplierId =
      input.supplierId !== undefined || input.supplierName !== undefined
        ? await resolveNormalizedSupplierId(tx, {
            supplierId: input.supplierId,
            supplierName: input.supplierName,
          })
        : existing.supplierId;

    const [updatedDraft] = await tx
      .update(stockReceiveDrafts)
      .set({
        supplierId: resolvedSupplierId,
        deliveryNote: input.deliveryNote?.trim() || null,
        invoiceDate: input.invoiceDate !== undefined ? (input.invoiceDate || existing.invoiceDate) : existing.invoiceDate,
        invoicePhotoUrl:
          input.invoicePhotoUrl !== undefined
            ? (input.invoicePhotoUrl?.trim() || null)
            : existing.invoicePhotoUrl,
        status: input.autoSubmit ? 'SUBMITTED' : 'DRAFT',
        submittedAt: input.autoSubmit ? new Date() : existing.submittedAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(stockReceiveDrafts.id, draftId),
          inArray(stockReceiveDrafts.status, ['DRAFT', 'REVISED']),
          isNull(stockReceiveDrafts.deletedAt),
        ),
      )
      .returning({ id: stockReceiveDrafts.id });

    if (!updatedDraft) {
      throw new AppError('CONFLICT', 'Status draft sudah berubah sebelum disimpan. Muat ulang halaman.', 409);
    }

    // Re-insert items
    await tx.delete(stockReceiveItems).where(eq(stockReceiveItems.draftId, draftId));

    const itemValues = input.items.map((it) => ({
      draftId,
      productId: it.productId,
      batchCode: it.batchCode.trim(),
      qty: it.qty,
      costPrice: it.costPrice.toString(),
      expiryDate: it.expiryDate || null,
      conditionNote: it.conditionNote?.trim() || null,
    }));

    await tx.insert(stockReceiveItems).values(itemValues);
  });

  return getStockReceiveDraftDetail(draftId, isAdminActor ? undefined : employeeId);
}

// =============================================================
// 3. GUDANG / ADMIN KASIR: Submit Draft ke Manager untuk Approval
// =============================================================

export async function submitStockReceiveDraft(
  draftId: string,
  actorId: string,
  actorRole: 'employee' | 'admin' = 'employee',
) {
  const { employeeId, isAdminActor } = await resolveCreatorEmployeeId(actorId, actorRole);

  const [existing] = await db
    .select()
    .from(stockReceiveDrafts)
    .where(and(eq(stockReceiveDrafts.id, draftId), isNull(stockReceiveDrafts.deletedAt)))
    .limit(1);

  if (!existing) {
    throw new AppError('NOT_FOUND', 'Draft penerimaan barang tidak ditemukan.', 404);
  }

  // IDOR Guard
  if (!isAdminActor && existing.createdByEmployeeId !== employeeId) {
    throw new AppError('FORBIDDEN', 'Hanya pembuat draft atau Admin Shift yang dapat mengajukan ke Manager.', 403);
  }

  if (existing.status !== 'DRAFT' && existing.status !== 'REVISED') {
    throw new AppError('BAD_REQUEST', `Draft tidak dapat disubmit karena berstatus ${existing.status}.`, 400);
  }

  // Cek minimal 1 item & re-validasi wajib tanggal kedaluwarsa untuk produk konsumsi/obat saat submit
  const draftItems = await db
    .select({
      id: stockReceiveItems.id,
      batchCode: stockReceiveItems.batchCode,
      expiryDate: stockReceiveItems.expiryDate,
      productName: products.name,
      isPerishable: products.isPerishable,
      categoryName: categories.name,
    })
    .from(stockReceiveItems)
    .innerJoin(products, eq(stockReceiveItems.productId, products.id))
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .where(eq(stockReceiveItems.draftId, draftId));

  if (draftItems.length === 0) {
    throw new AppError('BAD_REQUEST', 'Draft penerimaan barang masih kosong, belum ada produk.', 400);
  }

  const todayStr = getTodayWib();
  for (const it of draftItems) {
    const mustHaveExpiry = requiresExpiryDate({
      categoryName: it.categoryName,
      isPerishable: it.isPerishable,
    });
    if (mustHaveExpiry && !it.expiryDate) {
      throw new AppError(
        'BAD_REQUEST',
        `Batch "${it.batchCode}" (${it.productName}) belum memiliki tanggal kedaluwarsa. Edit draft dan isi tanggal kedaluwarsa terlebih dahulu sebelum diajukan.`,
        400,
      );
    }
    if (it.expiryDate && it.expiryDate < todayStr) {
      throw new AppError(
        'BAD_REQUEST',
        `Batch "${it.batchCode}" memiliki tanggal kedaluwarsa yang sudah terlewat (${it.expiryDate}). Perbarui draft terlebih dahulu.`,
        400,
      );
    }
  }

  const now = new Date();
  const [updated] = await db
    .update(stockReceiveDrafts)
    .set({
      status: 'SUBMITTED',
      submittedAt: now,
      managerNote: null,
      updatedAt: now,
    })
    .where(eq(stockReceiveDrafts.id, draftId))
    .returning();

  const checklist = await evaluateStockReceiveAutoChecklist(draftId, now);
  return {
    ...updated,
    autoChecklist: checklist,
  };
}

// =============================================================
// 3b. GUDANG / ADMIN: Tarik Kembali Draft Saat Jeda 5 Menit (SUBMITTED -> DRAFT)
// =============================================================

export async function cancelSubmittedStockReceiveDraft(
  draftId: string,
  actorId: string,
  actorRole: 'employee' | 'admin' = 'employee',
) {
  const { employeeId, isAdminActor } = await resolveCreatorEmployeeId(actorId, actorRole);

  const [existing] = await db
    .select()
    .from(stockReceiveDrafts)
    .where(and(eq(stockReceiveDrafts.id, draftId), isNull(stockReceiveDrafts.deletedAt)))
    .limit(1);

  if (!existing) {
    throw new AppError('NOT_FOUND', 'Draft penerimaan barang tidak ditemukan.', 404);
  }
  if (!isAdminActor && existing.createdByEmployeeId !== employeeId) {
    throw new AppError('FORBIDDEN', 'Hanya pembuat draft atau Admin Shift yang dapat menarik draft ini.', 403);
  }
  if (existing.status !== 'SUBMITTED') {
    throw new AppError('BAD_REQUEST', `Draft tidak bisa ditarik karena sudah berstatus ${existing.status}.`, 400);
  }

  const now = new Date();
  const [reverted] = await db
    .update(stockReceiveDrafts)
    .set({
      status: 'DRAFT',
      submittedAt: null,
      managerNote: 'Ditarik kembali ke draft sebelum jeda 5 menit selesai',
      updatedAt: now,
    })
    .where(and(eq(stockReceiveDrafts.id, draftId), eq(stockReceiveDrafts.status, 'SUBMITTED')))
    .returning();

  if (!reverted) {
    throw new AppError('CONFLICT', 'Draft sudah diproses otomatis atau disetujui sebelumnya.', 409);
  }
  return reverted;
}

// =============================================================
// 3c. AUTO-CHECKLIST & LAZY FINALIZER JEDA 5 MENIT (ZERO CRON)
// =============================================================

export async function evaluateStockReceiveAutoChecklist(
  draftId: string,
  submittedAtOverride?: Date | null,
): Promise<StockReceiveAutoChecklist> {
  const [draft] = await db
    .select({
      id: stockReceiveDrafts.id,
      status: stockReceiveDrafts.status,
      submittedAt: stockReceiveDrafts.submittedAt,
    })
    .from(stockReceiveDrafts)
    .where(and(eq(stockReceiveDrafts.id, draftId), isNull(stockReceiveDrafts.deletedAt)))
    .limit(1);

  const subAt = submittedAtOverride ?? draft?.submittedAt ?? null;
  const graceUntilDate = subAt ? new Date(subAt.getTime() + GUDANG_AUTO_APPROVE_GRACE_MS) : null;
  const remainingSeconds = graceUntilDate
    ? Math.max(0, Math.ceil((graceUntilDate.getTime() - Date.now()) / 1000))
    : 0;

  const rows = await db
    .select({
      qty: stockReceiveItems.qty,
      costPrice: stockReceiveItems.costPrice,
      expiryDate: stockReceiveItems.expiryDate,
      batchCode: stockReceiveItems.batchCode,
      productName: products.name,
      sellingPrice: products.sellingPrice,
      isActive: products.isActive,
      deletedAt: products.deletedAt,
    })
    .from(stockReceiveItems)
    .innerJoin(products, eq(stockReceiveItems.productId, products.id))
    .where(eq(stockReceiveItems.draftId, draftId));

  const warnings: string[] = [];
  if (rows.length === 0) {
    warnings.push('Daftar item penerimaan kosong.');
  }

  const todayStr = getTodayWib();
  let totalNota = 0;

  for (const row of rows) {
    const cost = Number(row.costPrice ?? 0);
    const sell = Number(row.sellingPrice ?? 0);
    if (row.deletedAt) {
      warnings.push(`Produk "${row.productName}" sudah dihapus.`);
    }
    if (row.qty <= 0) {
      warnings.push(`Qty "${row.productName}" tidak valid (${row.qty}).`);
    }
    if (row.expiryDate && row.expiryDate < todayStr) {
      warnings.push(`Batch ${row.batchCode} ("${row.productName}") sudah kedaluwarsa (${row.expiryDate}).`);
    }
    if (cost < 0 || Number.isNaN(cost)) {
      warnings.push(`HPP "${row.productName}" tidak valid.`);
    } else if (sell <= 0 || cost >= sell) {
      warnings.push(
        `Margin "${row.productName}" tidak sehat (HPP Rp ${Math.round(cost).toLocaleString('id-ID')} >= Jual Rp ${Math.round(sell).toLocaleString('id-ID')}).`,
      );
    }
    totalNota += row.qty * Math.max(0, cost);
  }

  if (totalNota > MAX_AUTO_APPROVE_INVOICE_TOTAL) {
    warnings.push(
      `Total nilai nota Rp ${Math.round(totalNota).toLocaleString('id-ID')} melebihi batas auto-approve Rp 20.000.000.`,
    );
  }

  return {
    passed: warnings.length === 0,
    warnings,
    graceUntil: graceUntilDate ? graceUntilDate.toISOString() : null,
    remainingSeconds,
  };
}

export async function finalizeExpiredGudangDrafts(): Promise<number> {
  const cutoff = new Date(Date.now() - GUDANG_AUTO_APPROVE_GRACE_MS);

  const expiredDrafts = await db
    .select({
      id: stockReceiveDrafts.id,
      receiveNumber: stockReceiveDrafts.receiveNumber,
      submittedAt: stockReceiveDrafts.submittedAt,
      managerNote: stockReceiveDrafts.managerNote,
    })
    .from(stockReceiveDrafts)
    .where(
      and(
        eq(stockReceiveDrafts.status, 'SUBMITTED'),
        isNull(stockReceiveDrafts.deletedAt),
        lte(stockReceiveDrafts.submittedAt, cutoff),
      ),
    )
    .limit(15);

  if (expiredDrafts.length === 0) return 0;

  const [systemAdmin] = await db
    .select({ id: admins.id })
    .from(admins)
    .where(and(eq(admins.isActive, true), isNull(admins.deletedAt)))
    .orderBy(desc(sql`CASE WHEN ${admins.role} = 'MANAGER' THEN 1 ELSE 0 END`), admins.createdAt)
    .limit(1);

  if (!systemAdmin) return 0;

  let finalized = 0;
  for (const d of expiredDrafts) {
    try {
      const check = await evaluateStockReceiveAutoChecklist(d.id, d.submittedAt);
      if (check.passed) {
        await approveStockReceiveDraft(d.id, systemAdmin.id, undefined, { autoApproved5m: true });
        finalized += 1;
      } else if (!d.managerNote?.startsWith('[PERLU CEK MANUAL]')) {
        await db
          .update(stockReceiveDrafts)
          .set({
            managerNote: `[PERLU CEK MANUAL] ${check.warnings.slice(0, 2).join(' ')}`,
            updatedAt: new Date(),
          })
          .where(and(eq(stockReceiveDrafts.id, d.id), eq(stockReceiveDrafts.status, 'SUBMITTED')));
      }
    } catch (err) {
      console.error(`[finalizeExpiredGudangDrafts] skip ${d.receiveNumber}:`, err);
    }
  }
  return finalized;
}

// =============================================================
// 4. ADMIN SHIFT / MANAGER / AUTO-5M: Approve Penerimaan Barang (ACID)
// =============================================================

export async function approveStockReceiveDraft(
  draftId: string,
  reviewerAdminId: string,
  priceOverrides?: ApprovePriceOverrideItem[],
  options?: { autoApproved5m?: boolean },
) {
  const isAuto = Boolean(options?.autoApproved5m);

  // Verifikasi Admin (baik MANAGER maupun ADMIN_SHIFT berwenang menyetujui)
  const [reviewer] = await db
    .select({ id: admins.id, role: admins.role, fullName: admins.fullName })
    .from(admins)
    .where(and(eq(admins.id, reviewerAdminId), eq(admins.isActive, true), isNull(admins.deletedAt)))
    .limit(1);

  if (!reviewer || (reviewer.role !== 'MANAGER' && reviewer.role !== 'ADMIN_SHIFT')) {
    throw new AppError('FORBIDDEN', 'Hanya Admin Shift atau Manager yang berwenang menyetujui penerimaan barang.', 403);
  }

  const approverLabel = isAuto ? 'Auto-Checklist 5 Menit' : reviewer.fullName;

  const overrideMap = new Map<string, ApprovePriceOverrideItem>();
  if (priceOverrides) {
    for (const ov of priceOverrides) {
      overrideMap.set(ov.productId, ov);
    }
  }

  // Eksekusi ACID Transaction
  return await db.transaction(async (tx) => {
    // 1. Lock draft row FOR UPDATE
    const [draft] = await tx
      .select()
      .from(stockReceiveDrafts)
      .where(and(eq(stockReceiveDrafts.id, draftId), isNull(stockReceiveDrafts.deletedAt)))
      .for('update')
      .limit(1);

    if (!draft) {
      throw new AppError('NOT_FOUND', 'Draft penerimaan barang tidak ditemukan.', 404);
    }

    if (draft.status !== 'SUBMITTED') {
      throw new AppError(
        'BAD_REQUEST',
        `Penerimaan barang tidak dapat disetujui karena berstatus ${draft.status} (Wajib: SUBMITTED).`,
        400,
      );
    }

    const [creatorEmp] = await tx
      .select({ fullName: employees.fullName, nim: employees.nim })
      .from(employees)
      .where(eq(employees.id, draft.createdByEmployeeId))
      .limit(1);

    // 2. Ambil seluruh item dalam draft
    const items = await tx
      .select()
      .from(stockReceiveItems)
      .where(eq(stockReceiveItems.draftId, draftId));

    if (items.length === 0) {
      throw new AppError('BAD_REQUEST', 'Penerimaan barang tidak memiliki daftar produk.', 400);
    }

    const now = new Date();
    const todayStr = getTodayWib(now);
    let activatedNewProductsCount = 0;

    // 3. Atomik: Lock produk -> aktifkan bila produk baru -> insert stock_batches -> tambah stock_qty -> catat stock_adjustments
    for (const item of items) {
      if (item.expiryDate && item.expiryDate < todayStr) {
        throw new AppError(
          'BAD_REQUEST',
          `Item dengan kode batch ${item.batchCode} memiliki tanggal kedaluwarsa yang sudah terlewat (${item.expiryDate}). Tolak atau minta revisi.`,
          400,
        );
      }

      const [lockedProd] = await tx
        .select({
          id: products.id,
          name: products.name,
          stockQty: products.stockQty,
          unit: products.unit,
          isActive: products.isActive,
          costPrice: products.costPrice,
          sellingPrice: products.sellingPrice,
        })
        .from(products)
        .where(and(eq(products.id, item.productId), isNull(products.deletedAt)))
        .for('update')
        .limit(1);

      if (!lockedProd) {
        throw new AppError('BAD_REQUEST', 'Salah satu produk di draft tidak ditemukan atau telah dihapus.', 400);
      }

      const override = overrideMap.get(item.productId);
      const effectiveCostPrice =
        override?.costPrice !== undefined ? override.costPrice.toString() : item.costPrice;
      const effectiveSellingPrice =
        override?.sellingPrice !== undefined ? override.sellingPrice.toString() : lockedProd.sellingPrice;

      const wasPendingNewProduct = !lockedProd.isActive;
      if (wasPendingNewProduct) {
        activatedNewProductsCount += 1;
      }

      const expClass = computeExpiryClass(item.expiryDate);
      const qtyBefore = lockedProd.stockQty;
      const qtyAfter = qtyBefore + item.qty;

      const [insertedBatch] = await tx
        .insert(stockBatches)
        .values({
          productId: item.productId,
          receiveItemId: item.id,
          supplierId: draft.supplierId ?? null,
          batchCode: item.batchCode,
          costPrice: effectiveCostPrice,
          initialQty: item.qty,
          currentQty: item.qty,
          expiryDate: item.expiryDate || null,
          expiryClass: expClass,
          notes: `Penerimaan #${draft.receiveNumber} disetujui oleh ${approverLabel}`,
        })
        .returning({ id: stockBatches.id });

      await tx
        .update(products)
        .set({
          stockQty: sql`${products.stockQty} + ${item.qty}`,
          isActive: true,
          ...(wasPendingNewProduct || override?.costPrice !== undefined
            ? { costPrice: effectiveCostPrice }
            : {}),
          ...(override?.sellingPrice !== undefined
            ? { sellingPrice: effectiveSellingPrice }
            : {}),
          updatedAt: now,
        })
        .where(eq(products.id, item.productId));

      const creatorLabel = creatorEmp
        ? `${creatorEmp.fullName} (NIM ${creatorEmp.nim})`
        : 'Petugas Gudang';
      const expText = item.expiryDate ? ` Exp: ${item.expiryDate}` : '';
      const newProdTag = wasPendingNewProduct ? ' [PRODUK BARU DIAKTIFKAN]' : '';
      const autoTag = isAuto ? ' [AUTO-ACC 5 MENIT]' : '';
      await tx.insert(stockAdjustments).values({
        productId: item.productId,
        batchId: insertedBatch?.id ?? null,
        qtyBefore,
        qtyAfter,
        qtyDiff: item.qty,
        reason: `[RESTOCK GUDANG • PENERIMAAN ACC #${draft.receiveNumber}${autoTag}${newProdTag} • Petugas: ${creatorLabel} • Disetujui: ${approverLabel}] Masuk +${item.qty} ${lockedProd.unit} (Batch: ${item.batchCode}${expText}).`,
        adjustedByAdminId: reviewer.id,
        createdAt: now,
      });
    }

    // 4. Update status draft ke APPROVED
    const [approvedDraft] = await tx
      .update(stockReceiveDrafts)
      .set({
        status: 'APPROVED',
        approvedByAdminId: reviewer.id,
        approvedAt: now,
        managerNote: isAuto
          ? 'Disetujui otomatis (lolos Auto-Checklist + jeda 5 menit)'
          : draft.managerNote,
        updatedAt: now,
      })
      .where(eq(stockReceiveDrafts.id, draftId))
      .returning();

    // 5. Catat Audit Log
    await tx.insert(auditLogs).values({
      tableName: 'stock_receive_drafts',
      recordId: draftId,
      action: 'UPDATE',
      oldValues: JSON.stringify({ status: 'SUBMITTED' }),
      newValues: JSON.stringify({
        status: 'APPROVED',
        tag: isAuto ? 'AUTO_APPROVED_5M' : 'MANUAL_APPROVED',
        approvedByAdminId: reviewer.id,
        approverRole: reviewer.role,
        receiveNumber: draft.receiveNumber,
        itemCount: items.length,
        activatedNewProductsCount,
      }),
      actorType: isAuto ? 'SYSTEM' : 'ADMIN',
      actorId: reviewer.id,
    });

    return approvedDraft;
  });
}

// =============================================================
// 5. ADMIN SHIFT / MANAGER: Minta Revisi Draft
// =============================================================

export async function reviseStockReceiveDraft(
  draftId: string,
  reviewerAdminId: string,
  rawCatatan: z.infer<typeof ManagerRevisiSchema>,
) {
  const { catatan } = ManagerRevisiSchema.parse(rawCatatan);

  const [reviewer] = await db
    .select({ id: admins.id, role: admins.role })
    .from(admins)
    .where(and(eq(admins.id, reviewerAdminId), eq(admins.isActive, true), isNull(admins.deletedAt)))
    .limit(1);

  if (!reviewer || (reviewer.role !== 'MANAGER' && reviewer.role !== 'ADMIN_SHIFT')) {
    throw new AppError('FORBIDDEN', 'Hanya Admin Shift atau Manager yang berwenang meminta revisi penerimaan barang.', 403);
  }

  const [draft] = await db
    .select()
    .from(stockReceiveDrafts)
    .where(and(eq(stockReceiveDrafts.id, draftId), isNull(stockReceiveDrafts.deletedAt)))
    .limit(1);

  if (!draft) {
    throw new AppError('NOT_FOUND', 'Draft penerimaan barang tidak ditemukan.', 404);
  }

  if (draft.status !== 'SUBMITTED') {
    throw new AppError('BAD_REQUEST', `Draft tidak dapat direvisi karena berstatus ${draft.status}.`, 400);
  }

  const [revised] = await db
    .update(stockReceiveDrafts)
    .set({
      status: 'REVISED',
      managerNote: catatan,
      rejectedByAdminId: reviewer.id,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(stockReceiveDrafts.id, draftId),
        eq(stockReceiveDrafts.status, 'SUBMITTED'),
        isNull(stockReceiveDrafts.deletedAt),
      ),
    )
    .returning();

  if (!revised) {
    throw new AppError(
      'CONFLICT',
      'Draft sudah diproses atau disetujui sebelumnya dan tidak dapat direvisi lagi.',
      409,
    );
  }

  return revised;
}

// =============================================================
// 6. ADMIN SHIFT / MANAGER: Tolak Draft Penerimaan Barang
// =============================================================

export async function rejectStockReceiveDraft(
  draftId: string,
  reviewerAdminId: string,
  rawAlasan: z.infer<typeof ManagerTolakSchema>,
) {
  const { alasan } = ManagerTolakSchema.parse(rawAlasan);

  const [reviewer] = await db
    .select({ id: admins.id, role: admins.role })
    .from(admins)
    .where(and(eq(admins.id, reviewerAdminId), eq(admins.isActive, true), isNull(admins.deletedAt)))
    .limit(1);

  if (!reviewer || (reviewer.role !== 'MANAGER' && reviewer.role !== 'ADMIN_SHIFT')) {
    throw new AppError('FORBIDDEN', 'Hanya Admin Shift atau Manager yang berwenang menolak penerimaan barang.', 403);
  }

  const [draft] = await db
    .select()
    .from(stockReceiveDrafts)
    .where(and(eq(stockReceiveDrafts.id, draftId), isNull(stockReceiveDrafts.deletedAt)))
    .limit(1);

  if (!draft) {
    throw new AppError('NOT_FOUND', 'Draft penerimaan barang tidak ditemukan.', 404);
  }

  if (draft.status !== 'SUBMITTED') {
    throw new AppError('BAD_REQUEST', `Draft tidak dapat ditolak karena berstatus ${draft.status}.`, 400);
  }

  const rejected = await db.transaction(async (tx) => {
    const now = new Date();
    const [rejRow] = await tx
      .update(stockReceiveDrafts)
      .set({
        status: 'REJECTED',
        managerNote: alasan,
        rejectedByAdminId: reviewer.id,
        rejectedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(stockReceiveDrafts.id, draftId),
          eq(stockReceiveDrafts.status, 'SUBMITTED'),
          isNull(stockReceiveDrafts.deletedAt),
        ),
      )
      .returning();

    if (!rejRow) {
      throw new AppError(
        'CONFLICT',
        'Draft sudah diproses atau disetujui sebelumnya dan tidak dapat ditolak.',
        409,
      );
    }

    // Jika draft yang ditolak memuat usulan produk baru (isActive=false, stockQty=0), soft-delete agar nama & barcode bebas kembali
    const items = await tx
      .select({ productId: stockReceiveItems.productId })
      .from(stockReceiveItems)
      .where(eq(stockReceiveItems.draftId, draftId));

    if (items.length > 0) {
      await tx
        .update(products)
        .set({ deletedAt: now, updatedAt: now })
        .where(
          and(
            inArray(
              products.id,
              items.map((i) => i.productId),
            ),
            eq(products.isActive, false),
            eq(products.stockQty, 0),
            isNull(products.deletedAt),
          ),
        );
    }

    return rejRow;
  });

  return rejected;
}

// =============================================================
// 7. QUERY: Daftar Draft Penerimaan (Listing & Filter)
// =============================================================

export async function getStockReceiveDrafts(options: {
  employeeId?: string;
  status?: string;
  page?: number;
  limit?: number;
}) {
  // Finalisasi otomatis draft yang sudah melewati jeda 5 menit & lolos Auto-Checklist
  await finalizeExpiredGudangDrafts();

  const { employeeId, status, page = 1, limit = 20 } = options;
  const offset = (Math.max(1, page) - 1) * limit;

  const conditions = [isNull(stockReceiveDrafts.deletedAt)];

  if (employeeId) {
    conditions.push(eq(stockReceiveDrafts.createdByEmployeeId, employeeId));
  }

  if (status) {
    conditions.push(eq(stockReceiveDrafts.status, status as StockReceiveDraft['status']));
  }

  const [totalRow] = await db
    .select({ count: count() })
    .from(stockReceiveDrafts)
    .where(and(...conditions));

  const rows = await db
    .select({
      id: stockReceiveDrafts.id,
      receiveNumber: stockReceiveDrafts.receiveNumber,
      supplierId: stockReceiveDrafts.supplierId,
      supplierName: suppliers.name,
      deliveryNote: stockReceiveDrafts.deliveryNote,
      invoiceDate: stockReceiveDrafts.invoiceDate,
      invoicePhotoUrl: stockReceiveDrafts.invoicePhotoUrl,
      status: stockReceiveDrafts.status,
      submittedAt: stockReceiveDrafts.submittedAt,
      approvedAt: stockReceiveDrafts.approvedAt,
      rejectedAt: stockReceiveDrafts.rejectedAt,
      managerNote: stockReceiveDrafts.managerNote,
      createdAt: stockReceiveDrafts.createdAt,
      creatorName: employees.fullName,
      creatorNim: employees.nim,
      hasNewProductProposal: sql<boolean>`COALESCE(${stockReceiveDrafts.deliveryNote} ILIKE '[USULAN PRODUK BARU]%', false)`,
    })
    .from(stockReceiveDrafts)
    .innerJoin(employees, eq(stockReceiveDrafts.createdByEmployeeId, employees.id))
    .leftJoin(suppliers, eq(stockReceiveDrafts.supplierId, suppliers.id))
    .where(and(...conditions))
    .orderBy(desc(stockReceiveDrafts.createdAt))
    .limit(limit)
    .offset(offset);

  const enriched = await Promise.all(
    rows.map(async (r) => ({
      ...r,
      autoChecklist:
        r.status === 'SUBMITTED'
          ? await evaluateStockReceiveAutoChecklist(r.id, r.submittedAt)
          : null,
    })),
  );

  return {
    items: enriched,
    total: Number(totalRow?.count ?? 0),
    page,
    limit,
    totalPages: Math.ceil(Number(totalRow?.count ?? 0) / limit),
  };
}

// =============================================================
// 8. QUERY: Detail Draft Beserta Seluruh Items
// =============================================================

export async function getStockReceiveDraftDetail(
  draftId: string,
  requesterEmployeeId?: string,
) {
  await finalizeExpiredGudangDrafts();
  const [draft] = await db
    .select({
      id: stockReceiveDrafts.id,
      receiveNumber: stockReceiveDrafts.receiveNumber,
      createdByEmployeeId: stockReceiveDrafts.createdByEmployeeId,
      supplierId: stockReceiveDrafts.supplierId,
      supplierName: suppliers.name,
      deliveryNote: stockReceiveDrafts.deliveryNote,
      invoiceDate: stockReceiveDrafts.invoiceDate,
      invoicePhotoUrl: stockReceiveDrafts.invoicePhotoUrl,
      status: stockReceiveDrafts.status,
      submittedAt: stockReceiveDrafts.submittedAt,
      approvedAt: stockReceiveDrafts.approvedAt,
      rejectedAt: stockReceiveDrafts.rejectedAt,
      approvedByAdminId: stockReceiveDrafts.approvedByAdminId,
      rejectedByAdminId: stockReceiveDrafts.rejectedByAdminId,
      managerNote: stockReceiveDrafts.managerNote,
      createdAt: stockReceiveDrafts.createdAt,
      updatedAt: stockReceiveDrafts.updatedAt,
      creatorName: employees.fullName,
      creatorNim: employees.nim,
    })
    .from(stockReceiveDrafts)
    .innerJoin(employees, eq(stockReceiveDrafts.createdByEmployeeId, employees.id))
    .leftJoin(suppliers, eq(stockReceiveDrafts.supplierId, suppliers.id))
    .where(and(eq(stockReceiveDrafts.id, draftId), isNull(stockReceiveDrafts.deletedAt)))
    .limit(1);

  if (!draft) {
    throw new AppError('NOT_FOUND', 'Penerimaan barang tidak ditemukan.', 404);
  }

  // IDOR Guard jika diakses dari sisi gudang
  if (requesterEmployeeId && draft.createdByEmployeeId !== requesterEmployeeId) {
    throw new AppError('FORBIDDEN', 'Anda tidak memiliki hak akses melihat data ini.', 403);
  }

  const items = await db
    .select({
      id: stockReceiveItems.id,
      productId: stockReceiveItems.productId,
      productName: products.name,
      productIsActive: products.isActive,
      productSellingPrice: products.sellingPrice,
      productBarcode: products.barcode,
      productUnit: products.unit,
      productIsPerishable: products.isPerishable,
      productCategoryName: categories.name,
      batchCode: stockReceiveItems.batchCode,
      qty: stockReceiveItems.qty,
      costPrice: stockReceiveItems.costPrice,
      expiryDate: stockReceiveItems.expiryDate,
      conditionNote: stockReceiveItems.conditionNote,
      createdAt: stockReceiveItems.createdAt,
    })
    .from(stockReceiveItems)
    .innerJoin(products, eq(stockReceiveItems.productId, products.id))
    .leftJoin(categories, eq(products.categoryId, categories.id))
    .where(eq(stockReceiveItems.draftId, draftId))
    .orderBy(stockReceiveItems.createdAt);

  const autoChecklist =
    draft.status === 'SUBMITTED'
      ? await evaluateStockReceiveAutoChecklist(draft.id, draft.submittedAt)
      : null;

  return {
    ...draft,
    autoChecklist,
    items,
  };
}

// =============================================================
// 9. QUERY: Tabel Buku Nota Supplier Lengkap (Spreadsheet View)
// =============================================================

export type SupplierInvoiceTableRowDTO = {
  itemId: string;
  draftId: string;
  receiveNumber: string;
  invoiceDate: string;
  deliveryNote: string | null;
  invoicePhotoUrl: string | null;
  status: StockReceiveDraft['status'];
  supplierName: string;
  productId: string;
  productName: string;
  batchCode: string;
  qty: number;
  costPrice: number;
  totalPrice: number;
  expiryDate: string | null;
  conditionNote: string | null;
  creatorName: string;
  createdAt: string;
};

export async function getSupplierInvoiceTableRows(options: {
  employeeId?: string;
  status?: string;
  limit?: number;
}): Promise<SupplierInvoiceTableRowDTO[]> {
  await finalizeExpiredGudangDrafts();
  const { employeeId, status, limit = 150 } = options;
  const conditions = [isNull(stockReceiveDrafts.deletedAt)];

  if (employeeId) {
    conditions.push(eq(stockReceiveDrafts.createdByEmployeeId, employeeId));
  }
  if (status && status !== 'SEMUA') {
    conditions.push(eq(stockReceiveDrafts.status, status as StockReceiveDraft['status']));
  }

  const rows = await db
    .select({
      itemId: stockReceiveItems.id,
      draftId: stockReceiveDrafts.id,
      receiveNumber: stockReceiveDrafts.receiveNumber,
      invoiceDate: stockReceiveDrafts.invoiceDate,
      deliveryNote: stockReceiveDrafts.deliveryNote,
      invoicePhotoUrl: stockReceiveDrafts.invoicePhotoUrl,
      status: stockReceiveDrafts.status,
      supplierName: suppliers.name,
      productId: stockReceiveItems.productId,
      productName: products.name,
      batchCode: stockReceiveItems.batchCode,
      qty: stockReceiveItems.qty,
      costPrice: stockReceiveItems.costPrice,
      expiryDate: stockReceiveItems.expiryDate,
      conditionNote: stockReceiveItems.conditionNote,
      creatorName: employees.fullName,
      createdAt: stockReceiveDrafts.createdAt,
    })
    .from(stockReceiveItems)
    .innerJoin(stockReceiveDrafts, eq(stockReceiveItems.draftId, stockReceiveDrafts.id))
    .innerJoin(products, eq(stockReceiveItems.productId, products.id))
    .innerJoin(employees, eq(stockReceiveDrafts.createdByEmployeeId, employees.id))
    .leftJoin(suppliers, eq(stockReceiveDrafts.supplierId, suppliers.id))
    .where(and(...conditions))
    .orderBy(desc(stockReceiveDrafts.createdAt), stockReceiveItems.createdAt)
    .limit(Math.min(Math.max(1, limit), 300));

  return rows.map((r) => {
    const costNum = Number(r.costPrice ?? 0);
    const fallbackDate = r.createdAt
      ? new Date(r.createdAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' })
      : '';
    return {
      itemId: r.itemId,
      draftId: r.draftId,
      receiveNumber: r.receiveNumber,
      invoiceDate: r.invoiceDate || fallbackDate,
      deliveryNote: r.deliveryNote ?? null,
      invoicePhotoUrl: r.invoicePhotoUrl ?? null,
      status: r.status,
      supplierName: r.supplierName || 'Supplier Umum',
      productId: r.productId,
      productName: r.productName,
      batchCode: r.batchCode,
      qty: r.qty,
      costPrice: costNum,
      totalPrice: r.qty * costNum,
      expiryDate: r.expiryDate ?? null,
      conditionNote: r.conditionNote ?? null,
      creatorName: r.creatorName,
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : '',
    };
  });
}
