import { NextRequest } from 'next/server';
import { getKasirSession } from '@/lib/utils/auth';
import { apiOk, apiError, AppError } from '@/lib/utils/helpers';
import { toggleTransactionPaymentMethod } from '@/lib/services/transactionPaymentToggleService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getKasirSession();
  if (!session || session.role !== 'employee') return apiError('Sesi kasir tidak valid.', 'UNAUTHORIZED', 401);
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return apiError('Format request tidak valid.', 'INVALID_JSON', 400);
  try {
    const { id } = await params;
    const result = await toggleTransactionPaymentMethod({
      employeeId: session.sub,
      host: req.headers.get('host'),
      transactionId: id,
      paymentMethod: (body as Record<string, unknown>).paymentMethod,
    });
    return apiOk(result);
  } catch (err) {
    if (err instanceof AppError) return apiError(err.message, err.code, err.statusCode);
    console.error('[PATCH /api/kasir/transaksi/[id]/metode-bayar]', err);
    return apiError('Gagal mengubah metode pembayaran.', 'INTERNAL_SERVER_ERROR', 500);
  }
}
