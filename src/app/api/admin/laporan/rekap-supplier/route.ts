// =============================================================
// GET /api/admin/laporan/rekap-supplier
// Rekap Penjualan & Setoran per Supplier Luar (Opsi A)
// Validasi Zod + requireManager() Guard + Delegasi ke supplierPriorityService
// =============================================================

import { NextRequest } from 'next/server';
import { z } from 'zod';
import { requireManager } from '@/lib/utils/auth';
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
    await requireManager();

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
    return apiOk(report);
  } catch (err: unknown) {
    if (err instanceof AppError) {
      return apiError(err.message, err.code, err.statusCode);
    }
    console.error('[laporan/rekap-supplier GET]', err);
    return apiError('Gagal memuat rekap setoran supplier.', 'SERVER_ERROR', 500);
  }
}
