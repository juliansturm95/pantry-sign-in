// Finds the sign-in table in a photo and works out where every row and column is.
// Everything here is plain arithmetic on a greyscale picture, so it runs offline.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Grid = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function shrink(img, factor) {
    const w = Math.floor(img.w / factor), h = Math.floor(img.h / factor), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.floor(y * factor), y1 = Math.max(y0 + 1, Math.floor((y + 1) * factor));
      for (let x = 0; x < w; x++) {
        const x0 = Math.floor(x * factor), x1 = Math.max(x0 + 1, Math.floor((x + 1) * factor));
        let s = 0;
        for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) s += img.data[yy * img.w + xx];
        out[y * w + x] = s / ((y1 - y0) * (x1 - x0));
      }
    }
    return { w, h, data: out };
  }

  // Marks pixels clearly darker than the paper around them. Copes with shadows.
  function inkMask(img, radius, drop) {
    const { w, h, data } = img, W = w + 1, sum = new Float64Array(W * (h + 1)), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) { row += data[y * w + x]; sum[(y + 1) * W + x + 1] = sum[y * W + x + 1] + row; }
    }
    for (let y = 0; y < h; y++) {
      const a = Math.max(0, y - radius), b = Math.min(h, y + radius + 1);
      for (let x = 0; x < w; x++) {
        const c = Math.max(0, x - radius), d = Math.min(w, x + radius + 1);
        const mean = (sum[b * W + d] - sum[a * W + d] - sum[b * W + c] + sum[a * W + c]) / ((b - a) * (d - c));
        if (data[y * w + x] < mean - drop) out[y * w + x] = 1;
      }
    }
    return out;
  }

  function transpose(mask, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[x * h + y] = mask[y * w + x];
    return out;
  }

  // Pixels lying on a long, nearly straight, nearly level stroke. Handwriting rarely does.
  function levelStrokes(mask, w, h, length, share, maxSlope) {
    const fat = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (mask[i] || (y && mask[i - w]) || (y < h - 1 && mask[i + w])) fat[i] = 1;
    }
    const best = new Uint8Array(w * h), half = length >> 1, need = Math.ceil(length * share);
    const step = 0.02, reach = Math.ceil(maxSlope * w), offs = new Int32Array(w);
    for (let s = -maxSlope; s <= maxSlope + 1e-9; s += step) {
      for (let x = 0; x < w; x++) offs[x] = Math.round(s * x);
      for (let y0 = -reach; y0 < h + reach; y0++) {
        let run = 0;
        for (let x = 0; x < w; x++) {
          const y = y0 + offs[x];
          if (y >= 0 && y < h && fat[y * w + x]) run++;
          const bx = x - length;
          if (bx >= 0) { const by = y0 + offs[bx]; if (by >= 0 && by < h && fat[by * w + bx]) run--; }
          if (run >= need) {
            const cx = x - half, cy = y0 + offs[cx];
            if (cy >= 0 && cy < h && run > best[cy * w + cx]) best[cy * w + cx] = Math.min(255, run);
          }
        }
      }
    }
    return best;
  }

  // Joins those pixels into pieces, each a list of y positions by x.
  function pieces(resp, w, h) {
    const seen = new Uint8Array(w * h), out = [], stack = [];
    for (let i = 0; i < w * h; i++) {
      if (!resp[i] || seen[i]) continue;
      seen[i] = 1; stack.push(i);
      const cols = new Map();
      while (stack.length) {
        const j = stack.pop(), x = j % w, y = (j - x) / w;
        let c = cols.get(x);
        if (!c) cols.set(x, c = [0, 0]);
        const weight = resp[j] * resp[j]; c[0] += weight * y; c[1] += weight;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const k = ny * w + nx;
          if (resp[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
        }
      }
      if (cols.size < 12) continue;
      const pts = [...cols].map(([x, c]) => [x, c[0] / c[1]]).sort((a, b) => a[0] - b[0]);
      out.push(pts);
    }
    return out;
  }

  function fit(pts) {
    let n = pts.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const [x, y] of pts) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
    const d = n * sxx - sx * sx, b = d ? (n * sxy - sx * sy) / d : 0;
    return { b, a: (sy - b * sx) / n };
  }

  const at = (line, x) => {
    const p = line.pts, n = p.length;
    if (x <= p[0][0]) return line.head.a + line.head.b * x;
    if (x >= p[n - 1][0]) return line.tail.a + line.tail.b * x;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p[m][0] <= x) lo = m; else hi = m; }
    const t = (x - p[lo][0]) / (p[hi][0] - p[lo][0]);
    return p[lo][1] + t * (p[hi][1] - p[lo][1]);
  };

  function makeLine(pts) {
    const x0 = pts[0][0], x1 = pts[pts.length - 1][0];
    const span = Math.max(160, (x1 - x0) * 0.35);
    const head = fit(pts.filter(p => p[0] <= x0 + span)), tail = fit(pts.filter(p => p[0] >= x1 - span));
    return { pts, x0, x1, head, tail };
  }

  // Links pieces that continue one another across gaps.
  function joinPieces(list, maxGap) {
    let lines = list.map(makeLine).sort((a, b) => (b.x1 - b.x0) - (a.x1 - a.x0));
    for (let again = true; again;) {
      again = false;
      outer: for (let i = 0; i < lines.length; i++) for (let j = 0; j < lines.length; j++) {
        if (i === j) continue;
        const a = lines[i], b = lines[j];
        if (a.x1 > b.x0 + 10 || b.x0 - a.x1 > maxGap) continue;
        const m = (a.x1 + b.x0) / 2, tol = 3 + (b.x0 - a.x1) * 0.02;
        const longA = a.x1 - a.x0, longB = b.x1 - b.x0;
        // Trust the longer piece's direction when the other is short.
        const gap = longA >= longB ? Math.abs(at(a, b.x0) - b.pts[0][1]) : Math.abs(at(b, a.x1) - a.pts[a.pts.length - 1][1]);
        if (Math.min(gap, Math.abs(at(a, m) - at(b, m))) > tol) continue;
        const pts = a.pts.concat(b.pts.filter(p => p[0] > a.x1));
        lines = lines.filter((_, k) => k !== i && k !== j);
        lines.push(makeLine(pts)); again = true; break outer;
      }
    }
    return lines;
  }

  // Where a level line meets an upright one (upright lines store x by y).
  function cross(hl, vl) {
    let x = vl.pts[0][1], y = 0;
    for (let i = 0; i < 8; i++) { y = at(hl, x); x = at(vl, y); }
    return [x, y];
  }

  function median(a) { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; }

  // Returns { rows, cols } of lines in small-picture coordinates, or null when no table is seen.
  function findTable(small) {
    const { w, h } = small, mask = inkMask(small, 12, 12);
    const len = Math.round(w / 14);
    const hResp = levelStrokes(mask, w, h, len, 0.88, 0.22);
    const vResp = levelStrokes(transpose(mask, w, h), h, w, len, 0.88, 0.22);
    const level = pieces(hResp, w, h);
    let H = joinPieces(level, w * 0.25).filter(l => l.x1 - l.x0 > w * 0.2);
    let V = joinPieces(pieces(vResp, h, w), h * 0.15).filter(l => l.x1 - l.x0 > h * 0.12);
    const meets = (hl, vl) => {
      const [x, y] = cross(hl, vl), t = 25 + len / 2;
      return x > hl.x0 - t && x < hl.x1 + t && y > vl.x0 - t && y < vl.x1 + t;
    };
    for (let i = 0; i < 6; i++) {
      V = V.filter(v => H.filter(l => meets(l, v)).length >= 7);
      H = H.filter(l => V.filter(v => meets(l, v)).length >= Math.max(3, V.length * 0.6));
    }
    if (V.length < 5 || H.length < 7) return { ok: false, H, V, mask };
    const midY = median(H.map(l => at(l, w / 2)));
    V.sort((a, b) => at(a, midY) - at(b, midY));
    V = V.filter((v, i) => !i || at(v, midY) - at(V[i - 1], midY) > w * 0.02);
    const midX = (at(V[0], midY) + at(V[V.length - 1], midY)) / 2;
    H.sort((a, b) => at(a, midX) - at(b, midX));
    H = H.filter((l, i) => !i || at(l, midX) - at(H[i - 1], midX) > h * 0.006);
    return { ok: true, H, V, mask, midX, midY, level };
  }

  return { shrink, inkMask, levelStrokes, findTable, at, cross, makeLine, median, transpose };
});
