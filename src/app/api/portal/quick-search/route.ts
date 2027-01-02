import { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiError, apiOk } from '@/lib/utils/auth';
import {
  portalSearchLimiter,
  portalSearchMissLimiter,
} from '@/lib/utils/rate-limit';
import {
  recordPortalSearchMiss,
  resolveQuickSearchActor,
  sanitizeQueryText,
  searchPortalLiveEntities,
} from '@/lib/services/portalQuickSearchService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

const MAX_POST_BODY_BYTES = 4096;

const ScopeSchema = z.enum(['MANAGER', 'ADMIN_SHIFT', 'GUDANG']);

const GetQuerySchema = z.object({
  scope: ScopeSchema,
  q: z
    .string()
    .trim()
    .max(120, 'Kata kunci maksimal 120 karakter.')
    .transform(sanitizeQueryText)
    .refine((val) => val.length >= 2, 'Kata kunci minimal 2 karakter.'),
});

const PostMissSchema = z.object({
  scope: ScopeSchema,
  query: z
    .string()
    .max(120, 'Query maksimal 120 karakter.')
    .transform(sanitizeQueryText)
    .refine((val) => val.length >= 3, 'Query minimal 3 karakter valid.')
    .refine((val) => val.length <= 100, 'Query maksimal 100 karakter.'),
  localResultCount: z.number().int().min(0).max(500),
  liveResultCount: z.number().int().min(0).max(500),
});

export async function GET(req: NextRequest) {
  const parsed = GetQuerySchema.safeParse({
    scope: req.nextUrl.searchParams.get('scope'),
    q: req.nextUrl.searchParams.get('q') ?? '',
  });
  if (!parsed.success) {
    return apiError(parsed.error.flatten().fieldErrors, 422);
  }

  try {
    const auth = await resolveQuickSearchActor(req, parsed.data.scope);
    if (!auth.ok) {
      return apiError(auth.error, auth.status);
    }

    const rate = portalSearchLimiter.check(`${parsed.data.scope}:${auth.actor.id}`);
    if (!rate.allowed) {
      return apiError('Terlalu banyak permintaan pencarian. Coba lagi sebentar.', 429);
    }

    const items = await searchPortalLiveEntities(parsed.data.scope, parsed.data.q);
    return apiOk({
      scope: parsed.data.scope,
      query: parsed.data.q,
      items,
    });
  } catch (err) {
    console.error('[portal/quick-search GET]', err);
    return apiError('Gagal memproses pencarian cepat.', 500);
  }
}

export async function POST(req: NextRequest) {
  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const parsedLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_POST_BODY_BYTES) {
      return apiError('Ukuran body terlalu besar (maksimal 4096 byte).', 413);
    }
  }

  let rawText: string;
  try {
    rawText = await req.text();
  } catch {
    return apiError('Gagal membaca body permintaan.', 400);
  }

  if (Buffer.byteLength(rawText, 'utf8') > MAX_POST_BODY_BYTES) {
    return apiError('Ukuran body terlalu besar (maksimal 4096 byte).', 413);
  }

  if (!req.cookies.get('sk_admin')?.value && !req.cookies.get('sk_gudang')?.value) {
    return apiError('Sesi portal tidak ditemukan. Silakan masuk kembali.', 401);
  }

  let rawBody: unknown;
  try {
    rawBody = JSON.parse(rawText);
  } catch {
    return apiError('Body JSON tidak valid.', 400);
  }

  const parsed = PostMissSchema.safeParse(rawBody);
  if (!parsed.success) {
    return apiError(parsed.error.flatten().fieldErrors, 422);
  }

  try {
    const auth = await resolveQuickSearchActor(req, parsed.data.scope);
    if (!auth.ok) {
      return apiError(auth.error, auth.status);
    }

    const rate = portalSearchMissLimiter.check(`${parsed.data.scope}:${auth.actor.id}`);
    if (!rate.allowed) {
      return apiError('Batas pencatatan pencarian sementara tercapai.', 429);
    }

    const result = await recordPortalSearchMiss(auth.actor, parsed.data);
    return apiOk({ recorded: result.recorded });
  } catch (err) {
    console.error('[portal/quick-search POST]', err);
    return apiError('Gagal mencatat riwayat pencarian.', 500);
  }
}
