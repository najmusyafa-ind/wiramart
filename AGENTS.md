# AGENTS.md — Wiramart Smartkasir Perwira

> **Baca ini sebelum menyentuh satu baris pun.**
> Proyek ini sudah **berjalan di produksi** dengan data nyata (824+ transaksi/bulan, 36 tabel `public` + RLS, kasir mahasiswa aktif).
> Kesalahan kecil = data uang rusak = kepercayaan UKM hilang.
>
> **Wajib Baca Konstitusi Obsidian Vault:** Sebelum mengubah logika bisnis, RBAC, UI, atau rilis, baca `../Wiramart-Vault/00 - Peta Utama Wiramart.md`, `../Wiramart-Vault/00 - Konsep dan Peraturan/Peraturan 08 - Isolasi Akun Uji, Pencarian Cepat 3 Portal, dan Gate Rilis.md`, dan `../Wiramart-Vault/05 - Operasional & QA/Panduan Stress Test 4 Role.md`.

## 0a. Gerbang Rilis 4 Lapis & Larangan Keras Auto-Push (Wajib Dipatuhi)

**DILARANG KERAS menjalankan `git push` otomatis** setelah selesai mengedit kode. Setiap perubahan hanya boleh di-push setelah seluruh 4 lapis berikut lulus dengan bukti nyata DAN user memberi izin push secara eksplisit:

1. **Lapis 1 (Engineering & Invariants):** `npm run test` (`production-invariants.test.ts`), unit test modul fitur (`npx tsx --test src/__tests__/*.test.ts`), `npx tsc --noEmit`, `npx eslint --max-warnings=0` pada file tersentuh, dan `npm run build`.
2. **Lapis 2 (Staging TCL & Stress Test):** `npm run test:staging` (`transaksi-tcl-and-invariants.test.ts` di DB Staging aktif `ivnikcqmnhtlnfhxtekn`) serta skrip stress test paralel/beban & malformed input tanpa error `500` dan tanpa kebocoran RBAC/HPP.
3. **Lapis 3 (Browser Multi-Device UI Audit):** Uji nyata di server lokal (`npm run start`) pada 3 ukuran layar (`375x812` HP, `768x1024` Tablet, `1280x800` Desktop) untuk memastikan `0` console error, `0` horizontal overflow, `0` modal terpotong, dan tombol interaktif minimal `44x44px`.
4. **Lapis 4 (Adversarial QA & Sync Docs):** Audit diff `reviewer-qa` (`SHIP`), sinkronisasi `../Wiramart-Vault/`, `AGENTS.md`, dan `task.md`, lalu **berhenti dan minta izin push ke user**.

---

## 0. Auto-Active Skills & Persona DNA (Wajib Aktif di Setiap Sesi Chat)

Setiap agent yang bekerja pada proyek ini **WAJIB secara otomatis menerapkan 4 skill berikut sejak giliran pertama** tanpa menunggu user mengetik slash command manual:

1. **`ultimate-uiux-dev`** (`C:\Users\ASUS\.gemini\config\skills\ultimate-uiux-dev\SKILL.md`):
   - Desain sistem Vanilla CSS berbasis token HSL (`globals.css`), WCAG 2.1 AA (`minHeight: 44px` touch target), kurva transisi `cubic-bezier(0.16, 1, 0.3, 1)` (dilarang `transition: all`), Server Components by default, dan wajib blok `AUDIT` pasca-edit.
2. **`aider`** (`C:\Users\ASUS\.gemini\config\skills\aider\SKILL.md`):
   - Dual-persona *Architect -> Editor*: petakan *repo-map* & dependensi lintas file sebelum mengedit, lakukan *surgical diff* minimal, dan jalankan verifikasi otomatis (`npx tsc --noEmit`, `npx eslint`, test suite).
3. **`metagpt`** (`C:\Users\ASUS\.gemini\config\skills\metagpt\SKILL.md`):
   - Orkestrasi SOP lintas peran (*Product Manager -> System Architect -> Project Manager -> Engineer -> QA*): pastikan PRD/Obsidian Vault, skema DB (`schema.ts`), dan kontrak API selaras sebelum implementasi.
4. **`ponytail`** (`C:\Users\ASUS\.gemini\config\skills\ponytail\SKILL.md`):
   - *Lazy Senior Dev / YAGNI*: solusi paling sederhana yang menuntaskan akar masalah tanpa *over-engineering*, tanpa dependensi baru yang tidak perlu, dan wajib menyertakan 2 baris penutup (`Skipped / Not Checked` & `Risk / Trade-off`).

---

## 1. Stack & Versi — Jangan Asumsikan

| Komponen | Versi / Detail |
|---|---|
| Framework | **Next.js 16.4.6** App Router — `proxy.ts` menggantikan `middleware.ts` |
| Runtime | Node.js 20+ (`export const runtime = 'nodejs'` di semua route) |
| React | 19.3.1 |
| Database | Supabase PostgreSQL via **Drizzle ORM** (`src/lib/db/schema.ts`) |
| Auth | JWT custom: `jose` + `bcryptjs`, **bukan** NextAuth / Supabase Auth |
| Deploy | Vercel + Vercel Cron |
| Styling | **Vanilla CSS** — tidak ada Tailwind, tidak ada CSS-in-JS |
| Icons | Lucide React |
| Notifikasi | WhatsApp via Fonnte (fire-and-forget, tidak pernah blocking) |

> ⚠️ Next.js 16 punya breaking changes dari Next.js 14/15. Jika ragu, baca `node_modules/next/dist/docs/` atau tanya.

---

## 2. Arsitektur Berlapis — Wajib Diikuti

```
Route Handler (≤ 30 baris)
  → Zod DTO validation
  → Service Layer  (src/lib/services/* atau src/features/*)
    → Repository / Drizzle query  (terindeks, berpaginasi)
      → db.transaction() untuk mutasi multi-tabel
```

**Larangan mutlak:**
- ❌ Logika bisnis di Route Handler
- ❌ Query Drizzle langsung di komponen React
- ❌ `db.push` / `drizzle-kit push` — gunakan file migrasi SQL di `src/lib/db/`
- ❌ `any` / `unknown` tanpa Zod runtime validator
- ❌ `@ts-ignore` tanpa komentar jelas kenapa

---

## 3. Database — Aturan Tidak Bisa Dilanggar

### 3a. Skema Hanya Additive
Setiap versi PRD (v1 → v2 → v3 → v4) **hanya menambah** tabel/kolom baru.
**Dilarang keras:** `DROP TABLE`, `ALTER TABLE ... DROP COLUMN`, `RENAME`.

### 3b. Migrasi
- Semua migrasi ada di `src/lib/db/` sebagai file SQL bernama `migration_vX_Y.sql`.
- Semua migrasi harus **idempoten** (`IF NOT EXISTS`, `ON CONFLICT DO NOTHING`).
- Jalankan via: `npm run db:migrate` (Drizzle Kit migrate).

### 3c. Soft Delete
Semua data bisnis bernilai pakai `deleted_at TIMESTAMPTZ` — **jangan hard delete**.
Tabel yang berlaku: `products`, `buyers`, `stock_receive_drafts`, `online_orders`, `admins`, `employees`.

### 3d. Transaksi ACID
Semua operasi multi-tabel WAJIB dalam `db.transaction()`. Tidak ada "partial commit".
```typescript
await db.transaction(async (tx) => {
  // semua mutasi di sini
});
```

### 3e. Partial Unique Index
Barcode produk unik hanya di antara produk yang belum dihapus:
```sql
WHERE barcode IS NOT NULL AND deleted_at IS NULL
```
Jangan buat full unique index pada kolom nullable yang soft-deleted.

### 3f. Sumber Kebenaran Skema
`src/lib/db/schema.ts` = satu-satunya sumber. Jika ada konflik dengan dokumen PRD lama → percayai schema.ts.

---

## 4. Keamanan — Zero Trust

### 4a. Empat Cookie Sesi / Quad-Session (bisa berjalan bersamaan)
| Cookie | Untuk | Masa berlaku |
|---|---|---|
| `sk_admin` (+ `sk_admin_r`) | Admin Shift & Manager | 8 jam |
| `sk_kasir` (+ `sk_kasir_r`) | Kasir & CS (operasional `/kasir/*`) | 8 jam |
| `sk_gudang` (+ `sk_gudang_r`) | Petugas Gudang (`/gudang/*`) | 8 jam |
| `sk_buyer` | Pembeli PWA (`/order/*`) | 7 hari |

Gunakan `verifyJwt(req)` dari `src/lib/utils/auth.ts`. **Jangan** buat verifikasi JWT sendiri.

### 4b. Pemisahan Role
```
adminRole: 'MANAGER' | 'ADMIN_SHIFT'   → tabel admins
jabatan:   'kasir' | 'gudang' | 'cs'  → tabel employees (kolom jabatan)
```

Guard khusus Manager: `session.role === 'admin' && session.adminRole === 'MANAGER'`
Guard Gudang: `requireGudang(session)` dari auth utils.

### 4c. IDOR Protection
Semua query harus menyertakan `employeeId` / `adminId` dari JWT session, **bukan** dari body/param:
```typescript
// ✅ Benar
where: and(eq(table.id, params.id), eq(table.employeeId, session.sub))

// ❌ Salah
where: eq(table.id, body.targetId)
```

### 4d. Harga Selalu Dihitung Server
`costPrice` produk **tidak pernah** dikirim ke API employee/buyer.
Ongkir dihitung dari `calculateDeliveryFee()` di `order.types.ts` — tidak percaya nilai dari client.

### 4e. Rate Limiter
Gunakan instance dari `src/lib/utils/rate-limit.ts`. Jangan buat `Map` baru sendiri.
| Limiter | Limit |
|---|---|
| `adminAuthLimiter` | 10x / 1 jam / per NIDN |
| `kasirAuthLimiter` | 25x / 30 menit / per NIM |
| `swapRequestLimiter` | 3x / 7 hari / per NIM |
| `buyerOrderLimiter` | 5x / 24 jam / per buyer_id |

### 4f. RLS
Semua 36 tabel di schema `public` memiliki Row Level Security aktif (`rls_hardening_v1_2.sql`) dengan policy deny `anon` & `authenticated`.
Jika menambah tabel baru, tambahkan ke `rls_setup.sql` dan aktifkan RLS-nya.

### 4g. Isolasi Akun Uji & Pengembang (`src/lib/utils/testAccountGuard.ts`)
- Penandaan akun uji dikunci melalui `employees.is_test_account` (`migration_v4_5_test_account_flag.sql`) + daftar NIM kanonik di `testAccountGuard.ts`.
- Mutasi operasional akun uji di server produksi live (`VERCEL_ENV === 'production'`) wajib ditolak `HTTP 403 PRODUCTION_TEST_ACCOUNT_BLOCKED` pada seluruh rute `/api/kasir/*` dan `/api/gudang/*`.
- Akun uji wajib disaring dari seluruh laporan, payroll 50:50, presensi, mutasi stok, cron auto-alpha, dan seluruh sheet Excel (termasuk Backup).
- Pengujian fitur dan demo dosen wajib dijalankan di **Staging** (`ivnikcqmnhtlnfhxtekn`, akun QA `99000001` sampai `99000004`) atau localhost.

---

## 5. Konvensi Kode

### 5a. Response API
```typescript
// Selalu gunakan helper dari auth utils:
return apiOk(data);           // { success: true, data }
return apiError(message, 422); // { success: false, error }
```

### 5b. Validasi Input
Selalu Zod **sebelum** menyentuh database. Contoh:
```typescript
const parsed = MySchema.safeParse(body);
if (!parsed.success) return apiError(parsed.error.format(), 422);
```

### 5c. Route Handler Header
Setiap file route handler wajib ada:
```typescript
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;
```

### 5d. Idempotensi Transaksi Kasir
Transaksi POS mendukung `Idempotency-Key` header. Saat menambah endpoint mutasi krusial, pertimbangkan idempotency.

### 5e. Komponen React
- **Server Components by default.** `'use client'` hanya di daun interaktif terkecil.
- Styling: class CSS dari `globals.css` atau modul CSS. Tidak ada inline style kecuali dynamic value.
- Desain token: HSL — `hsl(145, 63%, 32%)` hijau primer, `hsl(47, 96%, 53%)` amber aksen.

---

## 6. Domain Bisnis — Aturan Operasional

### 6a. Hierarki Role (siapa bisa apa)
```
Manager        → penuh: laporan keuangan, HPP, bagi hasil 50:50, export Excel, tutup buku, MOD, pengaturan, karyawan, QRIS, restock barcode, gudang approval & FEFO
Admin Shift    → operasional harian & backup gudang: dashboard, pesanan online, produk, /gudang, /admin/gudang-approval (penerimaan & FEFO), nota belanja, setoran supplier, jadwal, absensi, swap request, karyawan (read-only), VOID cepat <= 10 mnt (maks 3x/hari); DILARANG akses keuangan/HPP/export/pengaturan/QRIS
Kasir          → transaksi POS, buka/tutup shift (Blind Count), kas gerak, Biaya ATK, titipan, makanan sisa, izin mandiri PIN
Gudang         → kelola stok & batch multi-ED di /gudang, tambah/edit/hapus produk, restock langsung (+ bonus supplier), draft penerimaan, lapor & eksekusi FEFO (tanpa HPP/keuangan)
CS / Runner    → antar pesanan online, verifikasi PIN 6-digit, izin mandiri PIN
Buyer          → pesan online di /order, tracking, batal (saat WAITING_*)
```

### 6g. Pencarian Cepat 3 Portal (`PortalQuickSearch`)
- Wajib hadir konsisten di header **Manager** (`/manager/*`), **Admin Shift** (`/admin/*`), dan **Gudang** (`/gudang`) lewat 1 komponen reusable dengan 3 profil peran ketat (`MANAGER`, `ADMIN_SHIFT`, `GUDANG`).
- Memahami bahasa santai/typo Indonesia, memberi panduan ringkas 1 sampai 3 langkah + tombol meluncur ke halaman tujuan, tanpa pop-up otomatis saat login, dan **HARAM** membocorkan menu Manager atau nilai HPP/keuangan ke Admin Shift maupun Gudang.

### 6b. FEFO — Enum dari schema.ts (bukan PRD lama)
```
Tabel : product_condition_reports  (BUKAN fefo_alerts)
Level : H1_KRITIS, H3_URGENT, H5_WARNING, H7_WATCH
Aksi  : DISCOUNT, DISPLAY_FRONT, DESTROY, RETURN_SUPPLIER, HOLD
Status: ALERT_ONLY → SUBMITTED → MANAGER_REVIEW → APPROVED/REJECTED → EXECUTED → CLOSED
```

### 6c. Ongkir Delivery (dari order.types.ts)
```
Lantai 1 / Pickup : Rp 0
Lantai 2          : Rp 1.000
Lantai 3, 4, 99   : Rp 2.000  (99 = Auditorium)
```
Hanya lantai 1,2,3,4,99 yang valid. Input lain → error.

### 6d. Formula Keuangan (dari lib/finance/report.ts)
```
Omzet         = Σ gross_amount transaksi COMPLETED
HPP Terjual   = Σ subtotal_cost item ber-HPP (cost_price_snapshot > 0)
Laba Kotor    = Σ subtotal_sell ber-HPP − HPP Terjual
Pool Mahasiswa = 50% × max(0, Laba Kotor − Biaya Operasional)
Laba Bersih   = Laba Kotor − Pool Mahasiswa − Biaya Operasional
```
Item tanpa HPP (cost_price = 0) → masuk `omzetTanpaHpp`, tidak dihitung laba.

### 6e. Shift Kasir
- Satu shift ACTIVE per karyawan ditegakkan di **application layer** (bukan DB unique index — lihat D8 di Catatan Inkonsistensi vault).
- `modalAwal` wajib diisi saat buka shift; `actualCash` blind count saat tutup.
- Manager wajib MOD check-in hari itu untuk approve penerimaan barang.

### 6f. Tukar Shift
Swap mengubah `shift_schedules` (template berulang per hari-dalam-seminggu), **bukan** tanggal spesifik.
"Tukar Senin ini" = permanen setiap Senin. SOP wajib menjelaskan ini ke kasir.

---

## 7. Cron Jobs
| Endpoint | Fungsi | Jadwal |
|---|---|---|
| `/api/cron/scan-fefo` | Scan batch mendekati expired → `product_condition_reports` | 06:00 WIB |
| `/api/cron/expire-orders` | Kedaluwarsakan pesanan > 2 jam | Setiap 15 menit |
| `/api/cron/auto-close-shift` | Tutup paksa shift lewat 15 menit jadwal | Per jadwal |

---

## 8. Perintah Penting
```bash
npm run dev          # development server
npm run build        # production build
npm run lint         # ESLint check
npm run db:generate  # generate migrasi dari schema.ts
npm run db:migrate   # jalankan migrasi ke DB
npm run db:studio    # Drizzle Studio (browser DB viewer)
npm run db:backup    # backup DB via CLI
npm run test         # production-invariants.test.ts (read-only DB produksi)
npm run test:staging # transaksi-tcl-and-invariants.test.ts (TCL + race condition di DB Staging)
npm run demo:cek     # pembuktian konsistensi transaksi terakhir di DB
npx tsx --test src/__tests__/test-account-guard.test.ts # unit test guard akun uji
```

> ⛔ `npm run db:push` — **DINONAKTIFKAN**. Akan menimpa skema produksi. Gunakan `db:migrate`.
> ⛔ **Auto-Push Dilarang** — Wajib lulus 4 Lapis Uji (Pasal 8.4 Peraturan 08) dan izin eksplisit user sebelum `git push`.

---

## 9. File Penting yang Harus Dibaca Dulu

Sebelum mengubah area kode tertentu, baca file ini:

| Area | File |
|---|---|
| Konstitusi & Peraturan Bisnis (Obsidian Vault) | `../Wiramart-Vault/00 - Peta Utama Wiramart.md` |
| Aturan Akun Uji, Quick Search 3 Portal & Gate Rilis | `../Wiramart-Vault/00 - Konsep dan Peraturan/Peraturan 08 - Isolasi Akun Uji, Pencarian Cepat 3 Portal, dan Gate Rilis.md` |
| Panduan Stress Test & Gerbang Uji Pra-Push | `../Wiramart-Vault/05 - Operasional & QA/Panduan Stress Test 4 Role.md` |
| Skema DB / tabel / enum | `src/lib/db/schema.ts` |
| Auth, cookie Quad-Session & guard akun uji | `src/lib/utils/auth.ts`, `src/lib/utils/testAccountGuard.ts` |
| Kalkulasi keuangan & mutasi stok | `src/lib/finance/report.ts`, `src/lib/services/stockMutationReportService.ts` |
| Rate limiter | `src/lib/utils/rate-limit.ts` |
| Delivery & ongkir | `src/features/order/order.types.ts` |
| Routing & auth guard | `src/proxy.ts` |
| Transaksi POS (referensi pola) | `src/app/api/kasir/transaksi/route.ts` |
| PRD lengkap | `docs/PRD_Wiramart_v2.0.md`, `docs/PRD_Wiramart_v3.0_Gudang.md`, `docs/PRD_Wiramart_v4.0_Kasir_OAuth.md` |

---

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
