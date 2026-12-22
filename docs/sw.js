// Keeps a copy of the app itself (never the pictures or names) so it opens without internet.
const NAME = 'pantry-2';
const FILES = ['./', 'index.html', 'style.css', 'core.js', 'ziplist.js', 'grid.js', 'cells.js', 'reader.js', 'words.js', 'sheet.js', 'app.js', 'worker.js', 'manifest.json', 'icon.png',
  'vendor/ort.wasm.min.js', 'vendor/ort-wasm-simd.wasm', 'model/words.txt', 'model/second.txt', 'model/figures.txt', 'model/letters.txt'];
const CITIES = 'atlanta austin baltimore boston charlotte chicago cincinnati cleveland columbus dallas denver detroit houston indianapolis kansas-city las-vegas los-angeles louisville memphis miami milwaukee minneapolis nashville new-orleans new-york orlando philadelphia phoenix pittsburgh portland riverside sacramento san-antonio san-diego san-francisco seattle st-louis tampa washington';
FILES.push('lists/first.txt', 'lists/last.txt', 'lists/areas.txt', 'lists/streets.txt', ...CITIES.split(' ').map(c => 'lists/streets-' + c + '.txt'));
addEventListener('install', e => { e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES)).then(() => skipWaiting())); });
addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== NAME).map(k => caches.delete(k)))).then(() => clients.claim())); });
addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request)));
});
