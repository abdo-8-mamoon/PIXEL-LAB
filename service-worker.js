/* PIXEL LAB service worker — caches the application shell so the studio
   opens offline and can be installed as a PWA. Bump CACHE_VERSION on release.

   The Python runtime (Pyodide, numpy, opencv-python) is deliberately NOT
   precached: it is tens of megabytes and only needed once. The browser's own
   HTTP cache keeps it, and every request to the Pyodide CDN is left alone by
   this worker (see the origin check in the fetch handler). */
const CACHE_VERSION = 'pixel-lab-v5';
const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/base.css',
  './css/landing.css',
  './css/app.css',
  './js/core.js',
  './js/python-engine.js',
  './js/ops.js',
  './js/app.js',
  './js/landing.js',
  './python/op_code.json',
  './assets/demo-photo.jpg',
  './assets/hero/original.jpg',
  './assets/hero/gray.jpg',
  './assets/hero/edges.jpg',
  './assets/hero/poster.jpg',
  './assets/hero/split.jpg',
  './assets/icons/favicon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // The Pyodide CDN is cross-origin: let the browser cache it, never this worker.
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => cached || new Response('Offline and not cached.', {
        status: 504,
        headers: { 'Content-Type': 'text/plain' }
      }));
    })
  );
});
