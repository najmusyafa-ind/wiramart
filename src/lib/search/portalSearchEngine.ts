// =============================================================
// Smartkasir Perwira — Deterministic Portal Search Engine (v2)
// Pure isomorphic TypeScript (0 DB / 0 Node imports).
// Fitur: anti-ReDoS cap, normalisasi teks, BM25-weighted scoring,
// kamus sinonim & frasa Indonesia, Damerau-Levenshtein terbatas
// (aman anti false-positive kata 4 huruf seperti "ubah" vs "upah"),
// deteksi RBAC negative-intent, ekstraksi slot bulan/NIM/entitas,
// dan SearchBrainAdapter.
// =============================================================

import {
  MONTH_ALIASES,
  PHRASE_SYNONYMS,
  SYNONYM_MAP,
  getKnowledgeCatalog,
  type ExtractedQuerySlots,
  type PortalSearchScope,
  type SearchEntryCategory,
  type SearchKnowledgeEntry,
  type SearchTarget,
} from './portalKnowledgeBase';

export const MAX_QUERY_LENGTH = 120;
export const MAX_QUERY_TOKENS = 12;

export interface PortalSearchResultItem {
  id: string;
  category: SearchEntryCategory;
  title: string;
  subtitle: string;
  steps: readonly string[];
  target: SearchTarget;
  score: number;
  matchedTerms: string[];
}

export interface PortalRestrictedNotice {
  title: string;
  message: string;
}

export interface PortalSearchResponse {
  items: PortalSearchResultItem[];
  slots: ExtractedQuerySlots;
  normalizedQuery: string;
  liveQuery: string;
  elapsedMs: number;
  restrictedNotice?: PortalRestrictedNotice;
}

export interface SearchBrainOptions {
  limit?: number;
  referenceDate?: Date;
}

export interface SearchBrainAdapter {
  readonly name: string;
  search(
    scope: PortalSearchScope,
    rawQuery: string,
    options?: SearchBrainOptions,
  ): PortalSearchResponse;
}

/**
 * Kata percakapan santai WA/kampus yang bukan nama entitas DB dan tidak boleh
 * diproses oleh fuzzy matching (mencegah jebakan seperti "ubah" -> "upah").
 */
const CONVERSATIONAL_FILLER_WORDS = new Set<string>([
  'cara',
  'gimana',
  'bagaimana',
  'gmn',
  'mau',
  'ingin',
  'lihat',
  'liat',
  'buka',
  'cek',
  'cari',
  'menu',
  'halaman',
  'tab',
  'fitur',
  'panduan',
  'tutorial',
  'tolong',
  'tlg',
  'coba',
  'untuk',
  'utk',
  'buat',
  'yang',
  'yg',
  'dan',
  'atau',
  'di',
  'ke',
  'dari',
  'dr',
  'pada',
  'dengan',
  'dgn',
  'sama',
  'tentang',
  'kok',
  'kenapa',
  'knp',
  'ngga',
  'nga',
  'ga',
  'gak',
  'gk',
  'ndak',
  'tidak',
  'tdk',
  'bukan',
  'belum',
  'blm',
  'sudah',
  'sdh',
  'udah',
  'udh',
  'masih',
  'berapa',
  'brp',
  'apa',
  'apakah',
  'siapa',
  'dimana',
  'mana',
  'kapan',
  'kalau',
  'kalo',
  'kl',
  'misal',
  'misalnya',
  'tapi',
  'tp',
  'karena',
  'krn',
  'soalnya',
  'biar',
  'agar',
  'supaya',
  'bisa',
  'gabisa',
  'gbisa',
  'gbs',
  'bro',
  'min',
  'kak',
  'mba',
  'mbak',
  'mas',
  'bu',
  'ibu',
  'pak',
  'bapak',
  'dong',
  'deh',
  'nih',
  'sih',
  'ya',
  'yah',
  'iya',
  'kan',
  'aja',
  'saja',
  'doang',
  'banget',
  'bgt',
  'cuma',
  'cuman',
  'hanya',
  'langsung',
  'dulu',
  'sekarang',
  'skrg',
  'hari',
  'ini',
  'kemarin',
  'kmrn',
  'tadi',
  'semalem',
  'semalam',
  'besok',
  'bulan',
  'minggu',
  'tahun',
  'ada',
  'punya',
  'pakai',
  'pake',
  'pas',
  'saat',
  'waktu',
  'tanpa',
  'nama',
  'akun',
  'orang',
  'anak',
  'muncul',
  'hilang',
  'salah',
  'keliru',
  'kliru',
  'input',
  'masukin',
  'dimasukkin',
  'dimasukin',
  'masuk',
  'keluar',
  'ubah',
  'ngubah',
  'ganti',
  'hapus',
  'nambah',
  'nambahin',
  'bikin',
  'ketik',
  'klik',
  'tekan',
  'hadir',
  'berangkat',
  'biji',
  'pcs',
  'unit',
  'buah',
  'uang',
  'duit',
  'format',
  'ambil',
  'diambil',
  'beli',
  'tanggal',
  'tgl',
]);

/**
 * Kata perintah domain yang tidak perlu masuk ke liveQuery pencarian nama produk/karyawan.
 */
const DOMAIN_COMMAND_WORDS = new Set<string>([
  'produk',
  'barang',
  'karyawan',
  'mahasiswa',
  'supplier',
  'suplier',
  'pemasok',
  'nota',
  'belanja',
  'faktur',
  'export',
  'ekspor',
  'excel',
  'xlsx',
  'laporan',
  'rekap',
  'gaji',
  'gajian',
  'slip',
  'payroll',
  'absen',
  'absensi',
  'presensi',
  'izin',
  'ijin',
  'sakit',
  'shift',
  'tukar',
  'tuker',
  'swap',
  'fefo',
  'exp',
  'expired',
  'ed',
  'basi',
  'kedaluwarsa',
  'kadaluarsa',
  'restok',
  'restock',
  'stok',
  'gudang',
  'tutup',
  'awal',
  'kasir',
  'kas',
  'buku',
  'mod',
  'qris',
  'qrish',
  'tunai',
  'cash',
  'metode',
  'bayar',
  'void',
  'batal',
  'transaksi',
  'pesanan',
  'online',
  'delivery',
  'pin',
  'lupa',
  'perdana',
  'reset',
  'sesi',
  'terkunci',
  'lockout',
  'nyangkut',
  'setor',
  'setoran',
  'biaya',
  'atk',
  'kresek',
  'galon',
  'plastik',
  'bonus',
  'gratis',
  'mutasi',
  'riwayat',
  'aktivitas',
  'pengaturan',
  'setting',
  'jadwal',
  'kritis',
  'habis',
  'menipis',
  'tipis',
  'tambah',
  'baru',
  'edit',
  'it',
  'tekor',
  'selisih',
  'minus',
  'override',
  'koreksi',
  'fisik',
  'laci',
  'modal',
  'bagi',
  'hasil',
  'hpp',
  'laba',
  'omzet',
  'bersih',
  'kotor',
  'keuangan',
  'untung',
  'buang',
  'dibuang',
  'musnah',
  'musnahkan',
  'retur',
  'rusak',
  'bocor',
  'pecah',
  'cacat',
  'parsial',
  'sebagian',
  'kuliah',
  'kelas',
  'pulang',
  'cepat',
  'serah',
  'terima',
  'wa',
  'whatsapp',
  'tip',
  'kembalian',
  'susuk',
  'cs',
  'pelayan',
  'testing',
  'test',
  'uji',
  'staging',
  'demo',
  'non',
  'nonmakanan',
  'makanan',
]);

// Kata terlarang RBAC (Negative-Intent Guard: Hard vs Soft)
const ADMIN_SHIFT_HARD_RESTRICTED_TOKENS = new Set<string>([
  'hpp',
  'laba',
  'omzet',
  'untung',
  'keuangan',
  'gaji',
  'gajian',
  'payroll',
  'export',
  'ekspor',
  'excel',
  'xlsx',
  'void',
]);

const ADMIN_SHIFT_HARD_RESTRICTED_PHRASES = [
  'bagi hasil',
  'tutup buku',
  'slip gaji',
  'export gaji',
  'ekspor gaji',
  'laporan keuangan',
  'laba bersih',
  'rekonsiliasi qris',
  'restock barcode',
  'pengaturan sistem',
  'batal transaksi',
  'batalkan transaksi',
] as const;

const ADMIN_SHIFT_SOFT_RESTRICTED_TOKENS = new Set<string>([
  'pengaturan',
  'setting',
  'backup',
  'restore',
  'margin',
]);

const ADMIN_SHIFT_ALLOWED_ANCHORS = new Set<string>([
  'produk',
  'katalog',
  'gudang',
  'fefo',
  'exp',
  'expired',
  'ed',
  'absen',
  'absensi',
  'presensi',
  'izin',
  'ijin',
  'sakit',
  'tukar',
  'tuker',
  'swap',
  'pesanan',
  'online',
  'delivery',
  'nota',
  'supplier',
  'suplier',
  'pemasok',
  'setoran',
  'atk',
  'kresek',
  'galon',
  'pin',
  'karyawan',
  'jadwal',
  'bonus',
  'penerimaan',
  'metode',
  'bayar',
]);

const GUDANG_HARD_RESTRICTED_TOKENS = new Set<string>([
  'hpp',
  'laba',
  'omzet',
  'untung',
  'keuangan',
  'gaji',
  'gajian',
  'payroll',
  'export',
  'ekspor',
  'excel',
  'xlsx',
  'void',
  'qris',
  'qrish',
  'absen',
  'absensi',
  'presensi',
  'izin',
  'ijin',
  'delivery',
]);

const GUDANG_HARD_RESTRICTED_PHRASES = [
  'bagi hasil',
  'tutup buku',
  'tutup shift',
  'tutup kasir',
  'tukar shift',
  'tuker shift',
  'slip gaji',
  'laporan keuangan',
  'laporan omzet',
  'laporan penjualan',
  'pesanan online',
  'order online',
  'izin sakit',
  'ijin sakit',
  'absen it',
  'batal transaksi',
  'batalkan transaksi',
] as const;

const GUDANG_SOFT_RESTRICTED_TOKENS = new Set<string>([
  'pengaturan',
  'setting',
  'backup',
  'restore',
  'margin',
]);

const GUDANG_ALLOWED_ANCHORS = new Set<string>([
  'stok',
  'produk',
  'barang',
  'fefo',
  'exp',
  'expired',
  'ed',
  'basi',
  'kedaluwarsa',
  'kadaluarsa',
  'restok',
  'restock',
  'penerimaan',
  'supplier',
  'suplier',
  'pemasok',
  'setoran',
  'nota',
  'faktur',
  'bonus',
  'gratis',
  'batch',
  'kritis',
  'habis',
  'perishable',
  'makanan',
  'chiller',
  'aktivitas',
  'mutasi',
  'buang',
  'dibuang',
  'musnahkan',
  'retur',
  'rusak',
  'bocor',
  'jedai',
  'barcode',
  'kondisi',
  'fisik',
]);

const SYNONYM_KEYS = Object.keys(SYNONYM_MAP);

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

/**
 * Normalisasi teks aman anti-ReDoS:
 * - Potong maksimal 120 karakter terlebih dahulu
 * - Lowercase, hapus diakritik, sisakan alfanumerik + spasi tunggal
 */
export function normalizeSearchText(raw: string): string {
  if (!raw) return '';
  const bounded = raw.slice(0, MAX_QUERY_LENGTH);
  return bounded
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeNormalized(normalized: string, maxTokens = MAX_QUERY_TOKENS): string[] {
  if (!normalized) return [];
  const parts = normalized.split(' ');
  const tokens: string[] = [];
  for (let i = 0; i < parts.length && tokens.length < maxTokens; i += 1) {
    const t = parts[i];
    if (t) tokens.push(t);
  }
  return tokens;
}

/**
 * Damerau-Levenshtein terbatas (Optimal String Alignment) dengan early-exit baris.
 * Mengembalikan maxDist + 1 bila melebihi batas.
 */
export function damerauLevenshteinBounded(a: string, b: string, maxDist: number): number {
  if (a === b) return 0;
  const lenA = a.length;
  const lenB = b.length;
  if (maxDist <= 0) return maxDist + 1;
  if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
  if (lenA === 0) return lenB <= maxDist ? lenB : maxDist + 1;
  if (lenB === 0) return lenA <= maxDist ? lenA : maxDist + 1;

  let prevPrev = new Array<number>(lenB + 1);
  let prev = new Array<number>(lenB + 1);
  let curr = new Array<number>(lenB + 1);

  for (let j = 0; j <= lenB; j += 1) {
    prev[j] = j;
    prevPrev[j] = maxDist + 1;
  }

  for (let i = 1; i <= lenA; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    const chA = a.charCodeAt(i - 1);

    for (let j = 1; j <= lenB; j += 1) {
      const chB = b.charCodeAt(j - 1);
      const cost = chA === chB ? 0 : 1;

      let val = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost,
      );

      if (
        i > 1 &&
        j > 1 &&
        chA === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === chB
      ) {
        const transposition = prevPrev[j - 2] + 1;
        if (transposition < val) val = transposition;
      }

      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }

    if (rowMin > maxDist) {
      return maxDist + 1;
    }

    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[lenB] <= maxDist ? prev[lenB] : maxDist + 1;
}

function getWibYear(referenceDate?: Date): number {
  const d = referenceDate ?? new Date();
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
    }).format(d);
    const parsed = Number.parseInt(formatted, 10);
    if (Number.isFinite(parsed) && parsed >= 2020 && parsed <= 2100) {
      return parsed;
    }
  } catch {
    // fallback below
  }
  return d.getUTCFullYear();
}

function buildMonthDateRange(year: number, monthIndex: number): { dateFrom: string; dateTo: string } {
  const mm = String(monthIndex).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  const dd = String(lastDay).padStart(2, '0');
  return {
    dateFrom: `${year}-${mm}-01`,
    dateTo: `${year}-${mm}-${dd}`,
  };
}

/**
 * Ekstraksi slot terstruktur dari query bahasa alami:
 * - Bulan Indonesia -> dateFrom, dateTo, monthLabel, periodPreset
 * - NIM (6-12 digit) & token numerik
 * - liveQuery: hanya sisa entitas bermakna untuk pencarian DB langsung
 *   (mis. "stok susu ultra masih berapa ya" -> "susu ultra", "cek nama zaifah hadir ga" -> "zaifah")
 */
export function extractQuerySlots(rawQuery: string, referenceDate?: Date): ExtractedQuerySlots {
  const normalized = normalizeSearchText(rawQuery);
  const tokens = tokenizeNormalized(normalized);

  let monthIndex: number | undefined;
  let monthLabel: string | undefined;
  let periodPreset: string | undefined;
  let year: number | undefined;
  let nim: string | undefined;
  const numericTokens: string[] = [];
  const entityTokens: string[] = [];

  for (const token of tokens) {
    const monthHit = MONTH_ALIASES[token];
    if (monthHit && monthIndex === undefined) {
      monthIndex = monthHit.index;
      monthLabel = monthHit.label;
      periodPreset = monthHit.preset;
      continue;
    }

    if (/^20(2\d|3[0-5])$/.test(token) && year === undefined) {
      year = Number.parseInt(token, 10);
      continue;
    }

    if (/^\d+$/.test(token)) {
      numericTokens.push(token);
      if (!nim && token.length >= 6 && token.length <= 12) {
        nim = token;
        entityTokens.push(token);
      } else if (token.length >= 6) {
        // Angka panjang kemungkinan barcode / nomor faktur
        entityTokens.push(token);
      }
      continue;
    }

    if (/^\d+[a-z]+$/i.test(token)) {
      // Token seperti "5x", "1pcs", "4000an" bukan nama entitas DB
      continue;
    }

    if (
      !CONVERSATIONAL_FILLER_WORDS.has(token) &&
      !DOMAIN_COMMAND_WORDS.has(token) &&
      token.length >= 2
    ) {
      entityTokens.push(token);
    }
  }

  let dateFrom: string | undefined;
  let dateTo: string | undefined;
  if (monthIndex !== undefined) {
    const targetYear = year ?? getWibYear(referenceDate);
    year = targetYear;
    const range = buildMonthDateRange(targetYear, monthIndex);
    dateFrom = range.dateFrom;
    dateTo = range.dateTo;
  }

  const liveQuery = entityTokens.slice(0, 4).join(' ').trim();

  return {
    ...(monthIndex !== undefined ? { monthIndex } : {}),
    ...(monthLabel !== undefined ? { monthLabel } : {}),
    ...(year !== undefined ? { year } : {}),
    ...(dateFrom !== undefined ? { dateFrom } : {}),
    ...(dateTo !== undefined ? { dateTo } : {}),
    ...(periodPreset !== undefined ? { periodPreset } : {}),
    ...(nim !== undefined ? { nim } : {}),
    numericTokens,
    liveQuery,
  };
}

/**
 * Deteksi query khusus Manager yang diketik di Portal ADMIN_SHIFT / GUDANG
 * agar tidak memunculkan menu ngasal.
 */
function detectRestrictedIntent(
  scope: PortalSearchScope,
  normalizedQuery: string,
  tokens: string[],
): PortalRestrictedNotice | undefined {
  if (scope === 'MANAGER') return undefined;

  const padded = ` ${normalizedQuery} `;

  if (scope === 'ADMIN_SHIFT') {
    const adminNotice: PortalRestrictedNotice = {
      title: 'Menu Khusus Portal Manager (Dosen)',
      message:
        'Laporan keuangan, HPP, laba, penggajian, tutup buku, VOID, ekspor Excel, dan pengaturan sistem hanya dapat diakses melalui Portal Manager.',
    };

    // 1. Hard-restricted: cek sebelum anchor agar "lihat hpp produk" / "export gaji karyawan" / "batal transaksi" tetap terblokir
    const hitHardPhrase = ADMIN_SHIFT_HARD_RESTRICTED_PHRASES.some((p) => padded.includes(` ${p} `));
    const hitHardToken = tokens.some((t) => ADMIN_SHIFT_HARD_RESTRICTED_TOKENS.has(t));
    if (hitHardPhrase || hitHardToken) {
      return adminNotice;
    }

    // 2. Soft-restricted: hanya blokir bila tidak ada anchor operasional sah
    const hasAllowedAnchor = tokens.some((t) => ADMIN_SHIFT_ALLOWED_ANCHORS.has(t));
    if (!hasAllowedAnchor && tokens.some((t) => ADMIN_SHIFT_SOFT_RESTRICTED_TOKENS.has(t))) {
      return adminNotice;
    }
    return undefined;
  }

  // scope === 'GUDANG'
  const gudangNotice: PortalRestrictedNotice = {
    title: 'Di Luar Wewenang Portal Gudang',
    message:
      'Portal Gudang difokuskan untuk stok, restok, FEFO, penerimaan barang, nota, dan rekap pemasok. Laporan keuangan, gaji, QRIS, absensi, dan tukar shift dikelola di Portal Manager atau Admin Shift.',
  };

  const hitHardPhrase = GUDANG_HARD_RESTRICTED_PHRASES.some((p) => padded.includes(` ${p} `));
  const hitHardToken = tokens.some((t) => GUDANG_HARD_RESTRICTED_TOKENS.has(t));
  if (hitHardPhrase || hitHardToken) {
    return gudangNotice;
  }

  const hasAllowedAnchor = tokens.some((t) => GUDANG_ALLOWED_ANCHORS.has(t));
  if (!hasAllowedAnchor && tokens.some((t) => GUDANG_SOFT_RESTRICTED_TOKENS.has(t))) {
    return gudangNotice;
  }
  return undefined;
}

// ── Precomputed Indexed Catalog per Scope (Lazy Singleton Cache) ──
type IndexedDocument = {
  entry: SearchKnowledgeEntry;
  normalizedTitle: string;
  normalizedPhrases: string[];
  titleTerms: Set<string>;
  keywordTerms: Set<string>;
  subtitleTerms: Set<string>;
  stepTerms: Set<string>;
  allTerms: string[];
  termFreq: Map<string, number>;
  docLen: number;
};

type ScopeSearchIndex = {
  docs: IndexedDocument[];
  idf: Map<string, number>;
  avgDocLen: number;
};

const scopeIndexCache = new Map<PortalSearchScope, ScopeSearchIndex>();

function addWeightedTerms(
  targetSet: Set<string>,
  tfMap: Map<string, number>,
  text: string,
  weight: number,
): number {
  const norm = normalizeSearchText(text);
  const tokens = tokenizeNormalized(norm, 64);
  for (const t of tokens) {
    if (t.length < 2) continue;
    targetSet.add(t);
    tfMap.set(t, (tfMap.get(t) ?? 0) + weight);
  }
  return tokens.length;
}

function getScopeIndex(scope: PortalSearchScope): ScopeSearchIndex {
  const cached = scopeIndexCache.get(scope);
  if (cached) return cached;

  const catalog = getKnowledgeCatalog(scope);
  const docs: IndexedDocument[] = [];
  const docFreq = new Map<string, number>();
  let totalDocLen = 0;

  for (const entry of catalog) {
    const titleTerms = new Set<string>();
    const keywordTerms = new Set<string>();
    const subtitleTerms = new Set<string>();
    const stepTerms = new Set<string>();
    const termFreq = new Map<string, number>();

    let len = 0;
    len += addWeightedTerms(titleTerms, termFreq, entry.title, 3);
    for (const kw of entry.keywords) {
      len += addWeightedTerms(keywordTerms, termFreq, kw, 2.5);
    }
    len += addWeightedTerms(subtitleTerms, termFreq, entry.subtitle, 1.2);
    for (const step of entry.steps) {
      len += addWeightedTerms(stepTerms, termFreq, step, 0.7);
    }

    const normalizedPhrases = (entry.phrases ?? [])
      .map((p) => normalizeSearchText(p))
      .filter(Boolean);
    for (const ph of normalizedPhrases) {
      addWeightedTerms(keywordTerms, termFreq, ph, 2.2);
    }

    const allTerms = Array.from(termFreq.keys());
    for (const term of allTerms) {
      docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
    }

    totalDocLen += Math.max(len, 1);
    docs.push({
      entry,
      normalizedTitle: normalizeSearchText(entry.title),
      normalizedPhrases,
      titleTerms,
      keywordTerms,
      subtitleTerms,
      stepTerms,
      allTerms,
      termFreq,
      docLen: Math.max(len, 1),
    });
  }

  const N = Math.max(docs.length, 1);
  const idf = new Map<string, number>();
  for (const [term, df] of docFreq.entries()) {
    idf.set(term, Math.log(1 + (N - df + 0.5) / (df + 0.5)));
  }

  const index: ScopeSearchIndex = {
    docs,
    idf,
    avgDocLen: totalDocLen / N,
  };
  scopeIndexCache.set(scope, index);
  return index;
}

function expandQueryTerms(
  normalizedQuery: string,
  tokens: string[],
): {
  phraseBoostTerms: Set<string>;
  synonymTerms: Set<string>;
} {
  const phraseBoostTerms = new Set<string>();
  const synonymTerms = new Set<string>();

  const paddedQuery = ` ${normalizedQuery} `;
  for (const item of PHRASE_SYNONYMS) {
    if (paddedQuery.includes(` ${item.pattern} `)) {
      for (const exp of item.expandsTo) {
        phraseBoostTerms.add(exp);
      }
    }
  }

  for (const token of tokens) {
    const directSyns = SYNONYM_MAP[token];
    if (directSyns) {
      for (const s of directSyns) {
        if (s !== token) synonymTerms.add(s);
      }
      continue;
    }

    // Lewati kata filler umum agar tidak salah mengira kata biasa sebagai typo
    if (CONVERSATIONAL_FILLER_WORDS.has(token)) {
      continue;
    }

    // Toleransi typo khusus token >= 5 huruf (cegah jebakan 4 huruf seperti "ubah" -> "upah")
    if (token.length >= 5) {
      const maxDist = token.length >= 8 ? 2 : 1;
      for (const synKey of SYNONYM_KEYS) {
        if (synKey.length < 5) continue;
        if (Math.abs(synKey.length - token.length) > maxDist) continue;
        const dist = damerauLevenshteinBounded(token, synKey, maxDist);
        if (dist <= maxDist) {
          synonymTerms.add(synKey);
          const mapped = SYNONYM_MAP[synKey];
          if (mapped) {
            for (const s of mapped) {
              synonymTerms.add(s);
            }
          }
          break;
        }
      }
    }
  }

  return { phraseBoostTerms, synonymTerms };
}

function computeBm25TermScore(
  doc: IndexedDocument,
  term: string,
  idfMap: Map<string, number>,
  avgDocLen: number,
): number {
  const tf = doc.termFreq.get(term);
  if (!tf) return 0;
  const idf = idfMap.get(term) ?? 0.5;
  const k1 = 1.2;
  const b = 0.75;
  const normFactor = (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (doc.docLen / avgDocLen)));
  return idf * normFactor;
}

export const deterministicLocalBrainAdapter: SearchBrainAdapter = {
  name: 'deterministic-local-bm25-v2',
  search(
    scope: PortalSearchScope,
    rawQuery: string,
    options?: SearchBrainOptions,
  ): PortalSearchResponse {
    const startedAt = nowMs();
    const limit = Math.max(1, Math.min(options?.limit ?? 8, 20));
    const normalizedQuery = normalizeSearchText(rawQuery);
    const slots = extractQuerySlots(rawQuery, options?.referenceDate);

    if (!normalizedQuery) {
      return {
        items: [],
        slots,
        normalizedQuery,
        liveQuery: slots.liveQuery,
        elapsedMs: Number((nowMs() - startedAt).toFixed(3)),
      };
    }

    const tokens = tokenizeNormalized(normalizedQuery);

    // 0. Guard RBAC Negative-Intent sebelum scoring agar tidak melempar hasil ngasal
    const restrictedNotice = detectRestrictedIntent(scope, normalizedQuery, tokens);
    if (restrictedNotice) {
      return {
        items: [],
        slots: { ...slots, liveQuery: '' },
        normalizedQuery,
        liveQuery: '',
        elapsedMs: Number((nowMs() - startedAt).toFixed(3)),
        restrictedNotice,
      };
    }

    const { phraseBoostTerms, synonymTerms } = expandQueryTerms(normalizedQuery, tokens);
    const index = getScopeIndex(scope);
    const scored: PortalSearchResultItem[] = [];

    // Token bermakna (non-filler) untuk scoring langsung agar kata seperti "ya", "kok", "hari" tidak bikin noise
    const informativeTokens = tokens.filter(
      (t) => t.length >= 2 && (!CONVERSATIONAL_FILLER_WORDS.has(t) || Boolean(SYNONYM_MAP[t])),
    );
    const activeTokens = informativeTokens.length > 0 ? informativeTokens : tokens;

    for (const doc of index.docs) {
      let score = 0;
      const matchedSet = new Set<string>();

      // 1. Exact phrase match on entry phrases or title
      if (normalizedQuery.length >= 3 && doc.normalizedTitle.includes(normalizedQuery)) {
        score += 7.5;
        matchedSet.add(normalizedQuery);
      }

      const paddedQuery = ` ${normalizedQuery} `;
      for (const phrase of doc.normalizedPhrases) {
        if (paddedQuery.includes(` ${phrase} `)) {
          score += 9.5;
          matchedSet.add(phrase);
        }
      }

      // 2. Direct token match (exact -> prefix -> bounded Damerau-Levenshtein >= 5 chars)
      let directHits = 0;
      for (const token of activeTokens) {
        if (token.length < 2) continue;

        const exactBm25 = computeBm25TermScore(doc, token, index.idf, index.avgDocLen);
        if (exactBm25 > 0) {
          directHits += 1;
          matchedSet.add(token);
          score += exactBm25 * 2.4;
          if (doc.titleTerms.has(token)) score += 2.2;
          else if (doc.keywordTerms.has(token)) score += 1.6;
          continue;
        }

        // Prefix match untuk kata >= 4 huruf (mis. "lapo" -> "laporan")
        let prefixMatched = false;
        if (token.length >= 4 && !CONVERSATIONAL_FILLER_WORDS.has(token)) {
          for (const vocabTerm of doc.allTerms) {
            if (vocabTerm.startsWith(token)) {
              directHits += 1;
              matchedSet.add(vocabTerm);
              score += 1.7;
              prefixMatched = true;
              break;
            }
          }
        }
        if (prefixMatched) continue;

        // Fuzzy match Damerau-Levenshtein terbatas (hanya token len >= 5 dan non-filler)
        if (token.length >= 5 && !CONVERSATIONAL_FILLER_WORDS.has(token)) {
          const maxDist = token.length >= 8 ? 2 : 1;
          let bestDist = maxDist + 1;
          let bestTerm = '';
          for (const vocabTerm of doc.allTerms) {
            if (vocabTerm.length < 5) continue;
            if (Math.abs(vocabTerm.length - token.length) > maxDist) continue;
            const d = damerauLevenshteinBounded(token, vocabTerm, maxDist);
            if (d < bestDist) {
              bestDist = d;
              bestTerm = vocabTerm;
              if (d === 1) break;
            }
          }
          if (bestDist <= maxDist && bestTerm) {
            directHits += 1;
            matchedSet.add(bestTerm);
            score += bestDist === 1 ? 2.1 : 1.3;
          }
        }
      }

      // 3. Phrase-expanded terms
      for (const pTerm of phraseBoostTerms) {
        const bm25 = computeBm25TermScore(doc, pTerm, index.idf, index.avgDocLen);
        if (bm25 > 0) {
          score += bm25 * 2.1 + (doc.keywordTerms.has(pTerm) ? 1.4 : 0.6);
          matchedSet.add(pTerm);
        }
      }

      // 4. Synonym-expanded terms
      for (const sTerm of synonymTerms) {
        const bm25 = computeBm25TermScore(doc, sTerm, index.idf, index.avgDocLen);
        if (bm25 > 0) {
          score += bm25 * 1.35 + (doc.keywordTerms.has(sTerm) ? 0.7 : 0.3);
          matchedSet.add(sTerm);
        }
      }

      // 5. Coverage bonus jika beberapa token bermakna cocok bersamaan
      if (activeTokens.length > 1 && directHits > 1) {
        score += (directHits / activeTokens.length) * 2.6;
      }

      // 6. Slot bulan memprioritaskan menu laporan/export yang mendukung buildTarget
      if (slots.monthIndex !== undefined && doc.entry.buildTarget && score > 0) {
        score += 1.25;
      }

      // 7. Jika ada entitas produk spesifik (liveQuery), prioritaskan katalog produk dibanding mutasi stok
      if (
        slots.liveQuery &&
        (doc.entry.id === 'mgr-produk-katalog' ||
          doc.entry.id === 'adm-produk' ||
          doc.entry.id === 'gdg-semua') &&
        score > 0
      ) {
        score += 2.0;
      }

      if (score >= 2.0) {
        const priorityBonus = (doc.entry.priority ?? 0) * 0.08;
        const resolvedTarget = doc.entry.buildTarget
          ? doc.entry.buildTarget(slots)
          : doc.entry.target;

        scored.push({
          id: doc.entry.id,
          category: doc.entry.category,
          title: doc.entry.title,
          subtitle: doc.entry.subtitle,
          steps: doc.entry.steps,
          target: resolvedTarget,
          score: Number((score + priorityBonus).toFixed(3)),
          matchedTerms: Array.from(matchedSet),
        });
      }
    }

    scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));

    return {
      items: scored.slice(0, limit),
      slots,
      normalizedQuery,
      liveQuery: slots.liveQuery,
      elapsedMs: Number((nowMs() - startedAt).toFixed(3)),
    };
  },
};

export function searchPortalLocal(
  scope: PortalSearchScope,
  rawQuery: string,
  options?: SearchBrainOptions & { adapter?: SearchBrainAdapter },
): PortalSearchResponse {
  const adapter = options?.adapter ?? deterministicLocalBrainAdapter;
  return adapter.search(scope, rawQuery, options);
}

/**
 * Pintasan cepat untuk tampilan awal (empty state) saat dialog pencarian baru dibuka.
 */
export function getQuickShortcuts(scope: PortalSearchScope): PortalSearchResultItem[] {
  const catalog = getKnowledgeCatalog(scope);
  return catalog
    .filter((entry) => entry.quickShortcut)
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
    .slice(0, 6)
    .map((entry) => ({
      id: entry.id,
      category: entry.category,
      title: entry.title,
      subtitle: entry.subtitle,
      steps: entry.steps,
      target: entry.target,
      score: entry.priority ?? 0,
      matchedTerms: [],
    }));
}
