// The screens. Everything lives in memory only: closing or reloading the page clears it.
// A function, not a bare block: Safari 16 loses the variables of a bare block once its functions are called from outside.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const PRICES = { food: 100, diaper: 10 };
  const SURE = 0.85, HALF_SURE = 0.7, MAX_SIDE = 4032;
  const FIELDS = [['fam', '# in FAM', 'w2'], ['diaper', 'DIPER Sz', 'w2'], ['zip', 'ZIP CODE', 'w2'], ['name', 'NAME', 'w3'], ['address', 'ADDRESS', 'w3']];
  let sheets = [], rows = [], next = 1, view = 'all', datesOk = false, retaking = null;

  // Small helper so that everything read from a sheet is placed as text, never as markup.
  const el = (tag, props, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v);
    }
    e.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
    return e;
  };
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');

  /* Reading */
  // The page fetches the reader's parts itself, because some hosts don't let a background script load its own.
  const PARTS = ['vendor/ort.wasm.min.js', 'ziplist.js', 'grid.js', 'cells.js', 'reader.js', 'words.js', 'places.js', 'sheet.js', 'worker.js'];
  const get = async (f, kind) => { const r = await fetch(f); if (!r.ok) throw new Error('missing ' + f); return r[kind](); };
  // The worker starts with its scripts alone, which is enough to check a picture. The large models follow when there is
  // something to read, and nothing of them stays behind here: an older iPad restarts a page that takes up too much memory.
  let models = null; // As blobs, which the browser keeps outside of the page's own memory.
  async function fetchModels() {
    if (!models) {
      const got = {};
      for (const n of ['words', 'second', 'figures']) got[n] = await get('model/' + n + '.bin', 'blob');
      got.wasm = await get('vendor/ort-wasm-simd.wasm', 'blob'); got.letters = await get('model/letters.txt', 'blob');
      for (const n of ['first', 'last']) got[n] = await get('lists/' + n + '.txt', 'blob');
      models = got;
    }
    const files = {};
    for (const n in models) files[n] = await (['letters', 'first', 'last'].includes(n) ? models[n].text() : models[n].arrayBuffer());
    return files;
  }
  let worker = null, leaving = null, starting = false, waiting = [], renew = () => {};
  const ask = m => { if (worker) return worker.postMessage(m, m.gray ? [m.gray] : []); waiting.push(m); if (!leaving) startWorker(); };

  // The streets and house numbers around the city that a ZIP code belongs to, or common street names from everywhere.
  async function streetsFor(area) {
    const list = name => get('lists/' + name + '.txt', 'text');
    try {
      const line = (await list('areas')).split('\n').find(l => area && l.split(' ').includes(area));
      if (line) return await list('places-' + line.split(' ')[0]);
    } catch (e) { /* No internet, and this city's list was never fetched: the common names will do. */ }
    return list('streets').catch(() => '1 main,park,oak');
  }

  const NO_READER = 'The reader could not be loaded. Connect to the internet, then tap Start Over and try again.';
  // Each sheet gets a fresh worker, because a worker's memory only ever grows. The old one hands over the pictures still to do.
  async function startWorker() {
    if (worker || starting) return;
    starting = true;
    let scripts;
    try { scripts = await Promise.all(PARTS.map(f => get(f, 'text'))); } catch (e) { return trouble(NO_READER); } finally { starting = false; }
    if (!waiting.length) return;
    const url = URL.createObjectURL(new Blob([scripts.join('\n;\n')], { type: 'text/javascript' })), mine = worker = new Worker(url);
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'fail') return trouble('The reader could not start on this device. Check that its software is up to date.');
      if (m.type === 'left') {
        if (leaving !== mine) return;
        mine.terminate(); leaving = null;
        if (m.photos.length) waiting.unshift({ type: 'resume', photos: m.photos, reads: m.reads, checks: m.checks, near: m.near });
        if (waiting.length) startWorker();
        return;
      }
      if (m.type === 'need') {
        fetchModels().then(files => { if (worker === mine) mine.postMessage({ type: 'files', files }, [files.words, files.second, files.figures, files.wasm]); }, () => trouble(NO_READER));
        return;
      }
      if (m.type === 'streets') { streetsFor(m.area).then(text => worker && worker.postMessage({ type: 'streets', area: m.area, text })); return; }
      const s = sheets.find(x => x.id === m.id);
      if (!s) return;
      if (m.type === 'progress') { s.share = m.share; const p = $('p' + s.id); if (p) p.value = m.share; showLeft(); return; }
      if (m.type === 'error') { s.state = 'bad'; s.why = 'Something went wrong reading this picture.'; }
      if (m.type === 'checked') {
        if (!m.check.ok) { s.state = 'bad'; s.why = WHY[m.check.reason]; } else { frame(s, m.check.outline); s.good = !m.check.warn; if (m.check.warn) { s.warn = WHY[m.check.warn]; s.state = 'poor'; } }
      }
      if (m.type === 'sheet') { finish(s, m.sheet); leaving = mine; worker = null; mine.postMessage({ type: 'leave' }); }
      draw();
    };
    worker.onerror = () => trouble('The reader stopped working. Tap Start Over and try again.');
    for (const m of waiting.splice(0)) worker.postMessage(m, m.photos ? m.photos.map(p => p[1].data.buffer) : m.gray ? [m.gray] : []);
  }
  function trouble(text) { $('problem').textContent = text; $('problem').hidden = false; }

  const WHY = {
    blur: 'This picture is too blurry to read well.', dark: 'This picture is too dark to read well.',
    table: 'I can’t see the whole table. Get all four corners of it in the picture.'
  };

  // The device's own picture window. Large pictures can take a while to be handed over, so the screen says it is waiting,
  // and looks for them itself in case the browser doesn't report them.
  let picking = null, touched = false;
  function pick(id) {
    const input = $(id);
    touched = true; picking = input; input.value = '';
    if (!waitingFor().length) step('choosing');
    $('coming').hidden = false;
    input.click();
    const look = () => { if (picking !== input) return; if (input.files.length) picked(input); else setTimeout(look, 500); };
    setTimeout(look, 500);
  }
  function picked(input) {
    if (picking === null && input.taken === input.files) return;
    picking = null; input.taken = input.files; $('coming').hidden = true;
    addFiles(input.files);
  }

  // Remembers one word, never anything from a sheet, so that the app can say so if the device had to restart it.
  function step(word) { try { if (word) sessionStorage.setItem('step', word); else sessionStorage.removeItem('step'); } catch (e) { /* Not needed to work. */ } }
  function sayRestart() {
    let word = null; try { word = sessionStorage.getItem('step'); } catch (e) { return; }
    step('');
    if (word) trouble('The app had to restart while it was ' + (word === 'reading' ? 'reading your pictures' : 'getting your pictures') + ', and they were lost. Close other apps, then add the pictures again, one or two at a time.');
  }

  async function addFiles(list) {
    const files = [...list], replace = retaking;
    retaking = null;
    if (!files.length) return;
    $('problem').hidden = true; datesOk = false;
    if (replace) { ask({ type: 'drop', id: replace }); sheets = sheets.filter(s => s.id !== replace); rows = rows.filter(r => r.sheet !== replace); }
    const fresh = files.map(file => ({ id: next++, file, state: 'open', share: 0, timed: true }));
    sheets.push(...fresh);
    draw();
    for (const s of fresh) {
      try {
        const { gray, w, h, thumb } = await openPicture(s.file);
        if (!sheets.includes(s)) continue;
        s.thumb = thumb; s.state = 'reading';
        const now = new Date();
        ask({ type: 'read', id: s.id, w, h, gray, today: Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) });
      } catch (e) { s.state = 'bad'; s.why = 'This file could not be opened as a picture.'; }
      s.file = null;
      draw();
    }
  }

  // Says how long is left, going by the pace so far, and asks the device not to go to sleep meanwhile.
  let began = 0, awake = null;
  const waitingFor = () => sheets.filter(s => s.state === 'open' || s.state === 'reading');
  function showLeft() {
    const p = $('left'), list = waitingFor(); if (!p) return;
    const done = sheets.filter(s => s.timed && !list.includes(s)).length + list.reduce((t, s) => t + s.share, 0), togo = list.reduce((t, s) => t + 1 - s.share, 0);
    const min = began && done > 0.15 ? (Date.now() - began) / done * togo / 60000 : 0;
    p.textContent = (min ? min < 0.8 ? 'Less than a minute left. ' : 'About ' + plural(Math.ceil(min), 'minute') + ' left. ' : '') + 'Keep this screen open while it reads.';
  }
  async function keepAwake(on) {
    if (on && !began) began = Date.now();
    if (on) step('reading'); else if (!picking) step('');
    if (!on) { began = 0; for (const s of sheets) s.timed = false; }
    try {
      if (on && !awake && navigator.wakeLock) { awake = await navigator.wakeLock.request('screen'); awake.onrelease = () => { awake = null; }; }
      else if (!on && awake) await awake.release();
    } catch (e) { awake = null; }
  }

  async function openPicture(file) {
    const url = URL.createObjectURL(file), img = new Image();
    try {
      await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
      const f = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * f), h = Math.round(img.naturalHeight * f);
      const c = el('canvas', { width: w, height: h }), g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, w, h);
      const gray = new Uint8Array(w * h);
      for (let y = 0; y < h; y += 512) { // In bands, to keep memory low on older devices.
        const n = Math.min(512, h - y), d = g.getImageData(0, y, w, n).data;
        for (let i = 0, k = y * w; i < d.length; i += 4) gray[k++] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
      }
      const t = 300 / Math.max(w, h), thumb = el('canvas', { width: Math.round(w * t), height: Math.round(h * t) });
      thumb.getContext('2d').drawImage(c, 0, 0, thumb.width, thumb.height);
      c.width = c.height = 0;
      return { gray: gray.buffer, w, h, thumb };
    } finally { URL.revokeObjectURL(url); }
  }

  function picture({ w, h, data }) {
    const c = el('canvas', { width: w, height: h }), g = c.getContext('2d'), d = g.createImageData(w, h);
    for (let i = 0; i < data.length; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = data[i]; d.data[i * 4 + 3] = 255; }
    g.putImageData(d, 0, 0);
    return c.toDataURL('image/jpeg', 0.8);
  }

  // Draws the frame that was found around the table onto the small picture.
  function frame(s, o) {
    const c = s.thumb, spin = p => {
      let [x, y] = p, w = o.w, h = o.h;
      for (let k = 0; k < o.turns; k++) { [x, y] = [y, w - 1 - x]; [w, h] = [h, w]; }
      return [x / w * c.width, y / h * c.height];
    };
    const g = c.getContext('2d'), pts = o.points.map(spin);
    g.strokeStyle = '#19a35b'; g.lineWidth = 5; g.lineJoin = 'round'; g.beginPath();
    pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.stroke();
  }

  function finish(s, r) {
    if (!r.rows.length) { s.state = 'bad'; s.why = 'No names were found on this sheet.'; return; }
    s.state = 'done';
    s.found = r.rows.length; s.guess = r.date; s.date = null; s.datePhoto = picture(r.datePhoto);
    for (const x of r.rows) {
      const row = { id: next++, sheet: s.id, photo: picture(x.photo), zipSteps: x.zipSteps, zipHint: x.zipHint, zip: '', unsure: {} };
      for (const k of ['fam', 'diaper', 'name', 'address']) row[k] = x[k].value;
      row.fam = Core.tidyFam(row.fam); row.diaper = Core.tidyDiaper(row.diaper);
      for (const k of ['fam', 'diaper']) if (x[k].sure < SURE) row.unsure[k] = true;
      row.others = { name: x.name.others, address: x.address.others };
      for (const k of ['name', 'address']) if (row[k] && x[k].sure < HALF_SURE) row.unsure[k] = true;
      rows.push(row);
    }
    readZips(); guessDates();
  }

  // ZIP codes on all the sheets help one another, so they are worked out again as sheets come in.
  function readZips() {
    const used = rows.filter(inUse);
    Reader.zips(used.map(r => r.zipSteps), used.map(r => r.zipHint)).forEach((z, i) => {
      const r = used[i];
      if (r.touched) return;
      r.zip = z.value; if (z.sure < SURE) r.unsure.zip = true; else delete r.unsure.zip;
    });
  }

  // Sheets handed in together are usually from one day, so a clear date on one helps the others.
  function guessDates() {
    const with_ = sheets.filter(s => s.state === 'done' && s.guess.scores), sum = with_.length && with_[0].guess.scores.map((_, k) => with_.reduce((t, s) => t + s.guess.scores[k], 0));
    for (const s of sheets) {
      if (s.state !== 'done' || s.dateSet) continue;
      s.date = s.guess.scores ? (s.guess.sure > 0.97 ? s.guess.value : s.guess.days[sum.indexOf(Math.max(...sum))]) : (with_.length ? with_[0].date : '');
    }
  }

  /* Sums */
  const sheetOf = r => sheets.find(s => s.id === r.sheet), dayOf = r => sheetOf(r).date, inUse = r => sheetOf(r).state === 'done';
  const days = () => [...new Set(sheets.filter(s => s.state === 'done').map(s => s.date))].sort().reverse();
  const group = d => ({ ...PRICES, rows: rows.filter(r => inUse(r) && dayOf(r) === d) });
  const flagsOf = r => {
    const f = { ...Core.family(r, PRICES).flags };
    for (const k in r.unsure) if (!f[k]) f[k] = 'I’m not sure I read this right.';
    if (r.kept) { delete f.name; delete f.zip; }
    return f;
  };
  const doubtful = list => list.filter(r => Object.keys(flagsOf(r)).length);
  // Doubts that could change a total come first. A ZIP code only does when diapers were given.
  const matters = r => { const f = flagsOf(r); return !!(f.fam || f.diaper || (f.zip && Core.family(r, PRICES).diapers)); };

  /* Screens */
  function draw() {
    const has = sheets.length > 0, busy = sheets.some(s => s.state === 'open' || s.state === 'reading'), done = sheets.filter(s => s.state === 'done');
    $('add').className = (has ? 'has ' : '') + (matchMedia('(pointer: coarse)').matches ? '' : 'one');
    $('startOver').hidden = !has;
    keepAwake(busy); drawSheets(has, done); showLeft();
    drawDates(!busy && done.length && !datesOk, done);
    drawResults(!busy && done.length && datesOk);
  }

  function drawSheets(has, done) {
    const box = $('sheets');
    box.hidden = !has || (datesOk && done.length === sheets.length);
    if (box.hidden) return;
    box.replaceChildren(el('h2', {}, plural(sheets.length, 'picture')), waitingFor().length ? el('p', { id: 'left' }) : '', ...sheets.map((s, i) => {
      const bad = s.state === 'bad' || s.state === 'poor';
      const redo = el('button', { onclick: () => { retaking = s.id; pick($('take').hidden ? 'files' : 'camera'); } }, $('take').hidden ? 'Choose Another' : 'Retake Picture');
      return el('div', { className: 'sheet' }, s.thumb || el('canvas', { width: 3, height: 4 }), el('div', {},
        s.state === 'open' || s.state === 'reading' ? el('p', {}, el('strong', {}, s.good ? '✓ Good picture. Reading it…' : s.warn ? 'Reading picture ' + (i + 1) + '…' : 'Checking picture ' + (i + 1) + '…')) : null,
        s.state === 'open' || s.state === 'reading' ? el('progress', { id: 'p' + s.id, max: 1, value: s.share }) : null,
        s.state === 'done' ? el('p', { className: 'good' }, el('strong', {}, s.warn ? '✓ Using this picture' : '✓ Good picture')) : null,
        bad ? el('p', { className: 'wrong' }, el('strong', {}, s.why || s.warn)) : null,
        s.state === 'done' ? el('p', {}, plural(s.found, 'row') + ' found') : null),
      el('div', { className: 'acts' }, bad ? redo : null,
        s.state === 'poor' ? el('button', { onclick: () => { s.state = 'reading'; s.share = 0; s.timed = true; datesOk = false; ask({ type: 'use', id: s.id }); draw(); } }, 'Use It Anyway') : null,
        bad ? el('button', { onclick: () => { ask({ type: 'drop', id: s.id }); sheets = sheets.filter(x => x !== s); rows = rows.filter(r => r.sheet !== s.id); draw(); } }, 'Remove') : null));
    }));
  }

  let apart = false; // True when the sheets are from different days and each needs its own date.
  function drawDates(show, done) {
    const box = $('dates');
    box.hidden = !show;
    if (!show) return;
    const one = !apart && new Set(done.map(s => s.date)).size === 1, many = done.length > 1;
    const pic = s => el('img', { src: s.datePhoto, alt: 'The date as written on the sheet' });
    const input = (id, value, set) => el('input', { type: 'date', id, value: value || '', onchange: e => set(e.target.value) });
    const next = () => {
      const miss = done.find(s => !Core.validDate(s.date || ''));
      if (miss) { const f = $(one ? 'sameDate' : 'd' + miss.id); f.classList.add('look'); f.focus(); return; }
      for (const s of done) s.dateSet = true;
      datesOk = true; view = days().length > 1 ? 'all' : days()[0]; draw(); scrollTo(0, 0);
    };
    // Other days that would fit the handwriting, one tap away.
    const others = list => {
      const with_ = list.filter(s => s.guess && s.guess.scores), now = list[0].date;
      if (!with_.length) return null;
      const best = with_[0].guess.days.map((d, k) => [d, with_.reduce((t, s) => t + s.guess.scores[k], 0) / with_.length]).filter(x => x[0] !== now).sort((a, b) => b[1] - a[1]).slice(0, 3);
      return el('div', { className: 'maybe' }, el('span', {}, 'Or maybe'), ...best.map(([d]) => el('button', { onclick: () => { for (const s of list) { s.date = d; s.dateSet = true; } draw(); } }, Core.shortDate(d))));
    };
    const yes = text => el('button', { className: 'main', id: 'datesRight', onclick: next }, text);
    if (one) box.replaceChildren(el('h2', {}, many ? 'What date is on these sheets?' : 'What date is on this sheet?'),
      el('p', {}, 'This is my best guess. Compare it with the handwriting and change it if it is wrong.'),
      el('div', { className: 'one-date' }, el('label', {}, 'Date', input('sameDate', done[0].date, v => { for (const s of done) { s.date = v; s.dateSet = true; } })), yes('This Date Is Right')), others(done),
      el('div', { className: 'date-pics' }, ...done.map(pic)),
      many ? el('button', { onclick: () => { apart = true; draw(); } }, 'These Sheets Have Different Dates') : '');
    else box.replaceChildren(el('h2', {}, 'What date is on each sheet?'),
      el('p', {}, 'These are my best guesses. Compare each one with the handwriting and change any that are wrong.'),
      ...done.map(s => el('div', { className: 'day' }, pic(s), el('label', {}, 'Date on this sheet', input('d' + s.id, s.date, v => { s.date = v; s.dateSet = true; })), others([s]))),
      el('div', { className: 'acts' }, yes('The Dates Are Right'), el('button', { onclick: () => { apart = false; for (const s of done) s.date = done[0].date; draw(); } }, 'They All Have the Same Date')));
  }

  function drawResults(show) {
    const box = $('results');
    box.hidden = !show;
    if (!show) return;
    const list = days();
    if (view !== 'all' && !list.includes(view)) view = list.length > 1 ? 'all' : list[0];
    const groups = (view === 'all' ? list : [view]).map(group), t = Core.totals(groups);
    const shown = groups.flatMap(g => g.rows), doubts = doubtful(shown), first = doubts.filter(matters), check = first.length ? first : doubts, top = Math.max(1, ...t.zips.map(z => z.count));
    const sum = (name, n, c) => el('div', { className: c || '' }, el('dt', {}, name), el('dd', {}, String(n)));
    const cell = (r, f, k, label, text, num) => el('td', { className: (num ? 'n ' : '') + (f[k] ? 'look' : ''), 'data-l': label }, text);
    box.replaceChildren(
      list.length > 1 ? el('div', { className: 'tabs' }, ...[['all', 'All Dates'], ...list.map(d => [d, Core.shortDate(d)])].map(([v, n]) =>
        el('button', { 'aria-pressed': String(view === v), onclick: () => { view = v; draw(); } }, n))) : '',
      el('h2', {}, view === 'all' ? 'All dates together' : Core.longDate(view)),
      check.length ? el('div', { className: 'notice go' }, el('p', {}, el('strong', {}, plural(check.length, 'row') + (check.length === 1 ? ' needs' : ' need') + ' a quick look.'), first.length ? ' The totals may change as you check them.' : ' These won’t change the totals.'),
        el('button', { className: 'main', onclick: () => openCard(check.map(r => r.id), 0) }, 'Check Them Now')) : el('p', { className: 'good' }, el('strong', {}, '✓ Every number has been checked or read clearly.')),
      el('dl', { className: 'sums' }, sum('Families', t.families), sum('Adults', t.adults), sum('Children', t.children), sum('Diaper packages', t.diapers), sum('Total cost', Core.money(t.cost), 'wide')),
      el('p', { className: 'sum-line' }, plural(t.families, 'family', 'families') + ' × ' + Core.money(PRICES.food) + ' of food, plus ' + plural(t.diapers, 'diaper package') + ' × ' + Core.money(PRICES.diaper)),
      el('h3', {}, 'Diaper packages by ZIP code'),
      t.zips.length ? el('ul', { className: 'zips' }, ...t.zips.map(z => { const bar = el('i', {}); bar.style.width = z.count / top * 100 + '%'; return el('li', {}, el('span', {}, z.zip), bar, el('b', {}, String(z.count))); })) : el('p', {}, 'No diapers were given.'),
      ...groups.flatMap((g, i) => [
        el('h3', {}, view === 'all' ? 'Families on ' + Core.longDate(list[i]) : 'Families, A to Z by last name'),
        el('p', { className: 'count' }, 'Names and addresses are the app’s best reading. Tap a family to see the handwriting and fix anything.'),
        el('table', {}, el('thead', {}, el('tr', {}, ...['Name', 'Address', 'ZIP code'].map(h => el('th', {}, h)), ...['# in family', 'Diaper size', 'Adults', 'Children', 'Cost'].map(h => el('th', { className: 'n' }, h)))),
          el('tbody', {}, ...[...g.rows].sort(Core.compareRows).map(r => {
            const x = Core.family(r, PRICES), f = flagsOf(r);
            return el('tr', { onclick: () => openCard([r.id], 0) }, el('td', { className: f.name ? 'look' : '' }, el('button', {}, Core.clean(r.name) || 'No name')),
              cell(r, f, 'address', 'Address', Core.clean(r.address)), cell(r, f, 'zip', 'ZIP code', r.zip || '–'),
              cell(r, f, 'fam', '# in family', r.fam || '?', 1), cell(r, f, 'diaper', 'Diaper size', r.diaper || '–', 1),
              cell(r, f, '', 'Adults', String(x.adults), 1), cell(r, f, '', 'Children', String(x.children), 1), cell(r, f, '', 'Cost', Core.money(x.cost), 1));
          }))),
        el('button', { className: 'under', onclick: () => addFamily(view === 'all' ? list[i] : view) }, 'Add a Family by Hand')]),
      el('p', { className: 'under' }, el('button', { onclick: () => { datesOk = false; draw(); $('dates').scrollIntoView(); } }, list.length > 1 ? 'Change the Dates' : 'Change the Date')));
  }

  /* Fixing one family */
  function openCard(ids, i, fresh) {
    const card = $('card'), r = rows.find(x => x.id === ids[i]);
    if (!r) { if (card.open) card.close(); return draw(); }
    const flags = fresh ? {} : flagsOf(r), before = { ...r, unsure: { ...r.unsure } };
    const boxes = FIELDS.map(([k, name, w]) => el('div', { className: w }, el('label', {}, name,
      el('input', { type: 'text', id: 'f-' + k, value: r[k], className: flags[k] ? 'look' : '', autocomplete: 'off', spellcheck: false,
        inputMode: k === 'fam' || k === 'zip' ? 'numeric' : 'text', onfocus: e => e.target.select() })), flags[k] ? el('p', { className: 'why' }, flags[k]) : null,
      !fresh && !r.kept && r.others && (r.others[k] || []).length ? el('div', { className: 'maybe' }, el('span', {}, 'Or maybe'), ...r.others[k].map(t => el('button', { type: 'button', onclick: () => { $('f-' + k).value = t; } }, t))) : null));
    const last = i === ids.length - 1;
    const save = () => {
      for (const [k] of FIELDS) r[k] = Core.clean($('f-' + k).value);
      if (Core.isBlank(r)) rows = rows.filter(x => x !== r);
      r.fam = Core.tidyFam(r.fam); r.diaper = Core.tidyDiaper(r.diaper); r.zip = Core.tidyZip(r.zip);
      r.unsure = {}; r.touched = r.kept = true;
      if (FIELDS.some(([k]) => r[k] !== before[k]) && !fresh) toast('Saved', () => { Object.assign(r, before, { kept: before.kept, touched: before.touched }); });
      draw();
    };
    const go = e => { e.preventDefault(); save(); if (last) card.close(); else openCard(ids, i + 1); };
    card.replaceChildren(el('form', { onsubmit: go },
      ids.length > 1 ? el('p', { className: 'count' }, (i + 1) + ' of ' + ids.length) : null,
      el('h2', {}, fresh ? 'Add a family' : ids.length > 1 ? 'Does this match the handwriting?' : 'Fix this family'),
      r.photo ? el('div', { className: 'rowpic' }, el('div', {}, el('img', { src: r.photo, alt: 'This row as written on the sheet' })), el('div', { className: 'rest' }, el('img', { src: r.photo, alt: '' }))) : null,
      el('div', { className: 'fields' }, ...boxes),
      el('div', { className: 'foot' }, el('div', { className: 'acts' },
        el('button', { type: 'button', className: 'danger', onclick: () => {
          const at = rows.indexOf(r); rows.splice(at, 1);
          if (!fresh) toast('Family removed', () => { rows.splice(at, 0, r); });
          draw(); if (last) card.close(); else openCard(ids, i + 1);
        } }, fresh ? 'Cancel' : 'Remove This Row'),
        ids.length > 1 ? el('button', { type: 'button', onclick: () => card.close() }, 'Stop for Now') : fresh ? null : el('button', { type: 'button', onclick: () => card.close() }, 'Cancel')),
      el('button', { className: 'main' }, last ? 'Save' : 'Correct, Next'))));
    if (!card.open) card.showModal();
    card.scrollTop = 0;
    const first = FIELDS.find(([k]) => flags[k]);
    if (first) $('f-' + first[0]).focus({ preventScroll: true }); else if (!fresh) card.querySelector('.main').focus({ preventScroll: true });
  }

  function addFamily(day) {
    const r = { id: next++, sheet: sheets.find(s => s.date === day && s.state === 'done').id, name: '', address: '', zip: '', fam: '', diaper: '', unsure: {}, zipSteps: null, touched: true };
    rows.push(r); openCard([r.id], 0, true);
  }
  $('card').addEventListener('close', () => { rows = rows.filter(r => !Core.isBlank(r) || r.photo); draw(); });

  let timer;
  function toast(text, undo) {
    clearTimeout(timer);
    $('toast').replaceChildren(el('span', {}, text), el('button', { onclick: () => { undo(); $('toast').hidden = true; draw(); } }, 'Undo'));
    $('toast').hidden = false;
    timer = setTimeout(() => { $('toast').hidden = true; }, 9000);
  }

  function startOver() {
    if ($('card').open) $('card').close();
    waiting = [];
    for (const w of [worker, leaving]) if (w) w.terminate();
    worker = leaving = null;
    picking = null; $('coming').hidden = true; step('');
    sheets = []; rows = []; view = 'all'; datesOk = apart = false; $('toast').hidden = $('problem').hidden = true; draw(); touched = false;
    for (const id of ['sheets', 'dates', 'results', 'card', 'toast']) $(id).replaceChildren();
    renew();
  }

  $('take').hidden = !matchMedia('(pointer: coarse)').matches;
  $('take').onclick = () => { retaking = null; pick('camera'); };
  $('choose').onclick = () => { retaking = null; pick('files'); };
  for (const id of ['camera', 'files']) {
    $(id).addEventListener('change', () => picked($(id)));
    $(id).addEventListener('cancel', () => { picking = null; $('coming').hidden = true; if (!waitingFor().length) step(''); });
  }
  $('startOver').onclick = () => {
    $('card').replaceChildren(el('h2', {}, 'Clear everything?'), el('p', {}, 'All pictures and numbers on the screen will be erased.'),
      el('div', { className: 'foot' }, el('button', { onclick: () => $('card').close() }, 'Go Back'), el('button', { className: 'main', onclick: startOver }, 'Yes, Clear It')));
    $('card').showModal();
  };
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
  // A browser may keep a closed page in memory; come back to an empty one instead.
  addEventListener('visibilitychange', () => { if (!document.hidden && waitingFor().length) keepAwake(true); });
  addEventListener('pageshow', e => { if (e.persisted) location.reload(); });

  // Nothing may fail silently: whoever is holding the device can read this out.
  const fault = what => trouble('Something went wrong in the app. Please send this to the person who set it up: ' + what);
  addEventListener('error', e => { if (e.message) fault(e.message + ' (' + e.lineno + ')'); });
  addEventListener('unhandledrejection', e => fault(String(e.reason && e.reason.message || e.reason)));

  sayRestart(); draw();
  addEventListener('pagehide', () => step('')); // Closed or reloaded on purpose.
  if ('serviceWorker' in navigator && isSecureContext) {
    // When a newer version has arrived in the background, switch to it, but never while there is work on the screen.
    const had = navigator.serviceWorker.controller; let newer = false;
    renew = () => { if (newer && !sheets.length && !touched) location.reload(); };
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) { newer = true; renew(); } });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  }
})();
