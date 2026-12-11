// The assessment patch against what the DesignDB already places: only the difference, never a cabled hub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeWords, compareDesign, estimatePatchRows, generateEstimatePatch, hubLock, removals } from '../src/engine.js';
import { hubsFromSheets } from '../src/designdb.js';

const line = (typeRef, count) => ({ typeRef, count, perDriver: 10, qty: count, loadW: 1, rows: [], groupQty: [] });
const zone = { zone: 'H1', hubRef: 'p1', lines: [line('A', 3)], unmatched: [] };
const have = (rows, t = 'A') => ({ H1: { [t]: { label: t, n: rows.reduce((n, r) => n + r.quantity, 0), rows } } });
const row = (ref, quantity = 1, cabled = false) => ({ ref, quantity, cabled });

test('only the shortfall is appended; a second run after applying adds nothing', () => {
  assert.equal(estimatePatchRows([zone], { have: have([row('E1')]) })[0].quantity, 2);
  assert.equal(estimatePatchRows([zone], { perDriver: true, have: have([row('E1')]) }).length, 2);
  assert.deepEqual(estimatePatchRows([zone], { have: have([row('E1', 3)]) }), []);
  assert.equal(estimatePatchRows([zone], { have: null })[0].quantity, 3);
});

test('cabled, unknown and uncounted hubs are neither added to nor removed from', () => {
  for (const [placed, why] of [[have([row('E1', 5), row('E2', 1, true)]), 'cabled'], [have([row('E1', 5, null)]), 'unknown'], [{ other: {} }, 'nocount']]) {
    assert.equal(hubLock('H1', placed), why);
    assert.deepEqual(estimatePatchRows([zone], { have: placed }), []);
    assert.deepEqual(removals([zone], placed), []);
    assert.equal(changeWords(compareDesign([zone], placed)[0]), 'None');
  }
});

test('removals: surplus rows go, a Quantity row is reduced, and only when the estimate is whole', () => {
  const [r] = removals([zone], have([row('E1', 4), row('E2'), row('E3')]));
  assert.deepEqual([r.n, r.omit, r.requantify], [3, ['E3', 'E2'], [{ ref: 'E1', quantity: 3 }]]);
  assert.equal(removals([{ ...zone, unmatched: [{}] }], have([row('E1', 5)]))[0].n, 0);
  assert.equal(removals([zone], have([row('E1', 5)]), 'filtered')[0].n, 0);
  const ts = generateEstimatePatch([zone], { have: have([row('E1', 4), row('E2')]), omit: r.omit, requantify: r.requantify });
  assert.match(ts, /"E3"/);
  assert.match(ts, /Element quantities/);
});

test('hubsFromSheets marks a driver cabled when a live link leaves it or a part of it', () => {
  const { hubs } = hubsFromSheets({
    ElementTypes: [{ Ref: 'D', Parameters: '{<OP.1}' }],
    Positions: [{ Ref: 'H1' }],
    Elements: [...['E1', 'E2', 'E3'].map((Ref) => ({ Ref, TypeRef: 'D', ContextType: 'Position', ContextRef: 'H1' })),
      { Ref: 'E2a', TypeRef: 'X', ContextType: 'Element', ContextRef: 'E2' }],
    LinksMap: [{ FromLinkEndContextRef: 'E2a' }, { FromLinkEndContextRef: 'E3', IsDeleted: 'Y' }],
  });
  const col = Object.fromEntries(hubs.H1.split('\n').slice(1).map((l) => l.split(',')).map((c) => [c[0].replaceAll('"', ''), c.at(-1).replaceAll('"', '').trim()]));
  assert.deepEqual([col.E1, col.E2, col.E3], ['0', '1', '0']);
});
