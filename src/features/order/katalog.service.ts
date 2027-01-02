// =============================================================
// Wiramart v2.0 — Katalog Service (Buyer-facing)
// Mengambil daftar produk aktif untuk PWA buyer.
// SECURITY: Tidak pernah expose cost_price (HPP) ke buyer.
// =============================================================

import { and, eq, isNull, inArray } from 'drizzle-orm';
import { revalidateTag, unstable_cache } from 'next/cache';
import { db } from '@/lib/db/client';
import { products, categories } from '@/lib/db/schema';
import { getLowStockThreshold } from '@/lib/services/operationalSettingsService';

// ── Types ─────────────────────────────────────────────────────

/** Produk yang aman untuk ditampilkan ke buyer PWA — NO cost_price */
export type KatalogItem = {
  id: string;
  name: string;
  description: string | null;
  sellingPrice: number;       // IDR, diformat di frontend
  stockQty: number;
  unit: string;
  photoUrl: string | null;
  isAvailable: boolean;       // stockQty > 0 && isActive
  isLowStock?: boolean;       // 0 < stockQty <= operationalSettings.lowStockThreshold
  categoryId: string;
  categoryName: string;
};

// ── Repository (inline — katalog sederhana, tidak perlu file terpisah) ──

export type KatalogPayload = {
  items: KatalogItem[];
  lastUpdated: string;
  lowStockThreshold: number;
};

const ORDER_KATALOG_CACHE_TAG = 'order-katalog';

async function fetchKatalogFromDb(): Promise<KatalogPayload> {
  const [rows, lowStockThreshold] = await Promise.all([
    db
      .select({
        id: products.id,
        name: products.name,
        description: products.description,
        sellingPrice: products.sellingPrice,
        stockQty: products.stockQty,
        unit: products.unit,
        photoUrl: products.photoUrl,
        isActive: products.isActive,
        categoryId: categories.id,
        categoryName: categories.name,
      })
      .from(products)
      .innerJoin(categories, eq(products.categoryId, categories.id))
      .where(
        and(
          eq(products.isActive, true),
          isNull(products.deletedAt),
          eq(categories.isActive, true),
          isNull(categories.deletedAt),
        ),
      )
      .orderBy(categories.name, products.name),
    getLowStockThreshold(),
  ]);

  const items: KatalogItem[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    sellingPrice: Number(row.sellingPrice), // Drizzle returns decimal as string
    stockQty: row.stockQty,
    unit: row.unit,
    photoUrl: row.photoUrl,
    isAvailable: row.isActive && row.stockQty > 0,
    isLowStock: row.isActive && row.stockQty > 0 && row.stockQty <= lowStockThreshold,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
  }));

  return {
    items,
    lastUpdated: new Date().toISOString(),
    lowStockThreshold,
  };
}

const getCachedKatalog = unstable_cache(
  fetchKatalogFromDb,
  [ORDER_KATALOG_CACHE_TAG],
  {
    tags: [ORDER_KATALOG_CACHE_TAG],
    revalidate: 30,
  },
);

/**
 * Ambil semua produk aktif dengan nama kategori.
 * Dipakai oleh GET /api/order/katalog dan /order SSR.
 * Cache: 30 detik di Next.js Data Cache (tag: 'order-katalog'), bisa di-invalidate on-demand.
 *
 * SECURITY:
 * - costPrice TIDAK pernah di-select
 * - isPerishable TIDAK pernah di-expose (informasi kompetitif)
 * - Hanya produk isActive=true yang tampil
 */
export async function getKatalog(): Promise<KatalogPayload> {
  try {
    return await getCachedKatalog();
  } catch (err) {
    if (err instanceof Error && err.message.includes('incrementalCache')) {
      return fetchKatalogFromDb();
    }
    throw err;
  }
}

/**
 * Invalidasi cache katalog PWA buyer secara on-demand setelah mutasi stok/harga/produk.
 * Aman dipanggil di luar konteks request Next.js (mis. CLI / unit test).
 */
export function revalidateOrderKatalog(): void {
  try {
    revalidateTag(ORDER_KATALOG_CACHE_TAG, { expire: 0 });
  } catch {
    // Ignore outside Next.js request context (e.g., CLI scripts / unit tests)
  }
}

/**
 * Validasi stok produk sebelum order dibuat.
 * Dipakai oleh order.service.ts sebelum INSERT.
 * Return false jika ada produk yang stoknya tidak mencukupi.
 */
export async function validateStockForOrder(
  items: Array<{ productId: string; quantity: number }>,
): Promise<{
  valid: boolean;
  failedItems: Array<{ productId: string; name: string; requested: number; available: number }>;
}> {
  const productIds = items.map((i) => i.productId);

  if (productIds.length === 0) {
    return { valid: true, failedItems: [] };
  }

  const rows = await db
    .select({
      id: products.id,
      name: products.name,
      stockQty: products.stockQty,
      isActive: products.isActive,
    })
    .from(products)
    .where(and(inArray(products.id, productIds), isNull(products.deletedAt)));

  const productMap = new Map(rows.map((r) => [r.id, r]));

  const failedItems: Array<{
    productId: string;
    name: string;
    requested: number;
    available: number;
  }> = [];

  for (const item of items) {
    const product = productMap.get(item.productId);
    if (!product || !product.isActive) {
      failedItems.push({
        productId: item.productId,
        name: product?.name ?? 'Produk tidak ditemukan',
        requested: item.quantity,
        available: 0,
      });
      continue;
    }
    if (product.stockQty < item.quantity) {
      failedItems.push({
        productId: item.productId,
        name: product.name,
        requested: item.quantity,
        available: product.stockQty,
      });
    }
  }

  return { valid: failedItems.length === 0, failedItems };
}
