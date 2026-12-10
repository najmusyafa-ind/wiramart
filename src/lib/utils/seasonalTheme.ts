// =============================================================
// Seasonal Theme Engine — Wiramart UNPERBA (Additive & Zero-Bloat)
//
// Menentukan tema musiman otomatis berdasarkan kalender WIB (UTC+7):
//   - Natal       : 10 Des – 26 Des (setiap tahun)
//   - Tahun Baru  : 27 Des – 3 Jan  (setiap tahun)
//   - 17 Agustus  : 1 Agt – 20 Agt  (setiap tahun)
//   - Ramadan     : 1 Ramadan s.d. H+7 Idulfitri (2026–2035, prioritas di atas Imlek)
//   - Imlek       : H-5 s.d. H+2 Imlek (2026–2035)
//   - Normal      : di luar tanggal event (0 overlay, 100% tampilan asli)
// =============================================================

export const SEASON_IDS = [
  'normal',
  'natal',
  'tahun-baru',
  'imlek',
  'ramadan',
  'agustus',
] as const;

export type SeasonId = (typeof SEASON_IDS)[number];
export type SeasonalVisualMode = 'festive' | 'subtle';
export type SeasonalParticleKind = 'none' | 'snow' | 'gold-spark' | 'merah-putih' | 'petal';

export const SEASONAL_STORAGE_KEY = 'wiramart_seasonal_fx_v1';

export interface SeasonalThemeConfig {
  id: SeasonId;
  label: string;
  badgeText: string;
  particleKind: SeasonalParticleKind;
  mascotSrc: string | null;
  mascotAlt: string;
  companionSrc: string | null;
  companionAlt: string;
  charmSrc: string | null;
  charmAlt: string;
}

interface DateRangeYmd {
  start: string; // YYYY-MM-DD (inclusive)
  end: string;   // YYYY-MM-DD (inclusive)
}

interface RamadanRangeYmd extends DateRangeYmd {
  idulfitriStart: string; // H-1 Syawal s.d. end (inclusive)
}

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const YMD_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Ramadan & Idulfitri (1 Ramadan s.d. H+7 Syawal, 2026–2035)
// Diprioritaskan di atas Imlek agar Hari Raya Idulfitri tidak pernah tertimpa Imlek (mis. 2029 & 2030).
const RAMADAN_RANGES: readonly RamadanRangeYmd[] = [
  { start: '2026-02-19', idulfitriStart: '2026-03-20', end: '2026-03-27' },
  { start: '2027-02-08', idulfitriStart: '2027-03-09', end: '2027-03-17' },
  { start: '2028-01-28', idulfitriStart: '2028-02-26', end: '2028-03-05' },
  { start: '2029-01-16', idulfitriStart: '2029-02-13', end: '2029-02-22' },
  { start: '2030-01-05', idulfitriStart: '2030-02-03', end: '2030-02-11' },
  { start: '2031-01-04', idulfitriStart: '2031-01-23', end: '2031-01-31' },
  { start: '2032-01-04', idulfitriStart: '2032-01-13', end: '2032-01-21' },
  { start: '2033-01-04', idulfitriStart: '2033-01-04', end: '2033-01-10' },
  { start: '2033-11-23', idulfitriStart: '2033-12-22', end: '2033-12-09' },
  { start: '2034-11-12', idulfitriStart: '2034-12-11', end: '2034-12-09' },
  { start: '2035-11-01', idulfitriStart: '2035-11-30', end: '2035-12-08' },
];

// Imlek (H-5 s.d. H+2, 2026–2035)
const IMLEK_RANGES: readonly DateRangeYmd[] = [
  { start: '2026-02-12', end: '2026-02-18' },
  { start: '2027-02-01', end: '2027-02-07' },
  { start: '2028-01-21', end: '2028-01-27' },
  { start: '2029-02-08', end: '2029-02-15' },
  { start: '2030-01-29', end: '2030-02-04' },
  { start: '2031-01-18', end: '2031-01-25' },
  { start: '2032-02-06', end: '2032-02-13' },
  { start: '2033-01-26', end: '2033-02-02' },
  { start: '2034-02-14', end: '2034-02-21' },
  { start: '2035-02-03', end: '2035-02-10' },
];

export const SEASON_CONFIGS: Record<SeasonId, SeasonalThemeConfig> = {
  normal: {
    id: 'normal',
    label: 'Normal',
    badgeText: '',
    particleKind: 'none',
    mascotSrc: null,
    mascotAlt: '',
    companionSrc: null,
    companionAlt: '',
    charmSrc: null,
    charmAlt: '',
  },
  natal: {
    id: 'natal',
    label: 'Natal',
    badgeText: 'Edisi Natal',
    particleKind: 'snow',
    mascotSrc: '/seasonal/natal-mascot.webp',
    mascotAlt: 'Maskot Manusia Salju dan Pohon Natal Wiramart',
    companionSrc: '/seasonal/natal-reindeer.webp',
    companionAlt: 'Maskot Rusa Natal Wiramart',
    charmSrc: '/seasonal/natal-mittens.webp',
    charmAlt: 'Ornamen Sarung Tangan Natal Wiramart',
  },
  'tahun-baru': {
    id: 'tahun-baru',
    label: 'Tahun Baru',
    badgeText: 'Tahun Baru',
    particleKind: 'gold-spark',
    mascotSrc: '/seasonal/tahun-baru-mascot.webp',
    mascotAlt: 'Ornamen Kado dan Bintang Tahun Baru Wiramart',
    companionSrc: '/seasonal/tahun-baru-bear.webp',
    companionAlt: 'Maskot Beruang Pesta Tahun Baru Wiramart',
    charmSrc: '/seasonal/tahun-baru-charm.webp',
    charmAlt: 'Gantungan Bintang Emas Tahun Baru Wiramart',
  },
  imlek: {
    id: 'imlek',
    label: 'Imlek',
    badgeText: 'Edisi Imlek',
    particleKind: 'petal',
    mascotSrc: '/seasonal/imlek-mascot.webp',
    mascotAlt: 'Maskot Kucing Hoki dan Jeruk Imlek Wiramart',
    companionSrc: '/seasonal/imlek-companion.webp',
    companionAlt: 'Ornamen Jeruk Mandarin dan Angpao Imlek Wiramart',
    charmSrc: '/seasonal/imlek-charm.webp',
    charmAlt: 'Lampion dan Bunga Mei Hwa Imlek Wiramart',
  },
  ramadan: {
    id: 'ramadan',
    label: 'Ramadan',
    badgeText: 'Edisi Ramadan',
    particleKind: 'gold-spark',
    mascotSrc: '/seasonal/ramadan-mascot.webp',
    mascotAlt: 'Bulan Sabit dan Ketupat Ramadan Wiramart',
    companionSrc: '/seasonal/ramadan-companion.webp',
    companionAlt: 'Ketupat dan Toples Kue Lebaran Wiramart',
    charmSrc: '/seasonal/ramadan-charm.webp',
    charmAlt: 'Lentera Fanoos Emas Ramadan Wiramart',
  },
  agustus: {
    id: 'agustus',
    label: '17 Agustus',
    badgeText: 'Dirgahayu RI',
    particleKind: 'merah-putih',
    mascotSrc: '/seasonal/agustus-mascot.webp',
    mascotAlt: 'Bendera Merah Putih dan Balon Kemerdekaan Wiramart',
    companionSrc: '/seasonal/agustus-companion.webp',
    companionAlt: 'Balon Merah Putih dan Bendera Mini Wiramart',
    charmSrc: '/seasonal/agustus-charm.webp',
    charmAlt: 'Lencana Pita Merah Putih Kemerdekaan Wiramart',
  },
};

export function isValidSeasonId(value: string | null | undefined): value is SeasonId {
  if (!value) return false;
  return (SEASON_IDS as readonly string[]).includes(value);
}

/**
 * Format Date ke YYYY-MM-DD pada zona waktu WIB (UTC+7 murni, bebas bug locale/ICU).
 * Indonesia WIB tidak memiliki Daylight Saving Time (selalu tepat UTC+7 sepanjang tahun).
 */
export function toWibYmd(date: Date = new Date()): string {
  const ts = date.getTime();
  if (!Number.isFinite(ts)) return '1970-01-01';
  return new Date(ts + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

/** Hitung milidetik menuju pergantian hari berikutnya pukul 00:00:05 WIB. */
export function msUntilNextWibMidnight(now: Date = new Date()): number {
  const wibNowMs = now.getTime() + WIB_OFFSET_MS;
  const msIntoWibDay = ((wibNowMs % DAY_MS) + DAY_MS) % DAY_MS;
  return DAY_MS - msIntoWibDay + 5_000;
}

function normalizeYmd(input: Date | string): string | null {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    return YMD_PATTERN.test(trimmed) ? trimmed : null;
  }
  return toWibYmd(input);
}

function isInRanges(ymd: string, ranges: readonly DateRangeYmd[]): boolean {
  for (const r of ranges) {
    if (ymd >= r.start && ymd <= r.end) return true;
  }
  return false;
}

/** True saat memasuki puncak Hari Raya Idulfitri (H-1 s.d. H+7 Syawal). */
export function isIdulfitriWindow(input: Date | string = new Date()): boolean {
  const ymd = normalizeYmd(input);
  if (!ymd) return false;
  for (const r of RAMADAN_RANGES) {
    if (ymd >= r.idulfitriStart && ymd <= r.end) return true;
  }
  return false;
}

/**
 * Tentukan musim aktif dari tanggal WIB (`YYYY-MM-DD` atau `Date`).
 * Pure function — deterministik & aman dipanggil di SSR, CSR, dan unit test.
 */
export function resolveActiveSeason(input: Date | string = new Date()): SeasonId {
  const ymd = normalizeYmd(input);
  if (!ymd) return 'normal';
  const mmdd = ymd.slice(5, 10); // 'MM-DD'

  // 1. Natal: 10 Desember – 26 Desember
  if (mmdd >= '12-10' && mmdd <= '12-26') {
    return 'natal';
  }

  // 2. Tahun Baru: 27 Desember – 3 Januari
  if ((mmdd >= '12-27' && mmdd <= '12-31') || (mmdd >= '01-01' && mmdd <= '01-03')) {
    return 'tahun-baru';
  }

  // 3. Kemerdekaan RI: 1 Agustus – 20 Agustus
  if (mmdd >= '08-01' && mmdd <= '08-20') {
    return 'agustus';
  }

  // 4. Ramadan & Idulfitri (prioritas lebih tinggi dari Imlek saat beririsan)
  if (isInRanges(ymd, RAMADAN_RANGES)) {
    return 'ramadan';
  }

  // 5. Imlek (H-5 s.d. H+2)
  if (isInRanges(ymd, IMLEK_RANGES)) {
    return 'imlek';
  }

  return 'normal';
}

/**
 * Bedakan intensitas visual antara halaman publik/login ('festive')
 * dengan layar kerja cepat POS/Gudang/Manager ('subtle').
 */
export function resolveSeasonalVisualMode(pathname: string): SeasonalVisualMode {
  const clean = pathname.trim() || '/';
  if (
    clean === '/' ||
    clean === '/order' ||
    clean.startsWith('/order/') ||
    clean === '/login' ||
    clean === '/daftar' ||
    clean.endsWith('/login')
  ) {
    return 'festive';
  }
  return 'subtle';
}

/**
 * Script sinkron mini untuk <head> agar atribut `data-season` langsung tepat
 * sebelum first paint (mencegah stale static build-date cache di Vercel & FOUT).
 */
export function buildSeasonalPrePaintScript(): string {
  const ramadanPairs = JSON.stringify(RAMADAN_RANGES.map((r) => [r.start, r.end]));
  const imlekPairs = JSON.stringify(IMLEK_RANGES.map((r) => [r.start, r.end]));
  const validIds = JSON.stringify(SEASON_IDS);
  const storageKey = JSON.stringify(SEASONAL_STORAGE_KEY);

  return `(function(){try{var d=document.documentElement,u=new URLSearchParams(location.search),p=u.get('previewSeason'),v=${validIds},s='normal',hasP=p&&v.indexOf(p)!==-1;if(hasP){s=p;}else{var y=new Date(Date.now()+25200000).toISOString().slice(0,10),m=y.slice(5,10),rr=${ramadanPairs},ir=${imlekPairs},i;if(m>='12-10'&&m<='12-26')s='natal';else if(m>='12-27'||m<='01-03')s='tahun-baru';else if(m>='08-01'&&m<='08-20')s='agustus';else{for(i=0;i<rr.length;i++){if(y>=rr[i][0]&&y<=rr[i][1]){s='ramadan';break;}}if(s==='normal'){for(i=0;i<ir.length;i++){if(y>=ir[i][0]&&y<=ir[i][1]){s='imlek';break;}}}}}var off=false;if(!hasP){try{off=localStorage.getItem(${storageKey})==='off';}catch(_e){}}if(s!=='normal'&&!off){d.setAttribute('data-season',s);}else{d.removeAttribute('data-season');}}catch(_err){}})();`;
}
