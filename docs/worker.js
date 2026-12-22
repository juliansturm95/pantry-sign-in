// Reads sheets in the background so the screen stays responsive. Nothing here sends anything anywhere.
// app.js puts the other scripts in front of this one and hands over the model files.
let engine, files, arrive, near = null;

function load() {
  if (!engine) engine = (async () => {
    await new Promise(ok => { arrive = ok; postMessage({ type: 'need' }); });
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = { 'ort-wasm-simd.wasm': URL.createObjectURL(new Blob([files.wasm], { type: 'application/wasm' })) };
    const opts = { executionProviders: ['wasm'] };
    const start = async name => { const data = files[name]; files[name] = null; return ort.InferenceSession.create(data, opts); };
    const letters = files.letters, names = Words.namePlan(files.first, files.last);
    const readers = [Reader.create(ort, await start('words'), letters), Reader.create(ort, await start('second'), letters)], small = await start('figures');
    files = null; // The engine holds its own copies now.
    return { near, readers, names, streets, figure: async data => (await small.run({ x: new ort.Tensor('float32', data, [1, 1, 28, 28]) })).p.data };
  })();
  return engine;
}

// Streets come from the page, one part of the country at a time: with house numbers where there is a list, or only common names.
const plans = new Map(), asked = new Map();
function streets(area) {
  if (!plans.has(area)) plans.set(area, new Promise(ok => { asked.set(area, ok); postMessage({ type: 'streets', area }); }).then(text => {
    if (!text.includes('\t')) return { plan: Words.streetPlan(text), places: null };
    const places = Places.load(text); return { plan: Words.streetPlan(Places.weights(places)), places };
  }));
  return plans.get(area);
}

// Every picture is checked first, so that a bad one is known at once. Good ones are then read one after another.
const photos = new Map(), checks = [], reads = [];
let busy = false;
async function work() {
  if (busy) return;
  busy = true;
  while (checks.length || reads.length) {
    const checking = checks.length > 0, id = (checking ? checks : reads).shift(), p = photos.get(id);
    if (!p) continue;
    try {
      if (checking) {
        const check = Sheet.check(p);
        if (!check.ok) photos.delete(id); else if (!check.warn) reads.push(id);
        postMessage({ type: 'checked', id, check });
      } else {
        let ready;
        try { ready = await load(); } catch (e) { postMessage({ type: 'fail', message: String(e) }); break; }
        const sheet = await Sheet.read(p, ready, p.today, share => postMessage({ type: 'progress', id, share }));
        photos.delete(id);
        near = ready.near;
        postMessage({ type: 'sheet', id, sheet });
        return; // The page now asks for the pictures that are left, and hands them to a fresh worker.
      }
    } catch (e) { photos.delete(id); postMessage({ type: 'error', id, message: String(e && e.message || e) }); }
    await new Promise(ok => setTimeout(ok)); // Lets new pictures in.
  }
  busy = false;
}

onmessage = ({ data: m }) => {
  if (m.type === 'streets') asked.get(m.area)(m.text);
  if (m.type === 'files') { files = m.files; arrive(); }
  if (m.type === 'leave') {
    const list = [...photos];
    postMessage({ type: 'left', photos: list, reads, checks, near: near && { all: near.all, list: [...near] } }, list.map(p => p[1].data.buffer));
  }
  if (m.type === 'resume') {
    for (const [id, p] of m.photos) photos.set(id, p);
    if (m.near) near = Object.assign(new Map(m.near.list), { all: m.near.all });
    reads.push(...m.reads); checks.push(...m.checks); work();
  }
  if (m.type === 'drop') photos.delete(m.id);
  if (m.type === 'use') { reads.push(m.id); work(); }
  if (m.type === 'read') { photos.set(m.id, { w: m.w, h: m.h, data: new Uint8Array(m.gray), today: m.today }); checks.push(m.id); work(); }
};
