// =============================================================
// POST /api/kasir/swap-request — Ajukan Pindah Shift
// Auth: sk_kasir (employee role)
// Rate limit: 3x per 7 hari per NIM (via swapRequestLimiter)
// =============================================================
// ALUR:
//   1. Kasir pilih from_schedule (slot miliknya) → to_schedule (slot lain)
//   2. Server validasi: from_schedule HARUS milik kasir yg login
//   3. Tidak boleh ada PENDING request yang masih aktif untuk slot yg sama
//   4. Insert ke shift_swap_requests dengan status PENDING
//   5. Admin notified → review via /admin/swap-request
// =============================================================

import { NextRequest } from 'next/server';
import { z } from 'zod';
import { eq, and } from 'drizzle-orm';
import { db } from '@/lib/db/client';
import { shiftSwapRequests, shiftSchedules } from '@/lib/db/schema';
import { verifyJwt, apiOk, apiError } from '@/lib/utils/auth';
import { guardProductionTestEmployee } from '@/lib/utils/testAccountServerGuard';
import { swapRequestLimiter } from '@/lib/utils/rate-limit';
import {
  finalizeExpiredEmptySlotSwaps,
  SWAP_AUTO_APPROVE_GRACE_MS,
} from '@/lib/services/swapAutoApprovalService';

export const runtime = 'nodejs';

const swapRequestSchema = z.object({
  fromScheduleId: z.string().uuid('ID jadwal asal tidak valid'),
  toScheduleId:   z.string().uuid('ID jadwal tujuan tidak valid'),
  reason:         z.string()
    .min(10, 'Alasan minimal 10 karakter')
    .max(500, 'Alasan maksimal 500 karakter')
    .trim(),
});

export async function POST(req: NextRequest): Promise<Response> {
  // 1. Auth — hanya kasir yang bisa ajukan swap
  const session = await verifyJwt(req);
  if (!session || session.role !== 'employee') {
    return apiError('Akses ditolak. Login sebagai kasir terlebih dahulu.', 401);
  }

  const testBlock = await guardProductionTestEmployee(req, session);
  if (testBlock) return testBlock;

  const employeeId = session.sub;
  const nim = employeeId; // rate limit key pakai employeeId (sudah unik per NIM)

  // 2. Rate limit: 3x per 7 hari
  const rateKey = `swap:${nim}`;
  const rl = swapRequestLimiter.check(rateKey, false);
  if (!rl.allowed) {
    const hariLagi = Math.ceil(rl.retryAfterSeconds / 86400);
    return apiError(
      `Anda telah mencapai batas 3 pengajuan per minggu. Silakan coba kembali dalam ${hariLagi} hari, atau hubungi Pengelola untuk bantuan.`,
      429,
    );
  }

  // 3. Parse body
  let body: unknown;
  try { body = await req.json(); }
  catch { return apiError('Format request tidak valid.', 400); }

  const parsed = swapRequestSchema.safeParse(body);
  if (!parsed.success) {
    return apiError(parsed.error.format(), 422);
  }

  const { fromScheduleId, toScheduleId, reason } = parsed.data;

  // 4. Validasi: fromSchedule dan toSchedule tidak boleh sama
  if (fromScheduleId === toScheduleId) {
    return apiError('Jadwal asal dan tujuan tidak boleh sama.', 422);
  }

  // 5. Validasi: fromSchedule HARUS milik kasir yang login
  const fromSchedule = await db.query.shiftSchedules.findFirst({
    where: and(
      eq(shiftSchedules.id, fromScheduleId),
      eq(shiftSchedules.employeeId, employeeId),
      eq(shiftSchedules.isActive, true),
    ),
  });

  if (!fromSchedule) {
    return apiError(
      'Jadwal asal tidak ditemukan atau bukan milik Anda. Pastikan Anda memilih jadwal yang sesuai.',
      404,
    );
  }

  // 6. Validasi: toSchedule harus ada dan aktif
  const toSchedule = await db.query.shiftSchedules.findFirst({
    where: and(
      eq(shiftSchedules.id, toScheduleId),
      eq(shiftSchedules.isActive, true),
    ),
  });

  if (!toSchedule) {
    return apiError('Jadwal tujuan tidak ditemukan atau tidak aktif.', 404);
  }

  // 7. Cek tidak ada PENDING request untuk slot yang sama
  const existingPending = await db.query.shiftSwapRequests.findFirst({
    where: and(
      eq(shiftSwapRequests.requesterId, employeeId),
      eq(shiftSwapRequests.fromScheduleId, fromScheduleId),
      eq(shiftSwapRequests.status, 'PENDING'),
    ),
  });

  if (existingPending) {
    return apiError(
      'Anda telah memiliki pengajuan pertukaran jadwal yang masih menunggu persetujuan pada slot ini.',
      409,
    );
  }

  // 8. Consume rate limit slot (baru dikonsumsi setelah semua validasi lewat)
  swapRequestLimiter.check(rateKey, true);

  // 9. Insert swap request (Hubungkan rekan kerja pemilik jadwal tujuan - K4)
  const peerEmployeeId = toSchedule.employeeId ?? null;

  const [newRequest] = await db
    .insert(shiftSwapRequests)
    .values({
      requesterId:    employeeId,
      peerEmployeeId,
      fromScheduleId,
      toScheduleId,
      reason,
      status:         'PENDING',
    })
    .returning({ id: shiftSwapRequests.id });

  if (!newRequest) {
    return apiError('Gagal membuat pengajuan. Coba lagi.', 500);
  }

  return apiOk(
    {
      id:      newRequest.id,
      message: peerEmployeeId
        ? 'Pengajuan tukar shift dikirim ke rekan kerja. Begitu rekan setuju, jadwal langsung bertukar otomatis.'
        : 'Pengajuan pindah ke slot kosong diterima. Akan otomatis disetujui setelah lolos Auto-Checklist dan jeda 5 menit.',
      autoApproveGraceUntil: peerEmployeeId
        ? null
        : new Date(Date.now() + SWAP_AUTO_APPROVE_GRACE_MS).toISOString(),
      from:    `${fromSchedule.dayOfWeek} ${fromSchedule.slotStart}–${fromSchedule.slotEnd}`,
      to:      `${toSchedule.dayOfWeek} ${toSchedule.slotStart}–${toSchedule.slotEnd}`,
    },
    201,
  );
}

// GET — kasir lihat riwayat swap miliknya dan permintaan masuk dari rekan (K4)
export async function GET(req: NextRequest): Promise<Response> {
  const session = await verifyJwt(req);
  if (!session || session.role !== 'employee') {
    return apiError('Akses ditolak.', 401);
  }

  await finalizeExpiredEmptySlotSwaps();

  const [myRequests, incomingRequests] = await Promise.all([
    // Pengajuan yang diajukan oleh kasir ini
    db.query.shiftSwapRequests.findMany({
      where: eq(shiftSwapRequests.requesterId, session.sub),
      with: {
        peer:          { columns: { id: true, fullName: true, nim: true } },
        fromSchedule:  { columns: { dayOfWeek: true, slotStart: true, slotEnd: true } },
        toSchedule:    { columns: { dayOfWeek: true, slotStart: true, slotEnd: true } },
      },
      orderBy: (t, { desc }) => [desc(t.createdAt)],
      limit: 20,
    }),
    // Permintaan masuk dari rekan kerja yang ingin bertukar dengan jadwal kasir ini
    db.query.shiftSwapRequests.findMany({
      where: and(
        eq(shiftSwapRequests.peerEmployeeId, session.sub),
        eq(shiftSwapRequests.status, 'PENDING'),
      ),
      with: {
        requester:     { columns: { id: true, fullName: true, nim: true } },
        fromSchedule:  { columns: { dayOfWeek: true, slotStart: true, slotEnd: true } },
        toSchedule:    { columns: { dayOfWeek: true, slotStart: true, slotEnd: true } },
      },
      orderBy: (t, { desc }) => [desc(t.createdAt)],
      limit: 20,
    }),
  ]);

  return apiOk({
    history: myRequests.map((r) => ({
      ...r,
      autoApproveGraceUntil:
        r.status === 'PENDING' && !r.peerEmployeeId
          ? new Date(r.createdAt.getTime() + SWAP_AUTO_APPROVE_GRACE_MS).toISOString()
          : null,
    })),
    incoming: incomingRequests,
  });
}
