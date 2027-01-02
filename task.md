# Session Memory: Smartkasir Perwira (Wiramart UNPERBA)
_Last Updated: 2027-01-02 12:36 WIB_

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
- [x] **Tahap 1 Patch & 4-Layer Full Verification (v4.5 — LIVE DI PRODUKSI `956405b`):**
  1. Klon DB Staging lokal terisolasi di PostgreSQL 16 (`127.0.0.1:5433/wiramart_staging`, 36 tabel, 24.255 baris, 138 constraint, 90 index, 77 RLS policy, `mismatches = 0`, `.env.staging.local` gitignored) sambil menjaga `sim-bakso-pak-tarno` tetap hidup.
  2. Tutup total **24/24 rute mutasi operasional `employee`** (`8` `/api/gudang/*`, `14` `/api/kasir/*`, `1` `/api/cs/pengiriman/[id]`, `1` `/api/nota-belanja`) via `guardProductionTestEmployee` + filter `is_test_account = false` pada `cron/auto-close-shift` PASS 2, tanpa memblokir `MANAGER`/`ADMIN_SHIFT` (A2 utuh).
  3. Perbaikan crash `HTTP 500` server Next.js 16 pada `GET /api/admin/export` (hapus `'use client'` dari `src/lib/utils/exportSelectedExcel.ts`), verifikasi live HTTP `200` pada `sales_report`, `payroll_slips`, `backup_full`, dan `harian`.
  4. Anti false-positive nama mahasiswa (`TEST_ACCOUNT_NAME_KEYWORDS = ['testing', 'akun uji', 'dummy']`) + Invariant #24 di `production-invariants.test.ts` + sinkron 36 tabel di `transaksi-tcl-and-invariants.test.ts`.
  5. **Verifikasi 4/4 Lapis LULUS & telah di-push pada commit `956405b`.** (Catatan: saat `stagingwiramart` Supabase di-restore nanti, terapkan `migration_v4_5_test_account_flag.sql`.)
- [x] **Tahap 2 (v4.6 / v4.6.1 Brain v2 — Quick Search 3 Portal & Responsive — LULUS 4/4 LAPIS & LIVE DI PRODUKSI):**
  1. Komponen reusable `PortalQuickSearch` pada **3 portal**: `MANAGER` (`/manager/*`), `ADMIN_SHIFT` (`/admin/*`), dan `GUDANG` (`/gudang` dengan label eksplisit `Panduan & Cari`) didukung `portalKnowledgeBase.ts` v2 (mencakup 10 alur nyata Wiramart: Ubah Metode Bayar Tunai/QRIS, Biaya ATK tombol `Tambah Biaya ATK`, FEFO 1-langkah & parsial 1 unit, Tutup Awal Izin Kuliah, Produk Non-Makanan tanpa ED, Buat PIN Perdana CS inline `Buat PIN & Kirim Izin`, Reset Sesi/Lockout 5x, Bayar Supplier + Tip + Serah Terima WA, Override Selisih, dan Isolasi Akun Uji/Demo Staging), `portalSearchEngine.ts` v2 (anti jebakan typo 4 huruf `ubah` vs `upah`, RBAC negative-intent guard hard/soft dengan kartu `restrictedNotice`, stop-words percakapan WA/kampus), dan `portalQuickSearchService.ts` (pencarian live DB multi-token `AND ILIKE`, role allowlist ketat, sanitasi NUL-byte, proteksi `401`/`403`/`413`/`422`).
  2. Perbaikan `next/font` self-hosted (`--font-inter`, `--font-jetbrains-mono`), 8 modal mobile overflow (`max-height: 90dvh`), clipping tablet `ProdukPageClient` (`min-height: 44px`, flip threshold `< 214px`), z-index POS vs banner seasonal (`44x44px` tombol tutup), modal Gudang, target sentuh minimal `44px` (termasuk link footer `/login` & `/gudang/login`), dan pembersihan placeholder PIN terpotong + hapus NIM hardcoded `02405013` di `/login`.
  3. **Verifikasi 4/4 Lapis LULUS:** Lapis 1 (`production-invariants` 24/24, `test-account-guard` + `portal-search-engine` 20/20 termasuk 25+ kalimat nyata + RBAC negative-intent + stress test 1.000 query `p50=0,62ms`, `p95=2,14ms`, `tsc` 0, `eslint --max-warnings=0` 0, `next build` 116/116), Lapis 2 (`transaksi-tcl-and-invariants` + `portal-quick-search-api-stress` 18/18 termasuk 50 request konkuren API `0` error 500 + pencarian DB multi-token `15,1ms` di PG 16 staging lokal), Lapis 3 (HTTP E2E live 9/9 SSR deep-link `200`, RBAC `401/401/403`, adversarial `nulByte=200`/`unauthPost=401`/`413`/`422`, Excel `200` + Chrome nyata 5 rute x 3 viewport `375px`/`768px`/`1280px`: `0` console error, `0` failed network, `0` overflow, `next/font` aktif, seluruh placeholder & tombol `>= 44px` untuk cakupan Tahap 2 PASS), Lapis 4 (`reviewer-qa` v4.6.1 Round 2 verdict **`SHIP`**, `41/41` probe adversarial RBAC & intent lulus). **Telah disetujui user dan di-push ke `origin/main`.**
- [ ] **Tahap 3 (v4.7 — De-Slop `/order` PWA, Login, Landing & EYD V):**
  1. Instant-Shell `/order` (hapus splash 2,7 detik & pop-up sambutan), fallback offline `public/sw.js`.
  2. De-slop animasi halaman login tanpa memindah posisi kontrol utama kasir/gudang (jaga muscle memory), de-slop Landing, EYD V, dan aksesibilitas `:focus-visible` + `tabular-nums`.
  3. Jalankan 4 Lapis Uji -> tahan push sampai user ACC.
