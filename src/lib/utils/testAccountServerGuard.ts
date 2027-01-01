// =============================================================
// Smartkasir Perwira — Server-Side Production Test Account Guard
// Dipakai pada route mutasi server (/api/gudang/*) agar akun uji
// karyawan selalu ditolak HTTP 403 di server produksi live, sementara
// Manager & Admin Shift (role === 'admin') tidak pernah diblokir.
// =============================================================

import { NextRequest, NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';
import { employees } from '@/lib/db/schema';
import type { TokenPayload } from '@/lib/utils/auth';
import {
  PRODUCTION_TEST_BLOCK_CODE,
  PRODUCTION_TEST_BLOCK_MESSAGE,
  isProductionLiveEnv,
  isTestAccountIdentity,
} from '@/lib/utils/testAccountGuard';

export interface EmployeeGuardRecord {
  fullName: string | null;
  nim: string | null;
  isTestAccount: boolean | null;
}

export type EmployeeGuardLookup = (
  employeeId: string,
) => Promise<EmployeeGuardRecord | null>;

async function defaultLookupEmployee(
  employeeId: string,
): Promise<EmployeeGuardRecord | null> {
  const { db } = await import('@/lib/db/client');
  const row = await db.query.employees.findFirst({
    where: eq(employees.id, employeeId),
    columns: { fullName: true, nim: true, isTestAccount: true },
  });
  return row ?? null;
}

/**
 * Mengembalikan HTTP 403 (`PRODUCTION_TEST_ACCOUNT_BLOCKED`) jika aktor adalah
 * `employee` akun uji/pengembang pada server produksi live; selain itu `null`.
 * Aktor `admin` (`MANAGER` / `ADMIN_SHIFT`) tidak pernah diblokir.
 */
export async function guardProductionTestEmployee(
  req: Pick<NextRequest, 'headers'>,
  payload: TokenPayload,
  lookupEmployee: EmployeeGuardLookup = defaultLookupEmployee,
): Promise<NextResponse | null> {
  if (payload.role !== 'employee') return null;

  const host = req.headers.get('host');
  if (!isProductionLiveEnv(host)) return null;

  const emp = await lookupEmployee(payload.sub);

  if (
    isTestAccountIdentity({
      fullName: emp ? emp.fullName : payload.name,
      nim: emp ? emp.nim : payload.nim,
      isTestAccount: emp ? emp.isTestAccount : payload.isTestAccount,
    })
  ) {
    return NextResponse.json(
      {
        success: false,
        code: PRODUCTION_TEST_BLOCK_CODE,
        error: PRODUCTION_TEST_BLOCK_MESSAGE,
      },
      { status: 403 },
    );
  }

  return null;
}
