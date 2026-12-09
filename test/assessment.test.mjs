// The headless assessment entry (src/assessment/index.js) is what dat-cli runs
// for the Kaizen MCP tool. It must size exactly as the Assessment view does, and
// DataJoin rows must read exactly as the CSV export of the same rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import Papa from 'papaparse';
import { assess, LIMITS } from '../src/assessment/index.js';
import { buildEstimate, estimate } from '../src/engine.js';

const csv = fs.readFileSync(new URL('../src/demo/assessment.csv', import.meta.url), 'utf8');
const types = 'ElementTypeRef,Driver Restrictions,Node Restrictions,Node,ControlType\n'
  + 'ET-CVR-D-24-2CH-01,96W | 24V,48W,OP.1,DALI\nET-CVR-D-24-2CH-01,96W | 24V,48W,OP.2,DALI\n'
  + 'ET-CCR-D-350-1CH-01,30W | 350mA,30W | 55fV,OP.1,DALI\n';
// what a DataJoin result looks like: numbers as numbers, blanks as null
const asRows = (text) => Papa.parse(text, { header: true, skipEmptyLines: 'greedy', dynamicTyping: true,
  transform: (v) => (v === '' ? null : v) }).data;

test('assess sizes exactly as the Assessment view does', () => {
  const model = buildEstimate(csv, types);
  for (const options of [{}, { pickBy: 'fewest', margin: 0.1 }]) {
    assert.deepEqual(assess({ assessment: csv, types, options }).hubs, estimate(model, options));
  }
});

test('DataJoin rows read exactly as the CSV of the same rows', () => {
  const fromCsv = assess({ assessment: csv, types });
  const fromRows = assess({ assessment: asRows(csv), types: asRows(types) });
  assert.ok(fromCsv.hubs.length > 1);
  assert.deepEqual(fromRows, fromCsv);
});

test('every line says what limited it, in words the result carries', () => {
  const { hubs, limits } = assess({ assessment: csv, types });
  const lines = hubs.flatMap((h) => h.lines);
  assert.ok(lines.length);
  for (const l of lines) if (l.limit) assert.ok(limits[l.limit]?.blurb, l.limit);
  assert.equal(limits, LIMITS);
});

test('one hub on its own, and no library is an error', () => {
  const zone = assess({ assessment: csv, types }).zones[0];
  assert.deepEqual(assess({ assessment: csv, types, zone }).hubs.map((h) => h.zone), [zone]);
  assert.throws(() => assess({ assessment: csv, types: [] }), /No driver type library/);
});
