// Counting, sorting and total rules. No screen or storage code lives here.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

  // "6" and "6 people" both mean 6. Anything without a sensible number is left as typed.
  function tidyFam(text) {
    const t = clean(text), m = t.match(/^\D*(\d+)\D*$/);
    return m ? String(Number(m[1])) : t;
  }

  // Any size means one package, so "1 or 2" is recorded as its first digit.
  function tidyDiaper(text) {
    const t = clean(text), m = t.match(/[1-9]/);
    if (m && !/^0/.test(t)) return m[0];
    if (/^(n\.?b\.?|new ?born)$/i.test(t)) return 'NB';
    if (/^(0+|o|-+|none|no|n\/a)$/i.test(t)) return '0'; // Written down, but no diapers taken.
    return t;
  }

  function tidyZip(text) {
    const t = clean(text), m = t.match(/^(\d{5})(?:[- ]?\d{4})?$/);
    return m ? m[1] : t;
  }

  const isBlank = r => !['name', 'address', 'zip', 'fam', 'diaper'].some(k => clean(r[k]));

  // Works out one family. `flags` holds plain-English reasons, keyed by the box to look at.
  function family(row, prices) {
    const fam = tidyFam(row.fam), size = tidyDiaper(row.diaper), zip = tidyZip(row.zip);
    const flags = {};
    const given = /^([1-9]|NB)$/.test(size);
    if (size && size !== '0' && !given) flags.diaper = 'Type a diaper size, or clear this box if no diapers were given.';
    const n = /^\d+$/.test(fam) ? Number(fam) : 0;
    let adults = 0, children = 0;
    if (n < 1 || n > 30) flags.fam = 'How many people are in this family?';
    else if (given && n <= 2) { adults = 1; children = 1; }
    else { adults = Math.min(n, 2); children = n - adults; }
    if (!/^\d{5}$/.test(zip)) flags.zip = 'The ZIP code should be 5 numbers.';
    if (!clean(row.name)) flags.name = 'The name is missing.';
    const diapers = given ? 1 : 0;
    return { adults, children, diapers, cost: prices.food + diapers * prices.diaper, flags, zip };
  }

  function lastNameKey(name) {
    let t = clean(name).toLowerCase();
    if (!t) return '\uffff';
    const comma = t.match(/^([^,]+),\s*(.+)$/);
    if (comma && !/^(jr|sr|ii|iii|iv)\.?$/.test(comma[2])) return comma[1].trim() + ' ' + comma[2];
    const words = t.replace(/,/g, ' ').split(/\s+/);
    while (words.length > 1 && /^(jr|sr|ii|iii|iv)\.?$/.test(words[words.length - 1])) words.pop();
    const last = words.pop();
    return last + ' ' + words.join(' ');
  }

  const compareRows = (a, b) =>
    lastNameKey(a.name).localeCompare(lastNameKey(b.name)) ||
    clean(a.address).localeCompare(clean(b.address));

  const sortedRows = day => day.rows.filter(r => !isBlank(r)).sort(compareRows);

  const plain = s => clean(s).toLowerCase().replace(/[^a-z0-9]/g, '');

  // Ids of rows whose name and address appear more than once on the same date.
  function duplicateIds(day) {
    const seen = new Map(), out = new Set();
    for (const r of day.rows) {
      if (!plain(r.name) || !plain(r.address)) continue;
      const key = plain(r.name) + '|' + plain(r.address);
      if (seen.has(key)) { out.add(seen.get(key)); out.add(r.id); } else seen.set(key, r.id);
    }
    return out;
  }

  const NO_ZIP = 'No ZIP code';

  function totals(days) {
    const t = { families: 0, adults: 0, children: 0, diapers: 0, cost: 0, flagged: 0, zips: [] };
    const zips = new Map();
    for (const day of days) {
      const dupes = duplicateIds(day);
      for (const r of day.rows) {
        if (isBlank(r)) continue;
        const f = family(r, day);
        t.families++; t.adults += f.adults; t.children += f.children;
        t.diapers += f.diapers; t.cost += f.cost;
        if (Object.keys(f.flags).length || dupes.has(r.id)) t.flagged++;
        if (f.diapers) {
          const z = /^\d{5}$/.test(f.zip) ? f.zip : NO_ZIP;
          zips.set(z, (zips.get(z) || 0) + 1);
        }
      }
    }
    t.zips = [...zips].map(([zip, count]) => ({ zip, count }))
      .sort((a, b) => (a.zip === NO_ZIP) - (b.zip === NO_ZIP) || b.count - a.count || a.zip.localeCompare(b.zip));
    return t;
  }

  // Dates are plain YYYY-MM-DD text; UTC arithmetic keeps time zones out of it.
  const toUTC = d => new Date(d + 'T00:00:00Z');
  const validDate = d => /^\d{4}-\d\d-\d\d$/.test(d) && !isNaN(toUTC(d)) && toUTC(d).toISOString().slice(0, 10) === d;
  const fmt = (d, o) => toUTC(d).toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
  const longDate = d => fmt(d, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const shortDate = d => fmt(d, { month: 'short', day: 'numeric', year: 'numeric' });
  const money = n => '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

  return { clean, tidyFam, tidyDiaper, tidyZip, isBlank, family, compareRows, sortedRows, duplicateIds, totals,
    validDate, longDate, shortDate, money, NO_ZIP };
});
