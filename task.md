# Session Memory: Smartkasir Perwira (Wiramart UNPERBA)
_Last Updated: 2027-01-01 18:25 WIB_

## Stack DNA
- **Runtime:** Next.js 16.4.6 (App Router, Node 20+, React 19.3.1), `src/proxy.ts` menggantikan `middleware.ts`
- **Database:** Supabase PostgreSQL (`pzppldiswknbihondojq` produksi, `ivnikcqmnhtlnfhxtekn` staging) — 36 tabel di schema `public` via Drizzle ORM `src/lib/db/schema.ts` + 100% RLS deny `anon`/`authenticated`
- **Auth:** Custom JWT Session (`jose` + `bcryptjs`) — Quad-Session Cookie (`sk_admin`, `sk_kasir`, `sk_gudang`, `sk_buyer`)
- **Deploy:** Vercel + Vercel Cron (`scan-fefo`, `expire-orders`, `auto-close-shift`)
- **Konstitusi & Aturan:** `../Wiramart-Vault/00 - Peta Utama Wiramart.md` & `Peraturan 08`

## Active Goal
Penataan aturan rilis v4.5 sampai v4.7 dengan disiplin **Docs & Rules First** dan **Gerbang Uji 4 Lapis Tanpa Auto-Push** (Engineering + Staging TCL/Stress Test + Browser Multi-Device + Adversarial QA + Izin Push Eksplisit).

## Completed Milestones (v1.0 sampai v4.5)
- [x] **POS Kasir, Delivery PWA `/order`, Gudang FEFO & Laporan 50:50 (v1.0 sampai v4.2):** Operasional produksi aktif di Wiramart UNPERBA, 36 tabel `public` + 100% RLS, `production-invariants.test.ts` 23/23 PASS.
- [x] **Operasional Desember 2026 (`47aca78`, `6d37454`, `95ec276`, `b522488`):** Izin mandiri PIN + buat PIN perdana CS Pelayan, ubah metode bayar Tunai/QRIS terkontrol, Biaya ATK tutup shift, FEFO pemusnahan/retur parsial 1-langkah (`migration_v4_4_fefo_partial_qty.sql`), dan penutupan pembukuan Des 2026 (824 tx, 1.925 unit, Omzet Rp 6.989.500, `0` selisih).
- [x] **Tahap 1 Awal (`3881718`, 1 Jan 2027):** Migrasi aditif `employees.is_test_account` (`migration_v4_5_test_account_flag.sql`) di DB produksi, rekonstruksi historis `StockMutationReportService` (`eqBroken = 0` Des & Nov), dan perbaikan 9 jalur Excel (`0` error formula, `0` apostrof `'-`).
- [x] **Tahap 0 — Penataan Aturan Resmi (`Peraturan 08`, 1 Jan 2027):** Penulisan `Peraturan 08` di `Wiramart-Vault`, sinkronisasi `00 - Peta Utama Wiramart.md`, `Konsep Inti Bisnis Wiramart.md`, `Catatan Inkonsistensi.md`, `Panduan Stress Test 4 Role.md`, `Role - Admin Shift.md`, `app/AGENTS.md`, dan `app/task.md`.

## Next Phases (Queued — Dilarang Auto-Push Sebelum 4 Lapis Uji Lulus & Izin User)
- [x] **Tahap 1 Patch & 4-Layer Full Verification (v4.5 — LULUS 4/4 LAPIS, MENUNGGU IZIN PUSH USER):**
  1. Klon DB Staging lokal terisolasi di PostgreSQL 16 (`127.0.0.1:5433/wiramart_staging`, 36 tabel, 24.255 baris, 138 constraint, 90 index, 77 RLS policy, `mismatches = 0`, `.env.staging.local` gitignored) sambil menjaga `sim-bakso-pak-tarno` tetap hidup untuk dipakai besok.
  2. Tutup total **24/24 rute mutasi operasional `employee`** (`8` `/api/gudang/*`, `14` `/api/kasir/*`, `1` `/api/cs/pengiriman/[id]`, `1` `/api/nota-belanja`) via `guardProductionTestEmployee` + filter `is_test_account = false` pada `cron/auto-close-shift` PASS 2, tanpa memblokir `MANAGER`/`ADMIN_SHIFT` (A2 utuh).
  3. Perbaikan crash `HTTP 500` server Next.js 16 pada `GET /api/admin/export` (hapus `'use client'` dari `src/lib/utils/exportSelectedExcel.ts`), verifikasi live HTTP `200` pada `sales_report`, `payroll_slips`, `backup_full`, dan `harian`.
  4. Anti false-positive nama mahasiswa (`TEST_ACCOUNT_NAME_KEYWORDS = ['testing', 'akun uji', 'dummy']`) + Invariant #24 di `production-invariants.test.ts` + sinkron 36 tabel di `transaksi-tcl-and-invariants.test.ts`.
  5. **Verifikasi 4/4 Lapis LULUS:** Lapis 1 (`test-account-guard` 8/8, `production-invariants` 24/24, `tsc` 0, `eslint` 0, `next build` 116/116), Lapis 2 (`transaksi-tcl-and-invariants` 12/12 + `stress_test_tahap1` 64/64 guard + 600 profil + 20 mutasi paralel + 3 Excel paralel), Lapis 3 (HTTP E2E 4 jalur `.xlsx` 200 + Chrome nyata 5 rute x 3 viewport `375px`/`768px`/`1280px`: `0` console error, `0` failed network, `0` overflow), Lapis 4 (`reviewer-qa` verdict **`SHIP`**). **Belum commit/push — menunggu izin eksplisit user.** (Catatan: saat `stagingwiramart` Supabase di-restore nanti, terapkan `migration_v4_5_test_account_flag.sql`.)
- [ ] **Tahap 2 (v4.6 — Quick Search 3 Portal & Responsive):**
  1. Komponen reusable `PortalQuickSearch` pada **3 portal**: `MANAGER` (`/manager/*`), `ADMIN_SHIFT` (`/admin/*`), dan `GUDANG` (`/gudang`) dengan RBAC ketat (anti-bocor HPP/keuangan), bahasa santai/typo Indonesia, panduan ringkas 1 sampai 3 langkah + deep-link.
  2. Perbaikan `next/font` variables, 8 modal mobile overflow (`max-height: 90dvh`), clipping tablet `ProdukPageClient`, z-index POS vs banner seasonal, modal Gudang, dan target sentuh minimal `44px`.
  3. Jalankan 4 Lapis Uji (termasuk stress test 1.000 query slang/typo & beban paralel API) -> tahan push sampai user ACC.
- [ ] **Tahap 3 (v4.7 — De-Slop `/order` PWA, Login, Landing & EYD V):**
  1. Instant-Shell `/order` (hapus splash 2,7 detik & pop-up sambutan), fallback offline `public/sw.js`.
  2. De-slop animasi halaman login tanpa memindah posisi kontrol utama kasir/gudang (jaga muscle memory), de-slop Landing, EYD V, dan aksesibilitas `:focus-visible` + `tabular-nums`.
  3. Jalankan 4 Lapis Uji -> tahan push sampai user ACC.
