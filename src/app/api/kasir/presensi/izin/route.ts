import { NextRequest } from 'next/server';
import { apiOk, apiError, AppError } from '@/lib/utils/helpers';
import { submitSelfIzin } from '@/lib/services/selfIzinService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function POST(req: NextRequest) {
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return apiError('Format request tidak valid.', 'INVALID_JSON', 400);
  }
  const clientIp =
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown';
  try {
    const result = await submitSelfIzin({
      rawBody: body,
      clientIp,
      host: req.headers.get('host'),
    });
    return apiOk(result, undefined, 201);
  } catch (err) {
    if (err instanceof AppError) return apiError(err.message, err.code, err.statusCode);
    console.error('[POST /api/kasir/presensi/izin]', err);
    return apiError('Gagal mencatat pengajuan izin.', 'INTERNAL_SERVER_ERROR', 500);
  }
}
