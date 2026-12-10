// The Assessment workbook: the assessment as given, then a sheet per variation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as XLSX from 'xlsx';
import { buildEstimate, estimate } from '../src/engine.js';
import { estimateWorkbook, variationOf, workingText } from '../src/estimateXlsx.js';

const csv = fs.readFileSync(new URL('../src/demo/assessment.csv', import.meta.url), 'utf8');
const types = 'ElementTypeRef,Driver Restrictions,Node Restrictions,Node,ControlType\n'
  + 'ET-CVR-D-24-2CH-01,96W | 24V,48W,OP.1,DALI\nET-CVR-D-24-2CH-01,96W | 24V,48W,OP.2,DALI\n'
  + 'ET-CCR-D-350-1CH-01,30W | 350mA,30W | 55fV,OP.1,DALI\n';

test('variations read the way people list them', () => {
  assert.equal(variationOf({ powerType: 'CV', voltageV: 24, controlType: 'DALI', nodes: 1 }), '24V CV Single Colour DALI');
  assert.equal(variationOf({ powerType: 'CC', currentA: 0.5, controlType: 'DALI', nodes: 2 }), '500mA CC Tuneable DALI');
  assert.equal(variationOf({ powerType: null, controlType: 'DMX', nodes: 4 }), 'No CC/CV 4-Channel DMX');
});

test('the book: raw first, a sheet per variation, every driver counted, approved hubs green', async () => {
  const model = buildEstimate(csv, types);
  const zones = estimate(model, {});
  const hub = zones.find((z) => z.lines.length).zone;
  const bytes = await estimateWorkbook({ assessment: csv, zones, requirements: model.requirements, approved: new Set([hub]) });
  const wb = XLSX.read(bytes);
  assert.equal(wb.SheetNames[0], 'Assessment');
  const raw = XLSX.utils.sheet_to_json(wb.Sheets.Assessment, { header: 1 });
  assert.equal(raw.length, csv.trim().split(/\r?\n/).length);
  assert.ok(wb.SheetNames.includes('24V CV Single Colour DALI'));
  // the Total rows add up to the estimate
  assert.equal(wb.SheetNames.at(-1), 'Assumptions');
  const rules = XLSX.utils.sheet_to_json(wb.Sheets.Assumptions, { header: 1 });
  assert.ok(rules.some((r) => r[1] === 'ControlGroups' && r[2] === 'Per driver'));
  const totals = wb.SheetNames.slice(2, -1).map((n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 })
    .find((r) => r[0] === 'Total')[7] ?? 0);
  assert.equal(totals.reduce((a, b) => a + b, 0), zones.reduce((a, z) => a + z.lines.reduce((n, l) => n + l.count, 0), 0));
  // the approved hub's row is filled (style 3), others are not
  const styled = XLSX.read(bytes, { cellStyles: true });
  const fills = Object.values(styled.Sheets[wb.SheetNames[2]]).filter((c) => c?.t === 's' && /^HUB-/.test(c.v))
    .map((c) => [c.v, c.s?.fgColor?.rgb ?? null]);
  assert.ok(fills.length > 1);
  for (const [h, rgb] of fills) assert.equal(rgb, h === hub ? 'C6EFCE' : null, h);
});

test('by hub: a sheet per hub, the same drivers, the approved hub green', async () => {
  const model = buildEstimate(csv, types);
  const zones = estimate(model, {});
  const hub = zones.find((z) => z.lines.length).zone;
  const bytes = await estimateWorkbook({ assessment: csv, zones, requirements: model.requirements, approved: new Set([hub]), byHub: true });
  const wb = XLSX.read(bytes);
  assert.equal(wb.SheetNames[0], 'Assessment');
  assert.equal(wb.SheetNames.at(-1), 'Assumptions');
  const hubs = wb.SheetNames.slice(2, -1);
  assert.ok(hubs.length > 1 && hubs.every((n) => /^HUB-/.test(n)), hubs.join());
  const totals = hubs.map((n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 }).find((r) => r[0] === 'Total')[7] ?? 0);
  assert.equal(totals.reduce((a, b) => a + b, 0), zones.reduce((a, z) => a + z.lines.reduce((n, l) => n + l.count, 0), 0));
  const styled = XLSX.read(bytes, { cellStyles: true });
  for (const n of hubs) assert.equal(styled.Sheets[n].A1.s?.fgColor?.rgb ?? null, n.startsWith(hub) ? 'C6EFCE' : null, n);
});

test('by hub: the synopsis says what to add or remove against the DesignDB', async () => {
  const model = buildEstimate(csv, types);
  const zones = estimate(model, {});
  const z = zones.find((x) => x.lines.length);
  const t = z.lines[0].typeRef;
  const want = z.lines.filter((l) => l.typeRef === t).reduce((a, l) => a + l.count, 0);
  const placed = { [z.zone]: { [t]: { label: t, n: want + 2 }, 'ET-OLD-01': { label: 'ET-OLD-01 Gone', n: 1 } } };
  const wb = XLSX.read(await estimateWorkbook({ assessment: csv, zones, requirements: model.requirements, byHub: true, placed }));
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames.find((n) => n.startsWith(z.zone))], { header: 1 });
  assert.deepEqual(rows.find((r) => r[0] === 'Drivers by type').slice(7), ['Estimate', 'In DesignDB', 'Add / remove']);
  assert.deepEqual(rows.findLast((r) => String(r[6]).startsWith(t)).slice(7), [want, want + 2, 'Remove 2']);
  assert.deepEqual(rows.find((r) => r[6] === 'ET-OLD-01 Gone').slice(7), [0, 1, 'Remove 1']);
});

test('Design vs estimate: each hub that differs; a note when there is no DesignDB', async () => {
  const model = buildEstimate(csv, types);
  const zones = estimate(model, {});
  const z = zones.find((x) => x.lines.length);
  const t = z.lines[0].typeRef;
  const want = z.lines.filter((l) => l.typeRef === t).reduce((a, l) => a + l.count, 0);
  const placed = { [z.zone]: { [t]: { label: t, n: want + 3 } } };
  const wb = XLSX.read(await estimateWorkbook({ assessment: csv, zones, requirements: model.requirements, placed }));
  assert.equal(wb.SheetNames[1], 'Design vs estimate');
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['Design vs estimate'], { header: 1 });
  assert.deepEqual(rows.find((r) => String(r[1]).startsWith(t)).slice(2), [want, want + 3, 'Remove 3']);
  assert.ok(!rows.some((r) => r[0] === 'Whole job'));
  assert.ok(rows.some((r) => String(r[0]).startsWith('Hubs that differ')));
  const none = XLSX.read(await estimateWorkbook({ assessment: csv, zones, requirements: model.requirements }));
  assert.match(XLSX.utils.sheet_to_json(none.Sheets['Design vs estimate'], { header: 1 })[1][0], /not loaded/);
});

test('by hub: a hub of one line goes on the Other tab, every driver still counted', async () => {
  const model = buildEstimate(csv, types);
  const zones = estimate(model, {});
  const z = zones.find((x) => x.lines.length > 1);
  z.lines = z.lines.slice(0, 1);
  z.unmatched = [];
  const wb = XLSX.read(await estimateWorkbook({ assessment: csv, zones, requirements: model.requirements, byHub: true }));
  assert.ok(!wb.SheetNames.some((n) => n.startsWith(z.zone)), wb.SheetNames.join());
  assert.equal(wb.SheetNames.at(-2), 'Other');
  const other = XLSX.utils.sheet_to_json(wb.Sheets.Other, { header: 1 });
  assert.ok(other.some((r) => String(r[0]).startsWith(z.zone)));
  const totals = wb.SheetNames.slice(2, -1).map((n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 }).find((r) => r[0] === 'Total')[7] ?? 0);
  assert.equal(totals.reduce((a, b) => a + b, 0), zones.reduce((a, x) => a + x.lines.reduce((n, l) => n + l.count, 0), 0));
});

test('a resumed session, with no assessment text, still writes a valid Assessment tab', async () => {
  const model = buildEstimate(csv, types);
  const bytes = await estimateWorkbook({ assessment: null, zones: estimate(model, {}), requirements: model.requirements, byHub: true });
  const xml = new TextDecoder().decode(bytes);
  assert.ok(!xml.includes('<cols></cols>'));
  assert.match(XLSX.utils.sheet_to_json(XLSX.read(bytes).Sheets.Assessment, { header: 1 })[0][0], /resumed session/);
});

test('the working is one line of arithmetic', () => {
  const l = { limit: 'fV', qty: 7, perDriver: 2, count: 4,
    working: { keep: 0.9, slots: 1, maxFvV: 55, fvPer: 20, perNodeFv: 2 } };
  assert.equal(workingText(l), '⌊55fV×0.9 ÷ 20fV⌋ = 2/driver; ⌈7 ÷ 2⌉ = 4');
});
