// =============================================================
// src/app/api/gudang/produk-baru/route.ts
// Route Handler: Pengajuan Produk Baru + Stok Awal oleh Petugas Gudang -> Approval Manager
// Validasi Zod, Transaksi ACID, & Pemisahan Wewenang
// =============================================================

import { NextRequest } from 'next/server';
import { verifyJwt, apiOk, apiError } from '@/lib/utils/auth';
import { guardProductionTestEmployee } from '@/lib/utils/testAccountServerGuard';
import {
  proposeNewProductByWarehouse,
  ProposeNewProductSchema,
} from '@/lib/services/stockReceiveService';
import { newProductInputLimiter } from '@/lib/utils/rate-limit';
import { AppError } from '@/lib/utils/helpers';
import { ZodError } from 'zod';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const payload = await verifyJwt(req);
  if (!payload || (payload.role !== 'employee' && payload.role !== 'admin')) {
    return apiError('Unauthorized: Akses khusus Petugas Gudang, Admin Shift, atau Manager.', 401);
  }

  const testBlock = await guardProductionTestEmployee(req, payload);
  if (testBlock) return testBlock;

  // Petugas Gudang, Admin Shift, & Manager berwenang menambah produk baru langsung (saling backup).
  // Cek kuota anti-flood (200/jam) tanpa langsung memotong kuota bila validasi form gagal.
  const rateKey = `newprod:${payload.sub}`;
  if (payload.role === 'employee') {
    const preCheck = newProductInputLimiter.check(rateKey, false);
    if (!preCheck.allowed) {
      return apiError(
        `Terlalu banyak input produk baru dalam 1 jam terakhir. Coba lagi dalam ${Math.max(1, Math.ceil(preCheck.retryAfterSeconds / 60))} menit.`,
        429,
      );
    }
  }

  try {
    const body = await req.json();
    const validated = ProposeNewProductSchema.parse(body);
    if (payload.role === 'employee') {
      const rateLimit = newProductInputLimiter.check(rateKey, true);
      if (!rateLimit.allowed) {
        return apiError(
          `Terlalu banyak input produk baru dalam 1 jam terakhir. Coba lagi dalam ${Math.max(1, Math.ceil(rateLimit.retryAfterSeconds / 60))} menit.`,
          429,
        );
      }
    }
    const result = await proposeNewProductByWarehouse(payload.sub, validated, payload.role);
    return apiOk(
      {
        message: `Produk baru "${validated.name}" (#${result.receiveNumber}) berhasil ditambahkan dan langsung aktif di katalog Kasir & Gudang.`,
        data: result,
      },
      201,
    );
  } catch (error) {
    if (error instanceof ZodError) {
      return apiError(error.issues[0]?.message || 'Data usulan produk baru tidak valid', 422);
    }
    if (error instanceof AppError) {
      return apiError(error.message, error.statusCode);
    }
    console.error('[API Gudang Produk Baru POST Error]:', error);
    return apiError('Gagal mengajukan usulan produk baru', 500);
  }
}
