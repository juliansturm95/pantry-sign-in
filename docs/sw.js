// Keeps a copy of the app itself (never the pictures or names) so it opens without internet.
const NAME = 'pantry-5';
const FILES = ['./', 'index.html', 'style.css', 'core.js', 'ziplist.js', 'grid.js', 'cells.js', 'reader.js', 'words.js', 'places.js', 'sheet.js', 'app.js', 'worker.js', 'manifest.json', 'icon.png',
  'vendor/ort.wasm.min.js', 'vendor/ort-wasm-simd.wasm', 'model/words.bin', 'model/second.bin', 'model/figures.bin', 'model/letters.txt',
  'lists/first.txt', 'lists/last.txt', 'lists/areas.txt', 'lists/streets.txt'];
// One file at a time, because an older iPad has little memory to spare.
async function keep() {
  const c = await caches.open(NAME);
  for (const f of FILES) { const r = new Request(f, { cache: 'reload' }), a = await fetch(r); if (!a.ok) throw new Error('missing ' + f); await c.put(r, a); }
}
// 'reload' asks the site itself, so that an update never mixes in files the browser had kept from before.
addEventListener('install', e => { e.waitUntil(keep().then(() => skipWaiting())); });
addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== NAME).map(k => caches.delete(k)))).then(() => clients.claim())); });
// The street list of a city is kept once it has been used.
const fresh = async request => {
  const answer = await fetch(request);
  if (answer.ok && request.url.includes('/lists/places-')) (await caches.open(NAME)).put(request, answer.clone());
  return answer;
};
addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fresh(e.request)));
});
