-- =============================================================
-- Smartkasir Perwira (Wiramart UNPERBA) — Migration v4.5
-- Cakupan (Additive & Idempotent, 100% Non-Destructive):
--   1. Tambah kolom `is_test_account` pada `public.employees` sebagai
--      SSOT flag database untuk akun uji/pengembang.
--   2. Backfill flag `is_test_account = true` untuk NIM/nama akun
--      testing & developer yang telah teridentifikasi.
-- =============================================================

BEGIN;

ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS is_test_account BOOLEAN NOT NULL DEFAULT false;

UPDATE public.employees
SET is_test_account = true
WHERE nim IN ('02405013', '02405021', '02405015', '02405016', '02405050', '00000000')
   OR LOWER(full_name) LIKE '%testing%'
   OR LOWER(full_name) LIKE '%dede%'
   OR LOWER(full_name) LIKE '%najmu%'
   OR LOWER(full_name) LIKE '%hafidz%';

COMMIT;
