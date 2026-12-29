-- Additive migration v4.4: Partial-qty disposal/return on product_condition_reports
-- Supports multiple partial EXECUTED records per batch while enforcing 1 open report per batch.
ALTER TABLE public.product_condition_reports
  ADD COLUMN IF NOT EXISTS executed_qty INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_condition_report_executed_qty_pos'
      AND conrelid = 'public.product_condition_reports'::regclass
  ) THEN
    ALTER TABLE public.product_condition_reports
      ADD CONSTRAINT chk_condition_report_executed_qty_pos
      CHECK (executed_qty IS NULL OR executed_qty > 0);
  END IF;
END $$;

ALTER TABLE public.product_condition_reports
  DROP CONSTRAINT IF EXISTS uq_condition_report_batch;

DROP INDEX IF EXISTS public.uq_condition_report_batch;

CREATE UNIQUE INDEX IF NOT EXISTS uq_condition_report_batch_open
  ON public.product_condition_reports (batch_id)
  WHERE status NOT IN ('EXECUTED', 'CLOSED');
