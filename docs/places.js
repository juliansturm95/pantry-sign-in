// Checks what an address box seems to say against the real streets and house numbers of the area.
// The list comes from the U.S. Census Bureau: every street, the ZIP codes it runs through, and the hundreds its houses are numbered in.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./words.js'));
  else root.Places = factory(root.Words);
})(typeof self !== 'undefined' ? self : this, function (Words) {
  'use strict';
  const { ABC, fit } = Words, SPACE = ABC.length - 1, NONE = ABC.length, DIGIT = 26, EPS = 1e-4, TINY = 1e-150, id = {};
  [...ABC].forEach((c, i) => { id[c] = i; });
  const FULL = { ave: 'avenue', dr: 'drive', st: 'street', rd: 'road', ln: 'lane', ct: 'court', pl: 'place', blvd: 'boulevard', cir: 'circle', ter: 'terrace' };

  // Lines of "street <tab> kinds|sides <tab> zip:blocks;zip:blocks", with blocks in base 36 and runs as a-b.
  // Sides are the directions (n, s, e, w) a street goes by, as in N Hanley; a capital means that it nearly always has it.
  function load(text) {
    const streets = [], size = new Map();
    for (const line of text.split('\n')) {
      const [name, about, where] = line.split('\t'); if (!where) continue;
      const [kinds, sides] = about.split('|');
      const zips = new Map();
      for (const part of where.split(';')) {
        const [zip, runs] = part.split(':'), blocks = new Set();
        for (const r of runs.split(',')) { const [a, b] = r.split('-').map(x => parseInt(x, 36)); for (let i = a; i <= (b === undefined ? a : b); i++) blocks.add(i); }
        zips.set(zip, blocks); size.set(zip, (size.get(zip) || 0) + blocks.size);
      }
      streets.push({ name, kinds: kinds ? kinds.split(',') : [], sides: sides || '', zips });
    }
    streets.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    return { streets, names: new Set(streets.map(s => s.name)), size, all: [...size.values()].reduce((a, b) => a + b, 0) };
  }

  // The same streets as a word list for Words.streetPlan: how many blocks each one has.
  const weights = db => db.streets.map(s => [s.name, [...s.zips.values()].reduce((n, b) => n + b.size, 0)]);

  // Makes the steps ready for spelling along them: a step never quite rules a letter out.
  const ready = (steps, set) => steps.map(q => { const v = Float64Array.from(q, x => x + EPS); v[SPACE] += set.gap * q[NONE]; let top = 0; for (const x of v) if (x > top) top = x; return v.map(x => x / top); });

  // Having spelled some text (n: just wrote its last letter, b: paused after it, at each step), spells one more letter.
  function spell(q, from, last, k) {
    const T = q.length, n = new Float64Array(T + 1), b = new Float64Array(T + 1); let top = 0;
    for (let t = 1; t <= T; t++) {
      const x = q[t - 1][k] * (n[t - 1] + from.b[t - 1] + (last === k ? 0 : from.n[t - 1])), y = q[t - 1][NONE] * (b[t - 1] + n[t - 1]);
      n[t] = x < TINY ? 0 : x; b[t] = y < TINY ? 0 : y; // Vanishing numbers are slow to work with.
      if (x > top) top = x;
    }
    return { n, b, top };
  }
  function start(q) {
    const n = new Float64Array(q.length + 1), b = new Float64Array(q.length + 1); b[0] = 1;
    for (let t = 1; t <= q.length; t++) b[t] = b[t - 1] * q[t - 1][NONE];
    return { n, b, top: 1 };
  }
  const write = (q, text) => { let s = start(q), last = -1; for (const c of text) { s = spell(q, s, last, id[c]); last = id[c]; } return s; };

  // What may follow the street name, worked out backwards: chance of the rest of the strip from each step on.
  function endings(q) {
    const T = q.length, end = new Float64Array(T + 2); end[T] = 1;
    // After the name comes nothing, or a gap and then anything at all at a small price per step.
    for (let t = T - 1; t >= 0; t--) end[t] = end[t + 1] * q[t][NONE];
    const any = new Float64Array(T + 2); any[T] = 1; for (let t = T - 1; t >= 0; t--) any[t] = any[t + 1] * 0.55;
    const tail = new Float64Array(T + 1); for (let t = T - 1; t >= 0; t--) tail[t] = Math.max(tail[t + 1] * q[t][NONE], q[t][SPACE] * any[t + 1]);
    return end.map((v, t) => 0.4 * v + 0.6 * (tail[t] || 0));
  }

  // The house numbers the box may hold: those suggested already, and each of them with one figure changed, dropped or added.
  function numbers(texts, qs) {
    const seen = new Set();
    for (const t of texts) { const m = /^(\d{1,5}) /.exec(t + ' '); if (m) seen.add(m[1]); }
    for (const n of [...seen].slice(0, 12)) {
      for (let i = 0; i <= n.length; i++) for (let d = 0; d < 10; d++) { if (i < n.length) seen.add(n.slice(0, i) + d + n.slice(i + 1)); if (n.length < 5) seen.add(n.slice(0, i) + d + n.slice(i)); }
      if (n.length > 2) for (let i = 0; i < n.length; i++) seen.add(n.slice(0, i) + n.slice(i + 1));
    }
    const out = [...seen].filter(n => n[0] !== '0').map(n => {
      const runs = qs.map(q => write(q, n + ' ')); // It must be possible to have written the number by some step.
      return { n, runs, score: runs.reduce((s, r) => s + Math.log(r.top + 1e-300), 0) / qs.length };
    }).sort((a, b) => b.score - a.score);
    return out.filter(x => x.score > out[0].score - 9).slice(0, 40);
  }

  // How well one street fits after any of the numbers.
  function fits(name, qs, froms, tails) {
    let sum = 0;
    qs.forEach((q, v) => { let s = froms[v], last = SPACE, x = 0; for (const c of name) { s = spell(q, s, last, id[c]); last = id[c]; } for (let t = 0; t <= q.length; t++) x += (s.n[t] + s.b[t]) * tails[v][t]; sum += Math.log(x + 1e-300); });
    return sum / qs.length;
  }

  // Finds the streets that fit best after any of the numbers, walking the sorted list so that shared beginnings are spelled once.
  function find(streets, qs, froms, tails, floor) {
    const best = [], V = qs.length, stack = [{ d: 0, at: froms, last: SPACE }]; let bar = floor, before = '';
    for (const s of streets) {
      const w = s.name; let d = 0; while (d < w.length && d < before.length && w[d] === before[d]) d++;
      while (stack.length > d + 1) stack.pop();
      let top = stack[stack.length - 1];
      if (top.dead !== undefined && top.d <= d) { before = w; continue; }
      let dead = false;
      while (top.d < w.length) {
        const k = id[w[top.d]]; let most = 0; const at = [];
        for (let v = 0; v < V; v++) { const r = spell(qs[v], top.at[v], top.last, k); at.push(r); most += Math.log(r.top + 1e-300); }
        top = { d: top.d + 1, at, last: k }; if (most / V < bar) { top.dead = true; dead = true; }
        stack.push(top); if (dead) break;
      }
      before = dead ? w.slice(0, top.d) : w;
      if (dead) continue;
      let sum = 0;
      for (let v = 0; v < V; v++) { const { n, b } = top.at[v], e = tails[v]; let x = 0; for (let t = 0; t < n.length; t++) x += (n[t] + b[t]) * e[t]; sum += Math.log(x + 1e-300); }
      sum /= V;
      best.push({ s, score: sum });
      if (best.length > 400) { best.sort((a, b) => b.score - a.score); best.length = 120; bar = Math.max(floor, best[119].score - 3); }
    }
    return best.sort((a, b) => b.score - a.score).slice(0, 120);
  }

  // How likely an address on this street is before looking at the pen strokes: is it in the likely ZIP codes, with such numbers?
  // `near` says how often each street has turned up on these sheets already: neighbours tend to come together.
  function chances(db, s, zips, set, near) {
    const blocks = new Map(), met = near && near.all ? (near.get(s.name) || 0) / near.all * set.near : 0; let any = 0, many = 0;
    if (met) for (const all of s.zips.values()) many += all.size;
    for (const [zip, all] of s.zips) {
      const z = ((zips.get(zip) || 0) * (1 - set.stray) + set.stray * db.size.get(zip) / db.all) / db.size.get(zip);
      any += z * set.odd * all.size * 1e-4;
      for (const b of all) blocks.set(b, (blocks.get(b) || 0) + z * (1 - set.odd) / 100 + (met ? met / many / 100 : 0));
    }
    return number => any + (blocks.get(Math.floor(number / 100)) || 0);
  }

  const SET = { stray: 0.1, odd: 0.05, listed: 0.9, trust: 0.7, reach: 9, near: 0.15 };

  // others: what the word lists alone suggest, as [{ text, say }]; zips: how likely each ZIP code is for this row.
  // near: the streets already met, see `chances`.
  // Returns every reading worth weighing, each with how likely the words are and how well they fit.
  function weigh(db, others, views, zips, words, near, set = SET) {
    const qs = views.map(v => ready(v, words)), found = new Map(), add = (text, say, s) => { const e = found.get(text); if (!e || e.say < say) found.set(text, { text, say, s }); };
    for (const o of others) add(o.text, o.say + set.trust * Math.log(1 - set.listed), null);
    const nums = numbers(others.map(o => o.text), qs);
    if (nums.length && db) {
      const low = qs.map((_, v) => Math.max(...nums.map(x => x.runs[v].top)));
      const from = qs.map((q, v) => { const n = new Float64Array(q.length + 1), b = new Float64Array(q.length + 1); for (const x of nums) { const w = Math.exp(x.score - nums[0].score) / x.runs[v].top; for (let t = 0; t <= q.length; t++) { n[t] += w * x.runs[v].n[t]; b[t] += w * x.runs[v].b[t]; } } return { n, b, top: low[v] }; });
      const tails = qs.map(endings), bonus = Math.log(words.bonus), figure = Math.log(words.figure);
      // A street that the word lists suggested shows how good a fit can be, so that poor ones are dropped after a letter or two.
      const guesses = new Set(others.slice(0, 60).flatMap(o => { const w = o.text.split(' ').slice(1); return [w.join(' '), w.slice(0, -1).join(' ')]; }).filter(w => w && db.names.has(w)));
      const best = Math.max(-1e9, ...[...guesses].map(w => fits(w, qs, from, tails)));
      const pairs = [], fitting = find(db.streets, qs, from, tails, best - set.reach);
      for (const { s, score } of fitting) for (let i = 0, of = chances(db, s, zips, set, near); i < nums.length; i++) {
        const x = nums[i], p = of(+x.n);
        pairs.push({ s, n: x.n, p, score: score + x.score + set.trust * Math.log(p * set.listed) + s.name.length * bonus * 0.99 + x.n.length * figure });
      }
      pairs.sort((a, b) => b.score - a.score);
      for (const { s, n, p } of pairs.slice(0, 40)) {
        const say = (q, len) => set.trust * Math.log(p * set.listed * q) + n.length * figure + (len + 2) * bonus;
        const names = [[s.name, 0.86]];
        for (const d of 'nsew') names.push([d + ' ' + s.name, s.sides.includes(d.toUpperCase()) ? 0.5 : s.sides.includes(d) ? 0.15 : 0.001]);
        if (/^\d+(st|nd|rd|th)$/.test(s.name)) names.push([s.name.slice(0, -2), 0.3]);
        for (const [name, share] of names) {
          const base = n + ' ' + name; add(base, say(0.42 * share, name.length) - bonus, s);
          for (const k of ['ave', 'st', 'dr', 'rd', 'ct', 'ln', 'pl', 'blvd']) {
            const right = s.kinds.indexOf(k), q = share * (right === 0 ? 0.45 : right > 0 ? 0.12 : 0.004);
            if (share < 0.5 && right) continue;
            add(base + ' ' + k, say(q, name.length + k.length), s);
            if (right >= 0) add(base + ' ' + FULL[k], say(q * 0.12, name.length + FULL[k].length), s);
          }
        }
      }
    }
    return [...found.values()].map(c => ({ ...c, score: c.say + words.weigh / views.length * views.reduce((t, v) => t + fit(v, c.text, words), 0) })).sort((a, b) => b.score - a.score);
  }

  // The ZIP codes in which this street has such a house number.
  function zipsOf(street, text) {
    const m = /^\d+/.exec(text), block = m ? Math.floor(+m[0] / 100) : -1;
    return new Set([...street.zips].filter(([, blocks]) => blocks.has(block)).map(([zip]) => zip));
  }

  // The winner, how sure it is, the runners-up, and what the address says about the ZIP code.
  function settle(db, others, views, zips, words, near, set = SET) {
    const ranked = weigh(db, others, views, zips, words, near, set), top = ranked[0].score, share = new Map(); let sum = 0;
    // The same address with and without "Ave" is the same address.
    for (const r of ranked) { const e = Math.exp(r.score - top), key = r.s ? r.text.split(' ')[0] + ' ' + r.s.name : r.text; r.key = key; share.set(key, (share.get(key) || 0) + e); sum += e; }
    const lead = [...share].sort((a, b) => b[1] - a[1]), first = k => ranked.find(r => r.key === k);
    const win = first(lead[0][0]);
    return { text: win.text, sure: lead[0][1] / sum, street: win.s ? win.s.name : '', zips: win.s ? zipsOf(win.s, win.text) : null, others: lead.slice(1, 4).filter(x => x[1] / sum > 0.03).map(x => first(x[0]).text) };
  }

  return { load, weights, settle, weigh, numbers, find, SET };
});
