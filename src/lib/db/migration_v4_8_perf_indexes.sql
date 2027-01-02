-- =============================================================
-- Smartkasir Perwira (Wiramart UNPERBA) — Migration v4.8
-- Cakupan (Additive & Idempotent, 100% Non-Destructive):
--   11 indeks performa (CREATE INDEX CONCURRENTLY IF NOT EXISTS)
--   dipisah dengan "-- @@" agar tiap pernyataan berjalan dalam
--   mode autocommit di luar blok transaksi.
-- =============================================================

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_active_category_name
  ON public.products (category_id, name)
  WHERE is_active = true AND deleted_at IS NULL;

-- @@

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_products_perishable_sweep
  ON public.products (updated_at)
  WHERE is_perishable = true AND is_active = true AND deleted_at IS NULL AND stock_qty > 0;

-- @@

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_shifts_employee_clock_in
  ON public.shifts (employee_id, clock_in DESC);

-- @@

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_shifts_active_open
  ON public.shifts (clock_in DESC)
  WHERE status = 'ACTIVE' AND clock_out IS NULL;

-- @@

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_trx_real_created_status
  ON public.transactions (created_at, status)
  WHERE is_test = false;

-- @@

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_trx_shift_completed_real
  ON public.transactions (shift_id, payment_method)
  WHERE status = 'COMPLETED' AND is_test = false;

-- @@

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_shift_cash_movements_atk_created
  ON public.shift_cash_movements (created_at, shift_id)
  WHERE movement_type = 'CASH_OUT' AND category = 'BIAYA_ATK';

-- @@

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_discount_policies_active_valid
  ON public.discount_policies (valid_until, product_id)
  WHERE is_active = true;

-- @@

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_discount_policies_report
  ON public.discount_policies (condition_report_id);

-- @@

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_stock_batches_active_expiry
  ON public.stock_batches (expiry_date, id)
  WHERE current_qty > 0 AND expiry_date IS NOT NULL;

-- @@

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_stock_receive_drafts_submitted_due
  ON public.stock_receive_drafts (submitted_at)
  WHERE status = 'SUBMITTED' AND deleted_at IS NULL;
