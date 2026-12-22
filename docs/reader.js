// Turns the strips cut from a sheet into text, using a small reading model that runs on the device.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ziplist.js'));
  else root.Reader = factory(root.ZipList);
})(typeof self !== 'undefined' ? self : this, function (ZipList) {
  'use strict';
  // Letters the model tends to see when the pen wrote a figure.
  const LOOKS = { 0: '0OoDQCUcu', 1: '1lI|/!i\\', 2: '2Zz', 3: '3', 4: '4yYuHA', 5: '5Ss', 6: '6bGC', 7: '7T?', 8: '8B&', 9: '9gq' };
  const WEIGHT = 0.6;

  function create(ort, session, dictText) {
    const chars = ['', ...dictText.replace(/\n$/, '').split('\n')], index = new Map(chars.map((c, i) => [c, i]));
    const digitIds = Array.from({ length: 10 }, (_, d) => [...LOOKS[d]].map((c, k) => [index.get(c), k ? WEIGHT : 1]).filter(x => x[0]));

    async function probs(strip) {
      const { w, h, data } = strip, W = Math.max(48, Math.ceil(w / 8) * 8), x = new Float32Array(3 * h * W).fill(1);
      for (let c = 0; c < 3; c++) for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) x[(c * h + j) * W + i] = data[j * w + i] / 127.5 - 1;
      const res = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, h, W]) });
      const out = res[session.outputNames[0]];
      return { T: out.dims[1], C: out.dims[2], p: out.data };
    }

    function text({ T, C, p }) {
      let last = 0, s = '', score = 0, n = 0;
      for (let t = 0; t < T; t++) {
        let b = 0, v = -1;
        for (let c = 0; c < C; c++) if (p[t * C + c] > v) { v = p[t * C + c]; b = c; }
        // Only plain letters, figures and punctuation can appear on these sheets.
        if (b && b !== last) { const ch = chars[b] || ''; if (/^[\x20-\x7e]$/.test(ch)) { s += ch; score += v; n++; } }
        last = b;
      }
      return { text: s.trim(), sure: n ? score / n : 0 };
    }

    // Chance of each figure (0-9) at each step, with "nothing here" last.
    function digitSteps({ T, C, p }) {
      const out = [];
      for (let t = 0; t < T; t++) {
        const q = digitIds.map(ids => ids.reduce((s, [i, w]) => s + w * p[t * C + i], 0));
        const rest = Math.max(1e-6, 1 - q.reduce((a, b) => a + b, 0) );
        out.push([...q.map(v => v + 1e-5), p[t * C] + 0.02 * rest + 1e-5]);
      }
      return out;
    }

    // Finds the date by asking how well each recent day fits what is written, wherever it sits in the strip.
    function date(list, today) {
      const day = 86400000, days = [];
      for (let k = -2; k < 400; k++) { const d = new Date(today - k * day); days.push([k, d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCFullYear()]); }
      const marks = [...'/1lI|-.'].map(c => index.get(c));
      const scores = days.map(() => 0);
      const each = list.map(q => {
        const steps = digitSteps(q), mark = [], any = [];
        for (let t = 0; t < q.T; t++) {
          let m = 0; for (let c = 0; c < q.C; c++) m = Math.max(m, q.p[t * q.C + c]);
          any.push(m); mark.push(marks.reduce((s, i, n) => s + (n && n < 5 ? 0.5 : 1) * q.p[t * q.C + i], 1e-4));
        }
        return days.map(([, m, d, y]) => {
          let bestScore = -Infinity;
          for (const w of new Set([m + '/' + d + '/' + String(y).slice(2), String(m).padStart(2, '0') + '/' + String(d).padStart(2, '0') + '/' + String(y).slice(2)]))
            bestScore = Math.max(bestScore, spot(steps, mark, any, w));
          return bestScore;
        });
      });
      // The strip that fits best is the one that frames the date properly.
      const tops = each.map(e => Math.max(...e)), order = tops.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).slice(0, 3);
      for (const [, i] of order) each[i].forEach((v, k) => { scores[k] += v / order.length; });
      // Sheets are nearly always read within days of being written.
      days.forEach(([k], i) => { scores[i] = Math.max(-9, scores[i]) - (k < 0 ? 1.5 : 1.6 * Math.log(1 + k / 7)); });
      const clear = order[0][0];
      const ranked = days.map((d, k) => ({ d, s: scores[k] })).sort((a, b) => b.s - a.s);
      const sum = ranked.reduce((t, r) => t + Math.exp(r.s - ranked[0].s), 0), [, m, d, y] = ranked[0].d;
      return { value: y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'), sure: clear < -9 ? 0 : 1 / sum, scores: clear < -9 ? null : scores, days: days.map(([, m, d, y]) => y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0')) };
    }

    return { probs, text, digitSteps, date, index };
  }

  // Likelihood that the steps spell exactly this string of figures (CTC forward sum).
  function likelihood(steps, word) {
    if (steps.length && Array.isArray(steps[0][0])) return steps.reduce((s, x) => s + likelihood(x, word), 0) / steps.length;
    const L = word.length * 2 + 1, sym = i => i % 2 ? +word[(i - 1) / 2] : 10;
    let a = new Float64Array(L), log = 0;
    a[0] = steps[0][10]; if (L > 1) a[1] = steps[0][sym(1)];
    for (let t = 1; t < steps.length; t++) {
      const b = new Float64Array(L);
      let s = 0;
      for (let i = 0; i < L; i++) {
        let v = a[i] + (i ? a[i - 1] : 0);
        if (i > 1 && i % 2 && sym(i) !== sym(i - 2)) v += a[i - 2];
        s += b[i] = v * steps[t][sym(i)];
      }
      if (!s) return -Infinity;
      for (let i = 0; i < L; i++) b[i] /= s;
      log += Math.log(s); a = b;
    }
    return log + Math.log(a[L - 1] + (L > 1 ? a[L - 2] : 0) + 1e-300);
  }

  // Best single fit of a date anywhere in the strip, measured against whatever the model liked most.
  function spot(steps, mark, any, word) {
    const L = word.length, a = new Float64Array(2 * L + 2).fill(-Infinity), p = (t, ch) => Math.log(ch === '/' ? mark[t] : steps[t][+ch]);
    a[0] = 0; // State 0: before the date. Odd: on a character. Even: the gap after it. Last even one: after the date.
    for (let t = 0; t < steps.length; t++) {
      const b = new Float64Array(2 * L + 2).fill(-Infinity), free = Math.log(any[t]);
      b[0] = a[0];
      for (let i = 1; i <= 2 * L; i++) {
        if (i % 2) {
          const k = (i - 1) / 2, from = Math.max(a[i], a[i - 1], i > 2 && word[k] !== word[k - 1] ? a[i - 2] : -Infinity);
          b[i] = from + p(t, word[k]) - free;
        } else b[i] = Math.max(a[i], a[i - 1]) + (i === 2 * L ? 0 : Math.log(steps[t][10]) - free);
      }
      a.set(b);
    }
    return Math.max(a[2 * L], a[2 * L - 1]);
  }

  // Ranks candidate words; `prior` gives each a head start in log units.
  function rank(steps, words, prior, trust) {
    const s = words.map(w => ({ word: w, score: (trust || 1) * likelihood(steps, w) + (prior ? prior(w) : 0) })).sort((a, b) => b.score - a.score);
    const top = s[0].score, sum = s.reduce((t, x) => t + Math.exp(x.score - top), 0);
    return s.slice(0, 3).map(x => ({ word: x.word, chance: Math.exp(x.score - top) / sum }));
  }

  // How often each number turns up, so a doubtful scrawl leans towards the likely answer.
  const FAMILY = { 1: 13, 2: 24, 3: 21, 4: 16, 5: 13, 6: 6, 7: 3, 8: 2, 9: 1, 10: 0.5, 11: 0.2, 12: 0.2 };
  const DIAPER = { 0: 24, 1: 14, 2: 10, 3: 9, 4: 9, 5: 13, 6: 17, 7: 2 };

  // Combines the figure reader (looks at the shape) with the word reader (looks at the strip).
  function number(kind, shape, seen, steps) {
    const usual = kind === 'fam' ? FAMILY : DIAPER;
    const wide = seen.replace(/[^A-Za-z0-9/ ]/g, '');
    if (kind === 'diaper') {
      if (/^[NW][ ]?[BR8]$/i.test(wide)) return { value: 'NB', sure: 0.9 };
      const two = wide.match(/^([1-7lI])\s*(?:[o0]r|\/)\s*[1-7lI]$/i);
      if (two) return { value: /[lI]/.test(two[1]) ? '1' : two[1], sure: 0.9 };
    }
    if (!shape) return { value: '', sure: 0.3 };
    const words = Object.keys(usual), text = steps ? rank2(steps, words) : {};
    const s = words.map(w => {
      const a = w.length === 1 ? shape[+w] : 0.002;
      return { w, p: Math.pow(a + 0.004, 1) * Math.pow((text[w] || 0) + 0.02, 0.6) * Math.pow(usual[w], 0.35) };
    }).sort((x, y) => y.p - x.p);
    const sum = s.reduce((t, x) => t + x.p, 0);
    return { value: s[0].w, sure: s[0].p / sum };
  }

  function rank2(steps, words) {
    const l = words.map(w => likelihood(steps, w)), top = Math.max(...l), e = l.map(v => Math.exp(v - top)), sum = e.reduce((a, b) => a + b, 0);
    return Object.fromEntries(words.map((w, i) => [w, e[i] / sum]));
  }

  // ZIP codes are read together: ones seen clearly on these sheets help with the scrawled ones.
  // `hints`, if given, says for each row which ZIP codes its address could be in: { zips: Set, sure }.
  function zips(list, hints = []) {
    const first = list.map(steps => steps && best(Array.isArray(steps[0][0]) ? steps[0] : steps));
    const count = new Map(), area = new Map();
    for (const f of first) if (f && f.chance > 0.6) {
      count.set(f.word, (count.get(f.word) || 0) + 1);
      area.set(f.word.slice(0, 3), (area.get(f.word.slice(0, 3)) || 0) + 1);
    }
    const areas = [...area].sort((a, b) => b[1] - a[1]), main = areas.length ? areas[0][0] : null;
    if (!main || areas[0][1] < 3) return first.map(f => f ? { value: f.word, sure: f.chance * 0.8 } : { value: '', sure: 1 });
    const near = main.slice(0, 2), words = new Set([...count.keys()].filter(w => w.startsWith(near)));
    for (let i = 0; i < 100; i++) { const z = main + String(i).padStart(2, '0'); if (ZipList.real(z)) words.add(z); }
    return list.map((steps, i) => {
      if (!steps) return { value: '', sure: 1 };
      const hint = hints[i], fits = hint ? w => hint.zips.has(w) ? 0 : Math.log(1 - 0.99 * hint.sure) : () => 0;
      const own = first[i], set = new Set(words);
      if (own.word.startsWith(near) && ZipList.real(own.word)) set.add(own.word);
      const mine = w => (count.get(w) || 0) - (w === own.word && own.chance > 0.6 ? 1 : 0);
      const r = rank(steps, [...set], w => Math.log(mine(w) + (w.startsWith(main) ? 0.3 : 0.06)) + fits(w), 0.75);
      const fit = likelihood(steps, r[0].word) / 5, off = [...own.word].filter((c, k) => c !== r[0].word[k]).length;
      if (fit < -5) return { value: '', sure: 0.2 }; // Nothing like a ZIP code, such as a dash through the box.
      return { value: r[0].word, sure: r[0].chance * (off > 1 && own.chance > 0.3 ? 0.6 : 1) };
    });
  }

  // How likely each of the area's ZIP codes is for every row, before looking at the addresses.
  function zipChances(list, known) {
    const got = zips(list).map(z => z.value), count = new Map(), area = new Map();
    for (const z of got) if (z) { count.set(z, (count.get(z) || 0) + 1); area.set(z.slice(0, 3), (area.get(z.slice(0, 3)) || 0) + 1); }
    const main = [...area].sort((a, b) => b[1] - a[1])[0];
    return list.map((steps, i) => {
      const s = known.map(z => Math.log((count.get(z) || 0) - (got[i] === z ? 1 : 0) + (main && z.startsWith(main[0]) ? 0.3 : 0.1)) + (steps ? 0.75 * likelihood(steps, z) : 0));
      const top = Math.max(...s), e = s.map(v => Math.exp(v - top)), sum = e.reduce((a, b) => a + b, 0);
      return new Map(known.map((z, k) => [z, e[k] / sum]));
    });
  }

  // Most likely five figures with no other knowledge, by beam search.
  function best(steps) {
    let beam = new Map([['', [1, 0]]]);
    for (const q of steps) {
      const next = new Map(), add = (w, a, b) => { const v = next.get(w) || [0, 0]; v[0] += a; v[1] += b; next.set(w, v); };
      for (const [w, [pb, pn]] of beam) {
        add(w, (pb + pn) * q[10], w ? pn * q[+w[w.length - 1]] : 0);
        if (w.length < 5) for (let d = 0; d < 10; d++) add(w + d, 0, (w && +w[w.length - 1] === d ? pb : pb + pn) * q[d]);
      }
      const top = [...next].sort((a, b) => b[1][0] + b[1][1] - a[1][0] - a[1][1]).slice(0, 40), z = top[0][1][0] + top[0][1][1];
      beam = new Map(top.map(([w, [a, b]]) => [w, [a / z, b / z]]));
    }
    const full = [...beam].filter(([w]) => w.length === 5).map(([w, [a, b]]) => [w, a + b]).sort((a, b) => b[1] - a[1]);
    const all = [...beam].reduce((s, [, [a, b]]) => s + a + b, 0);
    return full.length ? { word: full[0][0], chance: full[0][1] / all } : { word: '00000', chance: 0 };
  }

  return { create, likelihood, rank, number, zips, zipChances, best };
});
