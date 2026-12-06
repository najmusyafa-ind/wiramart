// =============================================================
// GET /api/admin/laporan/rekap-supplier
// Rekap Penjualan & Setoran per Supplier Titipan
// Akses: MANAGER (penuh + margin), ADMIN_SHIFT / GUDANG / KASIR (tanpa kolom margin toko)
// =============================================================

import { NextRequest } from 'next/server';
import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { admins, employees } from '@/lib/db/schema';
import { verifyJwt } from '@/lib/utils/auth';
import { apiOk, apiError, AppError } from '@/lib/utils/helpers';
import { getSupplierSalesRecap } from '@/lib/services/supplierPriorityService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const querySchema = z.object({
  startDate: z.string().regex(DATE_REGEX, 'Format startDate harus YYYY-MM-DD').optional(),
  endDate: z.string().regex(DATE_REGEX, 'Format endDate harus YYYY-MM-DD').optional(),
  supplierId: z.string().uuid('Parameter supplierId tidak valid').optional(),
  search: z.string().max(100).optional(),
});

export async function GET(req: NextRequest): Promise<Response> {
  try {
    const payload = await verifyJwt(req);
    if (!payload || (payload.role !== 'admin' && payload.role !== 'employee')) {
      return apiError('Unauthorized: Silakan login terlebih dahulu.', 'UNAUTHORIZED', 401);
    }

    let isManager = false;
    if (payload.role === 'admin') {
      const [adm] = await db
        .select({ id: admins.id, role: admins.role })
        .from(admins)
        .where(and(eq(admins.id, payload.sub), eq(admins.isActive, true), isNull(admins.deletedAt)))
        .limit(1);
      if (!adm) {
        return apiError('Akun admin tidak aktif.', 'FORBIDDEN', 403);
      }
      isManager = adm.role === 'MANAGER';
    } else {
      const [emp] = await db
        .select({ id: employees.id })
        .from(employees)
        .where(and(eq(employees.id, payload.sub), eq(employees.isActive, true), isNull(employees.deletedAt)))
        .limit(1);
      if (!emp) {
        return apiError('Akun petugas tidak aktif.', 'FORBIDDEN', 403);
      }
    }

    const { searchParams } = new URL(req.url);
    const parsed = querySchema.safeParse({
      startDate: searchParams.get('startDate') || undefined,
      endDate: searchParams.get('endDate') || undefined,
      supplierId: searchParams.get('supplierId') || undefined,
      search: searchParams.get('search') || undefined,
    });

    if (!parsed.success) {
      return apiError(
        parsed.error.issues[0]?.message ?? 'Parameter filter rekap supplier tidak valid.',
        'VALIDATION_ERROR',
        422,
      );
    }

    const report = await getSupplierSalesRecap(parsed.data);

    // Manager melihat margin penuh; Admin Shift / Gudang / Kasir fokus pada unit laku, sisa, & nominal setor supplier
    if (isManager) {
      return apiOk({ ...report, canViewMargin: true });
    }

    return apiOk({
      startDate: report.startDate,
      endDate: report.endDate,
      canViewMargin: false,
      summary: {
        totalSuppliers: report.summary.totalSuppliers,
        totalProducts: report.summary.totalProducts,
        totalQtyTerjual: report.summary.totalQtyTerjual,
        totalQtySisaSekarang: report.summary.totalQtySisaSekarang,
        totalSetorRp: report.summary.totalSetorRp,
        totalOmzetRp: report.summary.totalOmzetRp,
      },
      bySupplier: report.bySupplier.map((s) => ({
        supplierId: s.supplierId,
        supplierName: s.supplierName,
        productCount: s.productCount,
        qtyMasukPeriode: s.qtyMasukPeriode,
        qtyTerjual: s.qtyTerjual,
        qtySisaSekarang: s.qtySisaSekarang,
        totalSetorRp: s.totalSetorRp,
        totalOmzetRp: s.totalOmzetRp,
        txCount: s.txCount,
      })),
      rows: report.rows.map((r) => ({
        supplierId: r.supplierId,
        supplierName: r.supplierName,
        productId: r.productId,
        productName: r.productName,
        unit: r.unit,
        qtyMasukPeriode: r.qtyMasukPeriode,
        qtyMasukTotal: r.qtyMasukTotal,
        qtyTerjual: r.qtyTerjual,
        qtySisaSekarang: r.qtySisaSekarang,
        avgUnitCostRp: r.avgUnitCostRp,
        totalSetorRp: r.totalSetorRp,
        totalOmzetRp: r.totalOmzetRp,
        txCount: r.txCount,
      })),
      suppliersList: report.suppliersList,
    });
  } catch (err: unknown) {
    if (err instanceof AppError) {
      return apiError(err.message, err.code, err.statusCode);
    }
    console.error('[laporan/rekap-supplier GET]', err);
    return apiError('Gagal memuat rekap setoran supplier.', 'SERVER_ERROR', 500);
  }
}
