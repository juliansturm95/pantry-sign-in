// Keeps a copy of the app itself (never the pictures or names) so it opens without internet.
const NAME = 'pantry-1';
const FILES = ['./', 'index.html', 'style.css', 'core.js', 'ziplist.js', 'grid.js', 'cells.js', 'reader.js', 'sheet.js', 'app.js', 'worker.js', 'manifest.json', 'icon.png',
  'vendor/ort.wasm.min.js', 'vendor/ort-wasm-simd.wasm', 'model/words.txt', 'model/figures.txt', 'model/letters.txt'];
addEventListener('install', e => { e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES)).then(() => skipWaiting())); });
addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== NAME).map(k => caches.delete(k)))).then(() => clients.claim())); });
addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request)));
});
