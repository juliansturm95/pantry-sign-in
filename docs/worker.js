// Reads sheets in the background so the screen stays responsive. Nothing here sends anything anywhere.
// app.js puts the other scripts in front of this one and hands over the model files.
let engine, files;

function load() {
  if (!engine) engine = (async () => {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = { 'ort-wasm-simd.wasm': URL.createObjectURL(new Blob([files.wasm], { type: 'application/wasm' })) };
    const opts = { executionProviders: ['wasm'] };
    const main = await ort.InferenceSession.create(files.words, opts), small = await ort.InferenceSession.create(files.figures, opts);
    const reader = Reader.create(ort, main, files.letters);
    files = null; // The engine holds its own copy now.
    return {
      reader,
      figure: async data => (await small.run({ x: new ort.Tensor('float32', data, [1, 1, 28, 28]) })).p.data
    };
  })();
  return engine;
}

let queue = Promise.resolve();
onmessage = ({ data: m }) => {
  if (m.type === 'warm') { files = m.files; load().then(() => postMessage({ type: 'ready' }), e => postMessage({ type: 'fail', message: String(e) })); return; }
  queue = queue.then(async () => {
    try {
      const e = await load();
      const sheet = await Sheet.read({ w: m.w, h: m.h, data: new Uint8Array(m.gray) }, e, m.today, share => postMessage({ type: 'progress', id: m.id, share }));
      postMessage({ type: 'sheet', id: m.id, sheet });
    } catch (e) { postMessage({ type: 'error', id: m.id, message: String(e && e.message || e) }); }
  });
};
