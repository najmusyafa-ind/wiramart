'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  isIdulfitriWindow,
  isValidSeasonId,
  msUntilNextWibMidnight,
  resolveActiveSeason,
  resolveSeasonalVisualMode,
  SEASON_CONFIGS,
  SEASONAL_STORAGE_KEY,
  type SeasonId,
  type SeasonalParticleKind,
  type SeasonalVisualMode,
} from '@/lib/utils/seasonalTheme';

interface Particle {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  phase: number;
  alpha: number;
  color: string;
  shape: 'dot' | 'flake' | 'diamond' | 'petal' | 'confetti';
  rot: number;
  vrot: number;
}

interface BannerVisualStyle {
  bg: string;
  pillBg: string;
  pillColor: string;
  greetingDesktop: string;
  greetingMobile: string;
}

function getBannerStyle(season: Exclude<SeasonId, 'normal'>, isEid: boolean): BannerVisualStyle {
  if (season === 'natal') {
    return {
      bg: 'linear-gradient(180deg, #0b2b1d 0%, #144530 100%)',
      pillBg: '#c81e3a',
      pillColor: '#ffffff',
      greetingDesktop: 'Selamat Menyambut Natal — Wiramart UNPERBA',
      greetingMobile: 'Selamat Natal · Wiramart',
    };
  }
  if (season === 'tahun-baru') {
    return {
      bg: 'linear-gradient(180deg, #0b1630 0%, #14264f 100%)',
      pillBg: '#eab338',
      pillColor: '#0f172a',
      greetingDesktop: 'Selamat Tahun Baru — Semangat Baru Wiramart UNPERBA',
      greetingMobile: 'Selamat Tahun Baru',
    };
  }
  if (season === 'ramadan') {
    return {
      bg: 'linear-gradient(180deg, #082d26 0%, #0f473c 100%)',
      pillBg: '#e2a93b',
      pillColor: '#08251f',
      greetingDesktop: isEid
        ? 'Selamat Hari Raya Idulfitri — Mohon Maaf Lahir & Batin'
        : 'Marhaban ya Ramadan — Wiramart UNPERBA',
      greetingMobile: isEid ? 'Selamat Idulfitri' : 'Marhaban ya Ramadan',
    };
  }
  if (season === 'imlek') {
    return {
      bg: 'linear-gradient(180deg, #74151c 0%, #9b1f28 100%)',
      pillBg: '#ecc04e',
      pillColor: '#450a0a',
      greetingDesktop: 'Gong Xi Fa Cai — Selamat Tahun Baru Imlek dari Wiramart UNPERBA',
      greetingMobile: 'Gong Xi Fa Cai · Wiramart',
    };
  }
  return {
    bg: 'linear-gradient(180deg, #6e121c 0%, #9f1b28 100%)',
    pillBg: '#ffffff',
    pillColor: '#9f1220',
    greetingDesktop: 'Dirgahayu Republik Indonesia — Semangat Kemerdekaan Wiramart UNPERBA',
    greetingMobile: 'Dirgahayu RI · Wiramart',
  };
}

function readStoredFxDisabled(): boolean {
  try {
    return window.localStorage.getItem(SEASONAL_STORAGE_KEY) === 'off';
  } catch {
    return false;
  }
}

function writeStoredFxDisabled(disabled: boolean): void {
  try {
    window.localStorage.setItem(SEASONAL_STORAGE_KEY, disabled ? 'off' : 'on');
  } catch {
    // Abaikan error storage pada private mode / WebView ketat
  }
}

function createParticle(
  w: number,
  h: number,
  kind: SeasonalParticleKind,
  randomY: boolean,
): Particle {
  const x = Math.random() * w;
  const y = randomY ? Math.random() * h : -14 - Math.random() * 44;
  const phase = Math.random() * Math.PI * 2;

  if (kind === 'snow') {
    const isFlake = Math.random() < 0.3;
    return {
      x,
      y,
      r: isFlake ? 3.4 + Math.random() * 2.2 : 1.9 + Math.random() * 2.2,
      vy: 0.42 + Math.random() * 0.78,
      vx: (Math.random() - 0.5) * 0.3,
      phase,
      alpha: 0.55 + Math.random() * 0.36,
      color: '#ffffff',
      shape: isFlake ? 'flake' : 'dot',
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 0.012,
    };
  }

  if (kind === 'gold-spark') {
    const colors = ['#f3cb68', '#fde68a', '#eab338', '#fffbeb'];
    return {
      x,
      y,
      r: 2.2 + Math.random() * 2.4,
      vy: 0.34 + Math.random() * 0.58,
      vx: (Math.random() - 0.5) * 0.24,
      phase,
      alpha: 0.5 + Math.random() * 0.4,
      color: colors[Math.floor(Math.random() * colors.length)] ?? '#f3cb68',
      shape: 'diamond',
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 0.012,
    };
  }

  if (kind === 'merah-putih') {
    const colors = ['#dc2626', '#ffffff', '#f87171', '#eab338'];
    return {
      x,
      y,
      r: 2.8 + Math.random() * 2.1,
      vy: 0.48 + Math.random() * 0.68,
      vx: (Math.random() - 0.5) * 0.38,
      phase,
      alpha: 0.58 + Math.random() * 0.3,
      color: colors[Math.floor(Math.random() * colors.length)] ?? '#dc2626',
      shape: 'confetti',
      rot: Math.random() * Math.PI,
      vrot: (Math.random() - 0.5) * 0.036,
    };
  }

  // Imlek: kelopak bunga Mei Hwa pink lembut + sentuhan emas tipis
  const colors = ['#fbcfe8', '#f9a8d4', '#fda4af', '#fde68a'];
  return {
    x,
    y,
    r: 3.1 + Math.random() * 2.2,
    vy: 0.38 + Math.random() * 0.56,
    vx: 0.18 + Math.random() * 0.28,
    phase,
    alpha: 0.6 + Math.random() * 0.3,
    color: colors[Math.floor(Math.random() * colors.length)] ?? '#f9a8d4',
    shape: 'petal',
    rot: Math.random() * Math.PI,
    vrot: (Math.random() - 0.5) * 0.024,
  };
}

/**
 * Ornamen SVG Tepi Atas Banner — berbasis <pattern patternUnits="userSpaceOnUse">
 * 100% anti-melar & anti-gepeng pada semua ukuran layar (320px s.d. 3840px),
 * tanpa <feGaussianBlur> agar ringan di HP kelas entri.
 */
function BannerTopArtwork({
  season,
  compact,
}: {
  season: Exclude<SeasonId, 'normal'>;
  compact: boolean;
}) {
  const height = compact ? 18 : 26;

  if (season === 'natal') {
    return (
      <svg
        width="100%"
        height={height}
        aria-hidden="true"
        className="wm-seasonal-banner__art"
      >
        <defs>
          <linearGradient id="wm-ice-cap" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
            <stop offset="60%" stopColor="#e0f2fe" stopOpacity="0.92" />
            <stop offset="100%" stopColor="#bae6fd" stopOpacity="0.65" />
          </linearGradient>
          <pattern id="wm-pat-natal" width="220" height="26" patternUnits="userSpaceOnUse">
            <path
              d="M0,0 L220,0 L220,6 C206,7 200,19 194,7 C178,5 158,10 140,6 C126,7 120,16 114,7 C98,5 76,9 58,6 C44,7 38,19 32,7 C18,5 8,6 0,6 Z"
              fill="url(#wm-ice-cap)"
            />
            <path
              d="M0,7 Q55,19 110,9 T220,7"
              fill="none"
              stroke="#052116"
              strokeOpacity="0.82"
              strokeWidth="1.4"
            />
            <g className="wm-seasonal-bulb">
              <rect x="35.5" y="10" width="3" height="2.4" rx="0.6" fill="#0f172a" />
              <ellipse cx="37" cy="15.2" rx="3.1" ry="4" fill="#ef4444" />
            </g>
            <g className="wm-seasonal-bulb" style={{ animationDelay: '0.6s' }}>
              <rect x="88.5" y="12.2" width="3" height="2.4" rx="0.6" fill="#0f172a" />
              <ellipse cx="90" cy="17.2" rx="3.1" ry="4" fill="#fde047" />
            </g>
            <g className="wm-seasonal-bulb" style={{ animationDelay: '1.15s' }}>
              <rect x="142.5" y="10.2" width="3" height="2.4" rx="0.6" fill="#0f172a" />
              <ellipse cx="144" cy="15.2" rx="3.1" ry="4" fill="#34d399" />
            </g>
            <g className="wm-seasonal-bulb" style={{ animationDelay: '1.7s' }}>
              <rect x="195.5" y="12.2" width="3" height="2.4" rx="0.6" fill="#0f172a" />
              <ellipse cx="197" cy="17.2" rx="3.1" ry="4" fill="#fb923c" />
            </g>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#wm-pat-natal)" />
      </svg>
    );
  }

  if (season === 'tahun-baru') {
    return (
      <svg
        width="100%"
        height={height}
        aria-hidden="true"
        className="wm-seasonal-banner__art"
      >
        <defs>
          <pattern id="wm-pat-newyear" width="240" height="26" patternUnits="userSpaceOnUse">
            <path
              d="M0,4 Q60,18 120,7 T240,4"
              fill="none"
              stroke="#eab338"
              strokeOpacity="0.72"
              strokeWidth="1.25"
            />
            <g className="wm-seasonal-bulb">
              <circle cx="42" cy="12" r="2.8" fill="#fde68a" />
              <circle cx="42" cy="12" r="5.5" fill="#eab338" fillOpacity="0.22" />
            </g>
            <g className="wm-seasonal-bulb" style={{ animationDelay: '0.7s' }}>
              <path
                d="M118,5 L120,10.5 L125.5,12.5 L120,14.5 L118,20 L116,14.5 L110.5,12.5 L116,10.5 Z"
                fill="#f5c542"
              />
            </g>
            <g className="wm-seasonal-bulb" style={{ animationDelay: '1.3s' }}>
              <circle cx="176" cy="14" r="2.5" fill="#fef08a" />
              <circle cx="176" cy="14" r="5" fill="#f5c542" fillOpacity="0.2" />
            </g>
            <g stroke="#fde68a" strokeOpacity="0.55" strokeWidth="1">
              <line x1="214" y1="6" x2="214" y2="18" />
              <line x1="208" y1="12" x2="220" y2="12" />
              <line x1="209.5" y1="7.5" x2="218.5" y2="16.5" />
              <line x1="218.5" y1="7.5" x2="209.5" y2="16.5" />
            </g>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#wm-pat-newyear)" />
      </svg>
    );
  }

  if (season === 'ramadan') {
    return (
      <svg
        width="100%"
        height={height}
        aria-hidden="true"
        className="wm-seasonal-banner__art"
      >
        <defs>
          <pattern id="wm-pat-ramadan" width="220" height="26" patternUnits="userSpaceOnUse">
            {/* Renda lengkung geometris emas halus di tepi atas */}
            <path
              d="M0,0 L220,0 L220,5 Q209,11 198,5 Q187,11 176,5 Q165,11 154,5 Q143,11 132,5 Q121,11 110,5 Q99,11 88,5 Q77,11 66,5 Q55,11 44,5 Q33,11 22,5 Q11,11 0,5 Z"
              fill="#e2a93b"
              fillOpacity="0.22"
            />
            <path
              d="M0,5 Q11,11 22,5 Q33,11 44,5 Q55,11 66,5 Q77,11 88,5 Q99,11 110,5 Q121,11 132,5 Q143,11 154,5 Q165,11 176,5 Q187,11 198,5 Q209,11 220,5"
              fill="none"
              stroke="#e2a93b"
              strokeOpacity="0.65"
              strokeWidth="1"
            />
            {/* Lentera Fanoos proporsional */}
            <g className="wm-seasonal-bulb" transform="translate(55, 4)">
              <line x1="0" y1="0" x2="0" y2="4" stroke="#f3cb68" strokeWidth="1.1" />
              <path d="M-4,7 L0,3.5 L4,7 Z" fill="#e2a93b" />
              <rect x="-3.8" y="7" width="7.6" height="8" rx="1.2" fill="#fde68a" stroke="#d4952a" strokeWidth="1" />
              <line x1="0" y1="7" x2="0" y2="15" stroke="#b97d1c" strokeWidth="0.8" />
              <path d="M-3.5,15 L3.5,15 L0,18.2 Z" fill="#e2a93b" />
            </g>
            {/* Sabit & bintang kecil proporsional */}
            <g className="wm-seasonal-bulb" style={{ animationDelay: '0.9s' }} transform="translate(165, 12)">
              <path d="M2,-5 A5.5,5.5 0 1,0 2,5 A4.2,4.2 0 1,1 2,-5 Z" fill="#f3cb68" />
              <circle cx="5.5" cy="-1.5" r="1.4" fill="#fef08a" />
            </g>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#wm-pat-ramadan)" />
      </svg>
    );
  }

  if (season === 'imlek') {
    return (
      <svg
        width="100%"
        height={height}
        aria-hidden="true"
        className="wm-seasonal-banner__art"
      >
        <defs>
          <pattern id="wm-pat-imlek" width="240" height="26" patternUnits="userSpaceOnUse">
            {/* Ranting Mei Hwa halus */}
            <path
              d="M0,4 C45,9 82,3 125,8 C168,12 205,4 240,7"
              fill="none"
              stroke="#5c1016"
              strokeOpacity="0.85"
              strokeWidth="1.6"
            />
            {/* Bunga Mei Hwa 5 kelopak pink proporsional */}
            <g transform="translate(36, 8)">
              <circle cx="0" cy="-3.2" r="2.6" fill="#fbcfe8" />
              <circle cx="3" cy="-1" r="2.6" fill="#f9a8d4" />
              <circle cx="1.9" cy="2.5" r="2.6" fill="#fbcfe8" />
              <circle cx="-1.9" cy="2.5" r="2.6" fill="#f9a8d4" />
              <circle cx="-3" cy="-1" r="2.6" fill="#fbcfe8" />
              <circle cx="0" cy="0" r="1.5" fill="#fbbf24" />
            </g>
            <g transform="translate(154, 10) scale(0.85)">
              <circle cx="0" cy="-3.2" r="2.6" fill="#fbcfe8" />
              <circle cx="3" cy="-1" r="2.6" fill="#f9a8d4" />
              <circle cx="1.9" cy="2.5" r="2.6" fill="#fbcfe8" />
              <circle cx="-1.9" cy="2.5" r="2.6" fill="#f9a8d4" />
              <circle cx="-3" cy="-1" r="2.6" fill="#fbcfe8" />
              <circle cx="0" cy="0" r="1.5" fill="#fbbf24" />
            </g>
            {/* Lampion bulat proporsional berumbai emas */}
            <g className="wm-seasonal-bulb" transform="translate(102, 4)">
              <line x1="0" y1="0" x2="0" y2="3" stroke="#f5c542" strokeWidth="1.1" />
              <rect x="-3.2" y="3" width="6.4" height="2" rx="0.6" fill="#f5c542" />
              <ellipse cx="0" cy="10" rx="6.2" ry="5.5" fill="#e11d48" stroke="#f5c542" strokeWidth="0.9" />
              <ellipse cx="0" cy="10" rx="2.6" ry="5.2" fill="none" stroke="#fde68a" strokeOpacity="0.65" strokeWidth="0.7" />
              <rect x="-2.8" y="15.2" width="5.6" height="1.8" rx="0.5" fill="#f5c542" />
              <line x1="0" y1="17" x2="0" y2="20.5" stroke="#f5c542" strokeWidth="1.1" />
            </g>
            <g className="wm-seasonal-bulb" style={{ animationDelay: '0.85s' }} transform="translate(208, 4)">
              <line x1="0" y1="0" x2="0" y2="3" stroke="#f5c542" strokeWidth="1.1" />
              <rect x="-2.8" y="3" width="5.6" height="1.8" rx="0.5" fill="#f5c542" />
              <ellipse cx="0" cy="9.5" rx="5.4" ry="4.8" fill="#ef4444" stroke="#f5c542" strokeWidth="0.9" />
              <rect x="-2.4" y="14" width="4.8" height="1.6" rx="0.5" fill="#f5c542" />
              <line x1="0" y1="15.6" x2="0" y2="19" stroke="#f5c542" strokeWidth="1" />
            </g>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#wm-pat-imlek)" />
      </svg>
    );
  }

  // 17 Agustus: Pita sutra Merah-Putih berkibar anggun + bintang emas tipis
  return (
    <svg
      width="100%"
      height={height}
      aria-hidden="true"
      className="wm-seasonal-banner__art"
    >
      <defs>
        <pattern id="wm-pat-agustus" width="260" height="26" patternUnits="userSpaceOnUse">
          <path
            d="M0,3 C45,14 90,0 130,8 C175,16 215,1 260,3 L260,9 C215,7 175,22 130,14 C90,6 45,20 0,9 Z"
            fill="#dc2626"
            fillOpacity="0.92"
          />
          <path
            d="M0,9 C45,20 90,6 130,14 C175,22 215,7 260,9 L260,14.5 C215,12.5 175,26 130,19.5 C90,11.5 45,25 0,14.5 Z"
            fill="#ffffff"
            fillOpacity="0.94"
          />
          <path
            d="M0,14.5 C45,25 90,11.5 130,19.5 C175,26 215,12.5 260,14.5"
            fill="none"
            stroke="#f5c542"
            strokeOpacity="0.65"
            strokeWidth="0.9"
          />
          <g className="wm-seasonal-bulb" transform="translate(88, 6)">
            <path d="M0,-3.8 L1.1,-1.1 L3.8,0 L1.1,1.1 L0,3.8 L-1.1,1.1 L-3.8,0 L-1.1,-1.1 Z" fill="#fde68a" />
          </g>
          <g className="wm-seasonal-bulb" style={{ animationDelay: '0.9s' }} transform="translate(216, 15)">
            <path d="M0,-3.2 L0.9,-0.9 L3.2,0 L0.9,0.9 L0,3.2 L-0.9,0.9 L-3.2,0 L-0.9,-0.9 Z" fill="#f5c542" />
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#wm-pat-agustus)" />
    </svg>
  );
}

export default function SeasonalOverlay() {
  const pathname = usePathname() || '/';
  const [season, setSeason] = useState<SeasonId>('normal');
  const [isEid, setIsEid] = useState<boolean>(false);
  const [fxEnabled, setFxEnabled] = useState<boolean>(true);
  const [isPreviewOverride, setIsPreviewOverride] = useState<boolean>(false);
  const [ready, setReady] = useState<boolean>(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bannerRef = useRef<HTMLDivElement | null>(null);

  const syncFromClockAndUrl = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    const preview = params.get('previewSeason');
    const hasValidPreview = isValidSeasonId(preview);
    const now = new Date();
    const resolved: SeasonId = hasValidPreview ? preview : resolveActiveSeason(now);
    const storedOff = readStoredFxDisabled();
    const activeFx = hasValidPreview ? true : !storedOff;

    setIsPreviewOverride(hasValidPreview);
    setSeason(resolved);
    setIsEid(resolved === 'ramadan' && isIdulfitriWindow(now));
    setFxEnabled(activeFx);
    setReady(true);

    if (resolved === 'normal' || !activeFx) {
      document.documentElement.removeAttribute('data-season');
    } else {
      document.documentElement.setAttribute('data-season', resolved);
    }
  }, []);

  // Sinkronisasi awal, navigasi rute, popstate, visibilitychange, & pergantian tengah malam WIB
  useEffect(() => {
    const rafId = window.requestAnimationFrame(syncFromClockAndUrl);

    let midnightTimer = window.setTimeout(() => {
      syncFromClockAndUrl();
    }, msUntilNextWibMidnight());

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncFromClockAndUrl();
        window.clearTimeout(midnightTimer);
        midnightTimer = window.setTimeout(syncFromClockAndUrl, msUntilNextWibMidnight());
      }
    };

    window.addEventListener('popstate', syncFromClockAndUrl);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(midnightTimer);
      window.removeEventListener('popstate', syncFromClockAndUrl);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [pathname, syncFromClockAndUrl]);

  const mode: SeasonalVisualMode = resolveSeasonalVisualMode(pathname);
  const config = SEASON_CONFIGS[season];
  const isOrderRoute = pathname === '/order' || pathname.startsWith('/order/');
  const isPosRoute = pathname === '/kasir/pos';
  const showBanner = ready && season !== 'normal' && fxEnabled;

  // Ekspos tinggi real banner ke --wm-banner-h agar .layout-pos (Bayar!) & .layout-sidebar (Logout!) tidak pernah terpotong
  useEffect(() => {
    const root = document.documentElement;
    if (!showBanner || !bannerRef.current) {
      root.style.setProperty('--wm-banner-h', '0px');
      return;
    }

    const el = bannerRef.current;
    const applyHeight = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      root.style.setProperty('--wm-banner-h', `${h}px`);
    };
    applyHeight();

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(applyHeight) : null;
    ro?.observe(el);
    window.addEventListener('resize', applyHeight);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', applyHeight);
      root.style.setProperty('--wm-banner-h', '0px');
    };
  }, [showBanner, mode, season]);

  // Canvas partikel hemat baterai: deltaTime 60fps-normalized, pause total saat hidden, tahan jitter scroll HP
  useEffect(() => {
    if (!ready || !fxEnabled || season === 'normal' || config.particleKind === 'none') {
      return;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const applyCanvasSize = (nw: number, nh: number) => {
      width = nw;
      height = nh;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    applyCanvasSize(width, height);

    const isMobile = width < 768;
    const count =
      mode === 'festive' ? (isMobile ? 18 : 30) : isMobile ? 7 : 12;
    const baseOpacity = mode === 'festive' ? 0.88 : 0.48;

    const particles: Particle[] = Array.from({ length: count }, () =>
      createParticle(width, height, config.particleKind, true),
    );

    let rafId = 0;
    let resizeRaf = 0;
    let lastTime = performance.now();
    let tick = 0;

    const draw = (now: number) => {
      const dt = Math.min(Math.max((now - lastTime) / 16.667, 0.2), 2.5);
      lastTime = now;
      tick += 0.016 * dt;

      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.y += p.vy * dt;
        p.x += (p.vx + Math.sin(tick + p.phase) * 0.26) * dt;
        p.rot += p.vrot * dt;

        if (p.y > height + 16 || p.x < -20 || p.x > width + 20) {
          particles[i] = createParticle(width, height, config.particleKind, false);
          continue;
        }

        ctx.save();
        ctx.globalAlpha = p.alpha * baseOpacity;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);

        if (p.shape === 'dot') {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(0, 0, p.r, 0, Math.PI * 2);
          ctx.fill();
        } else if (p.shape === 'flake') {
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 1.1;
          for (let a = 0; a < 3; a++) {
            ctx.rotate(Math.PI / 3);
            ctx.beginPath();
            ctx.moveTo(-p.r, 0);
            ctx.lineTo(p.r, 0);
            ctx.stroke();
          }
        } else if (p.shape === 'diamond') {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.moveTo(0, -p.r);
          ctx.lineTo(p.r * 0.62, 0);
          ctx.lineTo(0, p.r);
          ctx.lineTo(-p.r * 0.62, 0);
          ctx.closePath();
          ctx.fill();
        } else if (p.shape === 'petal') {
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.ellipse(0, 0, p.r * 1.1, p.r * 0.62, 0, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.r, -p.r * 0.5, p.r * 2, p.r);
        }

        ctx.restore();
      }

      rafId = window.requestAnimationFrame(draw);
    };

    const startLoop = () => {
      if (rafId !== 0 || document.visibilityState === 'hidden') return;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(draw);
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        stopLoop();
      } else {
        startLoop();
      }
    };

    const onResize = () => {
      if (resizeRaf !== 0) return;
      resizeRaf = window.requestAnimationFrame(() => {
        resizeRaf = 0;
        const nw = window.innerWidth;
        const nh = window.innerHeight;
        // Abaikan perubahan tinggi kecil dari address bar mobile saat scroll
        if (Math.abs(nw - width) < 4 && Math.abs(nh - height) < 140) return;
        applyCanvasSize(nw, nh);
      });
    };

    startLoop();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('resize', onResize, { passive: true });

    return () => {
      stopLoop();
      if (resizeRaf !== 0) window.cancelAnimationFrame(resizeRaf);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResize);
    };
  }, [ready, fxEnabled, season, config.particleKind, mode]);

  if (!ready || season === 'normal') return null;

  const bannerStyle = getBannerStyle(season, isEid);

  const toggleFx = () => {
    const next = !fxEnabled;
    setFxEnabled(next);
    if (!isPreviewOverride) {
      writeStoredFxDisabled(!next);
    }
    if (next) {
      document.documentElement.setAttribute('data-season', season);
    } else {
      document.documentElement.removeAttribute('data-season');
    }
  };

  return (
    <>
      {/* 1. Banner Musiman Terintegrasi (Responsif CSS murni — nol jump, nol timpa tombol Bayar) */}
      {fxEnabled && (
        <div
          ref={bannerRef}
          className={`wm-seasonal-layer wm-seasonal-banner ${
            mode === 'subtle' ? 'wm-seasonal-banner--compact' : 'wm-seasonal-banner--festive'
          }`}
          style={{ background: bannerStyle.bg }}
          role="region"
          aria-label={`Banner ${config.badgeText}`}
        >
          <BannerTopArtwork season={season} compact={mode === 'subtle'} />
          <div className="wm-seasonal-banner__inner">
            <div className="wm-seasonal-banner__copy">
              <span
                className="wm-seasonal-banner__pill"
                style={{ background: bannerStyle.pillBg, color: bannerStyle.pillColor }}
              >
                {config.badgeText}
              </span>
              <span className="wm-seasonal-banner__text wm-seasonal-banner__text--desktop">
                {bannerStyle.greetingDesktop}
              </span>
              <span className="wm-seasonal-banner__text wm-seasonal-banner__text--mobile">
                {bannerStyle.greetingMobile}
              </span>
            </div>

            <div className="wm-seasonal-banner__right">
              <div className="wm-seasonal-banner__mascots">
                {config.companionSrc && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={config.companionSrc}
                    alt={config.companionAlt}
                    decoding="async"
                    className="wm-seasonal-banner__mascot"
                  />
                )}
                {config.mascotSrc && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={config.mascotSrc}
                    alt={config.mascotAlt}
                    decoding="async"
                    className="wm-seasonal-banner__mascot"
                  />
                )}
              </div>
              <button
                type="button"
                onClick={toggleFx}
                className="wm-seasonal-banner__close"
                title="Matikan tema musiman"
                aria-label="Matikan tema musiman"
              >
                ×
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Canvas Partikel Ringan GPU-Friendly */}
      {fxEnabled && config.particleKind !== 'none' && (
        <canvas
          ref={canvasRef}
          className="wm-seasonal-layer"
          aria-hidden="true"
          style={{
            position: 'fixed',
            inset: 0,
            pointerEvents: 'none',
            zIndex: 40,
          }}
        />
      )}

      {/* 3. Maskot Sudut Desktop Lega (>= 1280px, halaman publik & login saja) */}
      {fxEnabled && mode === 'festive' && config.mascotSrc && (
        <div
          className="wm-seasonal-layer wm-seasonal-mascot wm-seasonal-corner wm-seasonal-corner--left"
          aria-hidden="true"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={config.mascotSrc}
            alt={config.mascotAlt}
            decoding="async"
            className="wm-seasonal-corner__img"
          />
        </div>
      )}

      {fxEnabled && mode === 'festive' && !isOrderRoute && config.companionSrc && (
        <div
          className="wm-seasonal-layer wm-seasonal-mascot wm-seasonal-corner wm-seasonal-corner--right"
          aria-hidden="true"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={config.companionSrc}
            alt={config.companionAlt}
            decoding="async"
            className="wm-seasonal-corner__img"
          />
        </div>
      )}

      {/* 4. Tombol Pemulihan Aman di Atas Bottom Dock Mobile */}
      {!fxEnabled && (
        <button
          type="button"
          onClick={toggleFx}
          className={`wm-seasonal-layer wm-seasonal-restore${isPosRoute ? ' wm-seasonal-restore--pos' : ''}`}
          title={`Nyalakan ${config.badgeText}`}
          aria-label={`Nyalakan ${config.badgeText}`}
        >
          Nyalakan {config.badgeText}
        </button>
      )}
    </>
  );
}
