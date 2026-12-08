// =============================================================
// Shift & Drawer Guard Service (Pure Deterministic Domain Logic)
//
// 1. Anti-duplikat Kas Laci (shift_cash_movements) dalam window 120 detik
//    untuk mencegah double-submit saat jaringan lambat / lag.
// 2. Evaluasi selisih serah terima modal awal buka shift yang sadar
//    hari kalender WIB (reset standar Rp 100.000 hanya berlaku lintas hari,
//    tidak membypass serah terima shift Pagi -> Siang di hari yang sama).
// =============================================================

export const KAS_GERAK_DUPLICATE_WINDOW_MS = 120_000;
export const MODAL_STANDAR_TOKO_RP = 100_000;
export const SERAH_TERIMA_TOLERANCE_RP = 2_000;

export interface KasGerakCandidate {
  id: string;
  movementType: string;
  category: string;
  amount: string | number;
  notes: string;
  createdAt: Date | string;
}

export interface IncomingKasGerak {
  movementType: 'CASH_OUT' | 'CASH_IN';
  category: string;
  amount: number;
  notes: string;
}

export interface DuplicateKasGerakMatch {
  id: string;
  secondsAgo: number;
  amount: number;
  notes: string;
}

export function normalizeKasGerakNotes(notes: string): string {
  return notes
    .replace(/^\[Koreksi Jeda 5m\]\s*/i, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function findRecentDuplicateKasGerak(
  candidates: readonly KasGerakCandidate[],
  incoming: IncomingKasGerak,
  nowMs: number,
  windowMs: number = KAS_GERAK_DUPLICATE_WINDOW_MS,
): DuplicateKasGerakMatch | null {
  const targetCategory = incoming.category.trim().toUpperCase();
  const targetAmount = Math.round(incoming.amount);
  const targetNotes = normalizeKasGerakNotes(incoming.notes);

  for (const row of candidates) {
    if (row.movementType !== incoming.movementType) continue;
    if (row.category.trim().toUpperCase() !== targetCategory) continue;
    if (Math.round(Number(row.amount)) !== targetAmount) continue;
    if (normalizeKasGerakNotes(row.notes) !== targetNotes) continue;

    const createdMs =
      row.createdAt instanceof Date
        ? row.createdAt.getTime()
        : new Date(row.createdAt).getTime();
    if (!Number.isFinite(createdMs)) continue;

    const elapsedMs = nowMs - createdMs;
    if (elapsedMs >= 0 && elapsedMs <= windowMs) {
      return {
        id: row.id,
        secondsAgo: Math.max(1, Math.round(elapsedMs / 1000)),
        amount: targetAmount,
        notes: row.notes,
      };
    }
  }

  return null;
}

function getWibCalendarDateKey(date: Date): string {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

export function isSameWibCalendarDay(a: Date, b: Date): boolean {
  return getWibCalendarDateKey(a) === getWibCalendarDateKey(b);
}

export interface OpeningSerahTerimaInput {
  finalModalAwal: number;
  prevActualCash: number | null;
  prevClockOut: Date | null;
  now: Date;
  isTestingMode: boolean;
  modalStandarToko?: number;
  toleranceRp?: number;
}

export interface OpeningSerahTerimaEvaluation {
  serahTerimaDiff: number | null;
  auditFlags: 'NORMAL' | 'SERAH_TERIMA_SELISIH';
  isSameDayHandover: boolean;
}

export function evaluateOpeningSerahTerima(
  input: OpeningSerahTerimaInput,
): OpeningSerahTerimaEvaluation {
  const modalStandar = input.modalStandarToko ?? MODAL_STANDAR_TOKO_RP;
  const tolerance = input.toleranceRp ?? SERAH_TERIMA_TOLERANCE_RP;

  if (input.isTestingMode || input.prevActualCash === null || !Number.isFinite(input.prevActualCash)) {
    return { serahTerimaDiff: null, auditFlags: 'NORMAL', isSameDayHandover: false };
  }

  const isSameDayHandover =
    input.prevClockOut !== null && isSameWibCalendarDay(input.prevClockOut, input.now);

  // Reset modal standar Rp 100.000 hanya wajar saat ganti hari (pagi setelah setoran ke pengelola).
  // Pada hari WIB yang sama (misal Pagi -> Siang), selisih dari sisa shift pagi tetap harus dihitung.
  const isCrossDayStandarReset =
    !isSameDayHandover && Math.abs(input.finalModalAwal - modalStandar) <= tolerance;

  if (isCrossDayStandarReset) {
    return { serahTerimaDiff: null, auditFlags: 'NORMAL', isSameDayHandover: false };
  }

  const serahTerimaDiff = Math.round(input.finalModalAwal) - Math.round(input.prevActualCash);
  const auditFlags =
    Math.abs(serahTerimaDiff) > tolerance ? 'SERAH_TERIMA_SELISIH' : 'NORMAL';

  return {
    serahTerimaDiff,
    auditFlags,
    isSameDayHandover,
  };
}
