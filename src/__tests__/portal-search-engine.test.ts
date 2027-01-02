import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getKnowledgeCatalog,
  type PortalSearchScope,
} from '@/lib/search/portalKnowledgeBase';
import {
  damerauLevenshteinBounded,
  deterministicLocalBrainAdapter,
  extractQuerySlots,
  getQuickShortcuts,
  MAX_QUERY_LENGTH,
  normalizeSearchText,
  searchPortalLocal,
} from '@/lib/search/portalSearchEngine';

const ALL_SCOPES: readonly PortalSearchScope[] = ['MANAGER', 'ADMIN_SHIFT', 'GUDANG'];

describe('1. Portal Search Engine — Sinonim, Slang & Deep-Link', () => {
  const fixedRefDate = new Date('2027-03-15T05:00:00.000Z');

  it('memahami bahasa santai/slang untuk MANAGER', () => {
    const absenIt = searchPortalLocal('MANAGER', 'absen it', { referenceDate: fixedRefDate });
    assert.ok(absenIt.items.length > 0);
    assert.equal(absenIt.items[0].id, 'mgr-absensi-izin');

    const barangExp = searchPortalLocal('MANAGER', 'barang exp', { referenceDate: fixedRefDate });
    assert.ok(barangExp.items.length > 0);
    assert.equal(barangExp.items[0].id, 'mgr-fefo-approval');

    const exportGajiDes = searchPortalLocal('MANAGER', 'export gaji desember', {
      referenceDate: fixedRefDate,
    });
    assert.ok(exportGajiDes.items.length > 0);
    assert.equal(exportGajiDes.items[0].id, 'mgr-export-payroll');
    assert.equal(exportGajiDes.items[0].target.type, 'route');
    if (exportGajiDes.items[0].target.type === 'route') {
      assert.ok(exportGajiDes.items[0].target.href.includes('/manager/export?'));
      assert.ok(exportGajiDes.items[0].target.href.includes('type=payroll_slips'));
      assert.ok(exportGajiDes.items[0].target.href.includes('dateFrom=2027-12-01'));
      assert.ok(exportGajiDes.items[0].target.href.includes('dateTo=2027-12-31'));
    }

    const lupaPin = searchPortalLocal('MANAGER', 'lupa pin', { referenceDate: fixedRefDate });
    assert.ok(lupaPin.items.length > 0);
    assert.equal(lupaPin.items[0].id, 'mgr-karyawan-pin');

    const tukerShift = searchPortalLocal('MANAGER', 'tuker shift', { referenceDate: fixedRefDate });
    assert.ok(tukerShift.items.length > 0);
    assert.equal(tukerShift.items[0].id, 'mgr-swap-shift');

    const setorSup = searchPortalLocal('MANAGER', 'setoran supplier', { referenceDate: fixedRefDate });
    assert.ok(setorSup.items.length > 0);
    assert.equal(setorSup.items[0].id, 'mgr-setoran-supplier');

    const produkJedai = searchPortalLocal('MANAGER', 'produk jedai', { referenceDate: fixedRefDate });
    assert.ok(produkJedai.items.length > 0);
    assert.equal(produkJedai.liveQuery, 'jedai');
    assert.equal(produkJedai.items[0].id, 'mgr-produk-katalog');
    if (produkJedai.items[0].target.type === 'route') {
      assert.equal(produkJedai.items[0].target.href, '/manager/produk?q=jedai');
    }
  });

  it('memahami bahasa santai/slang untuk ADMIN_SHIFT tanpa bocor rute MANAGER', () => {
    const absen = searchPortalLocal('ADMIN_SHIFT', 'absen it', { referenceDate: fixedRefDate });
    assert.ok(absen.items.length > 0);
    assert.equal(absen.items[0].id, 'adm-absensi-izin');

    const exp = searchPortalLocal('ADMIN_SHIFT', 'barang exp', { referenceDate: fixedRefDate });
    assert.ok(exp.items.length > 0);
    assert.equal(exp.items[0].id, 'adm-fefo');

    const lupaPin = searchPortalLocal('ADMIN_SHIFT', 'lupa pin', { referenceDate: fixedRefDate });
    assert.ok(lupaPin.items.length > 0);
    assert.equal(lupaPin.items[0].id, 'adm-karyawan');

    const tuker = searchPortalLocal('ADMIN_SHIFT', 'tuker shift', { referenceDate: fixedRefDate });
    assert.ok(tuker.items.length > 0);
    assert.equal(tuker.items[0].id, 'adm-swap-shift');

    const setor = searchPortalLocal('ADMIN_SHIFT', 'setoran supplier', { referenceDate: fixedRefDate });
    assert.ok(setor.items.length > 0);
    assert.equal(setor.items[0].id, 'adm-setoran-supplier');

    const jedai = searchPortalLocal('ADMIN_SHIFT', 'produk jedai', { referenceDate: fixedRefDate });
    assert.ok(jedai.items.length > 0);
    assert.equal(jedai.items[0].id, 'adm-produk');
    if (jedai.items[0].target.type === 'route') {
      assert.equal(jedai.items[0].target.href, '/admin/produk?q=jedai');
    }

    const tutup = searchPortalLocal('ADMIN_SHIFT', 'tutup kasir tekor', { referenceDate: fixedRefDate });
    assert.ok(tutup.items.length > 0);
    assert.equal(tutup.items[0].id, 'adm-panduan-tutup-shift');

    const atk = searchPortalLocal('ADMIN_SHIFT', 'biaya atk', { referenceDate: fixedRefDate });
    assert.ok(atk.items.length > 0);
    assert.equal(atk.items[0].id, 'adm-biaya-atk-shift');

    const nota = searchPortalLocal('ADMIN_SHIFT', 'nota belanja', { referenceDate: fixedRefDate });
    assert.ok(nota.items.length > 0);
    assert.equal(nota.items[0].id, 'adm-nota-belanja');
  });

  it('memahami 25+ kalimat bahasa manusia nyata Wiramart (ubah QRIS, FEFO 1-langkah, ATK tutup shift, PIN CS, non-makanan, akun uji)', () => {
    const cases: Array<[PortalSearchScope, string, string, string?]> = [
      ['MANAGER', 'salah input qris masuk cash 4000', 'mgr-ubah-metode-bayar'],
      ['MANAGER', 'ubah tunai ke qris gimana', 'mgr-ubah-metode-bayar'],
      ['MANAGER', 'produk jedai kok ngga bisa dimasukkin tanpa exp', 'mgr-non-makanan', 'jedai'],
      ['MANAGER', 'cara input biaya atk pas tutup kasir', 'mgr-biaya-atk-shift'],
      ['MANAGER', 'cs pelayan mau izin sakit tapi belum punya pin', 'mgr-absensi-izin'],
      ['MANAGER', 'barang exp cuma 1 biji mau dibuang langsung', 'mgr-fefo-approval'],
      ['MANAGER', 'kasir akun terkunci salah pin 5x', 'mgr-reset-sesi'],
      ['MANAGER', 'tutup awal karena ada kelas kuliah', 'mgr-tutup-awal'],
      ['MANAGER', 'bayar supplier pak bayu pakai uang laci', 'mgr-kas-keluar-serah-terima', 'bayu'],
      ['MANAGER', 'kenapa akun najmu tidak muncul di laporan', 'mgr-akun-uji-staging'],
      ['MANAGER', 'format serah terima kas wa', 'mgr-kas-keluar-serah-terima'],
      ['MANAGER', 'kembalian belum diambil atau uang tip', 'mgr-kas-keluar-serah-terima'],
      ['MANAGER', 'stok susu ultra masih berapa ya', 'mgr-produk-katalog', 'susu ultra'],
      ['MANAGER', 'cek nama zaifah hadir ga hari ini', 'mgr-absensi-izin', 'zaifah'],
      ['ADMIN_SHIFT', 'salah input qris masuk tunai', 'adm-ubah-metode-bayar'],
      ['ADMIN_SHIFT', 'biaya beli kresek masukin dimana', 'adm-biaya-atk-shift'],
      ['ADMIN_SHIFT', 'kasir mau izin sakit tapi ga ada pin', 'adm-absensi-izin'],
      ['ADMIN_SHIFT', 'tutup awal karena ada kelas kuliah', 'adm-tutup-awal'],
      ['GUDANG', 'ada 1 produk exp mau dibuang langsung', 'gdg-fefo'],
      ['GUDANG', 'barang rusak atau bocor retur ke supplier', 'gdg-fefo'],
      ['GUDANG', 'input jedai tanpa tanggal expired', 'gdg-non-makanan', 'jedai'],
      ['GUDANG', 'bonus gratis 2 pcs dari supplier', 'gdg-panduan-restok-bonus'],
      ['GUDANG', 'ganti tanggal ed yang salah ketik', 'gdg-panduan-edit-ed'],
    ];

    for (const [scope, query, expectedTopId, expectedLive] of cases) {
      const res = searchPortalLocal(scope, query, { referenceDate: fixedRefDate });
      assert.ok(res.items.length > 0, `Query "${query}" (${scope}) harus memiliki hasil`);
      assert.equal(
        res.items[0].id,
        expectedTopId,
        `Query "${query}" (${scope}) seharusnya #1 ${expectedTopId}, dapat ${res.items[0].id}`,
      );
      if (expectedLive !== undefined) {
        assert.equal(
          res.liveQuery,
          expectedLive,
          `Query "${query}" (${scope}) liveQuery seharusnya "${expectedLive}", dapat "${res.liveQuery}"`,
        );
      }
    }

    // Pastikan "ubah tunai ke qris" tidak pernah terseret bug typo 4-huruf "ubah" -> "upah" (gaji/bagi hasil)
    const ubahQris = searchPortalLocal('MANAGER', 'ubah tunai ke qris gimana', {
      referenceDate: fixedRefDate,
    });
    assert.equal(
      ubahQris.items.some((i) => i.id === 'mgr-bagi-hasil' || i.id === 'mgr-export-payroll'),
      false,
      'Kata "ubah" dilarang dianggap typo dari "upah" (gaji/bagi hasil)',
    );
  });

  it('RBAC negative-intent guard: ADMIN_SHIFT dan GUDANG tidak mendapat hasil ngasal saat mencari menu terlarang (termasuk kombinasi anchor), dan tidak memblokir query GUDANG yang sah', () => {
    for (const q of [
      'lihat hpp dan laba bersih',
      'lihat hpp produk',
      'export gaji bulan ini',
      'export gaji karyawan',
      'cek gaji karyawan',
      'bagi hasil absensi',
      'keuangan',
      'tutup buku harian',
      'void transaksi',
      'batal transaksi',
    ]) {
      const res = searchPortalLocal('ADMIN_SHIFT', q, { referenceDate: fixedRefDate });
      assert.equal(res.items.length, 0, `ADMIN_SHIFT query terlarang "${q}" harus 0 menu ngasal`);
      assert.ok(res.restrictedNotice, `ADMIN_SHIFT query terlarang "${q}" wajib menampilkan restrictedNotice`);
      assert.equal(res.liveQuery, '');
    }

    for (const q of [
      'cek gaji sama laporan keuangan',
      'lihat hpp produk',
      'export excel produk',
      'export excel desember',
      'salah input qris',
      'absen it',
      'tuker shift',
    ]) {
      const res = searchPortalLocal('GUDANG', q, { referenceDate: fixedRefDate });
      assert.equal(res.items.length, 0, `GUDANG query terlarang "${q}" harus 0 menu ngasal`);
      assert.ok(res.restrictedNotice, `GUDANG query terlarang "${q}" wajib menampilkan restrictedNotice`);
      assert.equal(res.liveQuery, '');
    }

    // Anti false-positive di GUDANG: query operasional & nama produk sah TIDAK boleh terblokir
    const fefoReport = searchPortalLocal('GUDANG', 'laporan kondisi fisik', { referenceDate: fixedRefDate });
    assert.equal(fefoReport.restrictedNotice, undefined, '"laporan kondisi fisik" di GUDANG tidak boleh diblokir');
    assert.ok(fefoReport.items.some((i) => i.id === 'gdg-fefo'));

    const obatSakit = searchPortalLocal('GUDANG', 'obat sakit kepala', { referenceDate: fixedRefDate });
    assert.equal(obatSakit.restrictedNotice, undefined, '"obat sakit kepala" di GUDANG tidak boleh diblokir');
    assert.equal(obatSakit.liveQuery, 'obat kepala');

    const voucherOnline = searchPortalLocal('GUDANG', 'voucher online', { referenceDate: fixedRefDate });
    assert.equal(voucherOnline.restrictedNotice, undefined, '"voucher online" di GUDANG tidak boleh diblokir');
    assert.equal(voucherOnline.liveQuery, 'voucher');
  });

  it('memahami bahasa santai/slang untuk GUDANG dengan gudang_action murni', () => {
    const exp = searchPortalLocal('GUDANG', 'barang exp', { referenceDate: fixedRefDate });
    assert.ok(exp.items.length > 0);
    assert.equal(exp.items[0].id, 'gdg-fefo');
    assert.equal(exp.items[0].target.type, 'gudang_action');

    const bonus = searchPortalLocal('GUDANG', 'bonus gratis', { referenceDate: fixedRefDate });
    assert.ok(bonus.items.length > 0);
    assert.equal(bonus.items[0].id, 'gdg-panduan-restok-bonus');

    const editEd = searchPortalLocal('GUDANG', 'edit ed', { referenceDate: fixedRefDate });
    assert.ok(editEd.items.length > 0);
    assert.equal(editEd.items[0].id, 'gdg-panduan-edit-ed');

    const jedai = searchPortalLocal('GUDANG', 'produk jedai', { referenceDate: fixedRefDate });
    assert.ok(jedai.items.length > 0);
    assert.equal(jedai.items[0].id, 'gdg-semua');
    assert.equal(jedai.items[0].target.type, 'gudang_action');
    if (jedai.items[0].target.type === 'gudang_action') {
      assert.equal(jedai.items[0].target.action.tab, 'semua');
      assert.equal(jedai.items[0].target.action.searchQuery, 'jedai');
    }

    const setor = searchPortalLocal('GUDANG', 'setoran supplier', { referenceDate: fixedRefDate });
    assert.ok(setor.items.length > 0);
    assert.equal(setor.items[0].id, 'gdg-setoran-supplier');
  });
});

describe('2. Damerau-Levenshtein Bounded & Slot Extraction', () => {
  it('menghitung jarak Damerau-Levenshtein (termasuk transposisi) secara akurat dengan early-exit', () => {
    assert.equal(damerauLevenshteinBounded('gudang', 'gudnag', 1), 1);
    assert.equal(damerauLevenshteinBounded('expired', 'expred', 1), 1);
    assert.equal(damerauLevenshteinBounded('supplier', 'suplier', 1), 1);
    assert.equal(damerauLevenshteinBounded('laporan', 'lporan', 1), 1);
    assert.equal(damerauLevenshteinBounded('absensi', 'absnsi', 1), 1);
    assert.ok(damerauLevenshteinBounded('abcdefg', 'zzzzzzz', 2) > 2);
  });

  it('menemukan hasil relevan pada query typo di 3 scope', () => {
    const t1 = searchPortalLocal('MANAGER', 'expred');
    assert.ok(t1.items.some((i) => i.id === 'mgr-fefo-approval'));

    const t2 = searchPortalLocal('MANAGER', 'absnsi');
    assert.ok(t2.items.some((i) => i.id === 'mgr-absensi-izin'));

    const t3 = searchPortalLocal('MANAGER', 'lporan keuagan');
    assert.ok(t3.items.some((i) => i.id === 'mgr-laporan-keuangan'));

    const t4 = searchPortalLocal('ADMIN_SHIFT', 'karywan');
    assert.ok(t4.items.some((i) => i.id === 'adm-karyawan'));

    const t5 = searchPortalLocal('GUDANG', 'suplier');
    assert.ok(t5.items.some((i) => i.id === 'gdg-setoran-supplier'));
  });

  it('mengekstrak slot bulan, tahun kabisat, NIM, dan liveQuery dengan benar', () => {
    const ref = new Date('2027-05-10T04:00:00.000Z');

    const des = extractQuerySlots('export gaji desember', ref);
    assert.equal(des.monthIndex, 12);
    assert.equal(des.monthLabel, 'Desember');
    assert.equal(des.year, 2027);
    assert.equal(des.dateFrom, '2027-12-01');
    assert.equal(des.dateTo, '2027-12-31');

    const febLeap = extractQuerySlots('laporan februari 2028', ref);
    assert.equal(febLeap.dateFrom, '2028-02-01');
    assert.equal(febLeap.dateTo, '2028-02-29');

    const nimSlot = extractQuerySlots('cari karyawan 02401234', ref);
    assert.equal(nimSlot.nim, '02401234');
    assert.equal(nimSlot.liveQuery, '02401234');

    const entitySlot = extractQuerySlots('produk jedai', ref);
    assert.equal(entitySlot.liveQuery, 'jedai');

    const longNormalized = normalizeSearchText('a'.repeat(500));
    assert.equal(longNormalized.length, MAX_QUERY_LENGTH);
  });
});

describe('3. Kepatuhan EYD V, Jumlah Langkah 1-3, dan Isolasi RBAC 3 Scope', () => {
  it('seluruh entri di 3 scope wajib memiliki 1-3 langkah EYD V tanpa s/d dan tanpa em-dash', () => {
    for (const scope of ALL_SCOPES) {
      const catalog = getKnowledgeCatalog(scope);
      assert.ok(catalog.length >= 10, `Katalog ${scope} minimal memiliki 10 entri`);

      for (const entry of catalog) {
        assert.equal(entry.scope, scope);
        assert.ok(
          entry.steps.length >= 1 && entry.steps.length <= 3,
          `Entri ${entry.id} harus memiliki 1-3 langkah (ditemukan ${entry.steps.length})`,
        );

        const allCopy = [
          entry.title,
          entry.subtitle,
          entry.target.ctaLabel,
          ...entry.steps,
        ].join(' | ');

        assert.equal(
          /\bs\/d\b/i.test(allCopy),
          false,
          `Entri ${entry.id} dilarang memakai singkatan "s/d": ${allCopy}`,
        );
        assert.equal(
          allCopy.includes('\u2014'),
          false,
          `Entri ${entry.id} dilarang memakai em-dash: ${allCopy}`,
        );
      }

      const shortcuts = getQuickShortcuts(scope);
      assert.ok(shortcuts.length >= 3, `Quick shortcuts ${scope} harus tersedia`);
    }
  });

  it('isolasi RBAC ketat: ADMIN_SHIFT nol rute /manager/ dan nol info finansial terlarang', () => {
    const adminCatalog = getKnowledgeCatalog('ADMIN_SHIFT');
    const forbiddenHrefPatterns = [
      '/manager/',
      '/laporan',
      '/export',
      '/pengaturan',
      '/qris',
      '/restock',
    ];
    const forbiddenCopyPatterns = [
      /\bhpp\b/i,
      /\bcostprice\b/i,
      /\blaba\b/i,
      /\bbagi hasil\b/i,
      /\bsaldo target\b/i,
      /\btarget laci\b/i,
    ];

    for (const entry of adminCatalog) {
      assert.equal(entry.target.type, 'route');
      if (entry.target.type === 'route') {
        assert.ok(
          entry.target.href.startsWith('/admin/') || entry.target.href === '/gudang' || entry.target.href.startsWith('/gudang?'),
          `ADMIN_SHIFT hanya boleh menuju /admin/* atau /gudang, ditemukan: ${entry.target.href}`,
        );
        for (const bad of forbiddenHrefPatterns) {
          assert.equal(
            entry.target.href.includes(bad),
            false,
            `ADMIN_SHIFT dilarang mengandung ${bad}: ${entry.target.href}`,
          );
        }
      }

      const combinedCopy = `${entry.title} ${entry.subtitle} ${entry.steps.join(' ')}`;
      for (const re of forbiddenCopyPatterns) {
        assert.equal(
          re.test(combinedCopy),
          false,
          `ADMIN_SHIFT entri ${entry.id} melanggar larangan copy ${re}: ${combinedCopy}`,
        );
      }
    }

    // Pastikan query finansial di ADMIN_SHIFT tidak memunculkan href /manager/
    for (const probe of ['export gaji desember', 'laporan keuangan', 'pengaturan qris', 'restock barcode']) {
      const res = searchPortalLocal('ADMIN_SHIFT', probe);
      for (const item of res.items) {
        if (item.target.type === 'route') {
          assert.equal(item.target.href.startsWith('/manager/'), false);
        }
      }
    }
  });

  it('isolasi RBAC ketat: GUDANG 100% gudang_action, nol /admin/ atau /manager/, nol HPP/gaji/VOID', () => {
    const gudangCatalog = getKnowledgeCatalog('GUDANG');
    const forbiddenCopyPatterns = [
      /\/admin\//i,
      /\/manager\//i,
      /\bhpp\b/i,
      /\bcostprice\b/i,
      /\bgaji\b/i,
      /\bpayroll\b/i,
      /\bbagi hasil\b/i,
      /\bvoid\b/i,
      /\blaba\b/i,
    ];

    for (const entry of gudangCatalog) {
      assert.equal(
        entry.target.type,
        'gudang_action',
        `GUDANG entri ${entry.id} wajib bertipe gudang_action`,
      );
      if (entry.buildTarget) {
        const built = entry.buildTarget(extractQuerySlots('produk jedai'));
        assert.equal(built.type, 'gudang_action');
      }

      const combinedCopy = `${entry.title} ${entry.subtitle} ${entry.steps.join(' ')}`;
      for (const re of forbiddenCopyPatterns) {
        assert.equal(
          re.test(combinedCopy),
          false,
          `GUDANG entri ${entry.id} melanggar larangan copy ${re}: ${combinedCopy}`,
        );
      }
    }
  });
});

describe('4. Stress Test 1.000 Query Acak, Typo, Slang, Malformed & Long Input', () => {
  it('menyelesaikan 1.000 query lintas 3 scope dengan 0 error dan p95 < 15 ms', () => {
    assert.equal(deterministicLocalBrainAdapter.name, 'deterministic-local-bm25-v2');

    const baseSeeds = [
      'absen it',
      'cara absen',
      'barang exp',
      'export gaji desember',
      'lupa pin',
      'tuker shift',
      'setoran supplier',
      'produk jedai',
      'tutup kasir tekor minus',
      'biaya atk kresek galon',
      'bonus gratis supplier',
      'edit ed multi batch',
      'batal transaksi void',
      'pesanan online delivery',
      'tutup buku mod',
      'qris rekonsiliasi bank',
      'expred suplier absnsi',
      'lporan keuagan oktbr 2027',
      'karywan gudnag mutsi',
      '02405013',
      '99000001',
      '',
      '   ',
      'a',
      '%_%_\\_%',
      '<script>alert(1)</script>',
      "'; DROP TABLE products; --",
      '🎉🚀🔥',
      'x'.repeat(500),
      'export gaji '.repeat(40),
      'toko snack minuman indomie aqua chitato'.repeat(8),
      'zzzzzz_tidak_ada_hasil_sama_sekali',
    ];

    const durations: number[] = [];
    let totalQueries = 0;

    for (let i = 0; i < 1000; i += 1) {
      const scope = ALL_SCOPES[i % ALL_SCOPES.length];
      const seedA = baseSeeds[i % baseSeeds.length];
      const seedB = baseSeeds[(i * 7 + 3) % baseSeeds.length];
      const query = i % 3 === 0 ? seedA : `${seedA} ${seedB.slice(0, 18)}`;

      const t0 = performance.now();
      const res = searchPortalLocal(scope, query);
      const dt = performance.now() - t0;

      durations.push(dt);
      totalQueries += 1;
      assert.ok(Array.isArray(res.items));

      // Verifikasi nol kebocoran RBAC selama 1.000 query stress
      for (const item of res.items) {
        if (scope === 'ADMIN_SHIFT' && item.target.type === 'route') {
          assert.equal(item.target.href.startsWith('/manager/'), false);
        }
        if (scope === 'GUDANG') {
          assert.equal(item.target.type, 'gudang_action');
        }
      }
    }

    durations.sort((a, b) => a - b);
    const p50 = durations[Math.floor(durations.length * 0.5)];
    const p95 = durations[Math.floor(durations.length * 0.95)];
    const max = durations[durations.length - 1];

    console.log(
      `[Stress Test 1000 Query] total=${totalQueries} p50=${p50.toFixed(3)}ms p95=${p95.toFixed(3)}ms max=${max.toFixed(3)}ms`,
    );

    assert.equal(totalQueries, 1000);
    assert.ok(p95 < 15, `p95 (${p95.toFixed(3)} ms) harus < 15 ms`);
  });
});
