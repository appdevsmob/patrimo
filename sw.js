// Offline shell + network-first data. Bump VERSION when the app files change.
const VERSION = 'patrimo-v9';
const SHELL = ['./', 'index.html', 'widget.html', 'css/style.css', 'js/app.js', 'js/core.js', 'js/charts.js', 'js/importer.js', 'js/ir.js', 'js/auth.js', 'vendor/lightweight-charts-4.2.0.js', 'js/widget.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png'];

self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // data and pages: try the network first so prices are fresh, fall back to the last copy offline
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: url.pathname.includes('/data/') }).then(r => r || caches.match('index.html'))));
});
