const CORE_CACHE = 'viewer-pro-v61';
const CDN_CACHE = 'viewer-pro-cdn-v1';
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/styles.css?v=61',
  '/pro-engines.js?v=61',
  '/js/core.js?v=61',
  '/js/i18n.js?v=61',
  '/js/viewers-text.js?v=61',
  '/js/viewers-data.js?v=61',
  '/js/viewers-media.js?v=61',
  '/js/viewers-office.js?v=61',
  '/js/viewers-binary.js?v=61',
  '/js/studios.js?v=61',
  '/app.js?v=61',
  '/worker-engine.js',
  '/manifest.webmanifest'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CORE_CACHE)
      .then(c => Promise.all(CORE_ASSETS.map(u => fetch(u, { cache: 'no-cache' }).then(r => r.ok ? c.put(u, r) : null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CORE_CACHE && k !== CDN_CACHE).map(k => caches.delete(k)));
    if (self.registration.navigationPreload) {
      try { await self.registration.navigationPreload.enable(); } catch {}
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  // Bypass non-GET and HTTP Range requests (critical for Safari/WebKit & Chromium 206 Partial Content media/PDF streams)
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);

  // App shell: Stale-While-Revalidate + Chromium Navigation Preload
  if (url.origin === location.origin) {
    e.respondWith(
      caches.open(CORE_CACHE).then(async cache => {
        const cached = await cache.match(req);
        const netPromise = (async () => {
          const preloaded = await e.preloadResponse;
          const res = preloaded || await fetch(req);
          if (res && res.status === 200) cache.put(req, res.clone());
          return res;
        })().catch(() => cached);
        if (cached) {
          e.waitUntil(netPromise);
          return cached;
        }
        return netPromise;
      })
    );
    return;
  }

  // Lazy-loaded WASM/JS engines (jsDelivr / esm.sh / unpkg): Cache-first, strict status===200 or opaque check
  if (url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'esm.sh' || url.hostname === 'unpkg.com') {
    e.respondWith(
      caches.open(CDN_CACHE).then(async cache => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res && (res.status === 200 || res.type === 'opaque')) cache.put(req, res.clone());
        return res;
      })
    );
  }
});
