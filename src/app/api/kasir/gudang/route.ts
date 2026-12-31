// =============================================================
// src/app/api/kasir/gudang/route.ts
// Route Handler: Portal Petugas Gudang (Ringkasan, List FEFO, & Restock)
// Validasi DTO Zod & Delegasi ke warehouseService
// Mendukung akses sesi Karyawan Gudang maupun Admin (Manager/Admin Shift)
// =============================================================

import { z } from 'zod';
import { NextRequest, NextResponse } from 'next/server';
import { verifyJwt, apiOk, apiError } from '@/lib/utils/auth';
import { db } from '@/lib/db/client';
import { employees, admins } from '@/lib/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import {
  getWarehouseSummary,
  getWarehouseProducts,
  getActiveWarehouseCategories,
  getActiveWarehouseSuppliers,
  getWarehouseApprovalNotifications,
  restockProductByWarehouse,
  getWarehouseActivityLogs,
} from '@/lib/services/warehouseService';
import { AppError, getTodayWib } from '@/lib/utils/helpers';
import {
  PRODUCTION_TEST_BLOCK_CODE,
  PRODUCTION_TEST_BLOCK_MESSAGE,
  shouldBlockTestMutationInProduction,
} from '@/lib/utils/testAccountGuard';

export const runtime = 'nodejs';

// ── GET: Ambil ringkasan status stok, daftar produk FEFO, dan log aktivitas ──
export async function GET(req: NextRequest) {
  const payload = await verifyJwt(req);
  if (!payload || (payload.role !== 'employee' && payload.role !== 'admin')) {
    return apiError('Unauthorized: Akses khusus petugas toko / admin', 401);
  }

  const sessionIssuedAtMs = payload.iat ? payload.iat * 1000 : undefined;
  let actorInfo: {
    id: string;
    name: string;
    nim: string;
    jabatan: string;
    canMutateStock: boolean;
    actorRole: 'EMPLOYEE' | 'MANAGER' | 'ADMIN_SHIFT';
    sessionIssuedAtMs?: number;
  } = {
    id: payload.sub,
    name: 'Petugas Gudang',
    nim: 'GUDANG',
    jabatan: 'Gudang & Logistik',
    canMutateStock: true,
    actorRole: 'EMPLOYEE',
    sessionIssuedAtMs,
  };

  if (payload.role === 'employee') {
    const employee = await db.query.employees.findFirst({
      where: and(
        eq(employees.id, payload.sub),
        eq(employees.isActive, true),
        isNull(employees.deletedAt),
      ),
      columns: { id: true, fullName: true, nim: true, jabatan: true },
    });

    if (!employee) {
      return apiError('Data karyawan tidak ditemukan atau dinonaktifkan', 403);
    }

    actorInfo = {
      id: employee.id,
      name: employee.fullName,
      nim: employee.nim,
      jabatan: employee.jabatan ?? 'Gudang',
      canMutateStock: true,
      actorRole: 'EMPLOYEE',
      sessionIssuedAtMs,
    };
  } else if (payload.role === 'admin') {
    const adminRow = await db.query.admins.findFirst({
      where: and(
        eq(admins.id, payload.sub),
        eq(admins.isActive, true),
        isNull(admins.deletedAt),
      ),
      columns: { id: true, fullName: true, nidn: true, role: true },
    });

    if (!adminRow) {
      return apiError('Sesi admin tidak aktif atau sudah dinonaktifkan', 403);
    }

    const isManager = adminRow.role === 'MANAGER';
    actorInfo = {
      id: adminRow.id,
      name: adminRow.fullName,
      nim: adminRow.nidn ?? 'ADMIN',
      jabatan: isManager ? 'Manager (Dosen)' : 'Admin Shift (Backup Gudang)',
      canMutateStock: true,
      actorRole: isManager ? 'MANAGER' : 'ADMIN_SHIFT',
      sessionIssuedAtMs,
    };
  } else {
    return apiError('Unauthorized: Peran tidak diizinkan mengakses portal gudang', 403);
  }

  const { searchParams } = new URL(req.url);
  const search = searchParams.get('search') || undefined;
  const filterParam = searchParams.get('filter');
  const validFilters = ['semua', 'kritis', 'habis', 'fefo', 'perishable'] as const;
  const filter = validFilters.includes(filterParam as (typeof validFilters)[number])
    ? (filterParam as (typeof validFilters)[number])
    : 'semua';

  try {
    const [summary, productsResult, activities, categoriesList, suppliersList, approvalNotifications] = await Promise.all([
      getWarehouseSummary(),
      getWarehouseProducts({ search, filter, limit: 500 }),
      getWarehouseActivityLogs(50),
      getActiveWarehouseCategories(),
      getActiveWarehouseSuppliers(),
      getWarehouseApprovalNotifications(payload.role === 'employee' ? payload.sub : undefined),
    ]);

    return apiOk({
      employee: actorInfo,
      summary,
      items: productsResult.items,
      total: productsResult.total,
      activities,
      categories: categoriesList,
      suppliers: suppliersList,
      approvalNotifications,
    });
  } catch (error) {
    console.error('[API Gudang GET Error]:', error);
    return apiError('Gagal memuat data inventaris gudang', 500);
  }
}

// POST: Restock Barang Masuk Langsung (Gudang, Admin Shift, & Manager)
const restockSchema = z.object({
  productId: z.string().uuid('ID produk tidak valid'),
  qtyAdd: z.number().int().min(1, 'Jumlah restock minimal 1').max(100_000, 'Maksimal 100.000'),
  bonusQty: z.number().int().min(0, 'Qty bonus tidak boleh negatif').max(100_000).optional().default(0),
  unitCostPrice: z.number().min(0, 'Harga beli/setor tidak boleh negatif').max(100_000_000).optional(),
  supplierId: z.string().uuid('ID supplier tidak valid').optional().nullable(),
  supplierName: z
    .string()
    .max(200, 'Nama supplier maksimal 200 karakter')
    .optional()
    .nullable()
    .transform((v) => (v && v.trim() !== '' ? v.trim() : null)),
  expiryDate: z
    .union([
      z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal kedaluwarsa harus YYYY-MM-DD'),
      z.literal(''),
      z.null(),
    ])
    .optional()
    .transform((v) => (v && v.trim() !== '' ? v.trim() : null)),
  batchCode: z.string().max(50).optional().nullable(),
  notes: z.string().max(255).optional().nullable(),
  confirmDuplicate: z.boolean().optional().default(false),
});

export async function POST(req: NextRequest) {
  const payload = await verifyJwt(req);
  if (!payload || (payload.role !== 'employee' && payload.role !== 'admin')) {
    return apiError('Unauthorized: Akses khusus Petugas Gudang / Admin Shift / Manager', 401);
  }

  // Petugas Gudang, Admin Shift, & Manager berwenang melakukan restock langsung.
  // FEFO diskon & keuangan tetap eksklusif Manager.
  if (payload.role === 'admin') {
    const adminRow = await db.query.admins.findFirst({
      where: and(
        eq(admins.id, payload.sub),
        eq(admins.isActive, true),
        isNull(admins.deletedAt),
      ),
      columns: { role: true },
    });
    if (!adminRow) {
      return apiError('Akun admin tidak aktif atau tidak ditemukan', 403);
    }
  } else {
    const employee = await db.query.employees.findFirst({
      where: and(
        eq(employees.id, payload.sub),
        eq(employees.isActive, true),
        isNull(employees.deletedAt),
      ),
      columns: { id: true, fullName: true, nim: true, isTestAccount: true },
    });
    if (!employee) {
      return apiError('Data petugas gudang tidak aktif atau tidak ditemukan', 403);
    }
    if (
      shouldBlockTestMutationInProduction({
        host: req.headers.get('host'),
        fullName: employee.fullName,
        nim: employee.nim,
        isTestAccount: employee.isTestAccount,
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
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError('Format JSON request tidak valid', 400);
  }

  const parsed = restockSchema.safeParse(body);
  if (!parsed.success) {
    const errorMsg = parsed.error.issues[0]?.message ?? 'Validasi input restock gagal';
    return apiError(errorMsg, 422);
  }

  const todayStr = getTodayWib();
  if (parsed.data.expiryDate && parsed.data.expiryDate < todayStr) {
    return apiError(
      `Tanggal kedaluwarsa (${parsed.data.expiryDate}) sudah terlewat. Tidak dapat menerima barang kedaluwarsa.`,
      422,
    );
  }

  try {
    // Restock langsung masuk ke stok kasir & batch FEFO beserta jejak audit stock_adjustments
    const result = await restockProductByWarehouse({
      productId: parsed.data.productId,
      qtyAdd: parsed.data.qtyAdd,
      bonusQty: parsed.data.bonusQty,
      unitCostPrice: parsed.data.unitCostPrice,
      supplierId: parsed.data.supplierId ?? null,
      supplierName: parsed.data.supplierName ?? null,
      expiryDate: parsed.data.expiryDate,
      batchCode: parsed.data.batchCode,
      notes: parsed.data.notes,
      employeeId: payload.sub,
      confirmDuplicate: parsed.data.confirmDuplicate,
    });

    const bonusText =
      parsed.data.bonusQty > 0
        ? ` (${parsed.data.qtyAdd} beli + ${parsed.data.bonusQty} bonus gratis)`
        : '';
    const supplierText = result.supplierName
      ? ` (titipan ${result.supplierName})`
      : '';

    const { effectiveCostPrice, ...safeResult } = result;

    return apiOk(
      {
        ...safeResult,
        ...(payload.role === 'admin' ? { effectiveCostPrice } : {}),
        mode: 'APPROVED_DIRECT',
        message: `Restock +${result.qtyDiff}${bonusText} ${result.productName}${supplierText} berhasil masuk ke stok Kasir & Gudang.`,
      },
      201,
    );
  } catch (err: unknown) {
    if (err instanceof AppError) {
      return apiError(err.message, err.statusCode);
    }
    const msg = err instanceof Error ? err.message : 'Gagal memproses restock';
    return apiError(msg, 400);
  }
}
