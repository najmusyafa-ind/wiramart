// =============================================================
// GET /api/admin/laporan/per-shift
// Laporan keuangan per shift (Pagi 07:30-11:30 | Siang 11:30-15:00)
// + Bagi hasil utuh per kelompok shift (SSOT via perShiftPayrollService)
//
// Auth: sk_admin + adminRole = MANAGER
// Query params: dateFrom=YYYY-MM-DD & dateTo=YYYY-MM-DD
//              month=YYYY-MM | date=YYYY-MM-DD
//              period=daily|weekly|monthly|semi_annual|october|november|oct_nov|all
// =============================================================

import { NextRequest } from 'next/server';
import { verifyJwt, apiOk, apiError } from '@/lib/utils/auth';
import { resolveReportRange, InvalidRangeError, isPeriodKey } from '@/lib/finance/report';
import { computePerShiftPayrollReport } from '@/lib/services/perShiftPayrollService';

export const runtime = 'nodejs';

export async function GET(req: NextRequest): Promise<Response> {
  const payload = await verifyJwt(req);
  if (!payload || payload.role !== 'admin') return apiError('Unauthorized', 401);
  if (payload.adminRole !== 'MANAGER') {
    return apiError('Akses ditolak. Laporan bagi hasil & laba shift khusus Manager (Dosen).', 403);
  }

  const sp = new URL(req.url).searchParams;
  const rawPeriod = sp.get('period');
  const monthParam = sp.get('month');
  const dateParam = sp.get('date');
  let dateFrom = sp.get('dateFrom') || dateParam;
  let dateTo = sp.get('dateTo') || dateParam;

  if (rawPeriod && !dateFrom && !dateTo && !monthParam && !isPeriodKey(rawPeriod)) {
    return apiError('Parameter period tidak valid', 400);
  }
  const period = isPeriodKey(rawPeriod) ? rawPeriod : null;

  if (monthParam) {
    const [yStr, mStr] = monthParam.split('-');
    const y = parseInt(yStr ?? '', 10);
    const m = parseInt(mStr ?? '', 10);
    if (!Number.isNaN(y) && !Number.isNaN(m) && m >= 1 && m <= 12) {
      dateFrom = `${monthParam}-01`;
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
      dateTo = `${monthParam}-${String(lastDay).padStart(2, '0')}`;
    }
  }

  let range;
  try {
    range = resolveReportRange({
      period: period || (monthParam ? 'monthly' : !dateFrom ? 'monthly' : null),
      dateFrom,
      dateTo,
    });
  } catch (err: unknown) {
    if (err instanceof InvalidRangeError) return apiError(err.message, 400);
    throw err;
  }

  try {
    const report = await computePerShiftPayrollReport(range, period);
    return apiOk(report);
  } catch (err: unknown) {
    console.error('[per-shift GET]', err);
    return apiError('Gagal memuat laporan per shift', 500);
  }
}
