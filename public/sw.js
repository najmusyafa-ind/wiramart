// =============================================================
// Wiramart UNPERBA — PWA Service Worker (WebAPK Installability)
// Network-first strategy: menjamin harga, stok & sesi real-time,
// sekaligus memenuhi syarat wajib Chrome Android WebAPK Install.
// =============================================================

const CACHE_NAME = 'wiramart-pwa-v2';
const OFFLINE_URL = '/offline.html';
const STATIC_ASSETS = [
  OFFLINE_URL,
  '/icon.png',
  '/icon-512.png',
  '/apple-icon.png',
  '/logo.png',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => undefined)
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return Promise.resolve(false);
        })
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Jangan pernah mencegat atau meng-cache lintas origin, endpoint API, atau halaman login
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname === '/login' ||
    url.pathname.endsWith('/login')
  ) {
    return;
  }

  // Navigasi halaman: network-first agar stok, harga & sesi selalu real-time,
  // fallback ke /offline.html hanya ketika perangkat offline / gagal jaringan
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() =>
        caches
          .match(OFFLINE_URL)
          .catch(() => undefined)
          .then((cached) =>
            cached && !cached.redirected
              ? cached
              : new Response('Koneksi internet terputus. Silakan coba lagi.', {
                  status: 503,
                  headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                })
          )
      )
    );
    return;
  }

  // Untuk aset statis (termasuk URL ber-query hash seperti /icon.png?<hash>): network-first dengan fallback cache
  if (STATIC_ASSETS.includes(url.pathname)) {
    event.respondWith(
      fetch(request).catch(() =>
        caches
          .match(url.pathname)
          .catch(() => undefined)
          .then((cached) => (cached && !cached.redirected ? cached : Response.error()))
      )
    );
  }
});
