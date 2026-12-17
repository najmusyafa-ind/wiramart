// =============================================================
// src/lib/utils/expiryPolicy.ts
// Kebijakan Deterministik Tanggal Kedaluwarsa (FEFO Zero-Trust)
// Dipakai bersama oleh backend services & frontend /gudang agar
// tidak terjadi drift antara validasi UI dan validasi server.
// =============================================================

const MANDATORY_EXPIRY_KEYWORDS = [
  'makanan',
  'minuman',
  'jajanan',
  'obat',
  'kesehatan',
  'farmasi',
  'konsumsi',
  'cemilan',
  'snack',
  'roti',
  'kue',
] as const;

const OPTIONAL_EXPIRY_KEYWORDS = [
  'non kuliner',
  'non-kuliner',
  'nonkuliner',
  'atk',
  'perlengkapan',
  'harian',
  'aksesoris',
  'alat tulis',
  'lainnya',
] as const;

/**
 * Mengembalikan `true` HANYA jika kategori termasuk barang non-konsumsi yang
 * secara fisik boleh tidak memiliki tanggal kedaluwarsa (misal ATK, tas, dompet, aksesoris).
 * Fail-closed: jika kategori kosong/tidak dikenal atau mengandung kata konsumsi/obat,
 * selalu mengembalikan `false` (WAJIB tanggal kedaluwarsa).
 */
export function canSkipExpiryForCategory(categoryName: string | null | undefined): boolean {
  if (!categoryName) return false;
  const normalized = categoryName.trim().toLowerCase();
  if (!normalized) return false;

  // Guard keras: konsumsi & obat TIDAK PERNAH boleh tanpa tanggal kedaluwarsa
  if (MANDATORY_EXPIRY_KEYWORDS.some((kw) => normalized.includes(kw))) {
    return false;
  }

  return OPTIONAL_EXPIRY_KEYWORDS.some((kw) => normalized.includes(kw));
}

/**
 * Menentukan apakah suatu produk WAJIB memiliki tanggal kedaluwarsa (FEFO).
 * Produk makanan harian/basah (`isPerishable = true`) selalu wajib expired
 * apa pun kategorinya.
 */
export function requiresExpiryDate(params: {
  categoryName?: string | null;
  isPerishable?: boolean | null;
}): boolean {
  if (params.isPerishable) return true;
  return !canSkipExpiryForCategory(params.categoryName);
}

const NON_FOOD_PREFIX_PATTERN = /\bnon[\s-]?(makanan|minuman|jajanan|konsumsi|kuliner|pangan)\b/i;
const PERISHABLE_ALLOWED_PATTERN = /makanan|jajanan|snack|cemilan|minuman|kue|roti|konsumsi|titipan/i;

/**
 * Mengembalikan `true` HANYA jika kategori produk termasuk konsumsi/pangan
 * yang boleh ditandai sebagai Makanan Harian (`isPerishable = true`).
 * Mencegah salah centang Perishable pada kategori non-makanan (ATK, aksesoris, lainnya).
 */
export function canCategoryBePerishable(categoryName: string | null | undefined): boolean {
  if (!categoryName) return false;
  const trimmed = categoryName.trim();
  if (!trimmed || NON_FOOD_PREFIX_PATTERN.test(trimmed)) return false;
  return PERISHABLE_ALLOWED_PATTERN.test(trimmed);
}
