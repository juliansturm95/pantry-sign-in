const test = require('node:test'), assert = require('node:assert');
const C = require('../docs/core.js');
const P = { food: 100, diaper: 10 };
const row = (fam, diaper, x = {}) => ({ id: Math.random(), name: 'Ann Lee', address: '1 Oak', zip: '12345', fam, diaper, ...x });
const got = (fam, d) => { const f = C.family(row(fam, d), P); return [f.adults, f.children, f.diapers, f.cost]; };

test('every row of the table in the plan', () => {
  assert.deepEqual(got('1', ''), [1, 0, 0, 100]);
  assert.deepEqual(got('1', '3'), [1, 1, 1, 110]);
  assert.deepEqual(got('2', ''), [2, 0, 0, 100]);
  assert.deepEqual(got('2', '3'), [1, 1, 1, 110]);
  assert.deepEqual(got('6', ''), [2, 4, 0, 100]);
  assert.deepEqual(got('6', '1 or 2'), [2, 4, 1, 110]);
  assert.deepEqual(got('3', '4'), [2, 1, 1, 110]);
});
test('one digit is kept for diaper size', () => {
  assert.equal(C.tidyDiaper('1 or 2'), '1'); assert.equal(C.tidyDiaper('4/5'), '4');
  assert.equal(C.tidyDiaper('size 3'), '3'); assert.equal(C.tidyDiaper(' '), '');
});
test('unclear entries are flagged and not counted as diapers', () => {
  for (const d of ['x', '?']) {
    const f = C.family(row('4', d), P);
    assert.ok(f.flags.diaper, d); assert.equal(f.diapers, 0);
  }
  assert.ok(C.family(row('', ''), P).flags.fam);
  assert.ok(C.family(row('0', ''), P).flags.fam);
  assert.ok(C.family(row('3', '', { zip: '123' }), P).flags.zip);
  assert.deepEqual(C.family(row('3', ''), P).flags, {});
});
test('sorts by last name', () => {
  const names = ['Zoe Adams', 'Baker, Tom', 'Al Young Jr.', 'nora adams', 'Li Chen', ''];
  const day = { rows: names.map(name => row('1', '', { name })) };
  assert.deepEqual(C.sortedRows(day).map(r => r.name), ['nora adams', 'Zoe Adams', 'Baker, Tom', 'Li Chen', 'Al Young Jr.', '']);
});
test('totals, ZIP counts and the 40 family example', () => {
  const rows = Array.from({ length: 40 }, (_, i) => row('3', i < 12 ? '2' : '', { name: 'F' + i, zip: i < 5 ? '10001' : i < 11 ? '10002-1234' : i === 11 ? '' : '10003' }));
  const t = C.totals([{ ...P, rows: [...rows, { id: 'blank' }] }]);
  assert.equal(t.families, 40); assert.equal(t.cost, 4120); assert.equal(t.diapers, 12);
  assert.deepEqual(t.zips, [{ zip: '10002', count: 6 }, { zip: '10001', count: 5 }, { zip: C.NO_ZIP, count: 1 }]);
  assert.equal(t.zips.reduce((s, z) => s + z.count, 0), t.diapers);
});
test('duplicates are found on one date only when name and address match', () => {
  const day = { rows: [row('1', ''), row('1', '', { name: 'ANN  LEE', address: '1 oak.' }), row('1', '', { address: '9 Elm' })] };
  assert.equal(C.duplicateIds(day).size, 2);
});
test('0, a dash or none means no diapers, and NB counts as one package', () => {
  for (const d of ['0', '-', 'none']) assert.deepEqual(got('4', d), [2, 2, 0, 100], d);
  assert.deepEqual(C.family(row('4', '0'), P).flags, {});
  assert.deepEqual(got('4', 'NB'), [2, 2, 1, 110]);
});
test('dates that do not exist are refused', () => {
  assert.equal(C.validDate('2026-02-30'), false); assert.equal(C.validDate('2026-12-16'), true);
});

test('the version on the screen matches the stored copy', () => {
  const read = f => require('fs').readFileSync(require('path').join(__dirname, '../docs/', f), 'utf8');
  assert.equal(/Version (\d+)/.exec(read('index.html'))[1], /pantry-(\d+)/.exec(read('sw.js'))[1]);
});
