// Reads one photographed sign-in sheet from start to finish.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./grid.js'), require('./cells.js'), require('./reader.js'), require('./words.js'), require('./places.js'));
  else root.Sheet = factory(root.Grid, root.Cells, root.Reader, root.Words, root.Places);
})(typeof self !== 'undefined' ? self : this, function (Grid, Cells, Reader, Words, Places) {
  'use strict';
  const { at } = Grid;

  function turn(img) { // A quarter turn clockwise.
    const { w, h, data } = img, out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[x * h + (h - 1 - y)] = data[y * w + x];
    return { w: h, h: w, data: out };
  }

  // How crisp the printed lines are: a sharp line goes from paper to ink within a few pixels.
  function crispness(big, table, scale) {
    const got = [];
    for (const l of table.H) for (let x = l.x0 + 10; x < l.x1 - 10; x += 9) {
      const X = Math.round(x * scale), Y = Math.round((at(l, x) + 0.5) * scale), n = Math.round(5 * scale);
      if (Y < n || Y >= big.h - n) continue;
      let lo = 255, hi = 0, step = 0, last = -1;
      for (let d = -n; d <= n; d++) {
        const v = big.data[(Y + d) * big.w + X];
        if (v < lo) lo = v; if (v > hi) hi = v;
        if (last >= 0) step = Math.max(step, Math.abs(v - last));
        last = v;
      }
      if (hi - lo > 25) got.push(step / (hi - lo) * scale);
    }
    return got.length ? Grid.median(got) : 0;
  }

  function brightness(big) {
    const v = [];
    for (let i = 0; i < big.data.length; i += 997) v.push(big.data[i]);
    v.sort((a, b) => a - b);
    return v[Math.floor(v.length * 0.8)];
  }

  // Finds the table, trying the photo sideways and upside down if need be.
  function locate(photo) {
    let big = photo;
    for (let k = 0; k < 4; k++) {
      const scale = Math.max(1, Math.max(big.w, big.h) / 2000), small = Grid.shrink(big, scale), table = Grid.findTable(small);
      if (table.ok) { const page = Cells.build(big, table, scale); if (page) return { big, scale, table, page, turns: k }; }
      if (k < 3) big = turn(big);
    }
    return null;
  }

  // The whole row as photographed, straightened, for checking by eye.
  function rowPhoto(page, r) {
    const { rows, cols, big, scale } = page, y0 = at(rows[r], 0);
    const left = at(cols[0], y0) - 12, right = at(cols[5], at(rows[r], at(cols[5], y0))) + 30, W = 1100, f = (right - left) / W;
    const mid = (left + right) / 2, rowH = at(rows[r + 1], mid) - at(rows[r], mid), H = Math.round(rowH * 1.7 / f), data = new Uint8Array(W * H);
    for (let i = 0; i < W; i++) {
      const x = left + i * f, base = at(rows[r], x) - rowH * 0.35;
      for (let j = 0; j < H; j++) {
        const X = Math.round(x * scale), Y = Math.round((base + j * f) * scale);
        data[j * W + i] = X >= 0 && Y >= 0 && X < big.w && Y < big.h ? big.data[Y * big.w + X] : 255;
      }
    }
    return { w: W, h: H, data };
  }

  function outline(found) {
    const { page, table } = found, { rows, cols, scale } = page, last = table.H[table.H.length - 1], c = (h, v) => Grid.cross(h, v).map(z => z * scale);
    return { w: found.big.w, h: found.big.h, turns: found.turns, points: [c(rows[0], cols[0]), c(rows[0], cols[5]), c(last, cols[5]), c(last, cols[0])] };
  }

  // Puts back spaces lost between close-written words, as in "AnnSmith" or "12Main".
  const space = s => s.replace(/([a-z]{2})(?=[A-Z][a-z])/g, (m, a, i) => /(^|\s)(Mac|De|La|Le|Di|Du|Van)$/.test(s.slice(0, i + 2)) ? m : m + ' ')
    .replace(/^(\d+)(?=[A-Za-z]{2})(?!(st|nd|rd|th)\b)/i, '$1 ');

  const LOOKS = 4;

  // Reads one box in stages. `quick` is the small reader and `slow` the large one, which takes about six times as long,
  // so for the numbers it is asked only when the small one is unsure. Each box can be seen cleaned up or as photographed.
  function looker(page, r, c, [quick, slow]) {
    const clean = Cells.strip(page, r, c, 48); if (!clean) return null;
    const raw = Cells.asIs(page, r, c, 48), seen = [];
    const ask = async (reader, strip) => { const q = await reader.probs(strip); seen.push({ q, strip }); return q; };
    let stage = 0;
    return { clean, seen, more: async () => {
      stage++;
      if (stage === 1) { await ask(quick, clean); await ask(quick, raw); } else await ask(slow, stage === 2 ? raw : clean);
      return stage;
    } };
  }

  // Has both readers look at the box both ways, and lists what the word lists make of each look.
  async function study(l, plan, index) {
    while (l.seen.length < LOOKS) await l.more();
    const views = l.seen.map(x => Words.fold(x.q, index)), starts = [...views];
    for (const strip of new Set(l.seen.map(x => x.strip))) { const v = views.filter((_, i) => l.seen[i].strip === strip); if (v.length > 1) starts.push(Words.blend(v, v.map(() => 1))); }
    return { views, starts };
  }
  const shown = r => ({ value: Words.tidy(r.text), sure: r.sure, others: r.others.map(Words.tidy) });

  async function readName(l, plan, index) {
    const { views, starts } = await study(l, plan, index);
    return shown(Words.settle(starts, views, plan, Words.SET));
  }

  // An address is also held against the real streets and house numbers of the area, if there is a list of them.
  async function readAddress(l, { plan, places }, zips, index) {
    const { views, starts } = await study(l, plan, index);
    if (!places) return shown(Words.settle(starts, views, plan, Words.SET));
    const options = Words.suggest(starts, plan, Words.SET), hold = near => { const r = Places.settle(places, options, views, zips, Words.SET, near); return { ...shown(r), street: r.street, zips: r.zips }; };
    return { ...hold(null), again: hold };
  }

  // Says quickly whether a picture is good enough, before the slow reading starts.
  function check(photo) {
    const found = locate(photo);
    if (!found) return { ok: false, reason: brightness(photo) < 75 ? 'dark' : 'table' };
    const crisp = crispness(found.big, found.table, found.scale), light = brightness(found.big);
    return { ok: true, warn: light < 75 ? 'dark' : crisp < BLUR ? 'blur' : null, crisp, light, outline: outline(found) };
  }

  // engine = { readers, figure(shape) -> ten chances, names, streets(area) -> { plan, places } }. progress(share) is called as rows are read.
  async function read(photo, engine, today, progress) {
    const { page, table } = locate(photo), out = { rows: [] };
    const { readers } = engine, reader = readers[0], places = [];

    const jobs = [];
    for (let r = 0; r < page.nRows; r++) {
      const ink = page.cells[r].map(c => c.ink), wrote = ink[2] > 150 || ink[3] > 150;
      const fam = Cells.figure(page, r, 0);
      if (!wrote && !fam) continue;
      if (r >= page.nRows - 1 && !(ink[2] > 300 && ink[3] > 300 && fam)) continue; // Below the table: only a real extra family.
      jobs.push({ r, fam });
    }
    let done = 0;
    for (const { r, fam } of jobs) {
      const row = { photo: rowPhoto(page, r) }, look = async c => { const l = looker(page, r, c, readers); if (l) await l.more(); return l; };
      for (const [c, kind, shape] of [[0, 'fam', fam], [1, 'diaper', Cells.figure(page, r, 1)]]) {
        const l = shape && await look(c);
        row[kind] = { value: '', sure: 1 };
        if (!l) continue;
        const chances = await engine.figure(shape.data), number = () => Reader.number(kind, chances, reader.text(l.seen[0].q).text, l.seen.map(x => reader.digitSteps(x.q)));
        row[kind] = number();
        while (row[kind].sure < 0.9 && l.seen.length < 4) { await l.more(); row[kind] = number(); }
      }
      const plain = {};
      for (const [c, kind] of [[2, 'name'], [3, 'address']]) {
        const l = await look(c);
        plain[kind] = l && l.clean.heightShare > 0.3 ? space(reader.text(l.seen[0].q).text) : '';
        row[kind] = { value: plain[kind], sure: 0, others: [] };
        if (!/[a-z0-9]{2}/i.test(plain[kind])) continue;
        if (kind === 'name') row.name = await readName(l, engine.names, reader.index); else places.push([row, l]);
      }
      const z = await look(4);
      if (z && z.clean.heightShare > 0.3) { await z.more(); row.zipSteps = z.seen.map(x => reader.digitSteps(x.q)); } else row.zipSteps = null;
      // Helpers often jot column totals under the table; only a name with an address counts as a family there.
      const below = r >= page.nRows - 1, wrote = below ? /[a-z].*[a-z].*[a-z]/i.test(plain.name) && /[a-z0-9].*[a-z0-9].*[a-z0-9]/i.test(plain.address)
        : /[a-z0-9]{2}/i.test(plain.name + plain.address) || row.fam.value;
      if (wrote) out.rows.push(row);
      if (progress) progress(++done / jobs.length * 0.7);
    }
    // The ZIP codes say which part of the country this is, and so which street names to expect.
    const areas = new Map();
    for (const { value } of Reader.zips(out.rows.map(r => r.zipSteps))) if (value) areas.set(value.slice(0, 3), (areas.get(value.slice(0, 3)) || 0) + 1);
    const main = [...areas].sort((a, b) => b[1] - a[1])[0], streets = await engine.streets(main && main[1] > 2 ? main[0] : '');
    const known = streets.places ? Reader.zipChances(out.rows.map(r => r.zipSteps), [...streets.places.size.keys()]) : [];
    done = 0;
    for (const [row, l] of places) {
      row.address = await readAddress(l, streets, known[out.rows.indexOf(row)] || new Map(), reader.index);
      if (progress) progress(0.7 + 0.3 * ++done / places.length);
    }
    // Neighbours tend to come together, so the streets read clearly on these sheets help with the doubtful ones.
    const near = engine.near || (engine.near = Object.assign(new Map(), { all: 0 }));
    for (const [{ address: a }] of places) if (a.street && a.sure > 0.8) { near.set(a.street, (near.get(a.street) || 0) + 1); near.all++; }
    for (const [row] of places) {
      if (near.all && row.address.again && row.address.sure < 0.9) row.address = row.address.again(near);
      const { again, zips, street, ...a } = row.address;
      row.address = a; row.zipHint = zips && zips.size ? { zips, sure: a.sure } : null;
    }
    // The large reader is much the better one at dates.
    const qs = [];
    for (const s of [...Cells.dateStrips(page, 48), ...Cells.dateStrips(page, 48, true)]) qs.push(await readers[1].probs(s));
    out.date = reader.date(qs, today);
    out.datePhoto = datePhoto(page);
    return out;
  }

  function datePhoto(page) {
    const { rows, cols, big, scale } = page, top = rows[0], y = at(top, 0), xl = at(cols[0], y), xr = at(cols[5], y), mid = (xl + xr) / 2;
    const rowH = at(rows[1], mid) - at(top, mid), left = xl + (xr - xl) * 0.6, W = 640, f = (xr + 10 - left) / W, H = Math.round(4 * rowH / f), data = new Uint8Array(W * H);
    for (let i = 0; i < W; i++) for (let j = 0; j < H; j++) {
      const x = left + i * f, X = Math.round(x * scale), Y = Math.round((at(top, x) - 5 * rowH + j * f) * scale);
      data[j * W + i] = X >= 0 && Y >= 0 && X < big.w && Y < big.h ? big.data[Y * big.w + X] : 255;
    }
    return { w: W, h: H, data };
  }

  const BLUR = 0.45;
  return { read, check, locate, crispness, brightness, turn, BLUR };
});
