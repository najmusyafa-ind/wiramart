-- =============================================================
-- Smartkasir Perwira (Wiramart UNPERBA) — Migration v4.5
-- Cakupan (Additive, 100% Non-Destructive):
--   1. Tabel baru public.transaction_item_batches untuk pelacakan
--      deduksi batch per item transaksi (prioritas stok supplier luar,
--      rekap setoran supplier akurat, dan pemulihan batch presisi saat VOID).
--   2. Index terukur (transaction_id, transaction_item_id, supplier_id + created_at, batch_id).
--   3. RLS Deny-All untuk role anon & authenticated (konsisten dengan 35 tabel lain).
-- =============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.transaction_item_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_item_id uuid NOT NULL REFERENCES public.transaction_items(id) ON DELETE CASCADE,
  transaction_id uuid NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id),
  batch_id uuid REFERENCES public.stock_batches(id) ON DELETE SET NULL,
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE SET NULL,
  qty_deducted integer NOT NULL CHECK (qty_deducted > 0),
  unit_cost_price decimal(15, 2) NOT NULL DEFAULT 0 CHECK (unit_cost_price >= 0),
  unit_sell_price decimal(15, 2) NOT NULL DEFAULT 0 CHECK (unit_sell_price >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tx_item_batches_tx
  ON public.transaction_item_batches (transaction_id);

CREATE INDEX IF NOT EXISTS idx_tx_item_batches_item
  ON public.transaction_item_batches (transaction_item_id);

CREATE INDEX IF NOT EXISTS idx_tx_item_batches_supplier_date
  ON public.transaction_item_batches (supplier_id, created_at DESC)
  WHERE supplier_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tx_item_batches_batch
  ON public.transaction_item_batches (batch_id)
  WHERE batch_id IS NOT NULL;

-- RLS Deny-All (Konsisten dengan seluruh tabel publik aplikasi)
ALTER TABLE public.transaction_item_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sk_tx_item_batches_deny_anon" ON public.transaction_item_batches;
DROP POLICY IF EXISTS "sk_tx_item_batches_deny_authenticated" ON public.transaction_item_batches;

CREATE POLICY "sk_tx_item_batches_deny_anon"
  ON public.transaction_item_batches FOR ALL TO anon USING (false);

CREATE POLICY "sk_tx_item_batches_deny_authenticated"
  ON public.transaction_item_batches FOR ALL TO authenticated USING (false);

COMMIT;
