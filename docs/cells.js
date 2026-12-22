// Cuts the straightened table into boxes, giving each pen stroke to the box it belongs to.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./grid.js'));
  else root.Cells = factory(root.Grid);
})(typeof self !== 'undefined' ? self : this, function (Grid) {
  'use strict';
  const { at, cross } = Grid;
  const NAMES = ['fam', 'diaper', 'name', 'address', 'zip'];
  // Column edges as shares of the table width, averaged over both versions of the sheet.
  const SHAPE = [0, 0.095, 0.2, 0.52, 0.89, 1];

  // Chooses the six upright lines that look most like the sign-in sheet.
  function pickColumns(t) {
    const xs = t.V.map(v => at(v, t.midY));
    let best = null;
    const walk = (from, picked) => {
      if (picked.length === 6) {
        const a = xs[picked[0]], width = xs[picked[5]] - a;
        const err = picked.reduce((s, k, i) => s + Math.abs((xs[k] - a) / width - SHAPE[i]), 0);
        if (!best || err < best.err) best = { err, picked: [...picked] };
        return;
      }
      for (let i = from; i < xs.length; i++) walk(i + 1, [...picked, i]);
    };
    walk(0, []);
    return best && best.err < 0.35 ? best.picked.map(i => t.V[i]) : null;
  }

  // Puts back a row line the photo hid, and adds one above and below the table.
  function fillRows(H, midX) {
    const ys = H.map(l => at(l, midX)), gaps = ys.slice(1).map((y, i) => y - ys[i]), usual = Grid.median(gaps);
    const between = (a, b, t) => {
      const pts = [];
      for (let x = Math.min(a.x0, b.x0); x <= Math.max(a.x1, b.x1); x += 8) pts.push([x, at(a, x) + (at(b, x) - at(a, x)) * t]);
      return Grid.makeLine(pts);
    };
    const out = [H[0]];
    for (let i = 1; i < H.length; i++) {
      const n = Math.round(gaps[i - 1] / usual);
      for (let k = 1; k < n; k++) out.push(between(H[i - 1], H[i], k / n));
      out.push(H[i]);
    }
    const n = out.length;
    out.push(between(out[n - 2], out[n - 1], 2.1));
    return out;
  }

  function build(big, table, scale) {
    const cols = pickColumns(table);
    if (!cols) return null;
    const rows = fillRows(table.H, table.midX);
    const { w, h } = big, ink = Grid.inkMask(big, Math.round(12 * scale), 14);

    // Rub out the printed lines, but leave pen strokes that cross them.
    // Every line pixel is looked at across the line: a short run is print, a long one is a pen stroke.
    const near = Math.round(3 * scale);
    const alongLine = (l, sideways, visit) => {
      const end = sideways ? h : w;
      for (let u = Math.max(0, Math.floor((l.x0 - 30) * scale)); u < Math.min(end, (l.x1 + 30) * scale); u++) {
        const v = Math.round((at(l, u / scale) + 0.5) * scale - 0.5), size = sideways ? w : h;
        if (v < near * 4 || v >= size - near * 4) continue;
        const step = sideways ? 1 : w, i0 = sideways ? u * w + v : v * w + u;
        let hit = null;
        for (let d = 0; d <= near && hit === null; d++) hit = ink[i0 + d * step] ? d : ink[i0 - d * step] ? -d : null;
        if (hit === null) continue;
        let p = hit, q = hit;
        while (p > -near * 4 && ink[i0 + (p - 1) * step]) p--;
        while (q < near * 4 && ink[i0 + (q + 1) * step]) q++;
        visit(i0, step, p, q);
      }
    };
    const rub = (l, sideways) => {
      const runs = [];
      alongLine(l, sideways, (i0, step, p, q) => runs.push(q - p + 1));
      if (!runs.length) return;
      const usual = Grid.median(runs), most = usual * 1.5 + 1, todo = [];
      alongLine(l, sideways, (i0, step, p, q) => { if (q - p + 1 <= most) todo.push([i0, step, p, q]); });
      for (const [i0, step, p, q] of todo) for (let d = p; d <= q; d++) ink[i0 + d * step] = 0;
    };
    for (const l of rows.slice(0, -1)) rub(l, false);
    for (const l of table.V) rub(l, true);

    const rowAt = (x, y) => { let r = -1; for (let i = 0; i < rows.length && at(rows[i], x) <= y; i++) r = i; return r; };
    const colAt = (x, y) => { let c = -1; for (let i = 0; i < 6 && at(cols[i], y) <= x; i++) c = i; return c; };
    const nRows = rows.length - 1, cells = [];
    for (let r = 0; r < nRows; r++) cells.push(NAMES.map(() => ({ ink: 0, blobs: [] })));

    const label = new Int32Array(w * h), stack = [], blobs = [null];
    const top = Math.max(0, Math.floor((Math.min(...rows[0].pts.map(p => p[1])) - 60) * scale));
    const bottom = Math.min(h, Math.ceil((Math.max(...rows[nRows].pts.map(p => p[1])) + 60) * scale));
    for (let i = top * w; i < bottom * w; i++) {
      if (!ink[i] || label[i]) continue;
      const id = blobs.length, b = { id, n: 0, x0: w, x1: 0, y0: h, y1: 0, votes: new Map() };
      label[i] = id; stack.push(i);
      while (stack.length) {
        const j = stack.pop(), x = j % w, y = (j - x) / w;
        b.n++;
        if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < top || nx >= w || ny >= bottom) continue;
          const k = ny * w + nx;
          if (ink[k] && !label[k]) { label[k] = id; stack.push(k); }
        }
      }
      blobs.push(b);
      if (b.n < 6 * scale * scale) continue;
      const cx = (b.x0 + b.x1) / 2 / scale, rowH = at(rows[1], cx) - at(rows[0], cx), high = (b.y1 - b.y0) / scale;
      if (high > rowH * 1.2 && (b.x1 - b.x0) / scale < rowH * 3.2) splitTall(b, cx, rowH);
    }

    // Figures from two rows that touch: cut them apart where the join near the printed line is thinnest.
    function splitTall(b, cx, rowH) {
      const cuts = [];
      for (let r = 0; r < rows.length; r++) {
        const y = at(rows[r], cx);
        if (y < b.y0 / scale + rowH * 0.25 || y > b.y1 / scale - rowH * 0.25) continue;
        let best = null;
        for (let o = -Math.round(rowH * 0.22 * scale); o <= rowH * 0.22 * scale; o++) {
          let n = 0;
          for (let x = b.x0; x <= b.x1; x++) {
            const yy = Math.round(at(rows[r], x / scale) * scale) + o;
            if (yy >= 0 && yy < h && label[yy * w + x] === b.id) n++;
          }
          const cost = n + Math.abs(o) * 0.12;
          if (!best || cost < best.cost) best = { cost, o, r };
        }
        cuts.push(best);
      }
      if (!cuts.length) return;
      const parts = [b, ...cuts.map((_, i) => ({ id: blobs.length + i, n: 0, x0: w, x1: 0, y0: h, y1: 0, votes: new Map() }))];
      const { x0, x1, y0, y1 } = b;
      Object.assign(b, { n: 0, x0: w, x1: 0, y0: h, y1: 0 });
      for (let x = x0; x <= x1; x++) {
        const lim = cuts.map(c => Math.round(at(rows[c.r], x / scale) * scale) + c.o);
        for (let y = y0; y <= y1; y++) {
          if (label[y * w + x] !== b.id) continue;
          let k = 0; while (k < lim.length && y >= lim[k]) k++;
          const q = parts[k];
          label[y * w + x] = q.id; q.n++;
          if (x < q.x0) q.x0 = x; if (x > q.x1) q.x1 = x; if (y < q.y0) q.y0 = y; if (y > q.y1) q.y1 = y;
        }
      }
      blobs.push(...parts.slice(1));
    }

    for (const b of blobs) {
      if (!b || b.n < 6 * scale * scale) continue;
      // Crumbs of printed line, mostly left where two lines meet.
      const mx = (b.x0 + b.x1) / 2 / scale, my = (b.y0 + b.y1) / 2 / scale, tall = (b.y1 - b.y0 + 1) / scale, wide = (b.x1 - b.x0 + 1) / scale;
      if (tall < 7 && rows.some(l => Math.abs(at(l, mx) - my) < 5)) continue;
      if (wide < 7 && table.V.some(l => Math.abs(at(l, my) - mx) < 5) && tall < 40) continue;
      const spots = [];
      let seen = 0;
      for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) if (label[y * w + x] === b.id && seen++ % 7 === 0) spots.push(x, y);
      for (let s = 0; s < spots.length; s += 2) {
        const x = spots[s] / scale, y = spots[s + 1] / scale, key = rowAt(x, y) * 10 + colAt(x, y);
        b.votes.set(key, (b.votes.get(key) || 0) + 1);
      }
      const total = spots.length / 2, rh = at(rows[1], mx) - at(rows[0], mx);
      // A single figure sitting on a line belongs to one row only: the one holding its middle.
      if (tall < rh * 1.15) {
        const r = rowAt(mx, my), byCol = new Map();
        for (const [key, n] of b.votes) { const c = ((key % 10) + 10) % 10; byCol.set(c, (byCol.get(c) || 0) + n); }
        b.votes = new Map([...byCol].filter(([c]) => r >= 0).map(([c, n]) => [r * 10 + c, n]));
      }
      for (const [key, n] of b.votes) {
        const r = Math.floor(key / 10), c = ((key % 10) + 10) % 10;
        if (r < 0 || r >= nRows || c > 4) continue;
        // A word joined to its neighbour is shared; otherwise the stroke goes where most of it is.
        const mine = n / total >= 0.5 || (n / total > 0.25 && total > 60);
        if (mine) { cells[r][c].blobs.push({ b, whole: n / total > 0.62 }); cells[r][c].ink += b.n * n / total; }
      }
    }
    return { rows, cols, cells, nRows, label, big, scale, level: table.level };
  }

  // Draws one box as a clean strip: straightened, only its own ink, white elsewhere.
  function strip(page, r, c, height, stretch = 1) {
    const { rows, cols, label, big, scale } = page, cell = page.cells[r][c];
    if (!cell.blobs.length) return null;
    const whole = new Set(), part = new Set();
    for (const { b, whole: all } of cell.blobs) (all ? whole : part).add(b.id);
    const [ax] = cross(rows[r], cols[c]), [bx] = cross(rows[r + 1], cols[c + 1]);
    const [ax2] = cross(rows[r + 1], cols[c]), [bx2] = cross(rows[r], cols[c + 1]);
    const left = Math.min(ax, ax2) - 14, right = Math.max(bx, bx2) + 14;
    const rowH = at(rows[r + 1], (left + right) / 2) - at(rows[r], (left + right) / 2), pad = 0.55;
    // First at full size, then trimmed to the ink.
    const px = 1 / scale, W = Math.round((right - left) / px), Hh = Math.round(rowH * (1 + 2 * pad) / px);
    const full = new Uint8Array(W * Hh).fill(255);
    let x0 = W, x1 = -1, y0 = Hh, y1 = -1;
    for (let i = 0; i < W; i++) {
      const sx = left + i * px, base = at(rows[r], sx), rh = at(rows[r + 1], sx) - base, X = Math.round(sx * scale);
      if (X < 1 || X >= big.w - 1) continue;
      for (let j = 0; j < Hh; j++) {
        const v = j / Hh * (1 + 2 * pad) - pad, Y = Math.round((base + v * rh) * scale);
        if (Y < 1 || Y >= big.h - 1) continue;
        const k = Y * big.w + X;
        let id = label[k] || label[k - 1] || label[k + 1] || label[k - big.w] || label[k + big.w];
        if (!id) continue;
        const inside = sx >= at(cols[c], base) - 2 && sx <= at(cols[c + 1], base) + 2 && v > -0.04 && v < 1.04;
        if (whole.has(id) || (part.has(id) && inside)) {
          full[j * W + i] = big.data[k];
          if (label[k]) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j; }
        }
      }
    }
    if (x1 < x0) return null;
    // Ink on a white ground: stretch the contrast.
    let dark = 255; const hist = new Uint32Array(256);
    for (const v of full) if (v < 255) hist[v]++;
    let n = 0, all = 0; for (const c of hist) all += c;
    for (let v = 0; v < 255; v++) { n += hist[v]; if (n > all * 0.1) { dark = v; break; } }
    let light = 200; n = 0;
    for (let v = 254; v > 0; v--) { n += hist[v]; if (n > all * 0.12) { light = v; break; } }
    const bh = y1 - y0 + 1, bw = x1 - x0 + 1, box = Math.max(bh * 1.25, rowH * scale * 0.62), m = (box - bh) / 2;
    const outW = Math.max(16, Math.round((bw + box * 0.4) / box * height * stretch)), f = box / height, g = f / stretch, out = new Uint8Array(outW * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < outW; x++) {
      const ya = y0 - m + y * f, xa = x0 - box * 0.2 + x * g;
      let s = 0, k = 0;
      for (let yy = Math.floor(ya); yy < Math.max(ya + f, Math.floor(ya) + 1); yy++) for (let xx = Math.floor(xa); xx < Math.max(xa + g, Math.floor(xa) + 1); xx++) {
        k++; const v = yy < 0 || xx < 0 || yy >= Hh || xx >= W ? 255 : full[yy * W + xx];
        s += v === 255 ? 255 : Math.max(0, Math.min(255, (v - dark) / Math.max(20, light - dark) * 255));
      }
      out[y * outW + x] = s / k;
    }
    return { w: outW, h: height, data: out, heightShare: bh / (rowH * scale), widthPx: bw };
  }

  // The one figure written in a small box, as a 28 by 28 picture for the figure reader.
  // Specks, margin notes and tails from the rows above and below are left out.
  function figure(page, r, c) {
    const { rows, cols, label, big, scale } = page, w = big.w;
    const midX = (cross(rows[r], cols[c])[0] + cross(rows[r + 1], cols[c + 1])[0]) / 2;
    const top = at(rows[r], midX), rowH = at(rows[r + 1], midX) - top;
    const width = at(cols[c + 1], top) - at(cols[c], top);
    const list = page.cells[r][c].blobs.map(({ b }) => b).filter(b => (b.y1 - b.y0) / scale > rowH * 0.12 && !isSmudge(page, b));
    if (!list.length) return null;
    const weigh = b => {
      const x = (b.x0 + b.x1) / 2 / scale, y = (b.y0 + b.y1) / 2 / scale;
      const dx = Math.abs(x - midX) / width, dy = Math.abs(y - top - rowH / 2) / rowH;
      return (b.y1 - b.y0 + b.x1 - b.x0) * (1 - Math.min(0.9, dx * 1.2)) * (1 - Math.min(0.9, dy));
    };
    list.sort((a, b) => weigh(b) - weigh(a));
    const main = list[0], tall = main.y1 - main.y0;
    if (tall / scale < rowH * 0.36) return null;
    const box = { x0: main.x0, x1: main.x1, y0: main.y0, y1: main.y1 }, keep = new Set([main.id]);
    for (const b of list.slice(1)) {
      const size = Math.max(b.y1 - b.y0, b.x1 - b.x0), gapX = Math.max(b.x0 - box.x1, box.x0 - b.x1), gapY = Math.max(b.y0 - box.y1, box.y0 - b.y1);
      const crossesRow = b.y0 / scale < at(rows[r], midX) - rowH * 0.15 || b.y1 / scale > at(rows[r + 1], midX) + rowH * 0.15;
      if (size > tall * 0.22 && gapX < 5 * scale && gapY < 5 * scale && !crossesRow) {
        keep.add(b.id);
        box.x0 = Math.min(box.x0, b.x0); box.x1 = Math.max(box.x1, b.x1); box.y0 = Math.min(box.y0, b.y0); box.y1 = Math.max(box.y1, b.y1);
      }
    }
    const bw = box.x1 - box.x0 + 1, bh = box.y1 - box.y0 + 1, f = Math.max(bw, bh) / 20, small = new Float32Array(784);
    let mx = 0, my = 0, m = 0;
    for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) if (keep.has(label[y * w + x])) { mx += x; my += y; m++; }
    mx /= m; my /= m;
    for (let j = 0; j < 28; j++) for (let i = 0; i < 28; i++) {
      let s = 0, n = 0;
      const xa = mx + (i - 14) * f, ya = my + (j - 14) * f;
      for (let y = Math.floor(ya); y < Math.max(ya + f, Math.floor(ya) + 1); y++) for (let x = Math.floor(xa); x < Math.max(xa + f, Math.floor(xa) + 1); x++) {
        n++; if (x >= 0 && y >= 0 && x < w && y < big.h && keep.has(label[y * w + x])) s++;
      }
      small[j * 28 + i] = Math.min(1, 1.3 * s / n);
    }
    return { data: small, tall: bh / (rowH * scale), wide: bw / (rowH * scale), pieces: keep.size, others: list.length - keep.size };
  }

  // Bands above the table where the date may be, in row heights: wide ones to find it, then closer ones to see it larger.
  const WIDE = [[-4.6, -2.75], [-4.9, -3], [-4.3, -2.6], [-3.5, -1.5], [-3.9, -2], [-3.2, -1.3]];
  const CLOSE = [-4.4, -4.1, -3.8, -3.5, -3.2, -2.9, -2.6].map(y => [y, y + 1.3]);

  // The strip above the table where the date is written, at a few heights since people write high or low.
  function dateStrips(page, height, close) {
    const { rows, cols, big, scale } = page, top = rows[0], out = [];
    const y0 = at(top, at(cols[5], 0)), xl = at(cols[0], y0), xr = at(cols[5], y0), rowH = at(rows[1], (xl + xr) / 2) - at(top, (xl + xr) / 2);
    // The printed line under the date is skipped over, so it isn't taken for part of a figure.
    const under = page.level.map(p => Grid.makeLine(p)).filter(l => l.x1 > xl + (xr - xl) * 0.55 && at(l, l.x0) < at(top, l.x0) - rowH * 0.5);
    for (const [from, to] of close ? CLOSE : WIDE) {
      const start = close ? 0.7 : 0.66;
      const left = xl + (xr - xl) * start, W = Math.round((xr + 10 - left) / ((to - from) * rowH) * height), data = new Uint8Array(W * height).fill(255);
      const f = (to - from) * rowH / height;
      for (let j = 0; j < height; j++) for (let i = 0; i < W; i++) {
        const x = left + i * f;
        let y = at(top, x) + from * rowH + j * f;
        for (const l of under) if (x > l.x0 - 45 && x < l.x1 + 45 && Math.abs(at(l, x) - y) < 2.6) { y = at(l, x) - 3.6; break; }
        const n = Math.max(1, Math.round(f * scale));
        let s = 0, k = 0;
        for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
          const X = Math.round(x * scale) + a, Y = Math.round(y * scale) + b;
          if (X >= 0 && Y >= 0 && X < big.w && Y < big.h) { s += big.data[Y * big.w + X]; k++; }
        }
        data[j * W + i] = k ? s / k : 255;
      }
      const sorted = Uint8Array.from(data).sort(), dark = sorted[Math.floor(sorted.length * 0.01)], light = sorted[Math.floor(sorted.length * 0.6)];
      for (let i = 0; i < data.length; i++) data[i] = Math.max(0, Math.min(255, (data[i] - dark) / Math.max(20, light - dark) * 255));
      out.push({ w: W, h: height, data });
    }
    return out;
  }

  // Shadows and dirt are paler and blotchier than pen.
  function isSmudge(page, b) {
    if (b.pale === undefined) {
      const { label, big } = page, w = big.w;
      let s = 0, n = 0;
      for (let y = b.y0; y <= b.y1; y++) for (let x = b.x0; x <= b.x1; x++) if (label[y * w + x] === b.id) { s += big.data[y * w + x]; n++; }
      let bg = 0, k = 0;
      for (let y = Math.max(0, b.y0 - 6); y <= Math.min(big.h - 1, b.y1 + 6); y++) for (let x = Math.max(0, b.x0 - 6); x <= Math.min(w - 1, b.x1 + 6); x++) if (!label[y * w + x]) { bg += big.data[y * w + x]; k++; }
      b.pale = k ? 1 - (s / n) / (bg / k) : 1;
    }
    return b.pale < 0.2;
  }

  // The box as photographed, straightened and with the paper evened out, but nothing rubbed away. A second look at the same writing.
  function asIs(page, r, c, height) {
    const { rows, cols, big, scale } = page, y0 = at(rows[r], at(cols[c], 0)), left = at(cols[c], y0) + 2, right = at(cols[c + 1], y0) - 2, mid = (left + right) / 2;
    const rowH = at(rows[r + 1], mid) - at(rows[r], mid), h = 64, f = rowH * 1.2 / h, w = Math.max(8, Math.round((right - left) / f)), box = new Float32Array(w * h);
    for (let x = 0; x < w; x++) {
      const X = left + x * f, top = at(rows[r], X) - rowH * 0.1, u = Math.min(big.w - 1, Math.max(0, Math.round(X * scale)));
      for (let y = 0; y < h; y++) box[y * w + x] = big.data[Math.min(big.h - 1, Math.max(0, Math.round((top + y * f) * scale))) * big.w + u];
    }
    // The paper is the brightest thing nearby, smoothed.
    const slide = (src, n, step, count, far, pick) => {
      const out = new Float32Array(src.length);
      for (let i = 0; i < count; i++) for (let j = 0; j < n; j++) {
        let v = 0, k = 0;
        for (let d = -far; d <= far; d++) { const m = Math.min(n - 1, Math.max(0, j + d)), z = src[step === 1 ? i * n + m : m * count + i]; if (pick) { if (z > v) v = z; } else { v += z; k++; } }
        out[step === 1 ? i * n + j : j * count + i] = pick ? v : v / k;
      }
      return out;
    };
    let paper = slide(slide(box, w, 1, h, 4, true), h, 0, w, 4, true);
    for (let k = 0; k < 3; k++) paper = slide(slide(paper, w, 1, h, 8), h, 0, w, 8);
    const v = box.map((b, i) => Math.min(255, b / paper[i] * 255)), dark = Float32Array.from(v).sort()[Math.floor(v.length * 0.02)];
    let end = 60;
    for (let i = 0; i < v.length; i++) v[i] = Math.max(0, Math.min(255, (v[i] - dark) / Math.max(20, 235 - dark) * 255));
    for (let x = 0; x < w; x++) { let n = 0; for (let y = 0; y < h; y++) if (v[y * w + x] < 120) n++; if (n > 1) end = x; }
    const cut = Math.min(w, end + 14), g = h / height, W = Math.max(16, Math.round(cut / g)), data = new Uint8Array(W * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < W; x++) { // Shrunk by averaging.
      let s = 0, k = 0;
      for (let yy = Math.floor(y * g); yy < (y + 1) * g; yy++) for (let xx = Math.floor(x * g); xx < (x + 1) * g; xx++) {
        const a = Math.max(0, Math.min(yy + 1, (y + 1) * g) - Math.max(yy, y * g)) * Math.max(0, Math.min(xx + 1, (x + 1) * g) - Math.max(xx, x * g));
        s += a * v[Math.min(h - 1, yy) * w + Math.min(cut - 1, xx)]; k += a;
      }
      data[y * W + x] = s / k;
    }
    return { w: W, h: height, data };
  }

  return { asIs, NAMES, build, strip, figure, dateStrips, isSmudge, pickColumns };
});
