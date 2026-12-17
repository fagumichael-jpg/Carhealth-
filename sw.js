// Keeps the app working with no signal (in a parking lot, say). Bump VERSION to push an update.
const VERSION = 'v1.6.0';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'fonts/atkinson-400.woff2', 'fonts/atkinson-700.woff2',
  'icons/icon-192.png', 'icons/icon-512.png',
  'js/main.js', 'js/car.js', 'js/ai.js', 'js/ui/util.js',
  'js/obd/elm327.js', 'js/obd/obd.js', 'js/obd/nissan.js', 'js/obd/transport-ble.js', 'js/obd/transport-sim.js',
  'js/data/store.js', 'js/data/health.js', 'js/data/codes.js', 'js/data/practice-seed.js', 'js/data/maintenance.js', 'js/data/tried.js', 'js/data/notes.js', 'js/data/checklists.js',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first (so updates show up), fall back to the saved copy when offline.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
