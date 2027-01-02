// =============================================================
// Smartkasir Perwira — Portal Quick Search Knowledge Base (SSOT v2)
// Pure isomorphic TypeScript (0 DB / 0 Node imports).
// Mematuhi Peraturan 08 Pasal 8.2 (RBAC 3 Portal ketat) & EYD V
// (tanpa "s/d" dan tanpa em-dash pada teks tampilan).
// =============================================================

export type PortalSearchScope = 'MANAGER' | 'ADMIN_SHIFT' | 'GUDANG';

export type GudangTabKey =
  | 'semua'
  | 'kritis'
  | 'habis'
  | 'perishable'
  | 'aktivitas'
  | 'penerimaan'
  | 'fefo'
  | 'nota_belanja'
  | 'setoran_supplier';

export type GudangQuickAction = {
  tab?: GudangTabKey;
  searchQuery?: string;
  openNewProduct?: boolean;
};

export type SearchTarget =
  | {
      type: 'route';
      href: string;
      ctaLabel: string;
    }
  | {
      type: 'gudang_action';
      action: GudangQuickAction;
      ctaLabel: string;
    };

export type ExtractedQuerySlots = {
  monthIndex?: number;
  monthLabel?: string;
  year?: number;
  dateFrom?: string;
  dateTo?: string;
  periodPreset?: string;
  nim?: string;
  numericTokens: string[];
  liveQuery: string;
};

export type SearchEntryCategory = 'MENU' | 'PANDUAN' | 'LAPORAN' | 'OPERASIONAL';

export type SearchKnowledgeEntry = {
  id: string;
  scope: PortalSearchScope;
  category: SearchEntryCategory;
  title: string;
  subtitle: string;
  keywords: readonly string[];
  phrases?: readonly string[];
  steps: readonly string[];
  target: SearchTarget;
  buildTarget?: (slots: ExtractedQuerySlots) => SearchTarget;
  priority?: number;
  quickShortcut?: boolean;
};

export type MonthAliasInfo = {
  index: number; // 1..12
  label: string;
  preset?: string;
};

export const MONTH_ALIASES: Readonly<Record<string, MonthAliasInfo>> = {
  jan: { index: 1, label: 'Januari' },
  januari: { index: 1, label: 'Januari' },
  january: { index: 1, label: 'Januari' },
  feb: { index: 2, label: 'Februari' },
  februari: { index: 2, label: 'Februari' },
  february: { index: 2, label: 'Februari' },
  peb: { index: 2, label: 'Februari' },
  pebruari: { index: 2, label: 'Februari' },
  mar: { index: 3, label: 'Maret' },
  maret: { index: 3, label: 'Maret' },
  march: { index: 3, label: 'Maret' },
  apr: { index: 4, label: 'April' },
  april: { index: 4, label: 'April' },
  mei: { index: 5, label: 'Mei' },
  may: { index: 5, label: 'Mei' },
  jun: { index: 6, label: 'Juni' },
  juni: { index: 6, label: 'Juni' },
  june: { index: 6, label: 'Juni' },
  jul: { index: 7, label: 'Juli' },
  juli: { index: 7, label: 'Juli' },
  july: { index: 7, label: 'Juli' },
  agu: { index: 8, label: 'Agustus', preset: 'august' },
  ags: { index: 8, label: 'Agustus', preset: 'august' },
  agustus: { index: 8, label: 'Agustus', preset: 'august' },
  aug: { index: 8, label: 'Agustus', preset: 'august' },
  august: { index: 8, label: 'Agustus', preset: 'august' },
  sep: { index: 9, label: 'September', preset: 'september' },
  sept: { index: 9, label: 'September', preset: 'september' },
  september: { index: 9, label: 'September', preset: 'september' },
  okt: { index: 10, label: 'Oktober', preset: 'october' },
  oct: { index: 10, label: 'Oktober', preset: 'october' },
  oktober: { index: 10, label: 'Oktober', preset: 'october' },
  october: { index: 10, label: 'Oktober', preset: 'october' },
  nov: { index: 11, label: 'November', preset: 'november' },
  nop: { index: 11, label: 'November', preset: 'november' },
  november: { index: 11, label: 'November', preset: 'november' },
  des: { index: 12, label: 'Desember' },
  dec: { index: 12, label: 'Desember' },
  desember: { index: 12, label: 'Desember' },
  december: { index: 12, label: 'Desember' },
};

/**
 * Kamus sinonim dan bahasa sehari-hari kasir, gudang, serta mahasiswa UNPERBA.
 */
export const SYNONYM_MAP: Readonly<Record<string, readonly string[]>> = {
  // Kedaluwarsa / FEFO / Pemusnahan & Retur Parsial
  exp: ['fefo', 'kedaluwarsa', 'batch'],
  expired: ['fefo', 'kedaluwarsa', 'batch'],
  ed: ['fefo', 'kedaluwarsa', 'batch'],
  basi: ['fefo', 'kedaluwarsa', 'perishable'],
  kadaluarsa: ['fefo', 'kedaluwarsa', 'batch'],
  kedaluwarsa: ['fefo', 'kedaluwarsa', 'batch'],
  diskon: ['fefo', 'diskon', 'kedaluwarsa'],
  obral: ['fefo', 'diskon', 'kedaluwarsa'],
  buang: ['fefo', 'musnahkan', 'kedaluwarsa', 'parsial'],
  dibuang: ['fefo', 'musnahkan', 'kedaluwarsa', 'parsial'],
  musnah: ['fefo', 'musnahkan', 'kedaluwarsa', 'parsial'],
  musnahkan: ['fefo', 'musnahkan', 'kedaluwarsa', 'parsial'],
  pemusnahan: ['fefo', 'musnahkan', 'kedaluwarsa', 'parsial'],
  retur: ['fefo', 'retur', 'kedaluwarsa', 'parsial'],
  kembalikan: ['fefo', 'retur', 'kedaluwarsa'],
  balikin: ['fefo', 'retur', 'kedaluwarsa'],
  rusak: ['fefo', 'musnahkan', 'retur', 'parsial'],
  cacat: ['fefo', 'musnahkan', 'retur', 'parsial'],
  pecah: ['fefo', 'musnahkan', 'retur', 'parsial'],
  bocor: ['fefo', 'musnahkan', 'retur', 'parsial'],
  penyok: ['fefo', 'musnahkan', 'retur', 'parsial'],
  parsial: ['fefo', 'parsial', 'musnahkan', 'retur'],
  sebagian: ['fefo', 'parsial', 'musnahkan', 'retur'],

  // Absensi, Izin, Presensi
  absen: ['absensi', 'presensi', 'izin'],
  absensi: ['absensi', 'presensi', 'kehadiran'],
  presensi: ['absensi', 'presensi', 'kehadiran'],
  hadir: ['absensi', 'presensi', 'kehadiran'],
  ijin: ['izin', 'absensi', 'presensi'],
  izin: ['izin', 'absensi', 'presensi'],
  sakit: ['izin', 'absensi', 'presensi'],
  alpha: ['absensi', 'kehadiran', 'koreksi'],
  bolos: ['absensi', 'kehadiran', 'koreksi'],
  telat: ['absensi', 'disiplin', 'kehadiran'],
  terlambat: ['absensi', 'disiplin', 'kehadiran'],

  // Shift, Tutup Awal, Kas Laci, Tip, Kembalian, Serah Terima
  tekor: ['selisih', 'laci', 'shift', 'rekap', 'override'],
  selisih: ['selisih', 'laci', 'shift', 'rekap', 'override'],
  minus: ['selisih', 'laci', 'shift', 'rekap'],
  override: ['override', 'selisih', 'tekor', 'shift'],
  laci: ['shift', 'rekap', 'tutup', 'kasir'],
  blind: ['tutup', 'shift', 'kasir'],
  kuliah: ['tutup', 'awal', 'shift', 'kuliah'],
  kelas: ['tutup', 'awal', 'shift', 'kuliah'],
  tip: ['tip', 'kembalian', 'serah', 'shift'],
  kembalian: ['kembalian', 'tip', 'serah', 'shift'],
  susuk: ['kembalian', 'tip', 'serah', 'shift'],
  serah: ['serah', 'terima', 'wa', 'shift'],
  wa: ['wa', 'serah', 'terima', 'salin'],
  whatsapp: ['wa', 'serah', 'terima', 'salin'],
  modal: ['modal', 'laci', 'shift', 'kasir'],
  berdua: ['cocashier', 'shift', 'kasir'],
  temenin: ['cocashier', 'shift', 'kasir'],

  // Gaji / Payroll / Bagi Hasil
  gaji: ['gaji', 'slip', 'payroll', 'bagi', 'hasil'],
  gajian: ['gaji', 'slip', 'payroll', 'export'],
  slip: ['slip', 'gaji', 'payroll', 'cetak'],
  payroll: ['payroll', 'gaji', 'slip', 'export'],
  honor: ['gaji', 'payroll', 'bagi', 'hasil'],
  upah: ['gaji', 'payroll', 'bagi', 'hasil'],

  // Nota / Faktur
  nota: ['nota', 'belanja', 'arsip', 'faktur'],
  faktur: ['nota', 'belanja', 'arsip', 'penerimaan'],
  kwitansi: ['nota', 'belanja', 'arsip'],
  kuitansi: ['nota', 'belanja', 'arsip'],
  struk: ['nota', 'transaksi'],
  bon: ['nota', 'belanja', 'arsip'],

  // Produk, Inventori & Non-Makanan (expiryPolicy)
  jedai: ['produk', 'katalog', 'nonmakanan', 'tanpa'],
  aksesoris: ['produk', 'nonmakanan', 'tanpa'],
  pulpen: ['produk', 'nonmakanan', 'tanpa'],
  bolpoin: ['produk', 'nonmakanan', 'tanpa'],
  nonmakanan: ['nonmakanan', 'tanpa', 'produk', 'katalog'],
  barang: ['produk', 'stok', 'gudang'],
  dagangan: ['produk', 'katalog', 'stok'],
  item: ['produk', 'katalog'],
  sku: ['produk', 'katalog', 'stok'],
  katalog: ['produk', 'katalog'],
  makanan: ['perishable', 'makanan', 'titipan'],
  basah: ['perishable', 'makanan', 'titipan'],
  kue: ['perishable', 'makanan', 'titipan'],
  chiller: ['perishable', 'makanan', 'chiller'],
  kulkas: ['perishable', 'makanan', 'chiller'],

  // PIN, Reset Sesi, Lockout & Karyawan
  pin: ['pin', 'karyawan', 'reset', 'perdana'],
  lupa: ['lupa', 'pin', 'reset'],
  perdana: ['pin', 'perdana', 'izin', 'mandiri'],
  terkunci: ['reset', 'sesi', 'lockout', 'pin'],
  lockout: ['reset', 'sesi', 'lockout', 'pin'],
  lock: ['reset', 'sesi', 'lockout', 'pin'],
  nyangkut: ['reset', 'sesi', 'lockout', 'karyawan'],
  sesi: ['reset', 'sesi', 'karyawan'],
  password: ['pin', 'pengaturan', 'karyawan'],
  sandi: ['pin', 'karyawan'],
  mhs: ['karyawan', 'mahasiswa', 'absensi'],
  mahasiswa: ['karyawan', 'mahasiswa', 'absensi'],
  kasir: ['kasir', 'shift', 'karyawan'],
  pegawai: ['karyawan', 'tim'],
  staff: ['karyawan', 'tim'],

  // Tukar Shift / Badal / Jadwal
  tuker: ['tukar', 'swap', 'shift'],
  tukar: ['tukar', 'swap', 'shift'],
  badal: ['swap', 'pengganti', 'shift', 'absensi'],
  pengganti: ['swap', 'pengganti', 'shift', 'absensi'],
  swap: ['swap', 'tukar', 'shift'],
  jadwal: ['jadwal', 'shift', 'slot'],
  piket: ['jadwal', 'shift', 'mod'],

  // Supplier & Setoran
  setor: ['setoran', 'supplier', 'rekap'],
  setoran: ['setoran', 'supplier', 'rekap'],
  suplier: ['supplier', 'pemasok', 'setoran'],
  supplier: ['supplier', 'pemasok', 'setoran'],
  pemasok: ['supplier', 'pemasok', 'setoran'],
  distributor: ['supplier', 'pemasok'],
  mitra: ['supplier', 'titipan', 'perishable'],
  titipan: ['titipan', 'perishable', 'supplier'],
  konsinyasi: ['titipan', 'perishable', 'supplier'],

  // Restok & Bonus
  bonus: ['bonus', 'gratis', 'restok', 'supplier'],
  gratis: ['bonus', 'gratis', 'restok'],
  restok: ['restok', 'penerimaan', 'stok', 'gudang'],
  restock: ['restok', 'penerimaan', 'stok', 'gudang'],
  kulakan: ['restok', 'penerimaan', 'nota'],
  kulak: ['restok', 'penerimaan', 'nota'],
  barcode: ['barcode', 'restok', 'produk'],
  scan: ['barcode', 'restok', 'produk'],

  // Biaya ATK & Operasional
  atk: ['biaya', 'atk', 'tutup', 'shift', 'operasional'],
  kresek: ['biaya', 'atk', 'tutup', 'shift', 'operasional'],
  plastik: ['biaya', 'atk', 'tutup', 'shift', 'operasional'],
  lakban: ['biaya', 'atk', 'tutup', 'shift', 'operasional'],
  galon: ['biaya', 'atk', 'tutup', 'shift', 'operasional'],
  opex: ['biaya', 'operasional'],
  pengeluaran: ['biaya', 'atk', 'operasional', 'nota'],

  // Export & Excel
  export: ['export', 'excel', 'unduh'],
  ekspor: ['export', 'excel', 'unduh'],
  excel: ['export', 'excel', 'unduh'],
  xlsx: ['export', 'excel', 'unduh'],
  download: ['export', 'excel', 'unduh'],
  unduh: ['export', 'excel', 'unduh'],
  backup: ['export', 'backup', 'excel', 'database'],
  restore: ['backup', 'restore', 'database', 'pengaturan'],

  // Tutup Buku & MOD
  mod: ['mod', 'tutup', 'buku', 'piket'],
  closing: ['tutup', 'buku', 'laporan'],

  // QRIS, Metode Bayar & Keuangan
  qris: ['qris', 'metode', 'bayar', 'rekonsiliasi'],
  qrish: ['qris', 'metode', 'bayar', 'rekonsiliasi'],
  qr: ['qris', 'rekonsiliasi'],
  cash: ['tunai', 'metode', 'bayar', 'qris'],
  tunai: ['tunai', 'metode', 'bayar', 'qris'],
  metode: ['metode', 'bayar', 'tunai', 'qris'],
  transfer: ['qris', 'pesanan', 'online'],
  bank: ['qris', 'rekonsiliasi'],
  rekon: ['qris', 'rekonsiliasi'],
  omzet: ['keuangan', 'laporan', 'omzet'],
  laba: ['keuangan', 'laporan', 'laba'],
  keuangan: ['keuangan', 'laporan'],
  untung: ['keuangan', 'laporan'],

  // VOID / Pembatalan
  void: ['void', 'batal', 'transaksi'],
  batal: ['void', 'batal', 'transaksi'],
  cancel: ['void', 'batal', 'transaksi'],

  // Pesanan Online & Delivery
  online: ['pesanan', 'online', 'delivery'],
  delivery: ['pesanan', 'online', 'delivery'],
  antar: ['pesanan', 'online', 'delivery'],
  order: ['pesanan', 'online', 'delivery'],
  pesanan: ['pesanan', 'online', 'delivery'],
  runner: ['pesanan', 'online', 'delivery'],

  // Akun Uji / Testing / Staging
  testing: ['testing', 'uji', 'isolasi', 'staging', 'demo'],
  test: ['testing', 'uji', 'isolasi', 'staging'],
  uji: ['testing', 'uji', 'isolasi', 'staging'],
  dummy: ['testing', 'uji', 'isolasi', 'staging'],
  staging: ['testing', 'uji', 'staging', 'demo'],
  demo: ['demo', 'staging', 'testing', 'uji'],
  najmu: ['testing', 'uji', 'isolasi', 'staging'],

  // Stok Status & Mutasi
  kritis: ['kritis', 'menipis', 'stok'],
  menipis: ['kritis', 'menipis', 'stok'],
  tipis: ['kritis', 'menipis', 'stok'],
  habis: ['habis', 'kosong', 'stok'],
  kosong: ['habis', 'kosong', 'stok'],
  mutasi: ['mutasi', 'riwayat', 'aktivitas', 'stok'],
  riwayat: ['mutasi', 'riwayat', 'aktivitas'],
  histori: ['mutasi', 'riwayat', 'aktivitas'],
  aktivitas: ['aktivitas', 'riwayat', 'mutasi'],
  opname: ['stok', 'koreksi', 'mutasi'],

  // Pengaturan
  setting: ['pengaturan', 'sistem'],
  pengaturan: ['pengaturan', 'sistem'],
  margin: ['pengaturan', 'sistem'],
  toleransi: ['pengaturan', 'sistem'],
};

export const PHRASE_SYNONYMS: ReadonlyArray<{
  pattern: string;
  expandsTo: readonly string[];
}> = [
  { pattern: 'absen it', expandsTo: ['absensi', 'izin', 'presensi', 'mahasiswa'] },
  { pattern: 'cara absen', expandsTo: ['absensi', 'presensi', 'panduan', 'manual'] },
  { pattern: 'izin sakit', expandsTo: ['absensi', 'izin', 'presensi', 'sakit'] },
  { pattern: 'ijin sakit', expandsTo: ['absensi', 'izin', 'presensi', 'sakit'] },
  { pattern: 'belum punya pin', expandsTo: ['pin', 'perdana', 'izin', 'mandiri', 'absensi'] },
  { pattern: 'ga ada pin', expandsTo: ['pin', 'perdana', 'izin', 'mandiri', 'absensi'] },
  { pattern: 'ngga ada pin', expandsTo: ['pin', 'perdana', 'izin', 'mandiri', 'absensi'] },
  { pattern: 'gak ada pin', expandsTo: ['pin', 'perdana', 'izin', 'mandiri', 'absensi'] },
  { pattern: 'pin perdana', expandsTo: ['pin', 'perdana', 'izin', 'mandiri', 'absensi'] },
  { pattern: 'salah input qris', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'salah input qrish', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'qris masuk cash', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'qris masuk tunai', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'qrish masuk cash', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'cash masuk qris', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'tunai masuk qris', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'ubah metode bayar', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'ganti metode bayar', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'ubah tunai ke qris', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'ubah cash ke qris', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'ubah qris ke tunai', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'salah metode bayar', expandsTo: ['metode', 'bayar', 'tunai', 'qris', 'koreksi'] },
  { pattern: 'tutup awal', expandsTo: ['tutup', 'awal', 'shift', 'kuliah', 'izin'] },
  { pattern: 'pulang cepat', expandsTo: ['tutup', 'awal', 'shift', 'kuliah', 'izin'] },
  { pattern: 'ada kelas', expandsTo: ['tutup', 'awal', 'shift', 'kuliah', 'izin'] },
  { pattern: 'izin kuliah', expandsTo: ['tutup', 'awal', 'shift', 'kuliah', 'izin'] },
  { pattern: 'ijin kuliah', expandsTo: ['tutup', 'awal', 'shift', 'kuliah', 'izin'] },
  { pattern: 'tutup kasir', expandsTo: ['tutup', 'shift', 'kasir', 'rekap'] },
  { pattern: 'tutup shift', expandsTo: ['tutup', 'shift', 'kasir', 'rekap'] },
  { pattern: 'lupa tutup shift', expandsTo: ['tutup', 'shift', 'kasir', 'rekap'] },
  { pattern: 'bagi hasil', expandsTo: ['bagi', 'hasil', 'gaji', 'payroll'] },
  { pattern: 'slip gaji', expandsTo: ['slip', 'gaji', 'payroll', 'export'] },
  { pattern: 'export gaji', expandsTo: ['export', 'payroll', 'gaji', 'slip', 'excel'] },
  { pattern: 'ekspor gaji', expandsTo: ['export', 'payroll', 'gaji', 'slip', 'excel'] },
  { pattern: 'lupa pin', expandsTo: ['pin', 'reset', 'karyawan', 'panduan'] },
  { pattern: 'buat pin', expandsTo: ['pin', 'perdana', 'buat', 'karyawan', 'panduan'] },
  { pattern: 'reset pin', expandsTo: ['pin', 'reset', 'karyawan'] },
  { pattern: 'reset sesi', expandsTo: ['reset', 'sesi', 'lockout', 'karyawan'] },
  { pattern: 'sesi nyangkut', expandsTo: ['reset', 'sesi', 'lockout', 'karyawan'] },
  { pattern: 'akun terkunci', expandsTo: ['reset', 'sesi', 'lockout', 'pin', 'karyawan'] },
  { pattern: 'salah pin', expandsTo: ['reset', 'sesi', 'lockout', 'pin', 'karyawan'] },
  { pattern: 'tuker shift', expandsTo: ['tukar', 'swap', 'shift', 'jadwal'] },
  { pattern: 'tukar shift', expandsTo: ['tukar', 'swap', 'shift', 'jadwal'] },
  { pattern: 'setoran supplier', expandsTo: ['setoran', 'supplier', 'rekap'] },
  { pattern: 'setor supplier', expandsTo: ['setoran', 'supplier', 'rekap'] },
  { pattern: 'setor suplier', expandsTo: ['setoran', 'supplier', 'rekap'] },
  { pattern: 'bayar supplier', expandsTo: ['bayar', 'supplier', 'kas', 'keluar', 'laci', 'serah'] },
  { pattern: 'pakai uang laci', expandsTo: ['bayar', 'supplier', 'kas', 'keluar', 'laci', 'serah'] },
  { pattern: 'ambil uang laci', expandsTo: ['bayar', 'supplier', 'kas', 'keluar', 'laci', 'serah'] },
  { pattern: 'serah terima', expandsTo: ['serah', 'terima', 'wa', 'rekap', 'shift'] },
  { pattern: 'rekap wa', expandsTo: ['serah', 'terima', 'wa', 'rekap', 'shift'] },
  { pattern: 'format wa', expandsTo: ['serah', 'terima', 'wa', 'rekap', 'shift'] },
  { pattern: 'uang tip', expandsTo: ['tip', 'kembalian', 'serah', 'terima', 'shift'] },
  { pattern: 'kembalian belum diambil', expandsTo: ['kembalian', 'tip', 'serah', 'terima', 'shift'] },
  { pattern: 'override tekor', expandsTo: ['override', 'selisih', 'tekor', 'shift', 'rekap'] },
  { pattern: 'override selisih', expandsTo: ['override', 'selisih', 'tekor', 'shift', 'rekap'] },
  { pattern: 'koreksi kas fisik', expandsTo: ['override', 'koreksi', 'fisik', 'selisih', 'shift'] },
  { pattern: 'bonus gratis', expandsTo: ['bonus', 'gratis', 'restok', 'supplier'] },
  { pattern: 'bonus supplier', expandsTo: ['bonus', 'gratis', 'restok', 'supplier'] },
  { pattern: 'barang masuk', expandsTo: ['penerimaan', 'restok', 'barang', 'gudang'] },
  { pattern: 'terima barang', expandsTo: ['penerimaan', 'restok', 'barang', 'gudang'] },
  { pattern: 'barang exp', expandsTo: ['fefo', 'kedaluwarsa', 'musnahkan', 'parsial'] },
  { pattern: 'barang basi', expandsTo: ['fefo', 'kedaluwarsa', 'perishable', 'musnahkan'] },
  { pattern: 'dibuang langsung', expandsTo: ['fefo', 'musnahkan', 'parsial', 'kedaluwarsa'] },
  { pattern: 'buang langsung', expandsTo: ['fefo', 'musnahkan', 'parsial', 'kedaluwarsa'] },
  { pattern: 'barang rusak', expandsTo: ['fefo', 'musnahkan', 'retur', 'parsial'] },
  { pattern: 'retur ke supplier', expandsTo: ['fefo', 'retur', 'musnahkan', 'parsial'] },
  { pattern: 'tanpa expired', expandsTo: ['nonmakanan', 'tanpa', 'produk', 'katalog'] },
  { pattern: 'tanpa exp', expandsTo: ['nonmakanan', 'tanpa', 'produk', 'katalog'] },
  { pattern: 'tanpa tanggal expired', expandsTo: ['nonmakanan', 'tanpa', 'produk', 'katalog'] },
  { pattern: 'tanpa ed', expandsTo: ['nonmakanan', 'tanpa', 'produk', 'katalog'] },
  { pattern: 'non makanan', expandsTo: ['nonmakanan', 'tanpa', 'produk', 'katalog'] },
  { pattern: 'edit ed', expandsTo: ['kedaluwarsa', 'batch', 'edit', 'fefo'] },
  { pattern: 'ganti tanggal ed', expandsTo: ['kedaluwarsa', 'batch', 'edit', 'fefo'] },
  { pattern: 'biaya atk', expandsTo: ['biaya', 'atk', 'tutup', 'shift', 'operasional'] },
  { pattern: 'beli kresek', expandsTo: ['biaya', 'atk', 'tutup', 'shift', 'operasional'] },
  { pattern: 'beli galon', expandsTo: ['biaya', 'atk', 'tutup', 'shift', 'operasional'] },
  { pattern: 'tutup buku', expandsTo: ['tutup', 'buku', 'mod', 'laporan'] },
  { pattern: 'batal transaksi', expandsTo: ['void', 'batal', 'transaksi'] },
  { pattern: 'pesanan online', expandsTo: ['pesanan', 'online', 'delivery'] },
  { pattern: 'produk jedai', expandsTo: ['produk', 'katalog'] },
  { pattern: 'nota belanja', expandsTo: ['nota', 'belanja', 'arsip'] },
  { pattern: 'mutasi stok', expandsTo: ['mutasi', 'stok', 'riwayat'] },
  { pattern: 'rekap kasir', expandsTo: ['rekap', 'kasir', 'shift'] },
  { pattern: 'rekap shift', expandsTo: ['rekap', 'shift', 'laci'] },
  { pattern: 'stok habis', expandsTo: ['habis', 'stok', 'kritis'] },
  { pattern: 'stok kritis', expandsTo: ['kritis', 'stok', 'menipis'] },
  { pattern: 'stok menipis', expandsTo: ['kritis', 'stok', 'menipis'] },
  { pattern: 'tambah produk', expandsTo: ['tambah', 'produk', 'baru'] },
  { pattern: 'makanan basah', expandsTo: ['perishable', 'makanan', 'titipan'] },
  { pattern: 'makanan harian', expandsTo: ['perishable', 'makanan', 'titipan'] },
  { pattern: 'akun testing', expandsTo: ['testing', 'uji', 'isolasi', 'staging', 'demo'] },
  { pattern: 'akun uji', expandsTo: ['testing', 'uji', 'isolasi', 'staging', 'demo'] },
  { pattern: 'demo dosen', expandsTo: ['testing', 'uji', 'staging', 'demo'] },
  { pattern: 'tidak muncul di laporan', expandsTo: ['testing', 'uji', 'isolasi', 'staging'] },
  { pattern: 'modal awal', expandsTo: ['modal', 'laci', 'shift', 'kasir'] },
  { pattern: 'jaga berdua', expandsTo: ['cocashier', 'shift', 'kasir'] },
];

function buildExportUrl(type: string, slots: ExtractedQuerySlots): string {
  const params = new URLSearchParams();
  params.set('type', type);
  if (slots.dateFrom && slots.dateTo) {
    params.set('dateFrom', slots.dateFrom);
    params.set('dateTo', slots.dateTo);
  } else if (slots.periodPreset) {
    params.set('period', slots.periodPreset);
  }
  return `/manager/export?${params.toString()}`;
}

function buildLaporanUrl(tab: string, slots: ExtractedQuerySlots): string {
  const params = new URLSearchParams();
  params.set('tab', tab);
  if (slots.dateFrom && slots.dateTo) {
    params.set('dateFrom', slots.dateFrom);
    params.set('dateTo', slots.dateTo);
  } else if (slots.periodPreset) {
    params.set('period', slots.periodPreset);
  }
  return `/manager/laporan?${params.toString()}`;
}

// =============================================================
// 1. KATALOG MANAGER (/manager/* + /gudang)
// =============================================================
const MANAGER_CATALOG: readonly SearchKnowledgeEntry[] = [
  {
    id: 'mgr-dashboard',
    scope: 'MANAGER',
    category: 'MENU',
    title: 'Dashboard Ringkasan Manager',
    subtitle: 'Pantau omzet hari ini, status shift kasir aktif, dan peringatan operasional.',
    keywords: ['dashboard', 'ringkasan', 'beranda', 'utama', 'monitor', 'hari'],
    steps: [
      'Buka Dashboard Manager untuk melihat ringkasan penjualan harian dan shift berjalan.',
      'Periksa kartu peringatan stok kritis, pesanan online, dan status Manager on Duty.',
    ],
    target: { type: 'route', href: '/manager/dashboard', ctaLabel: 'Buka Dashboard' },
    priority: 4,
    quickShortcut: true,
  },
  {
    id: 'mgr-laporan-keuangan',
    scope: 'MANAGER',
    category: 'LAPORAN',
    title: 'Laporan Keuangan, HPP, dan Laba Bersih',
    subtitle: 'Ringkasan omzet, HPP terjual, biaya operasional, bagi hasil 50:50, dan laba bersih.',
    keywords: ['laporan', 'keuangan', 'omzet', 'hpp', 'laba', 'bersih', 'kotor', 'biaya', 'operasional'],
    phrases: ['laporan keuangan', 'laba bersih'],
    steps: [
      'Pilih periode bulan atau rentang tanggal khusus di bagian atas halaman Laporan.',
      'Tinjau ringkasan omzet, HPP, biaya operasional, serta rincian transaksi harian.',
      'Gunakan tombol Unduh Excel untuk menyimpan laporan siap audit.',
    ],
    target: { type: 'route', href: '/manager/laporan?tab=keuangan', ctaLabel: 'Buka Laporan Keuangan' },
    buildTarget: (slots) => ({
      type: 'route',
      href: buildLaporanUrl('keuangan', slots),
      ctaLabel: slots.monthLabel ? `Buka Laporan ${slots.monthLabel}` : 'Buka Laporan Keuangan',
    }),
    priority: 9,
    quickShortcut: true,
  },
  {
    id: 'mgr-biaya-atk-shift',
    scope: 'MANAGER',
    category: 'PANDUAN',
    title: 'Biaya ATK dan Pengeluaran Kecil saat Tutup Shift',
    subtitle: 'Pembelian kresek, buku ATK, lakban, atau galon dicatat lewat tombol Tambah Biaya ATK di dialog Tutup Kasir.',
    keywords: ['biaya', 'atk', 'kresek', 'plastik', 'lakban', 'galon', 'pengeluaran', 'tutup', 'shift', 'kasir', 'operasional'],
    phrases: ['biaya atk', 'beli kresek', 'beli galon'],
    steps: [
      'Minta kasir menekan tombol Tambah Biaya ATK di dalam dialog Tutup Kasir untuk membuka form Kas Keluar kategori Biaya ATK.',
      'Pengeluaran ATK mengurangi saldo kas fisik yang diharapkan sehingga kasir tidak terhitung tekor.',
      'Pada Laporan Keuangan, Biaya ATK mengurangi Laba Bersih Toko tanpa memotong pool gaji mahasiswa 50 persen.',
    ],
    target: { type: 'route', href: '/manager/laporan?tab=keuangan', ctaLabel: 'Cek Biaya di Laporan' },
    priority: 9,
  },
  {
    id: 'mgr-ubah-metode-bayar',
    scope: 'MANAGER',
    category: 'PANDUAN',
    title: 'Ubah Metode Bayar Salah Input (Tunai ke QRIS atau Sebaliknya)',
    subtitle: 'Perbaiki salah klik Tunai atau QRIS di modal struk atau Rekap Kasir selama shift aktif tanpa perlu VOID.',
    keywords: ['metode', 'bayar', 'tunai', 'cash', 'qris', 'qrish', 'koreksi', 'transaksi', 'riwayat', 'rekap'],
    phrases: ['salah input qris', 'qris masuk cash', 'qris masuk tunai', 'ubah metode bayar', 'ubah tunai ke qris', 'salah metode bayar'],
    steps: [
      'Tidak perlu melakukan VOID jika nominal dan barang sudah benar tetapi salah klik Tunai atau QRIS (transaksi non-split pada shift aktif).',
      'Minta kasir menekan tombol Salah Klik? Ubah ke QRIS/Tunai di modal struk POS atau tombol Ubah ke QRIS/Tunai pada halaman Rekap Kasir.',
      'Pantau dampaknya pada tab Transaksi QRIS atau Rekap Shift di halaman Laporan Manager.',
    ],
    target: { type: 'route', href: '/manager/laporan?tab=transaksi_qris', ctaLabel: 'Cek Transaksi QRIS' },
    priority: 9,
  },
  {
    id: 'mgr-export-payroll',
    scope: 'MANAGER',
    category: 'LAPORAN',
    title: 'Export Excel Gaji dan Slip Shift Mahasiswa',
    subtitle: 'Unduh file Excel khusus penggajian bagi hasil 50:50 beserta semua slip siap cetak A4.',
    keywords: ['export', 'ekspor', 'excel', 'gaji', 'slip', 'payroll', 'bagi', 'hasil', 'unduh', 'cetak'],
    phrases: ['export gaji', 'ekspor gaji', 'slip gaji', 'bagi hasil'],
    steps: [
      'Buka halaman Export Data dengan tipe Penggajian dan Semua Slip Gaji.',
      'Pastikan periode bulan sudah sesuai dengan bulan gajian yang diinginkan.',
      'Klik tombol Unduh Excel untuk mengunduh workbook 4 sheet siap cetak.',
    ],
    target: { type: 'route', href: '/manager/export?type=payroll_slips', ctaLabel: 'Buka Export Gaji' },
    buildTarget: (slots) => ({
      type: 'route',
      href: buildExportUrl('payroll_slips', slots),
      ctaLabel: slots.monthLabel ? `Export Gaji ${slots.monthLabel}` : 'Buka Export Gaji',
    }),
    priority: 10,
    quickShortcut: true,
  },
  {
    id: 'mgr-export-sales',
    scope: 'MANAGER',
    category: 'LAPORAN',
    title: 'Export Excel Laporan Lengkap dan Backup Data',
    subtitle: 'Unduh laporan penjualan 9 sheet lengkap dengan formula SUM atau arsip backup data.',
    keywords: ['export', 'ekspor', 'excel', 'xlsx', 'laporan', 'lengkap', 'backup', 'unduh', 'download'],
    phrases: ['export excel', 'backup data', 'laporan lengkap'],
    steps: [
      'Pilih tipe file Laporan Lengkap 9 Sheet atau Backup Lengkap di halaman Export Data.',
      'Tentukan preset bulan atau isi rentang tanggal awal hingga tanggal akhir.',
      'Klik Unduh Excel untuk menyimpan arsip resmi Wiramart.',
    ],
    target: { type: 'route', href: '/manager/export?type=sales_report', ctaLabel: 'Buka Export Excel' },
    buildTarget: (slots) => ({
      type: 'route',
      href: buildExportUrl('sales_report', slots),
      ctaLabel: slots.monthLabel ? `Export Laporan ${slots.monthLabel}` : 'Buka Export Excel',
    }),
    priority: 8,
  },
  {
    id: 'mgr-rekap-shift-selisih',
    scope: 'MANAGER',
    category: 'LAPORAN',
    title: 'Rekap Shift, Audit Selisih Laci, Override Tekor, dan Slip Shift',
    subtitle: 'Periksa kas fisik laci, override selisih kasir, koreksi kas fisik, serta salin atau cetak slip WA.',
    keywords: ['shift', 'rekap', 'laci', 'selisih', 'tekor', 'minus', 'override', 'koreksi', 'fisik', 'tutup', 'kasir', 'slip', 'blind', 'modal', 'cocashier'],
    phrases: ['tutup kasir', 'tutup shift', 'lupa tutup shift', 'rekap shift', 'override tekor', 'override selisih', 'koreksi kas fisik', 'modal awal', 'jaga berdua'],
    steps: [
      'Buka tab Shift dan Gaji pada halaman Laporan Manager untuk meninjau status kas laci dan selisih per shift.',
      'Gunakan opsi Override Selisih jika tekor sudah diselesaikan atau disepakati agar catatan audit tetap akurat.',
      'Tekan Salin Rekap WA, Salin Slip WA, atau Cetak Slip A4 langsung dari panel rincian shift.',
    ],
    target: { type: 'route', href: '/manager/laporan?tab=shift_gaji', ctaLabel: 'Buka Rekap Shift' },
    buildTarget: (slots) => ({
      type: 'route',
      href: buildLaporanUrl('shift_gaji', slots),
      ctaLabel: slots.monthLabel ? `Rekap Shift ${slots.monthLabel}` : 'Buka Rekap Shift',
    }),
    priority: 8,
  },
  {
    id: 'mgr-tutup-awal',
    scope: 'MANAGER',
    category: 'PANDUAN',
    title: 'Tutup Awal Resmi Shift (Izin Kuliah atau Dosen)',
    subtitle: 'Prosedur penutupan shift sebelum jam normal selesai ketika mahasiswa harus mengikuti kuliah.',
    keywords: ['tutup', 'awal', 'shift', 'kuliah', 'kelas', 'pulang', 'izin', 'kasir'],
    phrases: ['tutup awal', 'pulang cepat', 'ada kelas', 'izin kuliah', 'ijin kuliah'],
    steps: [
      'Kasir membuka dialog Tutup Shift di POS lalu mengaktifkan tanda Tutup Awal Resmi (Izin Kuliah/Dosen).',
      'Kasir mengisi alasan singkat serta menghitung sisa uang fisik laci seperti biasa.',
      'Manager dapat memverifikasi catatan tutup awal resmi tersebut di tab Shift dan Gaji.',
    ],
    target: { type: 'route', href: '/manager/laporan?tab=shift_gaji', ctaLabel: 'Cek Log Shift' },
    priority: 8,
  },
  {
    id: 'mgr-kas-keluar-serah-terima',
    scope: 'MANAGER',
    category: 'PANDUAN',
    title: 'Kas Keluar Bayar Supplier, Tip, Kembalian, dan Format Serah Terima WA',
    subtitle: 'Cara mencatat pembayaran pemasok dari laci, uang tip atau kembalian tertinggal, serta format WA.',
    keywords: ['bayar', 'supplier', 'kas', 'keluar', 'laci', 'tip', 'kembalian', 'susuk', 'serah', 'terima', 'wa', 'salin'],
    phrases: ['bayar supplier', 'pakai uang laci', 'ambil uang laci', 'serah terima', 'rekap wa', 'format wa', 'uang tip', 'kembalian belum diambil'],
    steps: [
      'Pembayaran pemasok harian menggunakan uang laci wajib dicatat di POS pada Kas Keluar kategori Bayar Supplier.',
      'Uang tip atau kembalian pembeli yang belum diambil dicatat pada kolom Tip atau catatan saat menutup shift.',
      'Setelah tutup shift, kasir tinggal menekan Salin Serah Terima WA dan mengirimkannya ke grup karyawan.',
    ],
    target: { type: 'route', href: '/manager/laporan?tab=shift_gaji', ctaLabel: 'Lihat Serah Terima Shift' },
    priority: 8,
  },
  {
    id: 'mgr-rekap-kasir',
    scope: 'MANAGER',
    category: 'LAPORAN',
    title: 'Rekap Kinerja dan Omzet Per Kasir',
    subtitle: 'Lihat jumlah transaksi, total omzet, dan performa penjualan tiap mahasiswa kasir.',
    keywords: ['rekap', 'kasir', 'performa', 'penjualan', 'mahasiswa', 'transaksi'],
    phrases: ['rekap kasir'],
    steps: [
      'Buka tab Rekap Per Kasir pada halaman Laporan.',
      'Pilih periode tanggal untuk membandingkan kontribusi transaksi setiap kasir.',
    ],
    target: { type: 'route', href: '/manager/laporan?tab=rekap_kasir', ctaLabel: 'Buka Rekap Kasir' },
    buildTarget: (slots) => ({
      type: 'route',
      href: buildLaporanUrl('rekap_kasir', slots),
      ctaLabel: 'Buka Rekap Kasir',
    }),
    priority: 6,
  },
  {
    id: 'mgr-tutup-buku-mod',
    scope: 'MANAGER',
    category: 'PANDUAN',
    title: 'Tutup Buku Harian dan Sesi Manager on Duty (MOD)',
    subtitle: 'Mulai sesi MOD di header dan kunci pencatatan keuangan harian melalui Tutup Buku.',
    keywords: ['tutup', 'buku', 'mod', 'duty', 'piket', 'closing', 'kunci', 'harian'],
    phrases: ['tutup buku', 'manager on duty'],
    steps: [
      'Klik tombol Mulai Sesi di sudut kanan atas header untuk mengaktifkan status MOD hari ini.',
      'Buka halaman Laporan lalu tekan tombol Tutup Buku di kanan atas halaman.',
      'Verifikasi angka omzet tunai, QRIS, dan selisih laci sebelum mengunci tanggal buku.',
    ],
    target: { type: 'route', href: '/manager/laporan?tab=keuangan', ctaLabel: 'Buka Tutup Buku' },
    priority: 8,
  },
  {
    id: 'mgr-void-transaksi',
    scope: 'MANAGER',
    category: 'PANDUAN',
    title: 'Batalkan Transaksi (VOID) dan Pulihkan Stok',
    subtitle: 'Membatalkan transaksi batal beli dengan pengembalian stok otomatis dan catatan audit.',
    keywords: ['void', 'batal', 'transaksi', 'cancel', 'invoice', 'struk'],
    phrases: ['batal transaksi', 'batalkan transaksi'],
    steps: [
      'Buka halaman Laporan lalu gulir ke daftar Riwayat Transaksi Terbaru.',
      'Cari nomor invoice yang dibatalkan, lalu klik tombol Void pada baris transaksi tersebut.',
      'Isi alasan pembatalan dengan jelas dan konfirmasi agar stok kembali otomatis.',
    ],
    target: { type: 'route', href: '/manager/laporan?tab=keuangan', ctaLabel: 'Cari Transaksi' },
    priority: 7,
  },
  {
    id: 'mgr-qris-rekon',
    scope: 'MANAGER',
    category: 'LAPORAN',
    title: 'Rekonsiliasi Transaksi QRIS dan Pengaturan QR',
    subtitle: 'Cocokkan total QRIS sistem dengan mutasi masuk rekening bank dan atur gambar QR toko.',
    keywords: ['qris', 'qrish', 'qr', 'bank', 'mandiri', 'livin', 'rekon', 'rekonsiliasi', 'transfer'],
    phrases: ['rekonsiliasi qris', 'transaksi qris'],
    steps: [
      'Buka tab Transaksi QRIS di halaman Laporan untuk membandingkan nominal kasir dan bank.',
      'Masukkan nominal kredit rekening bank pada tanggal terkait lalu simpan status kecocokan.',
      'Untuk mengganti gambar QRIS statis, buka menu Pengaturan QRIS.',
    ],
    target: { type: 'route', href: '/manager/laporan?tab=transaksi_qris', ctaLabel: 'Buka Transaksi QRIS' },
    priority: 7,
  },
  {
    id: 'mgr-qris-settings',
    scope: 'MANAGER',
    category: 'MENU',
    title: 'Upload dan Atur Gambar QRIS Toko',
    subtitle: 'Perbarui gambar QRIS pembayaran, nama bank, dan nama rekening penerima Wiramart.',
    keywords: ['qris', 'upload', 'gambar', 'kode', 'rekening', 'bank'],
    steps: [
      'Buka halaman Pengaturan QRIS Manager.',
      'Unggah gambar QRIS resmi terbaru dan aktifkan status pembayaran QRIS.',
    ],
    target: { type: 'route', href: '/manager/qris', ctaLabel: 'Buka Pengaturan QRIS' },
    priority: 5,
  },
  {
    id: 'mgr-mutasi-stok',
    scope: 'MANAGER',
    category: 'LAPORAN',
    title: 'Laporan Mutasi Stok dan Jejak Transaksi',
    subtitle: 'Telusuri stok awal, barang masuk, penjualan keluar, koreksi opname, dan stok akhir.',
    keywords: ['mutasi', 'stok', 'riwayat', 'histori', 'opname', 'log', 'jejak'],
    phrases: ['mutasi stok', 'riwayat stok'],
    steps: [
      'Buka tab Stok dan Log di halaman Laporan Manager.',
      'Pilih rentang tanggal untuk melihat pergerakan stok per produk secara kronologis.',
    ],
    target: { type: 'route', href: '/manager/laporan?tab=mutasi_stok', ctaLabel: 'Buka Mutasi Stok' },
    priority: 7,
  },
  {
    id: 'mgr-fefo-approval',
    scope: 'MANAGER',
    category: 'OPERASIONAL',
    title: 'Radar FEFO: Diskon, Pemusnahan, dan Retur Parsial Kedaluwarsa',
    subtitle: 'Setujui diskon cepat atau jalankan pemusnahan dan retur 1 langkah (termasuk parsial 1 unit) di tab FEFO.',
    keywords: ['fefo', 'exp', 'expired', 'ed', 'basi', 'kedaluwarsa', 'kadaluarsa', 'diskon', 'obral', 'batch', 'musnahkan', 'retur', 'parsial', 'rusak', 'bocor'],
    phrases: ['barang exp', 'barang basi', 'radar fefo', 'dibuang langsung', 'buang langsung', 'barang rusak', 'retur ke supplier'],
    steps: [
      'Buka tab Peringatan Kedaluwarsa (FEFO) pada halaman Persetujuan Barang Masuk.',
      'Manager maupun Admin Shift dapat memutuskan Diskon FEFO (barcode diskon aktif otomatis) atau memilih Setujui dan jalankan langsung 1 langkah untuk Musnahkan / Retur (mendukung jumlah parsial misal 1 unit).',
      'Laporan dari Petugas Gudang di /gudang langsung muncul di antrean FEFO untuk diputuskan.',
    ],
    target: { type: 'route', href: '/manager/gudang-approval?tab=fefo', ctaLabel: 'Buka Radar FEFO' },
    priority: 9,
    quickShortcut: true,
  },
  {
    id: 'mgr-penerimaan-approval',
    scope: 'MANAGER',
    category: 'OPERASIONAL',
    title: 'Persetujuan Barang Masuk Gudang',
    subtitle: 'Verifikasi draft penerimaan stok dan usulan produk baru dari petugas gudang.',
    keywords: ['penerimaan', 'approval', 'persetujuan', 'barang', 'draft', 'gudang', 'acc'],
    phrases: ['barang masuk', 'terima barang', 'persetujuan gudang'],
    steps: [
      'Pastikan sesi Manager on Duty (MOD) hari ini sudah aktif di header.',
      'Buka antrean Persetujuan Barang Masuk lalu perluas rincian item dan harga.',
      'Klik Setujui, Minta Revisi, atau Tolak sesuai hasil pengecekan fisik dan nota.',
    ],
    target: { type: 'route', href: '/manager/gudang-approval?tab=penerimaan', ctaLabel: 'Buka Persetujuan' },
    priority: 8,
  },
  {
    id: 'mgr-setoran-supplier',
    scope: 'MANAGER',
    category: 'LAPORAN',
    title: 'Rekap Setoran Supplier dan Konsinyasi',
    subtitle: 'Hitung unit terjual, sisa stok titipan, dan nominal yang wajib disetorkan ke pemasok.',
    keywords: ['setoran', 'setor', 'supplier', 'suplier', 'pemasok', 'titipan', 'konsinyasi', 'mitra'],
    phrases: ['setoran supplier', 'setor supplier', 'setor suplier'],
    steps: [
      'Buka tab Rekap Supplier pada halaman Laporan Manager.',
      'Pilih nama pemasok dan rentang tanggal untuk melihat total penjualan serta nominal setoran.',
    ],
    target: { type: 'route', href: '/manager/laporan?tab=rekap_supplier', ctaLabel: 'Buka Setoran Supplier' },
    priority: 8,
  },
  {
    id: 'mgr-suppliers-db',
    scope: 'MANAGER',
    category: 'MENU',
    title: 'Database Pemasok dan Distributor Gudang',
    subtitle: 'Tambah, ubah, atau cari nomor kontak pemasok aktif Wiramart.',
    keywords: ['supplier', 'suplier', 'pemasok', 'distributor', 'kontak', 'daftar'],
    steps: [
      'Buka tab Pemasok pada halaman Persetujuan Gudang.',
      'Gunakan kotak pencarian atau tombol Tambah Pemasok untuk memperbarui data kontak.',
    ],
    target: { type: 'route', href: '/manager/gudang-approval?tab=suppliers', ctaLabel: 'Buka Data Pemasok' },
    priority: 6,
  },
  {
    id: 'mgr-nota-belanja',
    scope: 'MANAGER',
    category: 'OPERASIONAL',
    title: 'Arsip Nota Belanja, Faktur, dan Operasional',
    subtitle: 'Kelola bukti foto nota belanja stok, reseller, biaya operasional, dan verifikasi nominal.',
    keywords: ['nota', 'belanja', 'faktur', 'kwitansi', 'kuitansi', 'bon', 'bukti', 'arsip'],
    phrases: ['nota belanja'],
    steps: [
      'Buka menu Nota Belanja untuk melihat galeri bukti pembelian dan biaya operasional.',
      'Gunakan tombol Tambah Nota untuk mengunggah foto bukti baru beserta kategori biayanya.',
      'Tandai nota sebagai terverifikasi setelah dicocokkan dengan kas atau stok masuk.',
    ],
    target: { type: 'route', href: '/manager/nota-belanja', ctaLabel: 'Buka Nota Belanja' },
    priority: 8,
  },
  {
    id: 'mgr-produk-katalog',
    scope: 'MANAGER',
    category: 'MENU',
    title: 'Katalog Produk, Harga, dan Batch Stok',
    subtitle: 'Kelola daftar produk aktif, HPP, harga jual, koreksi stok, dan tanggal kedaluwarsa batch.',
    keywords: ['produk', 'katalog', 'barang', 'jedai', 'harga', 'stok', 'batch', 'tambah', 'edit'],
    phrases: ['produk jedai', 'tambah produk'],
    steps: [
      'Buka menu Produk lalu ketik nama atau scan barcode barang pada kolom pencarian.',
      'Klik Edit untuk mengubah harga atau klik Stok untuk koreksi opname.',
      'Pindah ke tab Batch Stok untuk memantau tanggal kedaluwarsa tiap batch.',
    ],
    target: { type: 'route', href: '/manager/produk', ctaLabel: 'Buka Katalog Produk' },
    buildTarget: (slots) => ({
      type: 'route',
      href: slots.liveQuery
        ? `/manager/produk?q=${encodeURIComponent(slots.liveQuery)}`
        : '/manager/produk',
      ctaLabel: slots.liveQuery ? `Cari "${slots.liveQuery}" di Produk` : 'Buka Katalog Produk',
    }),
    priority: 8,
    quickShortcut: true,
  },
  {
    id: 'mgr-non-makanan',
    scope: 'MANAGER',
    category: 'PANDUAN',
    title: 'Input Produk Non-Makanan atau ATK Tanpa Tanggal Kedaluwarsa',
    subtitle: 'Kebijakan expiryPolicy: produk konsumsi wajib ED, sedangkan aksesoris atau ATK seperti Jedai boleh tanpa ED.',
    keywords: ['nonmakanan', 'tanpa', 'jedai', 'aksesoris', 'pulpen', 'bolpoin', 'produk', 'katalog', 'expired'],
    phrases: ['tanpa expired', 'tanpa exp', 'tanpa tanggal expired', 'tanpa ed', 'non makanan'],
    steps: [
      'Pastikan kategori produk dipilih ke kategori non-kuliner atau ATK (bukan makanan/minuman/obat).',
      'Centang opsi Tanpa Tanggal Kedaluwarsa pada formulir Tambah Produk atau Restock di Portal Gudang.',
      'Simpan produk seperti biasa agar langsung aktif dijual di POS kasir.',
    ],
    target: { type: 'route', href: '/manager/produk', ctaLabel: 'Buka Katalog Produk' },
    buildTarget: (slots) => ({
      type: 'route',
      href: slots.liveQuery
        ? `/manager/produk?q=${encodeURIComponent(slots.liveQuery)}`
        : '/manager/produk',
      ctaLabel: slots.liveQuery ? `Cari "${slots.liveQuery}" di Produk` : 'Buka Katalog Produk',
    }),
    priority: 9,
  },
  {
    id: 'mgr-restock-barcode',
    scope: 'MANAGER',
    category: 'OPERASIONAL',
    title: 'Restock Barcode Cepat (Manager)',
    subtitle: 'Scan barcode produk untuk menambah stok masuk secara cepat di portal Manager.',
    keywords: ['restock', 'restok', 'barcode', 'scan', 'kamera', 'tambah', 'stok'],
    steps: [
      'Buka menu Restock Barcode lalu arahkan scanner atau kamera ke barcode produk.',
      'Masukkan jumlah tambahan stok serta tanggal kedaluwarsa lalu simpan.',
    ],
    target: { type: 'route', href: '/manager/restock', ctaLabel: 'Buka Restock Barcode' },
    priority: 6,
  },
  {
    id: 'mgr-portal-gudang',
    scope: 'MANAGER',
    category: 'OPERASIONAL',
    title: 'Portal Gudang, Restok Langsung, dan Bonus Supplier',
    subtitle: 'Akses langsung antarmuka Gudang untuk restok, input bonus gratis supplier, dan edit batch ED.',
    keywords: ['gudang', 'restok', 'bonus', 'gratis', 'supplier', 'batch', 'ed', 'inventori'],
    phrases: ['bonus gratis', 'bonus supplier', 'edit ed'],
    steps: [
      'Buka Portal Gudang dari menu Produk dan Gudang.',
      'Cari produk tujuan lalu tekan tombol Restock untuk mengisi qty beli dan qty bonus gratis.',
      'Gunakan tombol Edit untuk memperbarui tanggal kedaluwarsa multi-batch.',
    ],
    target: { type: 'route', href: '/gudang', ctaLabel: 'Buka Portal Gudang' },
    priority: 7,
  },
  {
    id: 'mgr-pesanan-online',
    scope: 'MANAGER',
    category: 'OPERASIONAL',
    title: 'Pesanan Online dan Pengantaran Kampus (Delivery)',
    subtitle: 'Konfirmasi pembayaran transfer atau QRIS pesanan online dan tugaskan runner pengantar.',
    keywords: ['pesanan', 'online', 'delivery', 'order', 'antar', 'runner', 'cs', 'pembeli'],
    phrases: ['pesanan online', 'order online'],
    steps: [
      'Buka menu Pesanan Online untuk melihat daftar pesanan baru menunggu verifikasi.',
      'Cek bukti pembayaran lalu klik Konfirmasi dan pilih petugas pengantar (CS).',
      'Pesanan selesai otomatis setelah pembeli menyerahkan PIN 6 digit saat serah terima.',
    ],
    target: { type: 'route', href: '/manager/pesanan-online', ctaLabel: 'Buka Pesanan Online' },
    priority: 7,
  },
  {
    id: 'mgr-karyawan-pin',
    scope: 'MANAGER',
    category: 'PANDUAN',
    title: 'Data Karyawan, Ketua Shift, Buat PIN Perdana, dan Reset PIN',
    subtitle: 'Kelola daftar mahasiswa aktif, atur jabatan, buat PIN perdana CS, serta reset PIN yang lupa.',
    keywords: ['karyawan', 'mahasiswa', 'pin', 'lupa', 'perdana', 'buat', 'reset', 'ketua', 'shift', 'tim'],
    phrases: ['lupa pin', 'buat pin', 'reset pin', 'belum punya pin', 'pin perdana'],
    steps: [
      'Buka menu Karyawan dan cari nama atau NIM mahasiswa yang bersangkutan.',
      'Bila mahasiswa atau CS Pelayan belum punya PIN, modal Izin Mandiri otomatis menampilkan form verifikasi identitas dan tombol Buat PIN & Kirim Izin (atau bisa buat saat login kasir).',
      'Bila mahasiswa lupa PIN lama, klik Kelola PIN atau Reset PIN di menu Karyawan.',
    ],
    target: { type: 'route', href: '/manager/karyawan', ctaLabel: 'Buka Data Karyawan' },
    priority: 8,
  },
  {
    id: 'mgr-reset-sesi',
    scope: 'MANAGER',
    category: 'PANDUAN',
    title: 'Reset Sesi Kasir Nyangkut dan Lockout Salah PIN 5x',
    subtitle: 'Buka kembali akses mahasiswa jika salah PIN 5 kali (terkunci 15 menit) atau sesi login nyangkut.',
    keywords: ['reset', 'sesi', 'lockout', 'lock', 'terkunci', 'nyangkut', 'pin', 'karyawan'],
    phrases: ['reset sesi', 'sesi nyangkut', 'akun terkunci', 'salah pin'],
    steps: [
      'Salah memasukkan PIN 5 kali berturut-turut otomatis mengunci akses selama 15 menit demi keamanan.',
      'Buka menu Karyawan, cari nama mahasiswa terkait, lalu klik tombol Reset Sesi bila sesi tersangkut di perangkat lain.',
      'Jika mahasiswa lupa PIN, lakukan Reset PIN di baris karyawan yang sama.',
    ],
    target: { type: 'route', href: '/manager/karyawan', ctaLabel: 'Reset Sesi di Karyawan' },
    priority: 9,
  },
  {
    id: 'mgr-jadwal',
    scope: 'MANAGER',
    category: 'MENU',
    title: 'Jadwal Shift Mingguan',
    subtitle: 'Atur pembagian slot piket pagi dan siang mahasiswa dari Senin sampai Sabtu.',
    keywords: ['jadwal', 'shift', 'mingguan', 'slot', 'piket', 'senin'],
    steps: [
      'Buka menu Jadwal Shift untuk melihat susunan slot piket per hari.',
      'Tambahkan atau ubah penugasan mahasiswa pada slot pagi maupun siang.',
    ],
    target: { type: 'route', href: '/manager/jadwal', ctaLabel: 'Buka Jadwal Shift' },
    priority: 6,
  },
  {
    id: 'mgr-absensi-izin',
    scope: 'MANAGER',
    category: 'PANDUAN',
    title: 'Absensi, Izin Sakit (PIN Perdana CS), dan Koreksi Presensi',
    subtitle: 'Pantau rekap disiplin mahasiswa, input buku manual, izin mandiri termasuk buat PIN perdana CS, dan absen IT.',
    keywords: ['absen', 'absensi', 'presensi', 'izin', 'ijin', 'sakit', 'it', 'cara', 'disiplin', 'telat', 'bolos', 'koreksi', 'perdana'],
    phrases: ['absen it', 'cara absen', 'izin sakit', 'ijin sakit', 'belum punya pin', 'ga ada pin', 'pin perdana'],
    steps: [
      'Mahasiswa melakukan absen mandiri di Kiosk atau lewat Izin Mandiri di halaman login kasir (bila CS belum punya PIN, form PIN baru muncul otomatis dengan tombol Buat PIN & Kirim Izin).',
      'Buka menu Absensi tab Log Presensi untuk memverifikasi status hadir, telat, atau izin sakit.',
      'Klik tombol Input Manual atau Koreksi bila perlu mencocokkan dengan buku absensi fisik.',
    ],
    target: { type: 'route', href: '/manager/absensi?view=logs', ctaLabel: 'Buka Absensi' },
    priority: 9,
    quickShortcut: true,
  },
  {
    id: 'mgr-bagi-hasil',
    scope: 'MANAGER',
    category: 'LAPORAN',
    title: 'Perhitungan Bagi Hasil 50:50 Mahasiswa',
    subtitle: 'Lihat kalkulasi pool mahasiswa 50 persen dari laba kotor dikurangi biaya operasional.',
    keywords: ['bagi', 'hasil', '50', 'gaji', 'pool', 'mahasiswa', 'absensi', 'payroll'],
    phrases: ['bagi hasil'],
    steps: [
      'Buka menu Absensi lalu pilih tab Bagi Hasil.',
      'Tinjau alokasi bagi hasil per kelompok shift berdasarkan kehadiran aktif.',
    ],
    target: { type: 'route', href: '/manager/absensi?tab=bagi_hasil', ctaLabel: 'Buka Bagi Hasil' },
    priority: 8,
  },
  {
    id: 'mgr-swap-shift',
    scope: 'MANAGER',
    category: 'OPERASIONAL',
    title: 'Riwayat dan Persetujuan Tukar Shift (Badal)',
    subtitle: 'Tinjau pengajuan tukar shift antar mahasiswa dan pahami efek permanen pada jadwal.',
    keywords: ['swap', 'tukar', 'tuker', 'shift', 'badal', 'pengganti', 'pindah'],
    phrases: ['tuker shift', 'tukar shift'],
    steps: [
      'Buka menu Riwayat Tukar Shift untuk melihat pengajuan yang menunggu persetujuan.',
      'Periksa kesepakatan kedua mahasiswa dan alasan perpindahan jadwal.',
      'Klik Setujui atau Tolak. Ingat bahwa swap mengubah template jadwal berulang per hari.',
    ],
    target: { type: 'route', href: '/manager/swap-request', ctaLabel: 'Buka Tukar Shift' },
    priority: 8,
  },
  {
    id: 'mgr-akun-uji-staging',
    scope: 'MANAGER',
    category: 'PANDUAN',
    title: 'Isolasi Akun Uji (Testing) dan Panduan Demo ke Dosen',
    subtitle: 'Mengapa akun uji tidak masuk laporan, blokir HTTP 403 di produksi, dan cara demo aman di Staging.',
    keywords: ['testing', 'test', 'uji', 'dummy', 'isolasi', 'staging', 'demo', 'najmu', '403'],
    phrases: ['akun testing', 'akun uji', 'demo dosen', 'tidak muncul di laporan'],
    steps: [
      'Akun bertanda uji (is_test_account) disaring otomatis dari seluruh laporan, absensi, slip gaji, dan ekspor Excel agar angka resmi tetap 100 persen bersih.',
      'Di server produksi live, mutasi transaksi dan gudang oleh akun uji diblokir otomatis (HTTP 403) demi mencegah data uji mencemari pembukuan.',
      'Untuk uji fitur atau demo kepada dosen, jalankan di lingkungan Staging menggunakan akun QA Staging.',
    ],
    target: { type: 'route', href: '/manager/karyawan', ctaLabel: 'Cek Daftar Karyawan' },
    priority: 9,
  },
  {
    id: 'mgr-pengaturan',
    scope: 'MANAGER',
    category: 'MENU',
    title: 'Pengaturan Sistem, Toko, Margin, Backup Database, dan Maintenance',
    subtitle: 'Atur identitas struk toko, toleransi keterlambatan, batas stok kritis, backup/restore DB, dan mode perbaikan.',
    keywords: ['pengaturan', 'setting', 'sistem', 'toko', 'struk', 'margin', 'toleransi', 'maintenance', 'backup', 'restore', 'database'],
    steps: [
      'Buka menu Pengaturan dari sidebar atau ikon kunci pas di header.',
      'Ubah parameter operasional toko atau jalankan backup database lalu klik Simpan Perubahan.',
    ],
    target: { type: 'route', href: '/manager/pengaturan', ctaLabel: 'Buka Pengaturan' },
    priority: 6,
  },
];

// =============================================================
// 2. KATALOG ADMIN SHIFT (HANYA /admin/* dan /gudang)
// HARAM: /manager/*, keuangan, export, pengaturan, QRIS, restock barcode,
//        HPP, laba, bagi hasil, atau target saldo laci shift aktif.
// =============================================================
const ADMIN_SHIFT_CATALOG: readonly SearchKnowledgeEntry[] = [
  {
    id: 'adm-dashboard',
    scope: 'ADMIN_SHIFT',
    category: 'MENU',
    title: 'Dashboard Operasional Admin Shift',
    subtitle: 'Pantau ringkasan operasional harian, status shift kasir aktif, dan pesanan masuk.',
    keywords: ['dashboard', 'ringkasan', 'beranda', 'utama', 'monitor', 'shift'],
    steps: [
      'Buka Dashboard Admin Shift untuk melihat daftar shift aktif dan pesanan online terbaru.',
      'Gunakan pintasan kartu untuk langsung menindaklanjuti antrean operasional harian.',
    ],
    target: { type: 'route', href: '/admin/dashboard', ctaLabel: 'Buka Dashboard' },
    priority: 5,
    quickShortcut: true,
  },
  {
    id: 'adm-pesanan-online',
    scope: 'ADMIN_SHIFT',
    category: 'OPERASIONAL',
    title: 'Pesanan Online dan Pengantaran (Delivery)',
    subtitle: 'Verifikasi pesanan masuk, konfirmasi kesiapan barang, dan tugaskan petugas pengantar.',
    keywords: ['pesanan', 'online', 'delivery', 'order', 'antar', 'runner', 'cs'],
    phrases: ['pesanan online', 'order online'],
    steps: [
      'Buka menu Pesanan Online untuk melihat antrean pesanan yang menunggu konfirmasi.',
      'Verifikasi bukti bayar lalu tetapkan petugas pengantar (CS).',
      'Pastikan pembeli memberikan PIN 6 digit saat pesanan diserahkan.',
    ],
    target: { type: 'route', href: '/admin/pesanan-online', ctaLabel: 'Buka Pesanan Online' },
    priority: 8,
    quickShortcut: true,
  },
  {
    id: 'adm-produk',
    scope: 'ADMIN_SHIFT',
    category: 'MENU',
    title: 'Katalog Produk, Stok, dan Batch Kedaluwarsa',
    subtitle: 'Cari produk, perbarui data katalog, koreksi stok fisik, dan pantau batch kedaluwarsa.',
    keywords: ['produk', 'katalog', 'barang', 'jedai', 'stok', 'batch', 'barcode', 'opname', 'edit'],
    phrases: ['produk jedai', 'cari produk'],
    steps: [
      'Buka menu Produk lalu ketik nama atau barcode barang pada kolom pencarian.',
      'Gunakan tab Batch Stok untuk memantau tanggal kedaluwarsa setiap produk.',
      'Klik tombol Stok untuk mencatat penyesuaian stok fisik bila terjadi perbedaan.',
    ],
    target: { type: 'route', href: '/admin/produk', ctaLabel: 'Buka Produk' },
    buildTarget: (slots) => ({
      type: 'route',
      href: slots.liveQuery
        ? `/admin/produk?q=${encodeURIComponent(slots.liveQuery)}`
        : '/admin/produk',
      ctaLabel: slots.liveQuery ? `Cari "${slots.liveQuery}" di Produk` : 'Buka Produk',
    }),
    priority: 9,
    quickShortcut: true,
  },
  {
    id: 'adm-non-makanan',
    scope: 'ADMIN_SHIFT',
    category: 'PANDUAN',
    title: 'Input Produk Non-Makanan atau ATK Tanpa Tanggal Kedaluwarsa',
    subtitle: 'Cara memasukkan barang non-kuliner seperti Jedai, pulpen, atau aksesoris tanpa tanggal ED.',
    keywords: ['nonmakanan', 'tanpa', 'jedai', 'aksesoris', 'pulpen', 'bolpoin', 'produk', 'katalog', 'expired'],
    phrases: ['tanpa expired', 'tanpa exp', 'tanpa tanggal expired', 'tanpa ed', 'non makanan'],
    steps: [
      'Buka Portal Gudang lalu tekan Tambah Produk Baru atau Restock pada produk terkait.',
      'Pilih kategori non-kuliner atau ATK lalu centang opsi Tanpa Tanggal Kedaluwarsa.',
      'Simpan formulir agar stok barang segera aktif di katalog dan POS.',
    ],
    target: { type: 'route', href: '/gudang', ctaLabel: 'Buka Portal Gudang' },
    priority: 9,
  },
  {
    id: 'adm-portal-gudang',
    scope: 'ADMIN_SHIFT',
    category: 'OPERASIONAL',
    title: 'Portal Gudang, Restok Langsung, dan Bonus Supplier',
    subtitle: 'Backup operasional gudang untuk restok, input bonus gratis supplier, dan edit batch ED.',
    keywords: ['gudang', 'restok', 'restock', 'bonus', 'gratis', 'supplier', 'ed', 'batch', 'barang'],
    phrases: ['bonus gratis', 'bonus supplier', 'barang masuk', 'edit ed'],
    steps: [
      'Buka Portal Gudang untuk mengakses inventori stok dan tab penerimaan harian.',
      'Tekan tombol Restock pada produk terkait untuk menambah qty beli beserta bonus gratis supplier.',
      'Gunakan tombol Edit pada produk untuk memperbarui tanggal kedaluwarsa multi-batch.',
    ],
    target: { type: 'route', href: '/gudang', ctaLabel: 'Buka Portal Gudang' },
    priority: 8,
    quickShortcut: true,
  },
  {
    id: 'adm-penerimaan',
    scope: 'ADMIN_SHIFT',
    category: 'OPERASIONAL',
    title: 'Persetujuan Barang Masuk Gudang',
    subtitle: 'Tinjau daftar pengajuan penerimaan barang dan usulan produk baru dari gudang.',
    keywords: ['penerimaan', 'approval', 'persetujuan', 'barang', 'draft', 'gudang'],
    phrases: ['barang masuk', 'terima barang'],
    steps: [
      'Buka menu Persetujuan Barang Masuk pada tab Penerimaan.',
      'Periksa kesesuaian jumlah fisik barang dan keterangan nota dari petugas gudang.',
    ],
    target: { type: 'route', href: '/admin/gudang-approval?tab=penerimaan', ctaLabel: 'Buka Penerimaan' },
    priority: 8,
  },
  {
    id: 'adm-fefo',
    scope: 'ADMIN_SHIFT',
    category: 'OPERASIONAL',
    title: 'Radar FEFO: Keputusan Diskon, Pemusnahan, dan Retur 1 Langkah',
    subtitle: 'Putuskan Diskon FEFO atau jalankan Musnahkan dan Retur 1 langkah (termasuk parsial 1 unit) di tab FEFO.',
    keywords: ['fefo', 'exp', 'expired', 'ed', 'basi', 'kedaluwarsa', 'kadaluarsa', 'diskon', 'batch', 'musnahkan', 'retur', 'parsial', 'rusak', 'bocor'],
    phrases: ['barang exp', 'barang basi', 'radar fefo', 'dibuang langsung', 'buang langsung', 'barang rusak', 'retur ke supplier'],
    steps: [
      'Buka tab Peringatan Kedaluwarsa (FEFO) di menu Persetujuan Barang Masuk.',
      'Admin Shift dapat memutuskan Diskon FEFO maupun mengaktifkan Setujui dan jalankan langsung 1 langkah untuk Musnahkan atau Retur Pemasok (mendukung jumlah parsial misal 1 unit).',
      'Jika Petugas Gudang menemukan barang di rak, arahkan melapor dari tab FEFO di Portal Gudang agar segera muncul di sini.',
    ],
    target: { type: 'route', href: '/admin/gudang-approval?tab=fefo', ctaLabel: 'Buka Radar FEFO' },
    priority: 9,
    quickShortcut: true,
  },
  {
    id: 'adm-suppliers',
    scope: 'ADMIN_SHIFT',
    category: 'MENU',
    title: 'Daftar Pemasok Gudang',
    subtitle: 'Lihat dan kelola kontak distributor serta mitra pemasok barang Wiramart.',
    keywords: ['supplier', 'suplier', 'pemasok', 'distributor', 'kontak'],
    steps: [
      'Buka tab Pemasok pada halaman Persetujuan Barang Masuk.',
      'Cari nama pemasok untuk memeriksa nomor telepon dan catatan pengiriman.',
    ],
    target: { type: 'route', href: '/admin/gudang-approval?tab=suppliers', ctaLabel: 'Buka Data Pemasok' },
    priority: 6,
  },
  {
    id: 'adm-biaya-atk-shift',
    scope: 'ADMIN_SHIFT',
    category: 'PANDUAN',
    title: 'Input Biaya ATK, Kresek, dan Galon saat Tutup Shift',
    subtitle: 'Catat pengeluaran kecil toko lewat tombol Tambah Biaya ATK di dialog Tutup Kasir agar laci tidak tekor.',
    keywords: ['biaya', 'atk', 'kresek', 'plastik', 'lakban', 'galon', 'pengeluaran', 'tutup', 'shift', 'kasir', 'operasional'],
    phrases: ['biaya atk', 'beli kresek', 'beli galon'],
    steps: [
      'Minta kasir menekan tombol Tambah Biaya ATK di dalam dialog Tutup Kasir (membuka form Kas Keluar kategori Biaya ATK).',
      'Catatan Biaya ATK otomatis diperhitungkan pada kas fisik laci sehingga kasir tidak terhitung minus.',
      'Foto bukti struk pembelian ATK tetap diunggah ke menu Nota Belanja sebagai arsip.',
    ],
    target: { type: 'route', href: '/admin/nota-belanja', ctaLabel: 'Buka Arsip Nota Belanja' },
    priority: 9,
  },
  {
    id: 'adm-nota-belanja',
    scope: 'ADMIN_SHIFT',
    category: 'OPERASIONAL',
    title: 'Arsip Nota Belanja dan Bukti Operasional',
    subtitle: 'Unggah foto bukti nota belanja stok, kiriman pemasok, dan struk pengeluaran toko.',
    keywords: ['nota', 'belanja', 'faktur', 'kwitansi', 'kuitansi', 'bon', 'arsip'],
    phrases: ['nota belanja'],
    steps: [
      'Buka menu Nota Belanja pada portal Admin Shift.',
      'Klik Tambah Nota, pilih kategori Operasional atau Belanja Stok, lalu unggah foto bukti.',
      'Isi nama toko serta keterangan barang agar mudah diverifikasi Manager.',
    ],
    target: { type: 'route', href: '/admin/nota-belanja', ctaLabel: 'Buka Nota Belanja' },
    priority: 8,
  },
  {
    id: 'adm-setoran-supplier',
    scope: 'ADMIN_SHIFT',
    category: 'OPERASIONAL',
    title: 'Rekap Setoran Supplier dan Titipan',
    subtitle: 'Pantau jumlah unit terjual dan sisa stok barang milik pemasok atau mitra titipan.',
    keywords: ['setoran', 'setor', 'supplier', 'suplier', 'pemasok', 'titipan', 'konsinyasi', 'mitra'],
    phrases: ['setoran supplier', 'setor supplier', 'setor suplier'],
    steps: [
      'Buka menu Setoran Supplier untuk melihat daftar barang titipan per pemasok.',
      'Cocokkan sisa stok fisik di rak sebelum melakukan penyerahan barang atau laporan ke pemasok.',
    ],
    target: { type: 'route', href: '/admin/setoran-supplier', ctaLabel: 'Buka Setoran Supplier' },
    priority: 8,
  },
  {
    id: 'adm-ubah-metode-bayar',
    scope: 'ADMIN_SHIFT',
    category: 'PANDUAN',
    title: 'Ubah Metode Bayar Salah Input (Tunai ke QRIS atau Sebaliknya)',
    subtitle: 'Langkah memperbaiki transaksi non-split salah pilih Tunai atau QRIS di modal struk atau Rekap Kasir.',
    keywords: ['metode', 'bayar', 'tunai', 'cash', 'qris', 'qrish', 'koreksi', 'transaksi', 'riwayat', 'rekap'],
    phrases: ['salah input qris', 'qris masuk cash', 'qris masuk tunai', 'ubah metode bayar', 'ubah tunai ke qris', 'salah metode bayar'],
    steps: [
      'Selama shift kasir masih aktif, buka modal struk transaksi di POS atau masuk ke halaman Rekap Kasir.',
      'Klik tombol Salah Klik? Ubah ke QRIS/Tunai (atau Ubah ke QRIS/Tunai di Rekap Kasir) lalu konfirmasi perubahan metode bayar.',
      'Perubahan berlaku untuk transaksi non-split selesai agar total Tunai dan QRIS di serah terima kas langsung sinkron.',
    ],
    target: { type: 'route', href: '/admin/dashboard', ctaLabel: 'Pantau Shift di Dashboard' },
    priority: 9,
  },
  {
    id: 'adm-karyawan',
    scope: 'ADMIN_SHIFT',
    category: 'PANDUAN',
    title: 'Data Karyawan, Buat PIN Perdana CS, dan Reset Sesi',
    subtitle: 'Cek daftar mahasiswa aktif, NIM, panduan buat PIN perdana saat izin, dan penanganan PIN terkunci.',
    keywords: ['karyawan', 'mahasiswa', 'pin', 'lupa', 'perdana', 'buat', 'reset', 'sesi', 'lockout', 'terkunci', 'nyangkut', 'nim', 'kasir', 'tim'],
    phrases: ['lupa pin', 'buat pin', 'belum punya pin', 'ga ada pin', 'pin perdana', 'reset sesi', 'akun terkunci', 'salah pin'],
    steps: [
      'Buka menu Karyawan untuk melihat status aktif, NIM, dan program studi mahasiswa.',
      'Bila kasir atau CS Pelayan belum memiliki PIN, modal Izin Mandiri otomatis memunculkan form verifikasi identitas dan tombol Buat PIN & Kirim Izin (atau bisa buat saat login kasir).',
      'Bila lupa PIN lama atau sesi terkunci 5x salah PIN (15 menit), koordinasikan dengan Manager untuk reset PIN atau reset sesi.',
    ],
    target: { type: 'route', href: '/admin/karyawan', ctaLabel: 'Lihat Karyawan' },
    priority: 8,
  },
  {
    id: 'adm-jadwal',
    scope: 'ADMIN_SHIFT',
    category: 'MENU',
    title: 'Jadwal Shift Mingguan',
    subtitle: 'Lihat pembagian petugas jaga shift pagi dan siang setiap hari.',
    keywords: ['jadwal', 'shift', 'mingguan', 'slot', 'piket'],
    steps: [
      'Buka menu Jadwal Shift untuk mengecek mahasiswa yang bertugas pada hari ini.',
      'Cocokkan nama petugas dengan kehadiran aktual pada menu Absensi.',
    ],
    target: { type: 'route', href: '/admin/jadwal', ctaLabel: 'Buka Jadwal Shift' },
    priority: 6,
  },
  {
    id: 'adm-absensi-izin',
    scope: 'ADMIN_SHIFT',
    category: 'PANDUAN',
    title: 'Absensi, Izin Sakit (PIN Perdana CS), dan Panduan Presensi',
    subtitle: 'Cek kehadiran mahasiswa, proses izin sakit atau absen IT termasuk buat PIN perdana CS, dan koreksi manual.',
    keywords: ['absen', 'absensi', 'presensi', 'izin', 'ijin', 'sakit', 'it', 'cara', 'disiplin', 'telat', 'bolos', 'koreksi', 'perdana'],
    phrases: ['absen it', 'cara absen', 'izin sakit', 'ijin sakit', 'belum punya pin', 'ga ada pin', 'pin perdana'],
    steps: [
      'Arahkan mahasiswa absen melalui Kiosk atau lewat Izin Mandiri di halaman login kasir (bila CS belum punya PIN, form PIN baru muncul otomatis dengan tombol Buat PIN & Kirim Izin).',
      'Buka menu Absensi tab Log Presensi untuk memeriksa catatan hadir, telat, atau izin hari ini.',
      'Gunakan tombol Input Manual atau Koreksi jika perlu menyinkronkan catatan buku jaga.',
    ],
    target: { type: 'route', href: '/admin/absensi?view=logs', ctaLabel: 'Buka Absensi' },
    priority: 9,
    quickShortcut: true,
  },
  {
    id: 'adm-swap-shift',
    scope: 'ADMIN_SHIFT',
    category: 'OPERASIONAL',
    title: 'Riwayat Tukar Shift dan Badal Mahasiswa',
    subtitle: 'Pantau pengajuan tukar shift antar mahasiswa serta status persetujuan rekan.',
    keywords: ['swap', 'tukar', 'tuker', 'shift', 'badal', 'pengganti', 'pindah'],
    phrases: ['tuker shift', 'tukar shift'],
    steps: [
      'Buka menu Riwayat Tukar Shift untuk melihat pengajuan yang sedang berjalan.',
      'Ingatkan mahasiswa bahwa tukar shift bersifat tetap untuk hari yang sama pada minggu berikutnya.',
    ],
    target: { type: 'route', href: '/admin/swap-request', ctaLabel: 'Buka Tukar Shift' },
    priority: 8,
  },
  {
    id: 'adm-tutup-awal',
    scope: 'ADMIN_SHIFT',
    category: 'PANDUAN',
    title: 'Panduan Tutup Awal Resmi Shift (Izin Kuliah atau Dosen)',
    subtitle: 'Langkah pendampingan kasir yang harus menutup shift lebih cepat karena jadwal kuliah.',
    keywords: ['tutup', 'awal', 'shift', 'kuliah', 'kelas', 'pulang', 'izin', 'kasir'],
    phrases: ['tutup awal', 'pulang cepat', 'ada kelas', 'izin kuliah', 'ijin kuliah'],
    steps: [
      'Minta kasir mencentang opsi Tutup Awal Resmi (Izin Kuliah/Dosen) saat membuka modal Tutup Shift di POS.',
      'Isi keterangan mata kuliah atau izin dosen lalu hitung uang fisik laci memakai kalkulator pecahan.',
      'Kirim format Serah Terima Kas ke grup WA seperti prosedur shift normal.',
    ],
    target: { type: 'route', href: '/admin/dashboard', ctaLabel: 'Pantau Shift di Dashboard' },
    priority: 8,
  },
  {
    id: 'adm-panduan-tutup-shift',
    scope: 'ADMIN_SHIFT',
    category: 'PANDUAN',
    title: 'Panduan Tutup Shift, Bayar Supplier, Tip, dan Serah Terima WA',
    subtitle: 'Langkah hitung fisik laci, catat bayar pemasok dan biaya ATK, tip, serta salin serah terima WA.',
    keywords: ['tutup', 'shift', 'kasir', 'blind', 'tekor', 'selisih', 'minus', 'laci', 'serah', 'terima', 'wa', 'bayar', 'supplier', 'tip', 'kembalian', 'susuk', 'modal', 'cocashier'],
    phrases: ['tutup kasir', 'tutup shift', 'lupa tutup shift', 'bayar supplier', 'pakai uang laci', 'serah terima', 'rekap wa', 'format wa', 'uang tip', 'kembalian belum diambil', 'modal awal', 'jaga berdua'],
    steps: [
      'Catat pembayaran pemasok dari uang laci di menu Kas Keluar kategori Bayar Supplier, dan catat kresek/ATK lewat tombol Tambah Biaya ATK di dialog Tutup Kasir.',
      'Hitung fisik uang kertas dan koin memakai kalkulator pecahan lalu catat tip atau kembalian tertinggal di kolom catatan.',
      'Gunakan masa jeda hitung ulang 5 menit bila selisih, lalu klik Salin Serah Terima WA untuk dikirim ke grup karyawan.',
    ],
    target: { type: 'route', href: '/admin/dashboard', ctaLabel: 'Pantau Shift di Dashboard' },
    priority: 8,
  },
];

// =============================================================
// 3. KATALOG GUDANG (HANYA action /gudang, 100% gudang_action)
// HARAM: /admin/*, /manager/*, HPP, gaji, payroll, laba, VOID.
// =============================================================
const GUDANG_CATALOG: readonly SearchKnowledgeEntry[] = [
  {
    id: 'gdg-semua',
    scope: 'GUDANG',
    category: 'MENU',
    title: 'Daftar Semua Produk Inventori Gudang',
    subtitle: 'Cari produk berdasarkan nama atau barcode untuk cek stok, restok, dan edit batch.',
    keywords: ['semua', 'produk', 'katalog', 'barang', 'jedai', 'inventori', 'stok', 'barcode', 'cari'],
    phrases: ['produk jedai', 'cari produk'],
    steps: [
      'Buka tab Semua Produk di Portal Gudang.',
      'Ketik nama produk atau tekan tombol kamera untuk memindai barcode kemasan.',
    ],
    target: { type: 'gudang_action', action: { tab: 'semua' }, ctaLabel: 'Buka Semua Produk' },
    buildTarget: (slots) => ({
      type: 'gudang_action',
      action: { tab: 'semua', searchQuery: slots.liveQuery || '' },
      ctaLabel: slots.liveQuery ? `Filter "${slots.liveQuery}"` : 'Buka Semua Produk',
    }),
    priority: 8,
    quickShortcut: true,
  },
  {
    id: 'gdg-non-makanan',
    scope: 'GUDANG',
    category: 'PANDUAN',
    title: 'Input Produk Non-Makanan atau ATK Tanpa Tanggal Kedaluwarsa',
    subtitle: 'Cara memasukkan barang non-kuliner seperti Jedai, pulpen, atau aksesoris tanpa tanggal ED.',
    keywords: ['nonmakanan', 'tanpa', 'jedai', 'aksesoris', 'pulpen', 'bolpoin', 'produk', 'expired', 'tambah'],
    phrases: ['tanpa expired', 'tanpa exp', 'tanpa tanggal expired', 'tanpa ed', 'non makanan'],
    steps: [
      'Buka formulir Tambah Produk Baru atau klik Restock pada produk non-makanan terkait.',
      'Pastikan kategori dipilih ke non-kuliner atau ATK lalu centang opsi Tanpa Tanggal Kedaluwarsa.',
      'Simpan formulir agar stok langsung bertambah tanpa terblokir kolom tanggal kedaluwarsa.',
    ],
    target: { type: 'gudang_action', action: { openNewProduct: true }, ctaLabel: 'Buka Form Produk Baru' },
    priority: 9,
  },
  {
    id: 'gdg-kritis',
    scope: 'GUDANG',
    category: 'OPERASIONAL',
    title: 'Produk Stok Kritis dan Menipis',
    subtitle: 'Tampilkan daftar barang dengan sisa stok rendah agar segera diprioritaskan untuk restok.',
    keywords: ['kritis', 'menipis', 'tipis', 'sedikit', 'stok', 'rendah'],
    phrases: ['stok kritis', 'stok menipis'],
    steps: [
      'Pindah ke tab Stok Kritis untuk melihat daftar barang yang hampir habis.',
      'Catat kebutuhan belanja atau langsung klik tombol Restock bila stok baru sudah tiba.',
    ],
    target: { type: 'gudang_action', action: { tab: 'kritis' }, ctaLabel: 'Buka Stok Kritis' },
    priority: 8,
    quickShortcut: true,
  },
  {
    id: 'gdg-habis',
    scope: 'GUDANG',
    category: 'OPERASIONAL',
    title: 'Produk Stok Habis (0 Unit)',
    subtitle: 'Filter produk yang stoknya sudah kosong di rak dan gudang.',
    keywords: ['habis', 'kosong', 'nol', 'stok', 'out'],
    phrases: ['stok habis'],
    steps: [
      'Buka tab Stok Habis untuk melihat seluruh produk bersisa 0 unit.',
      'Gunakan tombol Restock pada produk terkait segera setelah barang datang dari pemasok.',
    ],
    target: { type: 'gudang_action', action: { tab: 'habis' }, ctaLabel: 'Buka Stok Habis' },
    priority: 8,
  },
  {
    id: 'gdg-perishable',
    scope: 'GUDANG',
    category: 'OPERASIONAL',
    title: 'Makanan Basah, Chiller, dan Titipan Harian',
    subtitle: 'Kelola produk konsumsi harian yang wajib habis pada hari yang sama atau tersimpan di chiller.',
    keywords: ['perishable', 'makanan', 'basah', 'harian', 'kue', 'titipan', 'konsinyasi', 'mitra', 'chiller'],
    phrases: ['makanan basah', 'makanan harian'],
    steps: [
      'Buka tab Makanan Harian untuk melihat daftar kue atau makanan basah aktif.',
      'Pastikan tanggal kedaluwarsa diisi sesuai hari berjalan atau tanggal chiller saat menerima titipan pagi.',
    ],
    target: { type: 'gudang_action', action: { tab: 'perishable' }, ctaLabel: 'Buka Makanan Harian' },
    priority: 7,
  },
  {
    id: 'gdg-new-product',
    scope: 'GUDANG',
    category: 'OPERASIONAL',
    title: 'Tambah Produk Baru ke Gudang',
    subtitle: 'Buka formulir input produk atau varian rasa baru lengkap dengan stok awal dan tanggal ED.',
    keywords: ['tambah', 'baru', 'produk', 'varian', 'sku', 'daftar'],
    phrases: ['tambah produk'],
    steps: [
      'Tekan tombol Tambah Produk Baru untuk membuka formulir pendaftaran barang.',
      'Isi nama varian secara spesifik, pilih kategori, satuan, qty awal, serta tanggal kedaluwarsa (atau centang tanpa ED untuk non-makanan).',
      'Simpan formulir agar produk segera masuk katalog operasional.',
    ],
    target: { type: 'gudang_action', action: { openNewProduct: true }, ctaLabel: 'Buka Form Produk Baru' },
    priority: 9,
    quickShortcut: true,
  },
  {
    id: 'gdg-penerimaan',
    scope: 'GUDANG',
    category: 'OPERASIONAL',
    title: 'Penerimaan Barang Masuk dan Draft Pengajuan',
    subtitle: 'Buat draft penerimaan barang dari pemasok dan pantau status verifikasi pengelola.',
    keywords: ['penerimaan', 'barang', 'draft', 'terima', 'kiriman', 'datang', 'kulakan'],
    phrases: ['barang masuk', 'terima barang'],
    steps: [
      'Buka tab Penerimaan untuk membuat draft barang masuk atau memeriksa status pengajuan.',
      'Lengkapi nama pemasok, daftar item, qty, serta tanggal kedaluwarsa tiap batch.',
      'Kirim draft agar tercatat rapi pada riwayat penerimaan gudang.',
    ],
    target: { type: 'gudang_action', action: { tab: 'penerimaan' }, ctaLabel: 'Buka Tab Penerimaan' },
    priority: 9,
    quickShortcut: true,
  },
  {
    id: 'gdg-fefo',
    scope: 'GUDANG',
    category: 'PANDUAN',
    title: 'Radar FEFO: Lapor Kondisi Fisik, Tarik, dan Konfirmasi Parsial',
    subtitle: 'Cek batch H-1 sampai H-7, ajukan tarik atau musnahkan (termasuk parsial 1 unit), lalu konfirmasi pelaksanaan.',
    keywords: ['fefo', 'exp', 'expired', 'ed', 'basi', 'kedaluwarsa', 'kadaluarsa', 'diskon', 'retur', 'musnahkan', 'parsial', 'rusak', 'bocor', 'pecah', 'cacat', 'kondisi', 'fisik', 'lapor', 'laporan'],
    phrases: ['barang exp', 'barang basi', 'radar fefo', 'dibuang langsung', 'buang langsung', 'barang rusak', 'retur ke supplier', 'laporan kondisi fisik'],
    steps: [
      'Buka tab Radar FEFO lalu klik Ajukan Tarik / Musnahkan atau Input Pemeriksaan Fisik pada batch kedaluwarsa atau rusak.',
      'Admin Shift atau Manager dapat langsung mengeksekusi 1 langkah (Setujui dan jalankan langsung) untuk jumlah penuh maupun parsial (misal 1 unit saja).',
      'Jika pengelola menyetujui tanpa eksekusi langsung, klik Konfirmasi Pelaksanaan di tab FEFO ini dan isi jumlah aktual yang ditangani.',
    ],
    target: { type: 'gudang_action', action: { tab: 'fefo' }, ctaLabel: 'Buka Radar FEFO' },
    priority: 10,
    quickShortcut: true,
  },
  {
    id: 'gdg-nota-belanja',
    scope: 'GUDANG',
    category: 'OPERASIONAL',
    title: 'Upload dan Galeri Nota Belanja Pemasok',
    subtitle: 'Unggah foto nota belanja atau faktur kiriman pemasok sebagai arsip fisik gudang.',
    keywords: ['nota', 'belanja', 'faktur', 'kwitansi', 'kuitansi', 'bon', 'upload', 'foto', 'bukti'],
    phrases: ['nota belanja'],
    steps: [
      'Buka tab Nota Belanja di Portal Gudang.',
      'Unggah foto faktur atau nota kiriman dengan jelas beserta nama pemasok dan tanggalnya.',
    ],
    target: { type: 'gudang_action', action: { tab: 'nota_belanja' }, ctaLabel: 'Buka Nota Belanja' },
    priority: 8,
  },
  {
    id: 'gdg-setoran-supplier',
    scope: 'GUDANG',
    category: 'OPERASIONAL',
    title: 'Rekap Setoran Supplier dan Barang Titipan',
    subtitle: 'Cek unit terjual dan sisa stok produk milik pemasok luar untuk pencocokan fisik.',
    keywords: ['setoran', 'setor', 'supplier', 'suplier', 'pemasok', 'titipan', 'konsinyasi', 'rekap'],
    phrases: ['setoran supplier', 'setor supplier', 'setor suplier'],
    steps: [
      'Buka tab Setoran Supplier untuk memantau pergerakan stok produk titipan.',
      'Cocokkan sisa stok sistem dengan jumlah fisik di rak sebelum pemasok mengambil rekap.',
    ],
    target: { type: 'gudang_action', action: { tab: 'setoran_supplier' }, ctaLabel: 'Buka Rekap Supplier' },
    priority: 8,
  },
  {
    id: 'gdg-aktivitas',
    scope: 'GUDANG',
    category: 'MENU',
    title: 'Riwayat Aktivitas dan Mutasi Stok Gudang',
    subtitle: 'Telusuri catatan restok, koreksi stok, dan perpindahan batch terbaru di gudang.',
    keywords: ['aktivitas', 'riwayat', 'histori', 'mutasi', 'log', 'jejak', 'opname'],
    phrases: ['mutasi stok', 'riwayat stok'],
    steps: [
      'Buka tab Riwayat Aktivitas untuk melihat catatan perubahan stok terbaru.',
      'Periksa nama petugas, kode batch, dan keterangan alasan pada tiap baris.',
    ],
    target: { type: 'gudang_action', action: { tab: 'aktivitas' }, ctaLabel: 'Buka Riwayat Aktivitas' },
    priority: 7,
  },
  {
    id: 'gdg-panduan-restok-bonus',
    scope: 'GUDANG',
    category: 'PANDUAN',
    title: 'Panduan Restok Langsung dan Bonus Gratis Supplier',
    subtitle: 'Cara mencatat tambahan stok baru beserta unit bonus gratis dari pemasok tanpa salah hitung.',
    keywords: ['restok', 'restock', 'bonus', 'gratis', 'supplier', 'tambah', 'stok', 'panduan', 'cara'],
    phrases: ['bonus gratis', 'bonus supplier'],
    steps: [
      'Cari produk pada tab Semua Produk lalu klik tombol Restock pada kartu barang.',
      'Isi jumlah barang utama di kolom Qty Masuk dan unit tambahan cuma-cuma di kolom Bonus Gratis.',
      'Masukkan tanggal kedaluwarsa kemasan terbaru serta nama pemasok jika barang titipan, lalu simpan.',
    ],
    target: { type: 'gudang_action', action: { tab: 'semua' }, ctaLabel: 'Mulai Restok di Semua Produk' },
    priority: 9,
  },
  {
    id: 'gdg-panduan-edit-ed',
    scope: 'GUDANG',
    category: 'PANDUAN',
    title: 'Panduan Edit Tanggal Kedaluwarsa Multi-Batch',
    subtitle: 'Perbaiki atau lengkapi tanggal kedaluwarsa (ED) pada satu atau beberapa batch aktif produk.',
    keywords: ['edit', 'ed', 'expired', 'kedaluwarsa', 'batch', 'multi', 'tanggal', 'koreksi', 'panduan'],
    phrases: ['edit ed', 'ganti tanggal ed'],
    steps: [
      'Cari produk pada tab Semua Produk lalu klik tombol Edit atau rincian Batch.',
      'Ubah tanggal kedaluwarsa masing-masing kode batch sesuai label fisik di kemasan.',
      'Klik Simpan Perubahan agar sistem FEFO segera memperbarui prioritas penjualan.',
    ],
    target: { type: 'gudang_action', action: { tab: 'semua' }, ctaLabel: 'Cari Produk untuk Edit ED' },
    priority: 9,
  },
];

export function getKnowledgeCatalog(scope: PortalSearchScope): readonly SearchKnowledgeEntry[] {
  switch (scope) {
    case 'MANAGER':
      return MANAGER_CATALOG;
    case 'ADMIN_SHIFT':
      return ADMIN_SHIFT_CATALOG;
    case 'GUDANG':
      return GUDANG_CATALOG;
  }
}
