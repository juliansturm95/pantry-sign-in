// Settles doubtful handwriting with lists of common names and street names.
// The reading model says how likely each letter is at each step; the lists say which words are likely. This finds the best of both.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Words = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789 ', K = ABC.length, SPACE = K - 1, id = {};
  [...ABC].forEach((c, i) => { id[c] = i; });
  // What the pen may have meant when the model saw this shape: letters taken for figures and figures for letters.
  const LOOKS = { O: '0', o: '0', D: '0', Q: '0', U: '0', C: '0', I: '1', l: '1', i: '1', '|': '1l', '/': '1l', '!': '1l', '\\': '1', Z: '2', z: '2', y: '4', Y: '4', A: '4', H: '4', S: '5', s: '5', G: '6', b: '6', T: '7', '?': '7', B: '8', '&': '8', g: '9', q: '9',
    0: 'o', 1: 'il', 2: 'z', 3: 'e', 4: 'a', 5: 's', 6: 'b', 7: 't', 8: 'b', 9: 'g', $: 's', '@': 'a', '(': 'c', '[': 'l' };

  // Folds the model's output to one chance per letter (either case), figure and space, with "nothing" last.
  function fold({ T, C, p }, index, slack = 0.3) {
    const to = new Int8Array(C).fill(-1), like = new Map(), out = [];
    for (const [ch, i] of index) if (ch && i < C) { const k = id[ch.toLowerCase()]; if (k !== undefined) to[i] = k; if (LOOKS[ch]) like.set(i, [...LOOKS[ch]].map(c => id[c])); }
    for (let t = 0; t < T; t++) {
      const q = new Float64Array(K + 1); let sum = 0;
      for (let c = 1; c < C; c++) {
        const v = p[t * C + c]; if (v < 1e-5) continue;
        if (to[c] >= 0) { q[to[c]] += v; sum += v; }
        const l = like.get(c); if (l) for (const k of l) q[k] += v * slack;
      }
      q[K] = Math.max(0, 1 - sum); // Punctuation counts as nothing.
      out.push(q);
    }
    return out;
  }

  // Averages what several readers saw. They step across the strip at the same pace.
  function blend(list, weights) {
    const T = Math.max(...list.map(l => l.length)), out = [], all = weights.reduce((a, b) => a + b, 0);
    for (let t = 0; t < T; t++) {
      const q = new Float64Array(K + 1);
      list.forEach((l, i) => { const s = l[Math.min(l.length - 1, t)]; for (let k = 0; k <= K; k++) q[k] += s[k] * weights[i] / all; });
      out.push(q);
    }
    return out;
  }

  // A word list, kept sorted so that each beginning of a word is simply a range of it.
  function list(pairs) {
    const m = new Map();
    for (const [w, n] of pairs) m.set(w, (m.get(w) || 0) + n);
    const words = [...m.keys()].sort((a, b) => a < b ? -1 : a > b ? 1 : 0), cum = new Float64Array(words.length + 1);
    words.forEach((w, i) => { cum[i + 1] = cum[i] + m.get(w); });
    const pair = new Float64Array(K * K).fill(0.02), row = new Float64Array(K); // Which letters tend to follow which, for words not on the list.
    for (const w of words) { const n = Math.sqrt(m.get(w)); let last = SPACE; for (const c of w + ' ') { const k = id[c]; if (k === undefined) continue; pair[last * K + k] += n; last = k; } }
    for (let a = 0; a < K; a++) { for (let b = 0; b < K; b++) row[a] += pair[a * K + b]; for (let b = 0; b < K; b++) pair[a * K + b] /= row[a]; }
    return { words, cum, pair, total: cum[words.length] };
  }

  // House numbers: any figure is as likely as another.
  function figures() {
    const pair = new Float64Array(K * K).fill(1e-4);
    for (let a = 0; a < K; a++) { for (let d = 26; d < 36; d++) pair[a * K + d] = 0.1; }
    // House numbers mostly have three to five figures.
    return { words: [], cum: new Float64Array(1), pair, total: 1, ends: [0, 0.02, 0.06, 0.3, 1, 0.5, 0.02] };
  }

  function narrow(l, lo, hi, depth, c) {
    const first = (from, to, over) => { while (from < to) { const m = (from + to) >> 1, x = l.words[m].charCodeAt(depth); if (x > c || (!over && x === c)) to = m; else from = m + 1; } return from; };
    if (lo < hi && l.words[lo].length === depth) lo++;
    const a = first(lo, hi, false);
    return [a, first(a, hi, true)];
  }

  // One word being spelled: chance under the list, and chance as a word nobody listed.
  const begin = l => ({ l, lo: 0, hi: l.words.length, n: 0, listed: l.words.length ? 1 : 0, other: 1, last: SPACE });
  function spell(w, k, known) {
    const { l } = w, [lo, hi] = w.lo < w.hi ? narrow(l, w.lo, w.hi, w.n, ABC.charCodeAt(k)) : [0, 0];
    const v = { l, lo, hi, n: w.n + 1, listed: (l.cum[hi] - l.cum[lo]) / l.total, other: w.other * l.pair[w.last * K + k], last: k };
    return [v, (known * v.listed + (1 - known) * v.other) / (known * w.listed + (1 - known) * w.other)];
  }
  function finish(w, known) {
    if (w.l.ends) return w.l.ends[w.n] || 1e-4;
    const done = w.lo < w.hi && w.l.words[w.lo].length === w.n ? (w.l.cum[w.lo + 1] - w.l.cum[w.lo]) / w.l.total : 0;
    return (known * done + (1 - known) * w.other * w.l.pair[w.last * K + SPACE]) / (known * w.listed + (1 - known) * w.other);
  }

  // A plan is a list of stages. next(stage, text) gives [stage, chance] choices that may follow a finished word; end is the chance of stopping.
  function read(steps, plan, set) {
    const eps = 1e-5, key = h => h.text + '|' + h.stage;
    let beam = [];
    for (const [stage, chance] of plan.start) beam.push({ text: '', stage, w: begin(plan.stages[stage]), pb: chance, pn: 0, say: Math.log(chance) });
    const grow = new Map();
    for (const q of steps) {
      const next = new Map(), at = (h, make) => { const k = key(h); let v = next.get(k); if (!v) { v = make || { ...h, pb: 0, pn: 0 }; v.pb = v.pn = 0; next.set(k, v); } return v; };
      const cand = []; for (let k = 0; k < SPACE; k++) if (q[k] > 0.004) cand.push(k);
      const blank = q[K] + eps, gap = q[SPACE] + set.gap * q[K];
      for (const h of beam) {
        const all = h.pb + h.pn, last = h.text ? id[h.text[h.text.length - 1]] : -1, same = at(h);
        same.pb += all * blank; if (last >= 0) same.pn += h.pn * (last === SPACE ? gap : q[last] + eps);
        const kids = k => { // What this text could become, worked out once.
          const g = key(h) + '>' + k; let c = grow.get(g);
          if (!c) {
            c = [];
            if (k === SPACE) { if (h.w.n) { const e = finish(h.w, plan.known); for (const [s, p] of plan.next[h.stage]) c.push({ text: h.text + ' ', stage: s, w: begin(plan.stages[s]), f: Math.pow(e * p, set.trust) * set.bonus }); } }
            if (k !== SPACE || h.w.l.phrases) if (k !== SPACE || h.w.n) { const [w, p] = spell(h.w, k, plan.known); c.push({ text: h.text + ABC[k], stage: h.stage, w, f: Math.pow(p, set.trust) * (h.w.l.ends ? set.figure : set.bonus) }); }
            grow.set(g, c);
          }
          return c;
        };
        const add = (k, p) => { const from = k === last ? h.pb : all; if (from * p <= 0) return; for (const c of kids(k)) { const v = at(c, { text: c.text, stage: c.stage, w: c.w, say: h.say + Math.log(c.f + 1e-300) }); v.pn += from * p * c.f; } };
        for (const k of cand) add(k, q[k]);
        if (last !== SPACE && last >= 0) add(SPACE, gap);
      }
      beam = [...next.values()].sort((a, b) => b.pb + b.pn - a.pb - a.pn).slice(0, set.width);
      const top = beam[0].pb + beam[0].pn; for (const h of beam) { h.pb /= top; h.pn /= top; }
    }
    // `say` is how likely the words themselves are, leaving the handwriting out of it.
    const ends = new Map();
    for (const h of beam) {
      const text = h.text.trim(), stop = h.text.endsWith(' ') ? 0.02 : h.w.n ? finish(h.w, plan.known) * plan.end[h.stage] : 1e-6;
      const f = Math.pow(stop + 1e-300, set.trust), say = h.say + Math.log(f), e = ends.get(text), p = (h.pb + h.pn) * f;
      if (!e) ends.set(text, { text, p, say }); else { e.p += p; e.say = Math.max(e.say, say); }
    }
    return [...ends.values()].sort((a, b) => b.p - a.p);
  }

  // How well a strip fits exactly this text (CTC forward sum), whatever the words.
  function fit(steps, text, set) {
    const L = text.length * 2 + 1, sym = i => i % 2 ? id[text[(i - 1) / 2]] : K, eps = 1e-4;
    let a = new Float64Array(L), log = 0;
    steps.forEach((q, t) => {
      const b = new Float64Array(L), see = k => (k === SPACE ? q[k] + set.gap * q[K] : q[k]) + eps; let s = 0;
      for (let i = 0; i < L; i++) {
        let v = t ? a[i] + (i ? a[i - 1] : 0) : i < 2 ? 1 : 0;
        if (t && i > 1 && i % 2 && sym(i) !== sym(i - 2)) v += a[i - 2];
        s += b[i] = v * see(sym(i));
      }
      if (s) for (let i = 0; i < L; i++) b[i] /= s;
      log += Math.log(s + 1e-300); a = b;
    });
    return log + Math.log(a[L - 1] + (L > 1 ? a[L - 2] : 0) + 1e-300);
  }

  // Every reading that one of the looks at a box suggests.
  function suggest(starts, plan, set) {
    const found = new Map();
    for (const steps of starts) for (const c of read(steps, plan, set).slice(0, set.keep)) { const e = found.get(c.text); if (!e || e.say < c.say) found.set(c.text, c); }
    return [...found.values()];
  }

  // Looks at one strip in several ways (views: lists of steps), lets each suggest readings, and picks the one that fits them all best.
  function settle(starts, views, plan, set) {
    const ranked = suggest(starts, plan, set).map(c => ({ text: c.text, score: c.say + set.weigh / views.length * views.reduce((s, v) => s + fit(v, c.text, set), 0) })).sort((a, b) => b.score - a.score);
    const top = ranked[0].score, sum = ranked.reduce((s, r) => s + Math.exp(r.score - top), 0);
    return { text: ranked[0].text, sure: 1 / sum, others: ranked.slice(1).filter(r => Math.exp(r.score - top) > 0.05 && !/\d[a-z]+\d|^\d+[a-rt-z] /.test(r.text)).slice(0, 3).map(r => r.text) };
  }

  // Lists are stored as lines of "how common word,word,…", each step meaning twice as common.
  const parse = text => text.split('\n').flatMap(l => { const at = l.indexOf(' '), n = Math.pow(2, +l.slice(0, at)); return l.slice(at + 1).split(',').map(w => [w, n]); });

  function namePlan(firstText, lastText) {
    const first = parse(firstText), sum = first.reduce((s, x) => s + x[1], 0);
    for (const c of 'abcdefghijklmnopqrstuvwxyz') first.push([c, sum * 1e-4]);
    for (const w of ['ms', 'mr', 'mrs', 'mister']) first.push([w, sum * 1e-3]);
    return { known: 0.99, stages: { first: list(first), last: list(parse(lastText)) }, start: [['first', 0.93], ['last', 0.07]],
      next: { first: [['last', 0.85], ['first', 0.15]], last: [['last', 0.6], ['first', 0.4]] }, end: { first: 0.02, last: 0.9 } };
  }

  // `streets` is a stored list, or pairs of [street, how much of it there is].
  function streetPlan(streets) {
    const street = list((typeof streets === 'string' ? parse(streets) : streets).map(([w, n]) => [w, Math.pow(n, 0.4)])); street.phrases = true;
    const kind = list(Object.entries({ ave: 30, avenue: 4, dr: 20, drive: 5, st: 12, street: 4, rd: 10, road: 4, ln: 8, lane: 4, ct: 7, court: 3, pl: 6, place: 3, blvd: 7, way: 2, cir: 2, ter: 2, apt: 6, fl: 1, flr: 0.5, unit: 1, '1st': 0.5, '2nd': 0.5, '3rd': 0.2, a: 1, b: 1, c: 1, d: 1 }));
    const side = list(Object.entries({ n: 4, s: 4, e: 2, w: 3, north: 1, south: 1, east: 0.5, west: 0.5 }));
    return { known: 0.98, stages: { number: figures(), side, street, kind }, start: [['number', 0.97], ['street', 0.03]],
      next: { number: [['street', 0.88], ['side', 0.12]], side: [['street', 1]], street: [['kind', 1]], kind: [['kind', 1]] }, end: { number: 0.02, side: 0.01, street: 0.45, kind: 0.7 } };
  }

  const tidy = s => s.replace(/(^|\s)([a-z])/g, (m, a, c) => a + c.toUpperCase()).replace(/\bMc([a-z])/g, (m, c) => 'Mc' + c.toUpperCase());

  const SET = { gap: 0.003, trust: 0.7, bonus: 8, figure: 8, width: 40, keep: 12, weigh: 1 };
  return { ABC, fold, blend, list, figures, read, fit, suggest, settle, namePlan, streetPlan, tidy, SET };
});
