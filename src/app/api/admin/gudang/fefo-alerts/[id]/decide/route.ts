// =============================================================
// src/app/api/admin/gudang/fefo-alerts/[id]/decide/route.ts
// Route Handler: Manager Menetapkan Keputusan FEFO & Auto-Generate Barcode Diskon (POST)
// STANDAR: Next.js 15+ Async Params, Executive Role Separation, ACID Transaction
// =============================================================

import { NextRequest } from 'next/server';
import { verifyJwt, apiOk, apiError } from '@/lib/utils/auth';
import { decideConditionReport } from '@/lib/services/fefoAlertService';
import { AppError } from '@/lib/utils/helpers';
import { z, ZodError } from 'zod';

export const runtime = 'nodejs';

type Context = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, context: Context) {
  const payload = await verifyJwt(req);
  if (!payload || payload.role !== 'admin') {
    return apiError('Akses ditolak: sesi tidak valid.', 401);
  }

  if (payload.adminRole && payload.adminRole !== 'MANAGER' && payload.adminRole !== 'ADMIN_SHIFT') {
    return apiError(
      'Akses ditolak: hanya Admin Shift atau Manager yang berwenang menetapkan keputusan penanganan kedaluwarsa.',
      403,
    );
  }

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return apiError('ID laporan kondisi tidak valid.', 400);
  }

  try {
    const body = await req.json();
    const result = await decideConditionReport(id, payload.sub, body);
    const message = result.executedImmediately
      ? 'Keputusan disetujui dan pengurangan stok berhasil dijalankan.'
      : result.discountBarcode
        ? `Keputusan Diskon Cepat disetujui. Barcode diskon khusus: ${result.discountBarcode}`
        : 'Keputusan pengelola berhasil ditetapkan.';
    return apiOk({
      message,
      data: result,
    });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return apiError('Format JSON permintaan tidak valid.', 400);
    }
    if (error instanceof ZodError) {
      return apiError(error.issues[0]?.message || 'Data keputusan tidak valid.', 400);
    }
    if (error instanceof AppError) {
      return apiError(error.message, error.statusCode);
    }
    console.error('[API Admin Gudang Decide POST Error]:', error);
    return apiError('Gagal memproses keputusan penanganan kedaluwarsa.', 500);
  }
}
