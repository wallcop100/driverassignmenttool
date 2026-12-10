// Node self-check for the ported engine (npm test). Mirrors the key assertions
// from the former Python pytest suite, run against the sample CSVs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import * as engine from '../src/engine.js';
import * as tf from '../src/typeFaults.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'sample-data');
const pick = (pat) => fs.readdirSync(dir).find((f) => f.includes(pat));
const hasSamples = fs.existsSync(dir) && pick('DJ101580') && pick('DJ101585');

const load = () => engine.buildModel(
  fs.readFileSync(path.join(dir, pick('DJ101580')), 'utf-8'),
  fs.readFileSync(path.join(dir, pick('DJ101585')), 'utf-8'),
);
const clone = (b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, { ...v, refs: [...v.refs] }]));

test('parse shapes', { skip: !hasSamples && 'sample-data absent' }, () => {
  const m = load();
  assert.equal(m.zones.length, 11);
  assert.equal(m.links.length, 212);
  const e = m.drivers.find((d) => d.ref === 'E50019');
  assert.equal(e.powerType, 'CC');
  assert.equal(e.maxPowerW, 50);
  assert.equal(e.currentA, 0.3);
  assert.deepEqual(e.nodes.map((n) => n.maxFvV), [55, 55]);
  assert.ok(m.drivers.some((d) => d.undetermined));
});

test('baseline has no FAILs', { skip: !hasSamples && 'sample-data absent' }, () => {
  const m = load();
  const fails = engine.validate(m, clone(m.baseline), []).filter((f) => f.level === 'FAIL');
  assert.deepEqual(fails, []);
});

test('overfill fails', { skip: !hasSamples && 'sample-data absent' }, () => {
  const m = load();
  const a = clone(m.baseline);
  const cc = m.links.filter((l) => l.zone === 'HUB-A' && l.powerType === 'CC').map((l) => l.ref);
  a['E50019|OP.1'] = { toEntityType: 'Link', refs: cc };
  const flags = engine.validate(m, a, []);
  assert.ok(flags.some((f) => f.check === 'TotalWattage' && f.level === 'FAIL' && f.driver === 'E50019'));
});

test('type mismatch flagged', { skip: !hasSamples && 'sample-data absent' }, () => {
  const m = load();
  const a = clone(m.baseline);
  const cv = m.links.find((l) => l.powerType === 'CV').ref;
  a['E50019|OP.1'] = { toEntityType: 'Link', refs: [cv] };
  assert.ok(engine.validate(m, a, []).some((f) => f.check === 'TypeMatch' && f.level === 'MISMATCH' && f.link === cv));
});

test('node restriction parsing', () => {
  assert.deepEqual(engine.parseNodeRestrictions('25W | 55fV'), { maxLoadW: 25, maxFvV: 55 });
  assert.deepEqual(engine.parseNodeRestrictions('55fV'), { maxLoadW: null, maxFvV: 55 });
  assert.deepEqual(engine.parseNodeRestrictions('25W'), { maxLoadW: 25, maxFvV: null });
  assert.deepEqual(engine.parseNodeRestrictions(''), { maxLoadW: null, maxFvV: null });
});

test('fingerprint rules out wrong type', { skip: !hasSamples && 'sample-data absent' }, () => {
  const m = load();
  const cc = m.links.find((l) => l.powerType === 'CC');
  const cv = m.drivers.find((d) => d.powerType === 'CV');
  const ccd = m.drivers.find((d) => d.powerType === 'CC');
  assert.equal(engine.fingerprintCompatible(cc, cv), false);
  assert.equal(engine.fingerprintCompatible(cc, ccd), true);
});

test('eligibility shape', { skip: !hasSamples && 'sample-data absent' }, () => {
  const m = load();
  const e = engine.eligibility(m, 'HUB-A', clone(m.baseline), []);
  const zoneLinks = m.links.filter((l) => l.zone === 'HUB-A').map((l) => l.ref).sort();
  assert.deepEqual(Object.keys(e.nodesByLink).sort(), zoneLinks);
  const cc = m.links.find((l) => l.zone === 'HUB-A' && l.powerType === 'CC');
  const cvInZone = m.drivers.filter((d) => d.zone === 'HUB-A' && d.powerType === 'CV').map((d) => d.ref);
  assert.ok(cvInZone.every((r) => e.impossibleByLink[cc.ref].includes(r)));
});

test('export roundtrip lossless', { skip: !hasSamples && 'sample-data absent' }, () => {
  const m = load();
  const csv = engine.exportCsv(m, clone(m.baseline), []);
  const linksText = fs.readFileSync(path.join(dir, pick('DJ101585')), 'utf-8');
  const m2 = engine.buildModel(csv, linksText);
  assert.deepEqual(m2.baseline, m.baseline);
  assert.deepEqual(m2.drivers.map((d) => d.ref), m.drivers.map((d) => d.ref));
});

test('export reflects a move + added driver', { skip: !hasSamples && 'sample-data absent' }, () => {
  const m = load();
  const a = clone(m.baseline);
  const added = [{ ref: 'E90001', typeRef: 'ET-CCR-D-300-2CH-01', zone: 'HUB-A' }];
  const link = m.links.find((l) => l.powerType === 'CC' && l.zone === 'HUB-A').ref;
  for (const [k, v] of Object.entries(a)) if (v.refs.includes(link)) a[k] = { ...v, refs: v.refs.filter((r) => r !== link) };
  a['E90001|OP.1'] = { toEntityType: 'Link', refs: [link] };
  const csv = engine.exportCsv(m, a, added);
  assert.ok(csv.includes('"E90001"'));
  assert.ok(engine.validate(m, a, added).every((f) => !(f.level === 'FAIL' && f.driver === 'E90001')));
});

// Synthetic model (no sample-data dependency, so this runs in CI too).
const patchModel = {
  zones: ['Z'], links: [], inventory: [
    { typeRef: 'T', powerType: 'CC', currentA: 0.3, outputVoltageV: null, undetermined: false,
      driverRestrictions: '30W | 0.3A', nodeRestrictions: '55fV', nodes: [{ name: 'OP.1', maxFvV: 55, maxLoadW: null }] },
  ],
  drivers: [{ ref: 'D1', zone: 'Z', typeRef: 'T', powerType: 'CC', currentA: 0.3, maxPowerW: 30, undetermined: false,
    nodes: [{ name: 'OP.1', maxFvV: 55, maxLoadW: null }] }],
  baseline: {
    'D1|OP.1': { toEntityType: 'Link', refs: ['X1'] },
  },
};

test('changedRows: only rows differing from baseline, plus added drivers', () => {
  const a = { 'D1|OP.1': { toEntityType: 'Link', refs: ['X2'] } }; // moved off X1 onto X2
  const rows = engine.changedRows(patchModel, a, []);
  assert.deepEqual(rows, [{ key: 'D1|OP.1', elementRef: 'D1', node: 'OP.1', refs: ['X2'] }]);

  const unchanged = engine.changedRows(patchModel, { 'D1|OP.1': { toEntityType: 'Link', refs: ['X1'] } }, []);
  assert.deepEqual(unchanged, []);
});

test('the patch is one main(), wrapped, with a data row per changed cable', () => {
  const a = { 'D1|OP.1': { toEntityType: 'Link', refs: ['X1', 'X2'] } };
  const script = engine.generatePatchScript(patchModel, a, []);
  assert.match(script, /^\/\/ Lighting DesignDB patch/);
  assert.match(script, /function main\(DB: ExcelScript\.Workbook\) \{/);
  assert.match(script, /catch \(e\) \{\n\s*console\.log\("Script error: " \+ e\);/);
  assert.equal(script.split('function main').length - 1, 1, 'exactly one main()');
  assert.match(script, /\{"ref":"X1","type":"Element","to":"D1","node":"OP.1"\}/);
  assert.match(script, /\{"ref":"X2","type":"Element","to":"D1","node":"OP.1"\}/);
});

test('nothing changed means nothing declared: no sheet is even opened', () => {
  const script = engine.generatePatchScript(patchModel, clone(patchModel.baseline), []);
  assert.ok(!script.includes('getWorksheet'), 'a no-op patch must not depend on any sheet');
  assert.match(script, /function main/);
  assert.match(script, /Patch complete/);
});

test('an added driver’s cables are patched even when the row looks unchanged', () => {
  const a = { 'E90001|OP.1': { toEntityType: 'Link', refs: ['X9'] } };
  const script = engine.generatePatchScript(patchModel, a, [{ ref: 'E90001', typeRef: 'T', zone: 'Z' }]);
  assert.match(script, /\{"ref":"X9","type":"Element","to":"E90001","node":"OP.1"\}/);
});

test('a ref carrying a quote survives JSON encoding intact', () => {
  const a = { 'D1|OP.1': { toEntityType: 'Link', refs: ['X"1'] } };
  const script = engine.generatePatchScript(patchModel, a, []);
  assert.match(script, /"ref":"X\\"1"/);
  // and the emitted array is valid JS: it parses
  const rows = JSON.parse(`[${/const linkPatches = \[([\s\S]*?)\n    \];/.exec(script)[1].replace(/,\s*$/, '')}]`);
  assert.equal(rows[0].ref, 'X"1');
});

test('malformed csv rejected', () => {
  assert.throws(() => engine.buildModel('Foo,Bar\r\n1,2\r\n', 'Foo,Bar\r\n1,2\r\n'), /missing column/);
});

test('detectKind identifies each file by header', { skip: !hasSamples && 'sample-data absent' }, () => {
  const form = fs.readFileSync(path.join(dir, pick('DJ101580')), 'utf-8');
  const links = fs.readFileSync(path.join(dir, pick('DJ101585')), 'utf-8');
  assert.equal(engine.detectKind(form), 'form');
  assert.equal(engine.detectKind(links), 'links');
  assert.equal(engine.detectKind('A,B\r\n1,2\r\n'), null);
});

test('backwards compatible: extra columns ok, only signature required', () => {
  // future columns present, plus only essential form columns - must still parse
  const form = 'ElementRef,Node,ToEntityRefs,FutureCol\r\n"E1","OP.1","","x"\r\n';
  const links = 'LinkRef,PullZone,Whatever\r\n"X1","Z","y"\r\n';
  const m = engine.buildModel(form, links);
  assert.equal(m.drivers[0].ref, 'E1');
  assert.equal(m.drivers[0].undetermined, true); // no Driver Restrictions column
  assert.equal(m.links[0].ref, 'X1');
});

test('CC cable without current data produces no CurrentMatch warning', { skip: !hasSamples && 'sample-data absent' }, () => {
  const m = load();
  const a = clone(m.baseline);
  // E50019 is a CC driver; the sample CC links carry no current - expect no CurrentMatch flag
  const flags = engine.validate(m, a, []).filter((f) => f.check === 'CurrentMatch' && f.driver === 'E50019');
  assert.deepEqual(flags, []);
});

test('distributeGroup spreads capacity-aware and reports overflow', { skip: !hasSamples && 'sample-data absent' }, () => {
  const m = load();
  const a = clone(m.baseline);
  // pick a CC 2CH driver (E50019, 50W total, two 55fV nodes) and empty it
  for (const k of ['E50019|OP.1', 'E50019|OP.2']) a[k] = { toEntityType: '', refs: [] };
  // grab several CC HUB-A cables (each ~11.8W); spread across the two nodes
  const cc = m.links.filter((l) => l.zone === 'HUB-A' && l.powerType === 'CC').slice(0, 6).map((l) => l.ref);
  const { placements, unplaced } = engine.distributeGroup(m, a, [], cc, ['E50019|OP.1', 'E50019|OP.2']);
  const linkOf = (r) => m.links.find((l) => l.ref === r);
  const placed = Object.values(placements).flat();
  assert.equal(placed.length + unplaced.length, cc.length);
  // capacity respected: no node exceeds its 55fV limit and the driver stays ≤ 50W
  for (const [key, refs] of Object.entries(placements)) {
    const fv = refs.reduce((s, r) => s + (linkOf(r).fvV ?? 0), 0);
    assert.ok(fv <= 55, `node ${key} fV ${fv}`);
  }
  assert.ok(placed.reduce((s, r) => s + (linkOf(r).loadW ?? 0), 0) <= 50);
  // capacity genuinely binds here (35fV cables, 55fV nodes) - some placed, some overflow
  assert.ok(placed.length > 0 && unplaced.length > 0, `placed ${placed.length}, unplaced ${unplaced.length}`);
});

test('distributeGroup spreads evenly across roomy nodes', () => {
  // synthetic model with generous caps so evenness (not capacity) is what's tested
  const model = {
    zones: ['Z'], baseline: {}, originalRows: [], fieldnames: [], inventory: [],
    links: [1, 2, 3, 4].map((i) => ({ ref: `C${i}`, zone: 'Z', powerType: 'CC', currentA: 0.3, loadW: 10, fvV: 5, controlGroup: 'G' })),
    drivers: [{ ref: 'D', zone: 'Z', powerType: 'CC', currentA: 0.3, maxPowerW: 1000, outputVoltageV: null, undetermined: false,
      nodes: [{ name: 'OP.1', maxFvV: 1000, maxLoadW: null }, { name: 'OP.2', maxFvV: 1000, maxLoadW: null }] }],
  };
  const { placements, unplaced } = engine.distributeGroup(model, {}, [], ['C1', 'C2', 'C3', 'C4'], ['D|OP.1', 'D|OP.2']);
  assert.deepEqual(unplaced, []);
  assert.equal(placements['D|OP.1'].length, 2); // even 2 / 2, not 4 / 0
  assert.equal(placements['D|OP.2'].length, 2);
});

test('distributeGroup skips fingerprint-incompatible nodes', { skip: !hasSamples && 'sample-data absent' }, () => {
  const m = load();
  const a = clone(m.baseline);
  const ccLink = m.links.find((l) => l.zone === 'HUB-A' && l.powerType === 'CC').ref;
  const cvNode = m.drivers.filter((d) => d.zone === 'HUB-A' && d.powerType === 'CV')[0];
  const key = `${cvNode.ref}|${cvNode.nodes[0].name}`;
  const { placements, unplaced } = engine.distributeGroup(m, a, [], [ccLink], [key]);
  assert.deepEqual(placements, {}); // CC cable can't go on a CV node
  assert.deepEqual(unplaced, [ccLink]);
});

test('demo dataset opens with HUB-A fully unassigned', () => {
  const demoDir = path.join(dir, '..', 'src', 'demo');
  const m = engine.buildModel(
    fs.readFileSync(path.join(demoDir, 'form.csv'), 'utf-8'),
    fs.readFileSync(path.join(demoDir, 'links.csv'), 'utf-8'),
  );
  const hubaDrivers = m.drivers.filter((d) => d.zone === 'HUB-A');
  assert.ok(hubaDrivers.length > 0, 'HUB-A still has drivers');
  const assignedInHubA = Object.entries(m.baseline)
    .filter(([k]) => hubaDrivers.some((d) => k.startsWith(`${d.ref}|`)))
    .flatMap(([, v]) => v.refs);
  assert.deepEqual(assignedInHubA, [], 'no HUB-A node has assignments');
  assert.ok(m.links.some((l) => l.zone === 'HUB-A'), 'HUB-A links still present (they land in the tray)');
});

test('several hubs merge into one script with one main()', () => {
  const a = {
    model: patchModel,
    assignments: { 'D1|OP.1': { toEntityType: 'Link', refs: ['X1', 'X2'] } },
    addedDrivers: [],
  };
  const b = {
    model: patchModel,
    assignments: { 'D1|OP.1': { toEntityType: 'Link', refs: ['X1', 'X7'] } },
    addedDrivers: [],
  };
  const both = engine.generatePatchScriptMulti([a, b]);
  assert.equal(both.split('function main').length - 1, 1);
  assert.match(both, /"ref":"X2"/);
  assert.match(both, /"ref":"X7"/);
  const one = engine.generatePatchScriptMulti([a]);
  assert.equal(one, engine.generatePatchScript(a.model, a.assignments, a.addedDrivers));
});

test('parseDriverRestrictions tolerates spacing and case around the separator', () => {
  // A whitespace difference used to yield powerType:null, which reads as
  // "type undeclared" and makes the driver match nothing in the inventory - 
  // surfacing as "N x CV-24V nowhere to go / no matching driver type".
  for (const v of ['180W | 24V', '180W|24V', '180W  |  24V', '180W | 24v', '180W | 24 V', '180 W | 24V']) {
    const r = engine.parseDriverRestrictions(v);
    assert.equal(r.powerType, 'CV', v);
    assert.equal(r.outputVoltageV, 24, v);
    assert.equal(r.maxPowerW, 180, v);
  }
  const cc = engine.parseDriverRestrictions('100w|0.7a');
  assert.equal(cc.powerType, 'CC');
  assert.equal(cc.currentA, 0.7);

  // genuinely different shapes still decline to guess
  for (const v of ['180W', '', '24V | 180W']) {
    assert.equal(engine.parseDriverRestrictions(v).powerType, null, v);
  }
});

// ---- driver type library (dat:types) ----

const TYPES_PER_NODE = `ElementTypeRef,Node,Driver Restrictions,Node Restrictions
ET-CCR-D-300-1CH-01,OP.1,300W | 0.3A,150W | 48fV
ET-CVR-D-24-2CH-01,OP.1,180W | 24V,90W
ET-CVR-D-24-2CH-01,OP.2,180W | 24V,90W
`;
const HUB_FORM = `Pullzone,ElementRef,ElementTypeRef,Driver Restrictions,Node Restrictions,Node,ToEntityType,ToEntityRefs
HUB-C1,E1,ET-CCR-D-300-1CH-01,,,OP.1,,
`;
const HUB_LINKS = `PullZone,LinkRef,LinkTypeRef,LinkSumPower(W),LinkCurrent,LinkVoltage(V),SecondaryPowerType
HUB-C1,X1,CC-SC,11.8,0.3,,CC
`;

test('type library fills blank hub restrictions, joined on ElementTypeRef', () => {
  const bare = engine.buildModel(HUB_FORM, HUB_LINKS);
  assert.equal(bare.drivers[0].powerType, null);      // today: nothing to go on
  assert.equal(bare.drivers[0].undetermined, true);

  const m = engine.buildModel(HUB_FORM, HUB_LINKS, TYPES_PER_NODE);
  const d = m.drivers[0];
  assert.equal(d.powerType, 'CC');
  assert.equal(d.maxPowerW, 300);
  assert.equal(d.currentA, 0.3);
  assert.equal(d.undetermined, false);
  assert.equal(d.nodes[0].maxLoadW, 150);             // node limits join too
  assert.equal(d.nodes[0].maxFvV, 48);
});

test('catalogue offers library types the hub does not contain', () => {
  const m = engine.buildModel(HUB_FORM, HUB_LINKS, TYPES_PER_NODE);
  const refs = m.inventory.map((t) => t.typeRef);
  assert.deepEqual(refs, ['ET-CCR-D-300-1CH-01', 'ET-CVR-D-24-2CH-01']);
  const cv = m.inventory.find((t) => t.typeRef === 'ET-CVR-D-24-2CH-01');
  assert.equal(cv.powerType, 'CV');
  assert.equal(cv.outputVoltageV, 24);
  assert.equal(cv.nodes.length, 2);                   // 2CH from two rows
});

test('a value stated on the hub row wins over the library', () => {
  const overridden = HUB_FORM.replace(',ET-CCR-D-300-1CH-01,,', ',ET-CCR-D-300-1CH-01,100W | 0.1A,');
  const d = engine.buildModel(overridden, HUB_LINKS, TYPES_PER_NODE).drivers[0];
  assert.equal(d.maxPowerW, 100);
  assert.equal(d.currentA, 0.1);
});

test('type library also accepts one row per type with a channel count', () => {
  const flat = `ElementTypeRef,Channels,Driver Restrictions
ET-CVR-D-24-4CH-01,4,320W | 24V
ET-CCR-D-300-1CH-01,,300W | 0.3A
`;
  const inv = engine.parseTypes(flat);
  assert.equal(inv.find((t) => t.typeRef === 'ET-CVR-D-24-4CH-01').nodes.length, 4);
  assert.equal(inv.find((t) => t.typeRef === 'ET-CCR-D-300-1CH-01').nodes.length, 1); // default
  assert.deepEqual(inv[0].nodes.map((n) => n.name), ['OP.1']);
});

test('no library leaves the model byte-identical', () => {
  assert.deepEqual(engine.buildModel(HUB_FORM, HUB_LINKS, ''), engine.buildModel(HUB_FORM, HUB_LINKS));
});

test('library ratings win, but the longer node list survives', () => {
  // a thin library row must not shrink a type the hub demonstrably has 2CH of
  const form = `Pullzone,ElementRef,ElementTypeRef,Driver Restrictions,Node,ToEntityType,ToEntityRefs
HUB-C1,E1,ET-P,,OP.1,,
HUB-C1,E1,ET-P,,OP.2,,
`;
  const thin = ctDali('ElementTypeRef,Node,Driver Restrictions\nET-P,OP.1,180W | 24V\n');
  const t = engine.buildModel(form, HUB_LINKS, thin).inventory.find((x) => x.typeRef === 'ET-P');
  assert.equal(t.nodes.length, 2);        // from the hub rows
  assert.equal(t.powerType, 'CV');        // from the library
  assert.equal(t.maxPowerW, 180);
});

// Append a ControlType column to a type-library CSV literal: a type must declare one
// to be sized onto a fitting that does.
const ctDali = (csv) => csv.replace(/\n$/, '').split('\n')
  .map((l, i) => `${l},${i ? 'DALI' : 'ControlType'}`).join('\n') + '\n';

// ---- greenfield: cables, a type library, and no drivers at all ----
const GF_TYPES = 'ElementTypeRef,Driver Restrictions,Node Restrictions,Channels,ControlType\nT100,100W | 0.35A,100W | 55fV,2,DALI\n';
const gfLinks = (n, group = 'CG1', startAt = 1) => [...Array(n)].map((_, i) =>
  `L${startAt + i},HUB-G,20,0.35,10,CC,${group},DALI`).join('\n');
const GF_HEAD = 'LinkRef,PullZone,LinkSumPower(W),LinkCurrent,LinkForwardVoltage(Vf),SecondaryPowerType,ControlGroupText,ControlType\n';
const gfModel = (linksBody) => engine.buildModel(null, GF_HEAD + linksBody + '\n', GF_TYPES);

test('links-only model: no drivers, library is the inventory, export still works', () => {
  const m = gfModel(gfLinks(2));
  assert.deepEqual(m.drivers, []);
  assert.deepEqual(m.baseline, {});
  assert.deepEqual(m.inventory.map((t) => t.typeRef), ['T100']);
  assert.deepEqual(m.zones, ['HUB-G']);

  const added = [{ ref: 'E5000X', typeRef: 'T100', zone: 'HUB-G' }];
  const a = { 'E5000X|OP.1': { toEntityType: 'Link', refs: ['L1', 'L2'] } };
  const csv = engine.exportCsv(m, a, added);
  assert.match(csv, /^"Pullzone","ParentElementRef","ElementRef"/);
  assert.match(csv, /"E5000X",,"T100"/);   // ElementName blank between them
  assert.match(csv, /"L1,L2"/);
  assert.equal(engine.validate(m, a, added).filter((f) => f.level === 'FAIL').length, 0);
});

test('an empty form CSV is the same as none - the overlay sends a blank block', () => {
  const m = engine.buildModel('', GF_HEAD + gfLinks(2) + '\n', GF_TYPES);
  assert.deepEqual(m.drivers, []);
  assert.deepEqual(m.inventory.map((t) => t.typeRef), ['T100']);
});

test('links-only without a type library is refused', () => {
  assert.throws(() => engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n'), /nothing to build drivers from/);
});

test('planDrivers sizes from load, and the margin costs a driver', () => {
  const m = gfModel(gfLinks(5)); // 5 × 20W = 100W = exactly one 100W/2CH driver
  const tight = engine.planDrivers(m, {}, [], 'HUB-G', { margin: 0 });
  assert.deepEqual(tight.proposals.map((p) => p.count), [1]);
  assert.deepEqual(tight.unplaced, []);

  const roomy = engine.planDrivers(m, {}, [], 'HUB-G', { margin: 0.05 }); // 95W usable
  assert.equal(roomy.drivers.length, 2);
  assert.deepEqual(roomy.unplaced, []);
  assert.deepEqual(roomy.drivers.map((d) => d.ref), ['E5000X', 'E5000X~2']);
  assert.equal(Object.values(roomy.placements).flat().length, 5);
});

test('planDrivers sizes from forward voltage when fV is the binding limit', () => {
  // 4 × 5W cables (20W - one driver on load alone) but 30fV each against a 55fV
  // node: only one fits per node, so it takes two 2CH drivers.
  const body = [...Array(4)].map((_, i) => `L${i + 1},HUB-G,5,0.35,30,CC,CG1,DALI`).join('\n');
  const p = engine.planDrivers(gfModel(body), {}, [], 'HUB-G', { margin: 0.05 });
  assert.equal(p.drivers.length, 2);
  assert.deepEqual(p.unplaced, []);
});

test('planDrivers keeps ControlGroups apart by default, mixes them when told to', () => {
  const body = `${gfLinks(2, 'CG1', 1)}\n${gfLinks(2, 'CG2', 3)}`;
  const m = gfModel(body);
  const split = engine.planDrivers(m, {}, [], 'HUB-G');
  assert.equal(split.drivers.length, 2); // one per group, though 4 × 20W would fit on one
  const groupOf = (r) => m.links.find((l) => l.ref === r).controlGroup;
  for (const refs of Object.values(split.placements)) {
    assert.equal(new Set(refs.map(groupOf)).size, 1);
  }
  const mixed = engine.planDrivers(m, {}, [], 'HUB-G', { restrictControlGroup: false });
  assert.equal(mixed.drivers.length, 1);
});

test('planDrivers reports cables no type in the library can take', () => {
  const body = 'L1,HUB-G,20,,24,CV,CG1,DALI';
  const p = engine.planDrivers(gfModel(body), {}, [], 'HUB-G');
  assert.deepEqual(p.drivers, []);
  assert.equal(p.unmatched.length, 1);
});

test('placeholder refs: internally tagged, but every one exports as E5000X', () => {
  assert.equal(engine.nextDriverRef(new Set()), 'E5000X');
  assert.equal(engine.nextDriverRef(new Set(['E5000X'])), 'E5000X~2');
  assert.equal(engine.nextDriverRef(new Set(['E5000X', 'E5000X~2'])), 'E5000X~3');
  assert.equal(engine.outRef('E5000X~3'), 'E5000X');
  assert.equal(engine.outRef('E50019'), 'E50019');
});

test('two added drivers export and patch under the one literal placeholder ref', () => {
  const m = gfModel(gfLinks(2));
  const added = [
    { ref: 'E5000X', typeRef: 'T100', zone: 'HUB-G' },
    { ref: 'E5000X~2', typeRef: 'T100', zone: 'HUB-G' },
  ];
  const a = {
    'E5000X|OP.1': { toEntityType: 'Link', refs: ['L1'] },
    'E5000X~2|OP.1': { toEntityType: 'Link', refs: ['L2'] },
  };
  const csv = engine.exportCsv(m, a, added);
  assert.ok(!csv.includes('~'));
  assert.equal(csv.split('"E5000X",,"T100"').length - 1, 4); // 2 drivers × 2 nodes
  const script = engine.generatePatchScript(m, a, added);
  assert.ok(!script.includes('~'), 'the internal tag never leaves the app');
  // two cables repointed at E5000X, and two Elements rows appended under it
  assert.equal(script.split('"to":"E5000X"').length - 1, 2);
  assert.equal(script.split('"ref":"E5000X"').length - 1, 2);
});

test('an added driver is appended to Elements, not only pointed at', () => {
  const m = gfModel(gfLinks(1));
  const added = [{ ref: 'E5000X', typeRef: 'T100', zone: 'HUB-G' }];
  const script = engine.generatePatchScript(m, { 'E5000X|OP.1': { toEntityType: 'Link', refs: ['L1'] } }, added);
  // without this the patch repoints a cable at an Element the workbook has not got
  assert.match(script, /getWorksheet\("Elements"\)/);
  assert.match(script, /"typeRef":"T100"/);
  // the kind comes off the row now rather than being written into the script, so
  // a hub that is an Element is not filed as a Position
  assert.match(script, /col_E_ContextType\)\.setValue\(el\.contextType\)/);
  assert.match(script, /"contextType":"Position"/, 'defaults to Position when the host is silent');
  assert.match(script, /CHECK ContextType: assumed Position/);
  assert.match(script, /"contextRef":""/, 'never the label');
  // Quantity 1 is the schema default, so it is left blank rather than written
  assert.match(script, /if \(el.quantity !== 1\)/);
  assert.ok(!script.includes('EL_IsPropertiesTBC'));
  // and the sheets are declared before anything uses them
  assert.ok(script.indexOf('getWorksheet("Elements")') < script.indexOf('// --- ADD'));
});

test('a session that added nothing patches exactly what it did before', () => {
  const model = { ...patchModel, baseline: { 'D1|OP.1': { toEntityType: 'Link', refs: [] } } };
  const script = engine.generatePatchScript(model, { 'D1|OP.1': { toEntityType: 'Link', refs: ['X1'] } }, []);
  assert.ok(!script.includes('Elements'), 'no Elements preamble to throw on a workbook without those columns');
});

test('reordering a row back to its baseline set is not a change', () => {
  const model = { ...patchModel, baseline: { 'D1|OP.1': { toEntityType: 'Link', refs: ['X1', 'X2'] } } };
  const reordered = { 'D1|OP.1': { toEntityType: 'Link', refs: ['X2', 'X1'] } };
  assert.deepEqual(engine.changedRows(model, reordered, []), []);
  assert.ok(!engine.generatePatchScript(model, reordered, []).includes('X1'));
  assert.ok(engine.sameRefs(['a', 'b'], ['b', 'a']));
  assert.ok(!engine.sameRefs(['a'], ['a', 'b']));
});

test('a type that declares nothing is not a sizing candidate', () => {
  // "185W" alone: no CC/CV, no current, no node fV. It passes every
  // compatibility test by default and its blank limits read as infinite, so it
  // used to win every bucket - the biggest driver with no fV ceiling.
  const lib = `${GF_TYPES}TBIG,185W,,1,DALI\n`;
  const m = engine.buildModel(null, GF_HEAD + gfLinks(5) + '\n', lib);
  const p = engine.planDrivers(m, {}, [], 'HUB-G');
  assert.deepEqual(p.proposals.map((x) => x.typeRef), ['T100']);

  // ...and on its own it is no candidate at all, rather than a silent bad pick
  const only = engine.buildModel(null, GF_HEAD + gfLinks(5) + '\n', 'ElementTypeRef,Driver Restrictions\nTBIG,185W\n');
  const p2 = engine.planDrivers(only, {}, [], 'HUB-G');
  assert.deepEqual(p2.drivers, []);
  assert.equal(p2.unmatched.length, 1);
});

test('an emergency type loses a tie to an ordinary one', () => {
  const lib = ctDali('ElementTypeRef,Driver Restrictions,Node Restrictions,Channels\n'
    + 'T-EM-01,100W | 0.35A,100W | 55fV,2\nT-STD-01,100W | 0.35A,100W | 55fV,2\n');
  const m = engine.buildModel(null, GF_HEAD + gfLinks(2) + '\n', lib);
  assert.deepEqual(engine.planDrivers(m, {}, [], 'HUB-G').proposals.map((x) => x.typeRef), ['T-STD-01']);
});

test('an emergency PositionType takes the EM driver, an ordinary one does not', () => {
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-CCR-D-300-1CH-01,50,0.3,55,1\nET-CCR-D-300-1CH-EM-01,50,0.3,55,1\n');
  const pick = (pt) => engine.estimate(engine.buildEstimate(ASSESS_HEAD + `P1,Study,DALI,CG1,${pt},2,1,CC,,0.3,70,23.6\n`, types),
    { margin: 0.05 })[0].lines[0].typeRef;
  assert.equal(pick('B02wE'), 'ET-CCR-D-300-1CH-EM-01');
  assert.equal(pick('B02w'), 'ET-CCR-D-300-1CH-01');
});

test('an ordinary PositionType that can only take an EM driver is flagged', () => {
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-CCR-D-1050-1CH-EM-01,50,1.05,55,1\n');
  const line = (pt) => engine.estimate(engine.buildEstimate(ASSESS_HEAD + `P1,Study,DALI,CG1,${pt},2,1,CC,,1.05,70,23.6\n`, types),
    { margin: 0.05 })[0].lines[0];
  assert.equal(line('A05').typeRef, 'ET-CCR-D-1050-1CH-EM-01');
  assert.equal(line('A05').emIssue, 'A05');
  assert.equal(line('A05E').emIssue, null);
});

test('forward voltage alone can drive the count on real-shaped ratings', () => {
  // 5 × 11.8W/35fV cables: 59W fits one 50W... no - but fV is the tighter one,
  // 55fV a node means one cable per node, so it takes three 2CH drivers.
  const lib = ctDali('ElementTypeRef,Driver Restrictions,Node Restrictions,Channels\nT-CC,50W | 0.3A,55fV,2\n');
  const body = [...Array(5)].map((_, i) => `L${i + 1},HUB-G,11.8,0.3,35,CC,CG1,DALI`).join('\n');
  const p = engine.planDrivers(engine.buildModel(null, GF_HEAD + body + '\n', lib), {}, [], 'HUB-G');
  assert.equal(p.drivers.length, 3);
  assert.deepEqual(p.unplaced, []);
});

// ---- driver type presets: patched or invented in the UI ----
const preset = (over = {}) => ({
  typeRef: 'T100', powerType: 'CC', maxPowerW: 100, currentA: 0.35,
  channels: 2, nodeMaxLoadW: 100, nodeMaxFvV: 55, controlType: 'DALI', invented: false, ...over,
});

test('a preset overrides the library and re-rates existing drivers of that type', () => {
  // TBIG declares only "185W": no CC/CV, no current, no fV. The hub has a driver
  // of that type, and it stays unusable until a human says what it is.
  const lib = `${GF_TYPES}TBIG,185W,,1,DALI\n`;
  const form = 'Pullzone,ElementRef,ElementTypeRef,Node,ToEntityType,ToEntityRefs\nHUB-G,E1,TBIG,OP.1,,\n';
  const links = GF_HEAD + gfLinks(2) + '\n';
  const before = engine.buildModel(form, links, lib);
  assert.equal(before.drivers[0].powerType, null);

  const after = engine.buildModel(form, links, lib,
    [preset({ typeRef: 'TBIG', maxPowerW: 185, currentA: 1.05, channels: 1, nodeMaxFvV: 60 })]);
  const d = after.drivers[0];
  assert.equal(d.powerType, 'CC');
  assert.equal(d.currentA, 1.05);
  assert.equal(d.nodes[0].maxFvV, 60);
  const t = after.inventory.find((x) => x.typeRef === 'TBIG');
  assert.equal(t.driverRestrictions, '185W | 1.05A'); // composed, so exports match a library row
  assert.equal(t.nodes.length, 1);
});

test('a preset rescues a bucket that no library type could take', () => {
  const links = GF_HEAD + [...Array(3)].map((_, i) => `L${i + 1},HUB-G,20,1.05,10,CC,CG1,DALI`).join('\n') + '\n';
  const bare = engine.planDrivers(engine.buildModel(null, links, GF_TYPES), {}, [], 'HUB-G');
  assert.equal(bare.unmatched.length, 1);           // 1.05A cables, 0.35A library
  assert.deepEqual(bare.drivers, []);

  const withPreset = engine.buildModel(null, links, GF_TYPES,
    [preset({ typeRef: 'ET-CCR-D-1050-2CH-01', currentA: 1.05, invented: true })]);
  const p = engine.planDrivers(withPreset, {}, [], 'HUB-G');
  assert.deepEqual(p.unmatched, []);
  assert.equal(p.proposals[0].typeRef, 'ET-CCR-D-1050-2CH-01');
});

test('nextTypeRef composes from the ratings, and reuses a sibling stem', () => {
  const inv = engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n', GF_TYPES).inventory;
  // nothing like it in the library -> composed from CC / mA / channels
  assert.equal(engine.nextTypeRef(inv, { powerType: 'CC', currentA: 0.7, channels: 2 }),
    'ET-CCR-D-700-2CH-01');
  assert.equal(engine.nextTypeRef(inv, { powerType: 'CV', outputVoltageV: 24, channels: 1 }),
    'ET-CVR-D-24-1CH-01');
  // a sibling exists -> its stem wins, next free serial
  const sib = [{ typeRef: 'ET-CCR-D-700-2CH-01', powerType: 'CC', currentA: 0.7, nodes: [1, 2] }];
  assert.equal(engine.nextTypeRef(sib, { powerType: 'CC', currentA: 0.7, channels: 2 }),
    'ET-CCR-D-700-2CH-02');
  // incomplete draft proposes nothing
  assert.equal(engine.nextTypeRef(inv, { powerType: 'CC', channels: 2 }), '');
});

test('the patch writes ElementTypes columns, with the current in AMPS', () => {
  const m = gfModel(gfLinks(2));
  const added = [{ ref: 'E5000X', typeRef: 'T-NEW', zone: 'HUB-G' }];
  const script = engine.generatePatchScript(m, {}, added, [
    preset({ typeRef: 'T100', currentA: 0.35 }),                    // patch: type is in the library
    preset({ typeRef: 'T-NEW', currentA: 0.7, invented: true }),    // invented, and used by E5000X
  ]);
  assert.match(script, /getWorksheet\("ElementTypes"\)/);
  // a pre-V4.6 workbook has no MaxPower(W) column, so the patch adds it
  assert.match(script, /columnIndex\(WS_ET, "MaxPower\(W\)", true\)/);
  // amps, not mA: page 135910 is explicit, and NodeCurrent 6 on a 144W/24V output
  // could only ever be 6A. mA survives in the type ref alone.
  assert.match(script, /"currentA":0.35/);
  assert.match(script, /"currentA":0.7/);
  assert.ok(!script.includes('"currentA":350'));
  // the node list IS the channel count
  assert.equal(script.split('"parameters":"{<OP.1,<OP.2}"').length - 1, 2);
  // House rule: writing a data column clears that row's IsPropertiesTBC. Neither
  // TBC flag is ever SET by the tool.
  assert.match(script, /col_ET_IsPropertiesTBC\).clear\(ExcelScript.ClearApplyTo.contents\)/);
  assert.ok(!script.includes('IsPropertiesTBC).setValue'));
  assert.ok(!script.includes('IsTBC'));
  // append path for a type that isn't there, patch path for one that is
  assert.match(script, /const isNew = row === -1;/);
  // the note is stamped on the new type only
  assert.match(script, /Defined in the Driver Assignment Tool\./);
  assert.match(script, /if \(isNew\) \{/);
});

test('presets nobody uses are not patched, and no presets means the old script exactly', () => {
  const m = gfModel(gfLinks(2));
  const orphanPreset = [preset({ typeRef: 'T-UNUSED', invented: true })];
  assert.ok(!engine.generatePatchScript(m, {}, [], orphanPreset).includes('T-UNUSED'));
  assert.ok(!engine.generatePatchScript(m, {}, [], orphanPreset).includes('ElementTypes'));
  assert.equal(engine.generatePatchScript(m, {}, [], []), engine.generatePatchScript(m, {}, []));
});

test('a preset keeps the type\'s own node names - Parameters must not rename outputs', () => {
  const lib = ctDali('ElementTypeRef,Node,Driver Restrictions,Node Restrictions\n'
    + 'T-ODD,A,50W | 0.35A,55fV\nT-ODD,B,50W | 0.35A,55fV\n');
  const m = engine.buildModel(null, GF_HEAD + gfLinks(2) + '\n', lib,
    [preset({ typeRef: 'T-ODD', nodeNames: ['A', 'B'] })]);
  assert.deepEqual(m.inventory.find((t) => t.typeRef === 'T-ODD').nodes.map((n) => n.name), ['A', 'B']);
  const script = engine.generatePatchScript(m, {}, [], [preset({ typeRef: 'T-ODD', nodeNames: ['A', 'B'] })]);
  assert.match(script, /"parameters":"\{<A,<B\}"/);
});

test('catalogue parts are addable and patch their datasheet columns', () => {
  const solo = engine.PARTS.find((t) => t.name === 'EldoLED SoloDrive 360/A');
  const local = engine.PARTS.find((t) => t.name === 'PowerLED PCV24100');
  assert.equal(solo.maxPowerW, 30);
  assert.equal(local.stem, 'ET-CVR-S-24-1CH');  // unswitched is -S-, not derivable

  // an empty library still gets a usable type out of the catalogue
  const links = GF_HEAD + [...Array(4)].map((_, i) => `L${i + 1},HUB-G,6,0.3,25,CC,CG1,DALI`).join('\n') + '\n';
  const p = {
    typeRef: 'ET-CCR-D-300-1CH-01', name: solo.name, powerType: 'CC', maxPowerW: solo.maxPowerW,
    currentA: 0.3, outputs: solo.outputs, addresses: solo.addresses, nodeMaxFvV: solo.maxFvV,
    controlType: solo.controlType, invented: true,
  };
  const m = engine.buildModel(null, links, null, [p]);
  assert.equal(m.inventory.length, 1);
  const plan = engine.planDrivers(m, {}, [], 'HUB-G');
  assert.equal(plan.drivers.length, 2);      // 55fV a node, 25fV a cable -> 2 per driver
  assert.deepEqual(plan.unplaced, []);

  const script = engine.generatePatchScript(m, {}, [{ ref: 'E5000X', typeRef: p.typeRef, zone: 'HUB-G' }], [p]);
  assert.match(script, /"currentA":0.3/);
  assert.match(script, /"addresses":1/);        // addresses, not outputs
  assert.match(script, /"controlType":"DALI"/);
  assert.match(script, /"parameters":"\{<OP\.1\}"/);

  // the 720D's per-output cap is watts only once a supply names the rail
  const four = engine.resolveSpec('EldoLED LinearDrive 720D & Meanwell HLG-600-24');
  assert.equal(four.nodeMaxLoadW, 144);
  const p4 = { typeRef: 'T4', name: four.name, powerType: 'CV', maxPowerW: four.maxPowerW,
    outputVoltageV: four.outputV, outputs: four.outputs, addresses: four.addresses,
    nodeMaxLoadW: four.nodeMaxLoadW, nodeCurrentA: four.nodeCurrentA, invented: true };
  const s4 = engine.generatePatchScript(m, {}, [{ ref: 'E5000X', typeRef: 'T4', zone: 'HUB-G' }], [p4]);
  assert.match(s4, /"nodeMaxLoadW":144/);
  assert.match(s4, /"nodeCurrentA":6/);
  assert.match(s4, /"parameters":"\{<OP\.1,<OP\.2,<OP\.3,<OP\.4\}"/);
});

test('a ref counts DALI addresses, not outputs', () => {
  // SoloDrive 560/A: two outputs on one address -> 1CH, and two nodes
  const solo560 = engine.PARTS.find((t) => t.name === 'EldoLED SoloDrive 560/A');
  assert.equal(solo560.outputs, 2);
  assert.equal(solo560.addresses, 1);
  assert.equal(
    engine.nextTypeRef([], { powerType: 'CC', currentA: 0.7, outputs: 2, addresses: 1 }),
    'ET-CCR-D-700-1CH-01',
  );
  // DualDrive 560/A: the same two outputs, but two addresses -> 2CH
  assert.equal(
    engine.nextTypeRef([], { powerType: 'CC', currentA: 0.7, outputs: 2, addresses: 2 }),
    'ET-CCR-D-700-2CH-01',
  );
  const t = engine.presetToType({ typeRef: 'X', powerType: 'CC', maxPowerW: 50, currentA: 0.7,
    outputs: 2, addresses: 1 });
  assert.equal(t.nodes.length, 2);   // Parameters
  assert.equal(t.ballast, 1);        // BallastCountPerUoM
});

test('nextTypeRef honours a stock stem', () => {
  assert.equal(
    engine.nextTypeRef([], { powerType: 'CV', outputVoltageV: 24, channels: 1, stem: 'ET-CVR-S-24-1CH' }),
    'ET-CVR-S-24-1CH-01',
  );
});

test('mA notation parses as amps - a unit variation is not missing data', () => {
  for (const raw of ['50W | 350mA', '50W|350 mA', '50W | 350MA']) {
    assert.deepEqual(engine.parseDriverRestrictions(raw),
      { powerType: 'CC', maxPowerW: 50, currentA: 0.35, outputVoltageV: null }, raw);
  }
  // amps still mean amps, and the CV forms are untouched
  assert.equal(engine.parseDriverRestrictions('50W | 0.35A').currentA, 0.35);
  assert.equal(engine.parseDriverRestrictions('180W | 24V').outputVoltageV, 24);

  // and such a type is now a sizing candidate rather than silently refused
  const lib = ctDali('ElementTypeRef,Driver Restrictions,Node Restrictions,Channels\nT-MA,50W | 350mA,50W | 55fV,2\n');
  const m = engine.buildModel(null, GF_HEAD + gfLinks(2) + '\n', lib);
  assert.equal(m.inventory[0].currentA, 0.35);
  assert.deepEqual(engine.planDrivers(m, {}, [], 'HUB-G').unmatched, []);
});

test('names travel with the refs, and are optional', () => {
  const form = 'Pullzone,ElementRef,ElementName,ElementTypeRef,ElementTypeName,Node,ToEntityType,ToEntityRefs\n'
    + 'HUB-G,E1,Study driver 1,T100,DualDrive 560/A,OP.1,,\n';
  const m = engine.buildModel(form, GF_HEAD + gfLinks(2) + '\n', GF_TYPES);
  assert.equal(m.drivers[0].name, 'Study driver 1');
  assert.equal(m.drivers[0].typeName, 'DualDrive 560/A');
  // the library row carries no name, so the one the hub rows state is kept
  assert.equal(m.inventory.find((t) => t.typeRef === 'T100').name, 'DualDrive 560/A');

  // the library's own name wins, and a CSV without the columns still parses
  const named = ctDali('ElementTypeRef,ElementTypeName,Driver Restrictions,Node Restrictions,Channels\n'
    + 'T100,DualDrive 560/A,100W | 0.35A,100W | 55fV,2\n');
  assert.equal(engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n', named).inventory[0].name, 'DualDrive 560/A');
  assert.equal(engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n', GF_TYPES).inventory[0].name, '');
});

// ---- third mode: estimate from a requirement assessment (DJ 100053) ----
const ASSESS_HEAD = 'Link_SecondaryPowerRef,LocationName,ControlTypeRef,ControlGrouptext,'
  + 'PositionTypeRef,SumQuantity,ControlAddressCount,CC/CV,CV_Voltage,CC_Current,SumVf,SumPower\n';
const EST_TYPES = ('ElementTypeRef,ElementTypeName,Driver Restrictions,Node Restrictions,Channels,ControlType\n'
  + 'ET-CCR-D-350-2CH-01,EldoLED DualDrive 560/A,50W | 0.35A,55fV,2,DALI\n'
  + 'ET-CVR-D-24-2CH-01,EldoLED LinearDrive 220D,185W | 24V,,2,DALI\n');
// 40 downlights, 3W and 12fV each
const DL40 = 'P50447,Study,DALI,CG1,PT-DL,40,1,CC,,0.35,480,120\n';

test('an assessment row is a quantity of fittings, not a cable', () => {
  const m = engine.buildEstimate(ASSESS_HEAD + DL40, EST_TYPES);
  assert.equal(m.mode, 'estimate');
  assert.deepEqual(m.links, []);
  assert.deepEqual(m.zones, ['P50447']);
  const r = m.requirements[0];
  assert.equal(r.qty, 40);
  assert.equal(r.wPer, 3);      // 120W / 40
  assert.equal(r.fvPer, 12);    // 480fV / 40
  assert.equal(engine.detectKind(ASSESS_HEAD + DL40), 'assessment');
});

test('the count is fV per output, as page 135910 teaches it', () => {
  // 55fV a node at 12V a fitting is 4 per output, 8 on a 2-output driver,
  // so 40 fittings need 5 drivers - whatever the wattage says.
  const m = engine.buildEstimate(ASSESS_HEAD + DL40, EST_TYPES);
  const [z] = engine.estimate(m, { margin: 0 });
  assert.equal(z.lines.length, 1);
  assert.equal(z.lines[0].perNode, 4);
  assert.equal(z.lines[0].perDriver, 8);
  assert.equal(z.lines[0].count, 5);
  assert.equal(z.lines[0].limit, 'fV');
  assert.equal(z.drivers, 5);
  // the working the page shows is the engine's own, and reproduces the count
  const w = z.lines[0].working;
  assert.deepEqual([w.maxFvV, w.fvPer, w.perNodeFv, w.outputs, w.runs], [55, 12, 4, 2, 1]);
  assert.equal(Math.ceil(z.lines[0].qty / Math.min(w.perNodeFv * w.outputs, w.perDriverW)), 5);

  // 5% margin takes a node to 52.25fV, still 4 fittings - the count holds
  assert.equal(engine.estimate(m, { margin: 0.05 })[0].lines[0].count, 5);
  // 20% takes it to 44fV, so 3 per output and 7 drivers
  const tight = engine.estimate(m, { margin: 0.2 })[0].lines[0];
  assert.equal(tight.perNode, 3);
  assert.equal(tight.count, 7);
});

test('watts bind when forward voltage does not', () => {
  // 10 linear at 24W on a 185W CV driver: 185 x 0.95 / 24 = 7 per driver
  const cv = 'P50003,Hall,DALI,CG2,PT-LIN,10,1,CV,24,,,240\n';
  const [z] = engine.estimate(engine.buildEstimate(ASSESS_HEAD + cv, EST_TYPES), { margin: 0.05 });
  assert.equal(z.lines[0].perDriver, 7);
  assert.equal(z.lines[0].count, 2);
  assert.equal(z.lines[0].limit, 'driver W');
});

test('one ControlGroup per driver splits the estimate, as it does the assignment', () => {
  const two = ASSESS_HEAD
    + 'P50447,Study,DALI,CG1,PT-DL,4,1,CC,,0.35,48,12\n'
    + 'P50447,Study,DALI,CG2,PT-DL,4,1,CC,,0.35,48,12\n';
  const m = engine.buildEstimate(two, EST_TYPES);
  // 8 fittings fit one driver, but not two ControlGroups on it
  assert.equal(engine.estimate(m, { margin: 0 })[0].drivers, 2);
  assert.equal(engine.estimate(m, { margin: 0, restrictControlGroup: false })[0].drivers, 1);
});

test('fittings no type can take are reported, not silently dropped', () => {
  const odd = ASSESS_HEAD + 'P50447,Study,DALI,CG1,PT-BIG,5,1,CC,,0.7,300,500\n';
  const [z] = engine.estimate(engine.buildEstimate(odd, EST_TYPES));
  assert.deepEqual(z.lines, []);
  assert.equal(z.unmatched[0].qty, 5);
  assert.equal(z.drivers, 0);
});

test('the estimate patch appends Elements rows carrying a Quantity', () => {
  const m = engine.buildEstimate(ASSESS_HEAD + DL40, EST_TYPES);
  const script = engine.generateEstimatePatch(engine.estimate(m, { margin: 0 }));
  assert.match(script, /getWorksheet\("Elements"\)/);
  assert.match(script, /columnIndex\(WS_E, "Quantity", false\)/);
  assert.match(script, /"ref":"E5000X"/);
  assert.match(script, /"typeRef":"ET-CCR-D-350-2CH-01"/);
  assert.match(script, /col_E_ContextType\)\.setValue\(el\.contextType\)/);
  assert.match(script, /"contextType":"Position"/);
  assert.match(script, /"contextRef":"P50447"/);
  assert.match(script, /"quantity":5/);   // one row, not five
  assert.equal(script.split('"ref":"E5000X"').length - 1, 1);
  assert.match(script, /"name":"CG1"/);   // named after its ControlGroup, not its type
  // and it never touches LinksMap, because at tender there is nothing to repoint
  assert.ok(!script.includes('LinksMap'));
});

test('one row per driver names each driver after the ControlGroups it carries', () => {
  const two = DL40 + 'P50447,Study,DALI,CG2,PT-DL,4,1,CC,,0.35,48,12\n';
  const est = engine.estimate(engine.buildEstimate(ASSESS_HEAD + two, EST_TYPES),
    { margin: 0, restrictControlGroup: false });
  const n = est[0].drivers;
  const names = [...engine.generateEstimatePatch(est, { perDriver: true })
    .matchAll(/"name":"([^"]*)","typeRef":"[^"]*","contextType":"[^"]*","contextRef":"[^"]*","quantity":1/g)]
    .map((m) => m[1]);
  assert.equal(names.length, n);
  assert.equal(names[0], 'CG1');
  assert.ok(names.at(-1).includes('CG2'));
  // summed, the one row carries both
  assert.match(engine.generateEstimatePatch(est), /"name":"CG1, CG2"/);
});

test('per-driver naming copes with fractional quantities', () => {
  const strip = 'P50447,Study,DALI,CG1,PT-LS,2.5,1,CV,24,,0,25\n'
    + 'P50447,Study,DALI,CG2,PT-LS,1.5,1,CV,24,,0,15\n';
  const est = engine.estimate(engine.buildEstimate(ASSESS_HEAD + strip, EST_TYPES),
    { margin: 0, restrictControlGroup: false });
  const rows = engine.estimatePatchRows(est, { perDriver: true });
  assert.equal(rows.length, est[0].drivers);
  assert.ok(rows.every((r) => r.quantity === 1 && r.name));
});

test('an assessment without a type library is refused', () => {
  assert.throws(() => engine.buildEstimate(ASSESS_HEAD + DL40, ''), /nothing to size the estimate against/);
});

test('the mode comes from the circumstance, not from which file was dropped', () => {
  assert.equal(engine.detectMode({ drivers: 6, links: 26 }).mode, 'assign');
  assert.equal(engine.detectMode({ drivers: 0, links: 26 }).mode, 'greenfield');
  assert.equal(engine.detectMode({ requirements: 12 }).mode, 'estimate');
  // dead ends name the file that would fix them
  assert.equal(engine.detectMode({ drivers: 4 }).mode, null);
  assert.match(engine.detectMode({ drivers: 4 }).reason, /DJ 100053/);
  assert.match(engine.detectMode({}).reason, /DJ 100053/);

  // and a built model carries what it decided
  const m = engine.buildModel(null, GF_HEAD + gfLinks(2) + '\n', GF_TYPES);
  assert.equal(m.mode, 'greenfield');
  assert.equal(m.modeReason, '2 cables, no drivers yet');
  assert.equal(engine.buildEstimate(ASSESS_HEAD + DL40, EST_TYPES).mode, 'estimate');
});

test('a links CSV with a header and no cables parses, then names what is missing', () => {
  // Header-only used to throw "file is empty", which read as a broken export.
  // It is a real circumstance: the hub has no cables yet.
  const empty = 'LinkRef,PullZone,LinkSumPower(W),SecondaryPowerType\n';
  const form = 'Pullzone,ElementRef,ElementTypeRef,Node\nHUB-G,E1,T100,OP.1\n';
  assert.throws(() => engine.buildModel(null, empty, GF_TYPES), /nothing to work from/);
  assert.throws(() => engine.buildModel(form, empty, GF_TYPES), /drivers but no cables/);
  // both messages point at the file that would fix it
  assert.throws(() => engine.buildModel(form, empty, GF_TYPES), /DJ 100053/);
});

test('a type library may state the ElementTypes columns instead of the composed string', () => {
  const explicit = ctDali('ElementTypeRef,ElementTypeName,MaxPower(W),CurrentRange,OutputVoltage(V),'
    + 'NodeMaxPower(W),NodeMaxForwardVoltage(fV),ControlType,BallastCountPerUoM,Channels\n'
    + 'ET-CCR-D-350-2CH-01,EldoLED DualDrive 560/A,50,0.35,,,55,DALI,2,2\n');
  const composed = ctDali('ElementTypeRef,ElementTypeName,Driver Restrictions,Node Restrictions,Channels\n'
    + 'ET-CCR-D-350-2CH-01,EldoLED DualDrive 560/A,50W | 0.35A,55fV,2\n');
  const a = engine.parseTypes(explicit)[0];
  const b = engine.parseTypes(composed)[0];
  for (const k of ['typeRef', 'name', 'powerType', 'maxPowerW', 'currentA', 'driverRestrictions']) {
    assert.deepEqual(a[k], b[k], k);
  }
  assert.equal(a.nodes.length, 2);
  assert.equal(a.nodes[0].maxFvV, 55);
  assert.equal(a.ballast, 2);
  assert.equal(a.controlType, 'DALI');

  // the composed form is order-dependent and loses the rating to a driver-level
  // fV - which is exactly why the explicit columns are preferred
  const bad = engine.parseTypes('ElementTypeRef,Driver Restrictions,Channels\nET-X,50W | 55fV | 0.35A,2\n')[0];
  assert.equal(bad.powerType, null);
  assert.equal(bad.maxPowerW, 50);
  // stated outright, the same driver survives
  const good = engine.parseTypes('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-X,50,0.35,55,2\n')[0];
  assert.equal(good.powerType, 'CC');
  assert.equal(good.currentA, 0.35);
});

test('the estimate ranks types by ITS count, not by watts', () => {
  // Two 35fV fittings on a 55fV node need two outputs: 35 + 35 is 70, over the
  // node. So a 2CH part holds the pair on one driver and a 1CH part of the same
  // wattage needs two. Ranking on watts prefers the 1CH (less wasted capacity)
  // and doubles the estimate - real data at P50446 went 12 drivers instead of 7.
  const types = ctDali('ElementTypeRef,ElementTypeName,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-1CH,SoloDrive,30,0.3,55,1\n'
    + 'ET-2CH,DualDrive,50,0.3,55,2\n');
  const rows = ASSESS_HEAD + 'P50446,Drawing Rooms,DALI,L103-H-03,B02w,2,1,CC,,0.3,70,23.6\n';
  const m = engine.buildEstimate(rows, types);

  const tight = engine.estimate(m, { margin: 0.05, preferSingleOutput: false })[0].lines[0];
  assert.equal(tight.typeRef, 'ET-2CH');
  assert.equal(tight.perNode, 1);      // one fitting per output, fV bound
  assert.equal(tight.perDriver, 2);    // two outputs
  assert.equal(tight.count, 1);        // not 2
  assert.equal(tight.limit, 'fV');

  // ...but consolidating onto a 2-output part is a decision the detail design
  // has not taken yet, so the default reaches for the simpler part and accepts
  // the higher count.
  const early = engine.estimate(m, { margin: 0.05 })[0].lines[0];
  assert.equal(early.typeRef, 'ET-1CH');
  assert.equal(early.count, 2);

  // and with only the 1CH part available either setting answers the same way
  const only1 = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\nET-1CH,30,0.3,55,1\n');
  assert.equal(engine.estimate(engine.buildEstimate(rows, only1), { margin: 0.05 })[0].lines[0].count, 2);
});

test('each constraint is a coarser bucket, and coarser means more drivers', () => {
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-2CH,50,0.3,55,2\n');
  // same current, same hub: two fitting types, two ControlGroups, two rooms
  const rows = ASSESS_HEAD
    + 'P1,Study,DALI,CG1,B02w,1,1,CC,,0.3,20,11.8\n'
    + 'P1,Hall,DALI,CG2,B02m,1,1,CC,,0.3,20,11.8\n';
  const at = (o) => engine.estimate(engine.buildEstimate(rows, types), { margin: 0, preferSingleOutput: false, ...o })[0].drivers;

  assert.equal(at({ restrictControlGroup: false, splitByType: false }), 1);  // everything shares
  assert.equal(at({ splitByType: false }), 2);                              // one group per driver
  assert.equal(at({ restrictControlGroup: false }), 2);                     // one fitting type per driver
  assert.equal(at({}), 2);                                                  // both, same two buckets
  assert.equal(at({ restrictControlGroup: false, splitByType: false, splitByLocation: true }), 2);
});

test('preferring a single output never reaches for an emergency driver', () => {
  // A 1-output EM part and a 2-output ordinary one, both able to take the work.
  // Wanting single outputs must not be enough to choose the emergency stock.
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-CCR-D-300-1CH-EM-01,30,0.3,55,1\n'
    + 'ET-CCR-D-300-2CH-01,50,0.3,55,2\n');
  const rows = ASSESS_HEAD + 'P1,Study,DALI,CG1,B02w,2,1,CC,,0.3,70,23.6\n';
  const [z] = engine.estimate(engine.buildEstimate(rows, types), { margin: 0.05 });
  assert.equal(z.lines[0].typeRef, 'ET-CCR-D-300-2CH-01');

  // with an ordinary single-output part available, that one wins
  const withPlain = types + 'ET-CCR-D-300-1CH-01,30,0.3,55,1,DALI\n';
  assert.equal(
    engine.estimate(engine.buildEstimate(rows, withPlain), { margin: 0.05 })[0].lines[0].typeRef,
    'ET-CCR-D-300-1CH-01',
  );
});

test('a preset on an existing type keeps what the DesignDB said', () => {
  // The library states 185W and nothing else - the type the audit found. A
  // preset supplies the real ratings, and both have to survive: sizing needs
  // the preset, and the page must be able to show the design's own numbers
  // rather than quietly showing ours in their place.
  const lib = ctDali('ElementTypeRef,ElementTypeName,MaxPower(W),Channels\n'
    + 'ET-CCR-D-1050-1CH-01,EldoLED SOLODrive 360/A at 1050mA,185,1\n');
  const links = GF_HEAD + [...Array(3)].map((_, i) => `L${i + 1},HUB-G,9,1.05,18,CC,CG1,DALI`).join('\n') + '\n';
  const p = { typeRef: 'ET-CCR-D-1050-1CH-01', powerType: 'CC', maxPowerW: 30, currentA: 1.05,
    outputs: 1, addresses: 1, nodeMaxFvV: 55, controlType: 'DALI', invented: false };
  const m = engine.buildModel(null, links, lib, [p]);
  const t = m.inventory.find((x) => x.typeRef === 'ET-CCR-D-1050-1CH-01');

  assert.equal(t.maxPowerW, 30);              // what sizing uses
  assert.equal(t.designDB.maxPowerW, 185);    // what the design actually says
  assert.equal(t.designDB.powerType, null);   // ...including that it declared none
  assert.equal(t.preset, true);
  assert.equal(t.invented, false);

  // and the preset is what makes it sizable at all
  const plan = engine.planDrivers(m, {}, [], 'HUB-G');
  assert.equal(plan.proposals[0].typeRef, 'ET-CCR-D-1050-1CH-01');
  assert.deepEqual(plan.unmatched, []);
});

test('an invented type has no DesignDB side', () => {
  const m = engine.buildModel(null, GF_HEAD + gfLinks(2) + '\n', GF_TYPES,
    [{ typeRef: 'ET-NEW-X', powerType: 'CC', maxPowerW: 50, currentA: 0.35,
       outputs: 2, addresses: 1, nodeMaxFvV: 55, invented: true }]);
  const t = m.inventory.find((x) => x.typeRef === 'ET-NEW-X');
  assert.equal(t.designDB, null);
  assert.equal(t.invented, true);
});

test('the DesignDB snapshot is taken before a preset rewrites the drivers', () => {
  // buildInventory reads the ratings back off the driver rows, so a snapshot
  // taken after applyPresets would record our numbers as the design's - the
  // exact confusion the split exists to prevent.
  const form = 'Pullzone,ElementRef,ElementTypeRef,Driver Restrictions,Node,ToEntityType,ToEntityRefs\n'
    + 'HUB-G,E1,ET-BIG,185W,OP.1,,\n';
  const m = engine.buildModel(form, GF_HEAD + gfLinks(1) + '\n', null,
    [{ typeRef: 'ET-BIG', powerType: 'CC', maxPowerW: 30, currentA: 1.05,
       outputs: 1, addresses: 1, nodeMaxFvV: 55, invented: false }]);
  const t = m.inventory.find((x) => x.typeRef === 'ET-BIG');
  assert.equal(t.designDB.maxPowerW, 185);   // what the hub row states
  assert.equal(t.designDB.powerType, null);  // and that it declares no CC/CV
  assert.equal(t.maxPowerW, 30);             // what we propose, and what sizes
  assert.equal(t.currentA, 1.05);
});

test('the current is read from the ref and from the name', () => {
  assert.equal(engine.currentFromRef('ET-CCR-D-1050-1CH-01'), 1.05);
  assert.equal(engine.currentFromRef('ET-CCR-S-350-1CH-01'), 0.35);
  // a CV ref's number is the output VOLTAGE, not milliamps
  assert.equal(engine.currentFromRef('ET-CVR-D-24-2CH-01'), null);
  assert.equal(engine.currentFromName('SOLODrive 360/A at 350mA'), 0.35);
  assert.equal(engine.currentFromName('LinearDrive 720/A'), null);
});

const demoModel = () => {
  const d = path.join(dir, '..', 'src', 'demo');
  const rd = (f) => fs.readFileSync(path.join(d, f), 'utf-8');
  return engine.buildModel(rd('form.csv'), rd('links.csv'), null, null, rd('assessment.csv'));
};

test('each demo hub reports its own mode', () => {
  const m = demoModel();
  assert.equal(engine.zoneMode(m, 'HUB-A'), 'assign');
  assert.equal(engine.zoneMode(m, 'HUB-B1'), 'size');
  assert.equal(engine.zoneMode(m, 'HUB-J'), 'estimate');
  assert.equal(engine.zoneMode(m, 'HUB-NOPE'), null);
});

test('both views are offered by what the hub holds, not its mode', () => {
  const m = demoModel();
  assert.deepEqual(engine.zoneViews(m, 'HUB-J'), { cables: false, assessment: true });
  // a cabled hub keeps its assessment rows when the host sends them too
  assert.deepEqual(engine.zoneViews(m, 'HUB-A'), { cables: true, assessment: true });
  assert.equal(engine.zoneMode(m, 'HUB-A'), 'assign');
  assert.ok(engine.estimate(m, {}, 'HUB-A')[0].drivers > 0);
  const bare = { ...m, requirements: m.requirements.filter((r) => r.zone !== 'HUB-A') };
  assert.deepEqual(engine.zoneViews(bare, 'HUB-A'), { cables: true, assessment: false });
});

test('assessment rows land on the hub label, not its Position Ref', () => {
  const csv = '"Link_SecondaryPowerRef","SumQuantity","CC/CV","SumPower"\n"P5014","4","CC","20"\n';
  assert.equal(engine.parseAssessment(csv)[0].zone, 'P5014');
  assert.equal(engine.parseAssessment(csv, { P5014: '3FA' })[0].zone, '3FA');
  const m = engine.buildEstimate(csv, '"ElementTypeRef","ElementTypeName"\n"X","x"\n', null, { P5014: '3FA' });
  assert.deepEqual(m.zones, ['3FA']);
});

test('an empty hub is a model of one hub with nothing in it', () => {
  const m = engine.buildEmpty('4FA', '"ElementTypeRef","ElementTypeName"\n"X","x"\n');
  assert.deepEqual(m.zones, ['4FA']);
  assert.equal(m.mode, 'empty');
  assert.deepEqual(engine.zoneViews(m, '4FA'), { cables: false, assessment: false });
  assert.equal(engine.buildEmpty('4FA').inventory.length, 0);   // no library is not an error
});

test('a cable split across rows is one link carrying their sum', () => {
  const head = '"PullZone","LinkRef","LinkTypeRef","LinkSumPower(W)","LinkCurrent","LinkForwardVoltage(Vf)","ToLocationName","PositionType","SecondaryPowerType","ControlType"';
  const types = '"ElementTypeRef","ElementTypeName"\n"X","x"\n';
  const load = (...rows) => engine.buildModel(null, [head, ...rows].join('\n') + '\n', types).links;
  // 109833: one A1 in each of two rooms, 4.5W each
  const [rooms, ...none] = load('"2FA","_GENERATIVE-X500641","CC-SC","4.5","0.35","6.4","2F WC","A1","CC","DALI"',
    '"2FA","_GENERATIVE-X500641","CC-SC","4.5","0.35","6.4","Primary Ensuite","A1","CC","DALI"');
  assert.equal(none.length, 0);
  assert.equal(rooms.loadW, 9);
  assert.equal(rooms.fvV, 12.8);
  assert.equal(rooms.location, '2F WC; Primary Ensuite');
  assert.equal(rooms.clash, undefined);
  // 110084 (EECDB2): two position types in one room, which crashed the hub
  const [types2] = load('"LGC","_GENERATIVE-X500427","CC-SC","3","0.35","8.6","Playroom","B2b","CC","DALI"',
    '"LGC","_GENERATIVE-X500427","CC-SC","9","0.35","25.8","Playroom","B2c","CC","DALI"');
  assert.deepEqual([types2.loadW, types2.fvV, types2.positionType, types2.location], [12, 34.4, 'B2b, B2c', 'Playroom']);
  // a blank is not stated, not a clash (109833 X50038)
  const [blank] = load('"2FA","X50038","CV","","","","Bedroom 01","5A","",""', '"2FA","X50038","CV","","","","Bedroom 02","P1","CV",""');
  assert.equal(blank.powerType, 'CV');
  assert.equal(blank.clash, undefined);
});

test('a cable whose rows truly disagree loads, flagged, instead of taking the hub down', () => {
  const head = '"PullZone","LinkRef","LinkSumPower(W)","LinkCurrent","SecondaryPowerType"';
  const links = [head, '"2FA","L1","4","0.35","CC"', '"2FA","L1","4","0.5","CC"', '"2FA","L2","4","0.350","CC"'].join('\n') + '\n';
  const form = '"Pullzone","ElementRef","ElementTypeRef","Node","ToEntityType","ToEntityRefs"\n"2FA","D1","ET-CCR-D-350-1CH-01","OP.1","Link","L1"\n';
  const m = engine.buildModel(form, links, null);
  assert.deepEqual(m.links.map((l) => [l.ref, l.clash]), [['L1', ['LinkCurrent']], ['L2', undefined]]);
  const f = engine.validate(m, m.baseline, []).filter((x) => x.check === 'LinkRows');
  assert.equal(f.length, 1);
  assert.equal(f[0].level, 'FAIL');
  assert.match(f[0].message, /^L1: its rows in the Links CSV disagree on LinkCurrent/);
});

test('an assessment row carries its UoM when the overlay sends one', () => {
  const head = '"Link_SecondaryPowerRef","SumQuantity","CC/CV","SumPower"';
  assert.equal(engine.parseAssessment(`${head},"UoM"\n"P1","3.5","CV","20","m"\n`)[0].uom, 'm');
  assert.equal(engine.parseAssessment(`${head},"UoM"\n"P1","2","CC","20",""\n`)[0].uom, null);
  assert.equal(engine.parseAssessment(`${head}\n"P1","2","CC","20"\n`)[0].uom, null);   // pre-V1.14
});

test('compareEstimate counts per type and flags a difference', () => {
  const plan = { lines: [{ typeRef: 'T1', count: 2 }, { typeRef: 'T2', count: 1 }] };
  const same = engine.compareEstimate(plan, [{ typeRef: 'T1' }, { typeRef: 'T1' }, { typeRef: 'T2' }]);
  assert.equal(same.mismatch, false);
  const off = engine.compareEstimate(plan, [{ typeRef: 'T1' }, { typeRef: 'T3' }]);
  assert.equal(off.mismatch, true);
  assert.deepEqual(off.rows, [
    { typeRef: 'T1', estimate: 2, hub: 1 },
    { typeRef: 'T2', estimate: 1, hub: 0 },
    { typeRef: 'T3', estimate: 0, hub: 1 },
  ]);
});

test('a PositionType with no load adds no driver', () => {
  const m = engine.buildEstimate(ASSESS_HEAD + DL40 + 'P50447,Study,DALI,CG1,PT-NONE,6,1,CC,,0.35,0,0\n', EST_TYPES);
  const [z] = engine.estimate(m, { margin: 0 });
  assert.equal(z.drivers, 5);
  assert.ok(z.lines.every((l) => !l.positionTypes?.includes('PT-NONE')));
});

test('an estimate patch carries the double-check warning', () => {
  const out = engine.generateEstimatePatch([{ zone: 'HUB-J', lines: [{ typeRef: 'T1', count: 1 }] }]);
  assert.ok(out.startsWith(`// ${engine.ESTIMATE_WARNING}`));
});

test('the estimate scopes to one hub', () => {
  const m = demoModel();
  const one = engine.estimate(m, {}, 'HUB-J');
  assert.equal(one.length, 1);
  assert.equal(one[0].zone, 'HUB-J');
  assert.ok(one[0].drivers > 0);
});

test('Elements.ContextRef takes the hub Position Ref, not its label', () => {
  const m = gfModel(gfLinks(1));
  const added = [{ ref: 'E5000X', typeRef: 'T100', zone: 'CSB' }];
  const a = { 'E5000X|OP.1': { toEntityType: 'Link', refs: ['L1'] } };
  // The host knows the hub is Position P8110 labelled CSB. ContextRef is an FK
  // by Ref, so the label would not resolve.
  const withCtx = engine.generatePatchScript(m, a, added, [], { hubRef: 'P8110', hubLabel: 'CSB' });
  assert.match(withCtx, /"contextRef":"P8110"/);
  assert.ok(!withCtx.includes('CHECK ContextRef'));

  // Standalone, only the label was ever known - leave it blank and say so,
  // because a label that is an ExtRef is not a key at all.
  const without = engine.generatePatchScript(m, a, added, []);
  assert.match(without, /"contextRef":""/);
  assert.match(without, /CHECK ContextRef: left blank - the Position Ref of CSB is not known/);
  // an assessment row for the hub carries its Position Ref, so that is used
  const reqs = { ...m, requirements: [{ zone: 'CSB', hubRef: 'P8110' }] };
  assert.match(engine.generatePatchScript(reqs, a, added, []), /"contextRef":"P8110"/);
});

test('the estimate patch takes the Position Ref, not the hub label', () => {
  const m = engine.buildEstimate(ASSESS_HEAD + DL40, EST_TYPES, null, { P50447: 'CSB' });
  const est = engine.estimate(m, { margin: 0 });
  assert.equal(est[0].zone, 'CSB');
  const rows = engine.estimatePatchRows(est);
  assert.ok(rows.length && rows.every((r) => r.contextRef === 'P50447'));
});


test('a deleted DesignDB driver is marked IsDeleted, not dropped from the sheet', () => {
  const m = gfModel(gfLinks(1));
  const script = engine.generatePatchScriptMulti([{
    model: m, assignments: {}, addedDrivers: [], presets: [], deletedDrivers: ['E50044'],
  }]);
  assert.match(script, /"E50044"/);
  assert.match(script, /col_E_IsDeleted\)\.setValue\("Y"\)/);
  // guarded: a Ref the workbook has not got is skipped rather than throwing
  assert.match(script, /not found in Elements - skipped/);
});

test('a cable taken off a driver is repointed at the hub Position, not left behind', () => {
  const m = gfModel(gfLinks(2));
  const model = { ...m, baseline: { 'D1|OP.1': { toEntityType: 'Link', refs: ['L1', 'L2'] } } };
  const script = engine.generatePatchScriptMulti([{
    model,
    assignments: { 'D1|OP.1': { toEntityType: 'Link', refs: ['L1'] } },
    addedDrivers: [], presets: [],
    context: { hubRef: 'P3238', hubLabel: 'HUB-A' },
  }]);
  // L2 goes back to the hub Position with no node; L1 stays on its driver
  assert.match(script, /\{"ref":"L2","type":"Position","to":"P3238","node":""\}/);
  assert.match(script, /\{"ref":"L1","type":"Element","to":"D1","node":"OP\.1"\}/);
  // a blank node clears the cell rather than writing an empty string
  assert.match(script, /col_X_FromLinkEndContextParameters\)\.clear\(ExcelScript\.ClearApplyTo\.contents\)/);
  assert.ok(!script.includes('FromLinkEndContextParameters).setValue("")'));
});

test('without the hub Position Ref an unassigned cable is left alone, not guessed at', () => {
  const m = gfModel(gfLinks(2));
  const model = { ...m, baseline: { 'D1|OP.1': { toEntityType: 'Link', refs: ['L1', 'L2'] } } };
  const script = engine.generatePatchScriptMulti([{
    model,
    assignments: { 'D1|OP.1': { toEntityType: 'Link', refs: ['L1'] } },
    addedDrivers: [], presets: [],
  }]);
  assert.ok(!script.includes('"L2"'));
});

test('an OMIT cascades into LinksMap, sparing the cables this patch moves', () => {
  const m = gfModel(gfLinks(2));
  const model = { ...m, baseline: { 'E1|OP.1': { toEntityType: 'Link', refs: ['L1'] } } };
  const script = engine.generatePatchScriptMulti([{
    model,
    assignments: { 'E1|OP.1': { toEntityType: 'Link', refs: [] } },
    addedDrivers: [], presets: [], deletedDrivers: ['E1'],
    context: { hubRef: 'P3238', hubLabel: 'HUB-G' },
  }]);
  // the Element goes, and so does anything still pointing at it - which is how a
  // driver's mains feed and control link get cleaned up, since this tool never
  // sees them
  assert.match(script, /col_X_ToLinkEndContextRef\]\) === ref/);
  assert.match(script, /cascaded to link/);
  // L1 was moved to the tray by this same patch, so the cascade must leave it
  assert.match(script, /const repointed = \[\n\s*"L1",/);
  assert.match(script, /repointed.indexOf\(String\(data_X\[i\]\[col_X_Ref\]\)\) !== -1/);
  // and child Elements cascade too, recursively
  assert.match(script, /cascaded to child Element/);
});

test('every sheet the script opens is one it actually writes to', () => {
  // a links-only change must not make the script depend on ElementTypes/Elements
  const a = { 'D1|OP.1': { toEntityType: 'Link', refs: ['X1', 'X2'] } };
  const links = engine.generatePatchScript(patchModel, a, []);
  assert.match(links, /getWorksheet\("LinksMap"\)/);
  assert.ok(!links.includes('getWorksheet("ElementTypes")'));
  assert.ok(!links.includes('getWorksheet("Elements")'));
  // and a used range is read once per sheet, never inside a loop (the helper's
  // own getUsedRange only runs when a column has to be appended)
  assert.equal(links.split('const data_').length - 1, 1);
});

test('a project with no driver attributes anywhere is an onboarding, not a fault', () => {
  const bare = ctDali('ElementTypeRef,ElementTypeName,Channels\n'
    + 'ET-CCR-D-350-1CH-01,EldoLED - SoloDrive 360/A,1\n'
    + 'ET-CVR-D-24-2CH-01,EldoLED - LIN200D-D2Z2D & Meanwell HLG-185-24,2\n');
  const m = engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n', bare);
  assert.equal(engine.needsSetup(m), true);
  assert.equal(engine.statedAttributes(m.inventory[0]), 0);

  // one type stating one thing means somebody has started: an ordinary gap now,
  // for the types page to flag, not a whole-project onboarding
  const started = ctDali('ElementTypeRef,ElementTypeName,Channels,MaxPower(W)\n'
    + 'ET-CCR-D-350-1CH-01,EldoLED - SoloDrive 360/A,1,30\n'
    + 'ET-CVR-D-24-2CH-01,EldoLED - LIN200D-D2Z2D & Meanwell HLG-185-24,2,\n');
  const m2 = engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n', started);
  assert.equal(engine.needsSetup(m2), false);
  assert.ok(engine.statedAttributes(m2.inventory.find((t) => t.typeRef === 'ET-CCR-D-350-1CH-01')) > 0);

  // and the demo, which is a filled-in job, is never offered onboarding
  assert.equal(engine.needsSetup(gfModel(gfLinks(1))), false);

  // filled in this session but not yet patched: still onboarding, but counted (MBVCAZ)
  assert.equal(engine.filledHere(m, { 'ET-CCR-D-350-1CH-01': { typeRef: 'ET-CCR-D-350-1CH-01', maxPowerW: 30 } }), 1);
  assert.equal(engine.filledHere(m, { 'ET-CCR-D-350-1CH-01': { typeRef: 'ET-CCR-D-350-1CH-01' } }), 0);
});

test('the patch creates the V4.6 columns a pre-4.6 workbook has not got', () => {
  const m = gfModel(gfLinks(1));
  const script = engine.generatePatchScript(m, {}, [], [preset({ typeRef: 'T100', currentA: 0.35 })]);
  // the ten driver attributes are addable; the columns that predate them are not
  assert.match(script, /columnIndex\(WS_ET, "MaxPower\(W\)", true\)/);
  assert.match(script, /columnIndex\(WS_ET, "NodeMaxForwardVoltage\(fV\)", true\)/);
  assert.match(script, /columnIndex\(WS_ET, "Ref", false\)/);
  assert.match(script, /columnIndex\(WS_ET, "InternalNotesText", false\)/);
  // it appends to the header rather than throwing, and says so
  assert.match(script, /cell.setValue\(name\)/);
  // an added header reads as new: red, italic, bold
  assert.match(script, /f.setColor\("#C00000"\)/);
  assert.match(script, /f.setBold\(true\)/);
  // and an electrical value it supplied is red italic, not bold
  assert.match(script, /function setElectrical/);
  assert.match(script, /setElectrical\(WS_ET.getCell\(row, col_ET_MaxPowerW\), t.maxPowerW\)/);
  assert.match(script, /Added column " \+ name \+ " to "/);
  // and the used range is read after any column was added, so the array has it
  assert.ok(script.indexOf('columnIndex(WS_ET, "MaxPower(W)", true)') < script.indexOf('const data_ET'));
});

test('a DT8 tuneable white driver is one node carrying two channels', () => {
  // {<OP.1-2}, not {<OP.1,<OP.2} - two channels driving one strip, one address.
  // A hyphen, never a colon: ':' is spoken for elsewhere in Parameters syntax.
  const spec = engine.resolveSpec('EldoLED LIN-200D-D2Z2C2 & Meanwell HLG-185-24');
  assert.equal(spec.name, 'EldoLED LinearDrive 200D-D2Z2C + Meanwell HLG-185-24');
  assert.equal(spec.maxPowerW, 185);
  assert.equal(spec.outputV, 24);
  assert.equal(spec.addresses, 1);
  assert.deepEqual(spec.nodeNames, ['OP.1-2']);
  assert.equal(spec.outputs, 1);
});

test('the patch sweeps the banned colon out of LinksMap across the whole sheet', () => {
  const m = gfModel(gfLinks(1));
  const script = engine.generatePatchScriptMulti([{
    model: m, assignments: {}, addedDrivers: [], presets: [], fixNodeSyntax: true,
  }]);
  assert.match(script, /p.split\(":"\).join\("-"\)/);
  // every row of the sheet, not only this hub's cables
  assert.match(script, /for \(let i = 1; i < data_X.length; i\+\+\)/);
  assert.match(script, /Replaced ':' with '-' in/);
  // and it is only emitted when asked for
  const without = engine.generatePatchScriptMulti([{
    model: m, assignments: {}, addedDrivers: [], presets: [],
  }]);
  assert.ok(!without.includes('split(":")'));
});

test('a banned node name is spotted wherever the type states it', () => {
  const types = ctDali('ElementTypeRef,Node,Driver Restrictions,Node Restrictions\n'
    + 'ET-CVR-D-24-1CH-01,OP.1:2,185W | 24V,\n'
    + 'ET-CCR-D-350-1CH-01,OP.1,30W | 0.35A,55fV\n');
  const m = engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n', types);
  const found = engine.bannedNodes(m);
  assert.equal(found.length, 1);
  assert.equal(found[0].t.typeRef, 'ET-CVR-D-24-1CH-01');
  assert.deepEqual(found[0].nodes, [{ from: 'OP.1:2', to: 'OP.1-2' }]);
  assert.equal(engine.fixNodeName('OP.1:2'), 'OP.1-2');
  assert.equal(engine.fixNodeName('OP.1'), 'OP.1', 'a clean name is left alone');
});

test('a ballast count alone does not mean the project has been filled in', () => {
  // set 109311's shape: every driver type carries BallastCountPerUoM and a
  // ControlType, and not one electrical rating. That is an unfilled project.
  const types = ('ElementTypeRef,ElementTypeName,BallastCountPerUoM,ControlType,Channels\n'
    + 'ET-CCR-D-1CH-500-01,EldoLED - SoloDrive 360/A,1,DALI,1\n'
    + 'ET-CVR-D-24-2CH-01,EldoLED - LIN200D-D2Z2D,2,DALI,2\n');
  const m = engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n', types);
  assert.equal(engine.statedAttributes(m.inventory[0]), 0);
  assert.equal(engine.needsSetup(m), true);

  // one real rating anywhere, and it is an ordinary gap instead
  const started = types.replace('BallastCountPerUoM,ControlType,Channels', 'BallastCountPerUoM,ControlType,Channels,MaxPower(W)')
    .replace('SoloDrive 360/A,1,DALI,1\n', 'SoloDrive 360/A,1,DALI,1,30\n')
    .replace('LIN200D-D2Z2D,2,DALI,2\n', 'LIN200D-D2Z2D,2,DALI,2,\n');
  assert.equal(engine.needsSetup(engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n', started)), false);
});

test('the mA in a CC ref is found wherever the project puts it', () => {
  // ET-CCR-D-350-1CH-01 and ET-CCR-D-1CH-500-01 are both live conventions
  assert.equal(engine.currentFromRef('ET-CCR-D-350-1CH-01'), 0.35);
  assert.equal(engine.currentFromRef('ET-CCR-D-1CH-500-01'), 0.5);
  assert.equal(engine.currentFromRef('ET-CCR-L-1CH-500-01'), 0.5);
  assert.equal(engine.currentFromRef('ET-CCR-D-1050-1CH-EM-01'), 1.05);
  // the trailing -01 is the variant, never the current
  assert.equal(engine.currentFromRef('ET-CCR-FEED-PROV'), null);
  // and a CVR ref's number is the output VOLTAGE
  assert.equal(engine.currentFromRef('ET-CVR-D-24-2CH-01'), null);
  assert.equal(engine.currentFromRef('ET-CVR-48-01'), null);
});

test('control gear is not a driver type, however the host sends it', () => {
  // the library filter lets a Crestron DIN module through - it has '<' nodes - 
  // but its nodes are DALI B 1 / CRESNET, not LED outputs
  const types = ctDali('ElementTypeRef,Node,Driver Restrictions,ElementTypeName\n'
    + 'ET-CCR-D-1CH-500-01,OP.01,,EldoLED - SoloDrive 360/A\n'
    + 'ET-MOD-DALI,DALI B 1,,Crestron - DIN-DLI\n'
    + 'ET-PROCESSOR-C,CRESNET,,Crestron - DIN-AP4\n');
  const m = engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n', types);
  assert.equal(m.inventory.length, 3, 'all three arrive');
  assert.deepEqual(engine.driverTypes(m).map((t) => t.typeRef), ['ET-CCR-D-1CH-500-01']);
  // and the onboarding offer counts only the drivers
  assert.equal(engine.needsSetup(m), true);
});

test('a project-wide library is filled in from its names and refs alone', () => {
  const types = ctDali('ElementTypeRef,Node,Driver Restrictions,ElementTypeName\n'
    + 'ET-CCR-D-1CH-500-01,OP.01,,EldoLED - SoloDrive 360/A\n'
    + 'ET-CVR-D-24-2CH-01,OP.01,,EldoLED - LinDrive 200D & Meanwell HLG-185-24\n'
    + 'ET-CVR-D-24-2CH-01,OP.02,,EldoLED - LinDrive 200D & Meanwell HLG-185-24\n');
  const m = engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n', types);
  const { ready, asks } = tf.autoFillable(engine.driverTypes(m), engine.resolveSpec);
  assert.equal(asks.length, 0, 'the Name names the supply and the Ref names the current');
  const byRef = Object.fromEntries(ready.map((r) => [r.t.typeRef, tf.fillFromSpec(r)]));
  assert.equal(byRef['ET-CCR-D-1CH-500-01'].currentA, 0.5);
  assert.equal(byRef['ET-CCR-D-1CH-500-01'].maxPowerW, 30);
  // the pair, not the bare supply: DALI, and the supply's 185W ceiling
  assert.equal(byRef['ET-CVR-D-24-2CH-01'].controlType, 'DALI');
  assert.equal(byRef['ET-CVR-D-24-2CH-01'].maxPowerW, 185);
  assert.equal(byRef['ET-CVR-D-24-2CH-01'].outputVoltageV, 24);
});

test('a ref and a name that disagree about the current are asked about, not guessed', () => {
  // branch 10568 has ET-CCR-D-350-1CH-01 named "SOLODrive 360/A, set to 500mA"
  const types = ctDali('ElementTypeRef,ElementTypeName,Channels\n'
    + 'ET-CCR-D-350-1CH-01,"EldoLED - SOLODrive 360/A, set to 500mA",1\n'
    + 'ET-CCR-D-500-1CH-01,"EldoLED - SOLODrive 360/A, set to 500mA",1\n');
  const m = engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n', types);
  const { ready, asks } = tf.autoFillable(engine.driverTypes(m), engine.resolveSpec);
  assert.deepEqual(ready.map((r) => r.t.typeRef), ['ET-CCR-D-500-1CH-01']);
  assert.equal(asks.length, 1);
  assert.match(asks[0].why, /Ref says 0.35A, Name says 0.5A/);
});

test('a driver type with no Parameters at all is still a driver to fill in', () => {
  // branch 10568: every driver type has an empty Parameters column, which is
  // exactly what onboarding exists to fix - so they must not be filtered out
  const types = ctDali('ElementTypeRef,ElementTypeName,Channels\n'
    + 'ET-CVR-D-24-2CH-01,"EldoLED - LinDrive 220D & Meanwell - HLG-185-24",1\n');
  const m = engine.buildModel(null, GF_HEAD + gfLinks(1) + '\n', types);
  assert.equal(engine.driverTypes(m).length, 1, 'a synthesised OP.1 node still reads as a driver');
  assert.equal(engine.needsSetup(m), true);
  const { ready } = tf.autoFillable(engine.driverTypes(m), engine.resolveSpec);
  const p = tf.fillFromSpec(ready[0]);
  assert.equal(p.maxPowerW, 185);
  assert.equal(p.outputVoltageV, 24);
  assert.equal(p.outputs, 2, 'the datasheet supplies the node count the sheet lacks');
});

test('a hub that is an Element is not filed as a Position', () => {
  // the hub kind comes from the host; when it says Element, that is what the
  // appended Elements rows get, and no CHECK note is raised
  const m = gfModel(gfLinks(1));
  const added = [{ ref: 'E5000X', typeRef: 'T100', zone: 'HUB-G' }];
  const script = engine.generatePatchScript(
    m, { 'E5000X|OP.1': { toEntityType: 'Link', refs: ['L1'] } }, added, undefined,
    { hubRef: 'E80023', hubLabel: 'HUB-G', hubContextType: 'Element' },
  );
  assert.match(script, /"contextType":"Element"/);
  assert.match(script, /"contextRef":"E80023"/);
  assert.doesNotMatch(script, /CHECK ContextType/);
});

test('estimate never sizes a DALI fitting onto a Local driver', () => {
  const node = { name: 'OP.1', maxLoadW: 100, maxFvV: 55 };
  const mk = (typeRef, controlType, maxPowerW) => ({ typeRef, controlType, powerType: 'CC',
    currentA: 0.35, maxPowerW, nodes: [node] });
  const model = {
    inventory: [mk('LOCAL-BIG', 'Local', 100), mk('DALI-SMALL', 'DALI', 20)],
    requirements: [{ ref: 'R1', zone: 'Z', qty: 2, powerType: 'CC', currentA: 0.35, loadW: 10,
      wPer: 5, fvPer: 10, fvV: 20, controlType: 'DALI' }],
  };
  const { lines } = engine.planFromRequirements(model, 'Z');
  assert.equal(lines[0].typeRef, 'DALI-SMALL');
});

test('keeping groups apart per output lets one driver carry both, one on each output', () => {
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-CCR-D-300-2CH-01,50,0.3,55,2\n');
  const rows = ASSESS_HEAD + 'P1,Study,DALI,CG1,B02w,1,1,CC,,0.3,35,11.8\n'
    + 'P1,Study,DALI,CG2,B02w,1,1,CC,,0.3,35,11.8\n';
  const m = engine.buildEstimate(rows, types);
  const perDriver = engine.estimate(m, { margin: 0.05, preferSingleOutput: false })[0];
  assert.equal(perDriver.drivers, 2);                 // one group per driver
  const perOutput = engine.estimate(m, { margin: 0.05, preferSingleOutput: false,
    restrictControlGroup: false })[0];
  assert.equal(perOutput.drivers, 1);                 // a group per output
  assert.equal(perOutput.lines[0].outputs, 2);
  // the working shows each group's own outputs, and the watts term beside them
  const w = perOutput.lines[0].working;
  assert.deepEqual(w.runList.map((r) => [r.label, r.outputs]), [['CG1', 1], ['CG2', 1]]);
  assert.equal(w.byWatts, 1);
  assert.equal(perOutput.lines[0].limit, 'outputs');
});

test('the watts bound counts whole fittings, never watts split across drivers', () => {
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-CCR-D-300-2CH-01,100,0.3,55,2\n');
  const rows = ASSESS_HEAD + 'P1,Study,DALI,CG1,B02w,5,1,CC,,0.3,5,150\n'
    + 'P1,Study,DALI,CG2,B02w,5,1,CC,,0.3,5,150\n';
  const e = engine.estimate(engine.buildEstimate(rows, types), { margin: 0, restrictControlGroup: false })[0];
  // 300 W / 100 W would say 3; only 3 x 30 W fit on each, so 10 fittings need 4
  assert.equal(e.lines[0].working.byWatts, 4);
  assert.equal(e.drivers, 4);
  assert.equal(e.lines[0].working.mixed, false);

  // fittings of different sizes are packed at their own sizes, not all as the largest
  // (MBTBA2): 30 V + 4 x 5 V share one 55 V output, where "all 30 V" said 5 outputs
  const mixed = ASSESS_HEAD + 'P1,Study,DALI,CG1,B02w,1,1,CC,,0.3,30,30\n'
    + 'P1,Study,DALI,CG1,B02w,4,1,CC,,0.3,20,20\n';
  const em = engine.estimate(engine.buildEstimate(mixed, types), { margin: 0 })[0];
  assert.equal(em.lines[0].working.mixed, true);
  assert.equal(em.lines[0].outputs, 1);
  assert.equal(em.drivers, 1);
  assert.deepEqual(em.lines[0].working.packed.map((r) => [r.outputs, r.most]), [[1, 5]]);
  assert.deepEqual(em.lines[0].working.fittings.map((f) => [f.qty, f.wPer, f.fvPer]), [[1, 30, 30], [4, 5, 5]]);
  // and the working can show every output: what is on it, and on which driver
  const [out] = em.lines[0].working.packing.drivers[0].outs;
  assert.deepEqual(out.items.map((it) => it.fv), [30, 5, 5, 5, 5]);
  assert.deepEqual([out.driver, out.output, out.fv, out.w], [1, 1, 50, 50]);
});

test('pickBy ranks driver types by simplicity, fewest drivers or spare outputs', () => {
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-CCR-D-300-1CH-01,50,0.3,55,1\nET-CCR-D-300-2CH-01,50,0.3,55,2\n');
  const m = engine.buildEstimate(ASSESS_HEAD + 'P1,Study,DALI,CG1,B02w,3,1,CC,,0.3,105,35.4\n', types);
  const pick = (pickBy) => engine.estimate(m, { margin: 0.05, pickBy })[0].lines[0];
  assert.equal(pick('single').typeRef, 'ET-CCR-D-300-1CH-01');      // 3 drivers, one output each
  assert.equal(pick('fewest').typeRef, 'ET-CCR-D-300-2CH-01');      // 2 drivers
  const spare = pick('spareOutputs');
  assert.equal(spare.typeRef, 'ET-CCR-D-300-2CH-01');               // 4 outputs for 3: one spare
  assert.equal(spare.considered[1].lostOn, 'fewer spare outputs');
});

test('a driver type forced on a line wins, and one that does not match is sized but flagged', () => {
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-CCR-D-300-1CH-01,50,0.3,55,1\nET-CCR-D-300-1CH-EM-01,50,0.3,55,1\nET-CCR-D-700-1CH-01,50,0.7,55,1\n'
    + 'ET-CCR-D-300-1CH-02,1,0.3,1,1\n');
  const m = engine.buildEstimate(ASSESS_HEAD + 'P1,Study,DALI,CG1,B02w,2,1,CC,,0.3,70,23.6\n', types);
  const key = engine.estimate(m, { margin: 0.05 })[0].lines[0].key;
  const line = (typeRef) => engine.estimate(m, { margin: 0.05, forced: { [`P1|${key}`]: typeRef } })[0].lines[0];

  const em = line('ET-CCR-D-300-1CH-EM-01');                  // the emergency case
  assert.equal(em.typeRef, 'ET-CCR-D-300-1CH-EM-01');
  assert.equal(em.mismatch, null);
  assert.deepEqual(em.considered.filter((c) => c.taken || c.auto).map((c) => [c.typeRef, c.taken, c.auto]),
    [['ET-CCR-D-300-1CH-01', false, true], ['ET-CCR-D-300-1CH-EM-01', true, false]]);

  const wrong = line('ET-CCR-D-700-1CH-01');                  // 700 mA on 300 mA fittings
  assert.equal(wrong.typeRef, 'ET-CCR-D-700-1CH-01');
  assert.match(wrong.mismatch, /current/);
  assert.ok(wrong.working);

  const tiny = line('ET-CCR-D-300-1CH-02');                   // cannot take one fitting
  assert.equal(tiny.typeRef, 'ET-CCR-D-300-1CH-01');
  assert.match(tiny.forcedIssue, /cannot take/);
});

test('a PositionType on its own line leaves the bundle, and can then be forced alone', () => {
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-CCR-D-300-1CH-01,50,0.3,55,1\nET-CCR-D-300-1CH-EM-01,50,0.3,55,1\n');
  const m = engine.buildEstimate(ASSESS_HEAD + 'P1,Study,DALI,CG1,B02w,2,1,CC,,0.3,70,23.6\n'
    + 'P1,Study,DALI,CG1,B02m,1,1,CC,,0.3,35,11.8\n'
    + 'P1,Study,DALI,CG1,B02E,1,1,CC,,0.3,35,11.8\n', types);
  const lines = (o) => engine.estimate(m, { margin: 0.05, splitByType: false, ...o })[0].lines;
  assert.equal(lines({}).length, 2);                            // the E type is out by default
  assert.equal(lines({ ownLine: ['B02E'] }).length, 1);         // and can be bundled again
  assert.deepEqual(['B02wEm', 'B02wE', 'B02we', 'B02m'].map((t) => engine.isOwnLine(t)), [true, true, false, false]);
  const split = lines({ ownLine: ['B02m'] });
  assert.equal(split.length, 3);
  const em = split.find((l) => l.key.includes('B02E'));
  const forced = lines({ forced: { [`P1|${em.key}`]: 'ET-CCR-D-300-1CH-EM-01' } });
  assert.deepEqual(forced.map((l) => l.typeRef).sort(), ['ET-CCR-D-300-1CH-01', 'ET-CCR-D-300-1CH-EM-01']);
});

test('an estimate line lists the driver types it compared and why each lost', () => {
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-CCR-D-300-1CH-01,50,0.3,55,1\nET-CCR-D-300-2CH-01,50,0.3,55,2\n');
  const rows = ASSESS_HEAD + 'P1,Study,DALI,CG1,B02w,2,1,CC,,0.3,35,11.8\n';
  const l = engine.estimate(engine.buildEstimate(rows, types), { margin: 0.05 })[0].lines[0];
  assert.deepEqual(l.considered.map((c) => [c.typeRef, c.lostOn]),
    [['ET-CCR-D-300-1CH-01', null], ['ET-CCR-D-300-2CH-01', 'more outputs']]);
});

test('ControlGroups never share an output, even on a single-output part', () => {
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-CCR-D-300-1CH-01,50,0.3,200,1\n');
  const rows = ASSESS_HEAD + 'P1,Study,DALI,CG1,B02w,1,1,CC,,0.3,10,3\n'
    + 'P1,Study,DALI,CG2,B02w,1,1,CC,,0.3,10,3\n';
  const z = engine.estimate(engine.buildEstimate(rows, types), { margin: 0.05, restrictControlGroup: false })[0];
  assert.equal(z.drivers, 2);                         // both would fit one output by fV and W
});

test('Local drivers are left out of sizing by default and flagged in a hub', () => {
  const mk = (typeRef, controlType, maxPowerW) => ({ typeRef, controlType, powerType: 'CC', currentA: 0.35,
    maxPowerW, nodes: [{ name: 'OP.1', maxLoadW: 100, maxFvV: 55 }] });
  const model = {
    inventory: [mk('LOC', 'Local', 100), mk('DAL', 'DALI', 20)],
    requirements: [{ ref: 'R1', zone: 'Z', qty: 2, powerType: 'CC', currentA: 0.35, loadW: 10,
      wPer: 5, fvPer: 10, fvV: 20, controlType: 'Local' }],
  };
  assert.equal(engine.planFromRequirements(model, 'Z').unmatched.length, 1);
  const on = engine.planFromRequirements(model, 'Z', { allowLocal: true });
  assert.equal(on.lines[0].typeRef, 'LOC');

  const m = gfModel(gfLinks(1));
  m.inventory[0].controlType = 'Local';
  const added = [{ ref: 'E5000X', typeRef: 'T100', zone: 'HUB-G' }];
  const flagged = engine.validate(m, {}, added).filter((f) => f.check === 'ControlType');
  assert.equal(flagged.length, 1);
  assert.equal(engine.validate(m, {}, added, { allowLocal: true }).filter((f) => f.check === 'ControlType').length, 0);
});

test('assessment: DJ 100874 column names, zone is BestRef', () => {
  const head = '"Link_SecondaryPowerRef","Link_SecondaryPowerExtRef","ControlTypeRef","PositionTypeRef","SumQuantity","Unit_ControlAddressCount","SecondaryPowerType","PositionVoltage","PositionCurrent","SumVf","SumPower"';
  const [cv, cc, local, mains] = engine.parseAssessment(`${head}
"P50001","HUB-A","DALI","C01r","13.4","1","CV","24","0","0","321.6"
"P50001","HUB-A","DALI","B02w","2","1","CC","0","0.3","70","23.6"
"P50002","","LOCAL","F01","1","","","0","0","0","100"
"P50003","","","F02a","1","","N/A","0","0","0","10"
`);
  assert.deepEqual([cv.zone, cv.hubRef, cv.powerType, cv.voltageV, cv.currentA, cv.addressCount], ['HUB-A', 'P50001', 'CV', 24, null, 1]);
  assert.deepEqual([cc.powerType, cc.voltageV, cc.currentA], ['CC', null, 0.3]);
  assert.deepEqual([local.zone, local.powerType], ['P50002', null]);
  assert.equal(mains.powerType, null);
});

test('estimate: a saved hub slot (JSON round-trip) still sizes, for the multi-hub patch', () => {
  const csv = fs.readFileSync(path.join(dir, '..', 'src', 'demo', 'assessment.csv'), 'utf8');
  const types = fs.readFileSync(path.join(dir, '..', 'src', 'demo', 'form.csv'), 'utf8');
  const model = engine.buildEstimate(csv, types);
  const live = engine.estimatePatchRows(engine.estimate(model, {}));
  const saved = engine.estimatePatchRows(engine.estimate(JSON.parse(JSON.stringify(model)), {}));
  assert.ok(live.length > 0);
  assert.deepEqual(saved, live);
});

test('estimate: a hub of LOCAL rows (no CC/CV) lists them as not sized, not as nothing', () => {
  const head = '"Link_SecondaryPowerRef","Link_SecondaryPowerExtRef","ControlTypeRef","PositionTypeRef","SumQuantity","Unit_ControlAddressCount","SecondaryPowerType","PositionVoltage","PositionCurrent","SumVf","SumPower"';
  const requirements = engine.parseAssessment(`${head}
"P50440","","LOCAL","F01","1","1","","0","0","0","100"
"P50440","","LOCAL","F01","1","1","","0","0","0","100"
`);
  const p = engine.planFromRequirements({ requirements, driverTypes: [] }, 'P50440');
  assert.equal(p.drivers, 0);
  assert.equal(p.hubRef, 'P50440');
  assert.deepEqual(p.unmatched.map((u) => [u.key, u.skipped, u.qty, u.feed]), [['no-power-type:F01', true, 2, true]]);
  // a type forced on them sizes by watts: 200 W on 60 W at 5% spare is 4
  const f = engine.planFromRequirements({ requirements, inventory: [{ typeRef: 'PSU-60', maxPowerW: 60 }] }, 'P50440',
    { forced: { 'P50440|no-power-type:F01': 'PSU-60' } });
  assert.deepEqual([f.drivers, f.unmatched.length, f.lines[0].typeRef, f.lines[0].feed], [4, 0, 'PSU-60', true]);
});

test('estimate: rowFilter leaves out the values ticked off, like an Excel pivot filter', () => {
  const head = '"Link_SecondaryPowerRef","ControlTypeRef","PositionTypeRef","SumQuantity","Unit_ControlAddressCount","MAX_SecondaryPowerNodes","SecondaryPowerType","PositionVoltage","PositionCurrent","SumVf","SumPower"';
  const requirements = engine.parseAssessment(`${head}
"H1","DALI","B02w","2","1","1","CC","0","0.3","70","23.6"
"H1","LOCAL","F01","1","","","","0","0","0","100"
"H2","DALI","C01r","1","1","2","CV","24","0","0","20"
`);
  assert.equal(requirements[0].cols.MAX_SecondaryPowerNodes, '1');
  assert.deepEqual(engine.filterRequirements(requirements, { SecondaryPowerType: ['CV'] }).map((r) => r.zone), ['H1', 'H1']);
  assert.equal(engine.filterRequirements(requirements, { ControlTypeRef: ['LOCAL'], MAX_SecondaryPowerNodes: ['2'] }).length, 1);
  assert.equal(engine.filterRequirements(requirements, {}), requirements);
  const model = engine.buildEstimate(fs.readFileSync(path.join(dir, '..', 'src', 'demo', 'assessment.csv'), 'utf8'),
    fs.readFileSync(path.join(dir, '..', 'src', 'demo', 'form.csv'), 'utf8'));
  const cts = [...new Set(model.requirements.map((r) => engine.filterValue(r, 'ControlTypeRef')))];
  assert.equal(engine.estimate(model, { rowFilter: { ControlTypeRef: cts } }).length, 0);
});

test('estimate: multi-address (>2) fittings get a line per row; tunable ones pool apart from single colour', () => {
  const head = '"Link_SecondaryPowerRef","ControlTypeRef","PositionTypeRef","SumQuantity","Unit_ControlAddressCount","MAX_SecondaryPowerNodes","SecondaryPowerType","PositionVoltage","PositionCurrent","SumVf","SumPower"';
  const requirements = engine.parseAssessment(`${head}
"H1","DALI","C01r","1","1","1","CV","24","0","0","20"
"H1","DALI","C01r","1","1","2","CV","24","0","0","20"
"H1","DALI","C01r","1","2","1","CV","24","0","0","20"
"H1","DALI","C01r","1","4","1","CV","24","0","0","20"
"H1","DALI","C01r","1","1","2","CV","24","0","0","20"
`);
  assert.deepEqual(requirements.map(engine.channelClass), [null, 'tunable', 'tunable', 'multi', 'tunable']);
  const p = engine.planFromRequirements({ requirements, inventory: [{ typeRef: 'CV', powerType: 'CV', voltageV: 24, maxPowerW: 100, nodes: [{ name: '1', maxPowerW: 100 }] }] }, 'H1');
  const keys = [...p.lines, ...p.unmatched].map((l) => l.key);
  assert.equal(keys.length, 3, keys.join(' | ')); // the plain row, the three tunables together, the multi row
});

test('estimate: a paired output (OP.1-2) is one tunable set on one address', () => {
  const head = '"Link_SecondaryPowerRef","ControlTypeRef","PositionTypeRef","ControlGrouptext","SumQuantity","Unit_ControlAddressCount","MAX_SecondaryPowerNodes","SecondaryPowerType","PositionVoltage","PositionCurrent","SumVf","SumPower"';
  const requirements = engine.parseAssessment(`${head}
"H1","DALI","A","G1","1","1","2","CC","0","0.25","20","5"
"H1","DALI","A","G1","1","1","2","CC","0","0.25","20","5"
"H1","DALI","A","G2","1","1","2","CC","0","0.25","20","5"
`);
  const dual = { typeRef: 'DUAL562', powerType: 'CC', currentA: 0.25, maxPowerW: 50, controlType: 'DALI',
    nodes: [{ name: 'OP.1-2', maxFvV: 55 }] };
  assert.equal(engine.setsOf(dual, 2), 1);
  assert.equal(engine.setsOf({ nodes: [{ name: 'OP.1' }, { name: 'OP.2' }, { name: 'OP.3-4' }] }, 2), 2);
  const p = engine.planFromRequirements({ requirements, inventory: [dual] }, 'H1');
  assert.equal(p.unmatched.length, 0);
  // G1's two fittings in series on one pair (40fV of 55); G2 cannot share that address
  assert.equal(p.lines.reduce((n, l) => n + l.count, 0), 2);
});

test('estimate: a tunable fitting takes one output per channel, all on one driver', () => {
  const head = '"Link_SecondaryPowerRef","ControlTypeRef","PositionTypeRef","SumQuantity","Unit_ControlAddressCount","SecondaryPowerNodes_+ve","SecondaryPowerNodes_-ve","MAX_SecondaryPowerNodes","SecondaryPowerType","PositionVoltage","PositionCurrent","SumVf","SumPower"';
  const requirements = engine.parseAssessment(`${head}
"H1","DALI","TW","3","1","1","2","2","CV","24","0","0","30"
"H1","DALI","RGBW","1","1","1","4","4","CV","24","0","0","10"
`);
  assert.equal(requirements[0].negNodes, 2);
  assert.deepEqual(requirements.map(engine.channelsOf), [2, 4]);
  const cv = (typeRef, n) => ({ typeRef, powerType: 'CV', outputVoltageV: 24, maxPowerW: 100, controlType: 'DALI',
    nodes: Array.from({ length: n }, (_, i) => ({ name: `OP.${i + 1}`, maxLoadW: 100 })) });
  // a 1CH would take 3 TW fittings on one output - their second channel left nowhere
  const p = engine.planFromRequirements({ requirements, inventory: [cv('ONE', 1), cv('TWO', 2)] }, 'H1');
  const tw = p.lines.find((l) => l.positionTypes.includes('TW'));
  assert.equal(tw.typeRef, 'TWO');
  assert.equal(tw.count, 1);
  assert.equal(tw.outputs, 2);
  assert.equal(tw.working.channels, 2);
  // RGBW needs 4 outputs on one driver; neither type has them
  assert.ok(p.unmatched.some((u) => u.positionTypes?.includes('RGBW')));
  // a 4CH holds two TW sets
  const q = engine.planFromRequirements({ requirements: [{ ...requirements[0], qty: 6, loadW: 60 }], inventory: [cv('FOUR', 4)] }, 'H1');
  assert.equal(q.lines[0].count, 1);
  assert.equal(q.lines[0].working.slots, 2);
});

test('the estimate patch defines every new type, used or not', () => {
  const est = [{ zone: 'HUB-J', lines: [{ typeRef: 'T-NEW', count: 1 }] }];
  const presets = { a: preset({ typeRef: 'T-NEW', invented: true }), b: preset({ typeRef: 'T-UNUSED', invented: true }) };
  const out = engine.generateEstimatePatch(est, { model: { inventory: [] }, presets });
  assert.match(out, /"ref":"T-NEW"/);
  assert.match(out, /"ref":"T-UNUSED"/);
  assert.equal(engine.estimatePatchTypes(est, { model: { inventory: [] }, presets }).length, 2);
  // no presets: no type section at all
  assert.ok(!engine.generateEstimatePatch(est).includes('"ref":"T-NEW"'));
});

test('DesignDB segments are packed whole; when they disagree with the assessment the bigger count wins', () => {
  const inventory = [{ typeRef: 'CV-100', controlType: 'DALI', powerType: 'CV', outputVoltageV: 24, maxPowerW: 100,
    nodes: [{ name: 'OP.1', maxLoadW: 100 }] }];
  const row = (qty, pieces) => ({ ref: 'R1', zone: 'Z', qty, powerType: 'CV', voltageV: 24, loadW: 24 * qty,
    wPer: 24, fvPer: null, controlType: 'DALI', uom: 'm', pieces });
  const plan = (r) => engine.planFromRequirements({ inventory, requirements: [r] }, 'Z').lines[0];
  // 6 m divides into 2 drivers of 3 m, but three 2 m segments (48 W) can't pair inside 95 W
  assert.equal(plan(row(6)).count, 2);
  const a = plan(row(6, [2, 2, 2]));
  assert.equal(a.count, 3);
  assert.equal(a.pieceIssue, null);
  assert.equal(a.working.segments.used, 'segments');
  // the assessment says 12 m: dividing that needs 4, more than the segments' 3
  const b = plan(row(12, [2, 2, 2]));
  assert.equal(b.count, 4);
  assert.match(b.pieceIssue, /total 6 but the assessment says 12/);
  assert.equal(b.working.segments.used, 'assessment');
});

test('a corrected node name reaches the drivers, and the export still carries their cables', () => {
  const form = 'Pullzone,ParentElementRef,ElementRef,ElementTypeRef,Driver Restrictions,Node Restrictions,CurrentNodePowerInfo,Node,ToEntityType,ToEntityRefs,ControlGroup\n'
    + 'HUB-A,,E1,T-DT8,185W | 24V,,,OP.1:2,Link,X50350,\n';
  const links = fs.readFileSync(new URL('../src/demo/links.csv', import.meta.url), 'utf-8').split(/\r?\n/).slice(0, 3).join('\n');
  const preset = { typeRef: 'T-DT8', powerType: 'CV', maxPowerW: 185, outputVoltageV: 24, outputs: 1, nodeNames: ['OP.1-2'] };
  const m = engine.buildModel(form, links, null, [preset]);
  // the driver's node follows the type, so the re-spelled assignment key has a node to sit on
  assert.deepEqual(m.drivers[0].nodes.map((n) => n.name), ['OP.1-2']);
  // while what the DesignDB itself says is left alone
  assert.deepEqual(m.inventory.find((t) => t.typeRef === 'T-DT8').designDB.nodes.map((n) => n.name), ['OP.1:2']);
  // a cable placed on the corrected node is in the export, on the row the DesignDB still names with ':'
  const csv = engine.exportCsv(m, { 'E1|OP.1-2': { toEntityType: 'Link', refs: ['X50350', 'X50351'] } }, []);
  assert.match(csv, /"?OP\.1:2"?,"?Link"?,"?X50350,X50351"?/);
});

test('overlay V1.15 assessment: the channel columns reach channelClass, so tunable fittings are flagged embedded', () => {
  const head = '"Link_SecondaryPowerRef","LocationName","ControlTypeRef","ControlGrouptext","PositionTypeRef","SumQuantity","CC/CV","CV_Voltage","CC_Current","SumVf","SumPower","UoM","Unit_ControlAddressCount","SecondaryPowerNodes_+ve","SecondaryPowerNodes_-ve","MAX_SecondaryPowerNodes"';
  const csv = `${head}\n"H1","L1","DALI","CG1","B02w","2","CV","24","","","20","","1","1","2","2"\n"H1","L1","DALI","CG1","D01","1","CV","24","","","5","","1","1","1","1"\n`;
  const rs = engine.parseAssessment(csv);
  assert.deepEqual(rs.map(engine.channelClass), ['tunable', null]);
  assert.equal(engine.channelsOf(rs[0]), 2);
});

test('a load check recounts a copy and leaves the design loads alone', () => {
  const m = engine.buildEstimate(ASSESS_HEAD + DL40, EST_TYPES);
  const t = engine.withTrialLoads(m, { 'PT-DL': { w: 6 } });
  assert.equal(t.requirements[0].loadW, 240);
  assert.equal(engine.estimate(t, {})[0].loadW, 240);
  assert.equal(engine.estimate(m, {})[0].loadW, 120);
  assert.equal(engine.withTrialLoads(m, {}), m);
});

test('a load check scales only the tried PositionType share of a cable', () => {
  const model = {
    requirements: [{ positionType: 'A', qty: 2, wPer: 6, loadW: 12, fvPer: 3, fvV: 6 }],
    links: [{ ref: 'X1', loadW: 18, fvV: 9, parts: [{ pt: 'A', w: 12, fv: 6 }, { pt: 'B', w: 6, fv: 3 }] }],
  };
  assert.equal(engine.withTrialLoads(model, { A: { w: 9 } }).links[0].loadW, 24);
  assert.equal(engine.withTrialLoads(model, { A: { w: 9 } }).links[0].fvV, 9); // Vf only moves when asked
  const v = engine.withTrialLoads(model, { A: { vf: 6 } });
  assert.deepEqual([v.links[0].fvV, v.links[0].loadW, v.requirements[0].fvV], [15, 18, 12]);
  assert.equal(engine.withTrialLoads(model, { B: { w: 9 } }).links[0], model.links[0]); // no design figure to scale from
  assert.equal(model.links[0].loadW, 18);
});

test('a driver note naming the fittings picks that driver, read loosely, and says so', () => {
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels,Details\n'
    + 'ET-CCR-D-300-1CH-01,50,0.3,55,1,\nET-CCR-D-300-2CH-01,50,0.3,55,2,"For A2, A7 type\'s"\n'
    + 'ET-CCR-D-350-1CH-01,50,0.35,55,1,For A20 types\nET-CCR-D-TBC-1CH-01,,,,1,For B1 types\n');
  const m = engine.buildEstimate(ASSESS_HEAD + 'P1,Study,DALI,CG1,A2a,2,1,CC,,0.3,35,11.8\n'
    + 'P1,Study,DALI,CG1,A20,1,1,CC,,0.3,35,11.8\n'
    + 'P1,Study,DALI,CG1,A7,1,1,CC,,0.3,35,11.8\n'
    + 'P1,Study,DALI,CG1,B1,1,1,CC,,0.3,35,11.8\n', types);
  const byPt = (o = {}) => Object.fromEntries(engine.estimate(m, { margin: 0.05, ...o })[0].lines.map((l) => [l.positionTypes[0], l]));
  const lines = byPt();
  // "A2" is the A2a/A2b family, not A20; the note beats the single-output preference
  assert.equal(lines.A2a.typeRef, 'ET-CCR-D-300-2CH-01');
  assert.deepEqual(lines.A2a.viaNote, { typeRef: 'ET-CCR-D-300-2CH-01', col: 'Details', text: "For A2, A7 type's", positionTypes: ['A2a', 'A7'] });
  assert.equal(lines.A7.typeRef, 'ET-CCR-D-300-2CH-01');
  // a noted type that does not match is still taken, and flagged
  assert.equal(lines.A20.typeRef, 'ET-CCR-D-350-1CH-01');
  assert.ok(lines.A20.viaNote && lines.A20.mismatch);
  // one with no ratings (TBC) is still taken for its types, counted one per output, and flagged
  assert.equal(lines.B1.typeRef, 'ET-CCR-D-TBC-1CH-01');
  assert.equal(lines.B1.count, 1);
  assert.equal(lines.B1.viaNote.typeRef, 'ET-CCR-D-TBC-1CH-01');
  assert.match(lines.B1.noteIssue, /ET-CCR-D-TBC-1CH-01 is named for these by its Details note.*no ratings/);
  // a forced type wins over a note
  const forced = byPt({ forced: { [`P1|${lines.A2a.key}`]: 'ET-CCR-D-300-1CH-01' } });
  assert.equal(forced.A2a.typeRef, 'ET-CCR-D-300-1CH-01');
  assert.equal(forced.A2a.viaNote, null);
});

test('a For note still holds once the type has ratings filled in, and for types not on this set', () => {
  // 5452: every driver had its ratings from the datasheet (a preset), which dropped the notes;
  // and 08 is "For M5" on a set with no M5, so it was free for every other CV type
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels,Details\n'
    + 'ET-CCR-D-300-1CH-02,,,,1,For C1 types\nET-CCR-D-300-1CH-08,50,0.3,55,1,For M5 types\nET-CCR-D-300-1CH-09,50,0.3,55,1,\n');
  const rows = 'P1,Study,DALI,CG1,C1,1,1,CC,,0.3,35,11.8\nP1,Study,DALI,CG2,D9,1,1,CC,,0.3,35,11.8\n';
  const m = engine.buildEstimate(ASSESS_HEAD + rows, types, [preset({ typeRef: 'ET-CCR-D-300-1CH-02', maxPowerW: 50, currentA: 0.3, channels: 1 })]);
  const lines = Object.fromEntries(engine.estimate(m, { margin: 0.05 })[0].lines.map((l) => [l.positionTypes[0], l]));
  assert.equal(lines.C1.typeRef, 'ET-CCR-D-300-1CH-02');
  assert.equal(lines.C1.viaNote?.typeRef, 'ET-CCR-D-300-1CH-02');
  assert.equal(lines.D9.typeRef, 'ET-CCR-D-300-1CH-09');
});

test('a For note is exclusive both ways', () => {
  // identical parts that differ only by profile, as on 5452's 24V CV drivers
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels,Details\n'
    + 'ET-CCR-D-300-1CH-02,50,0.3,55,1,For C1 types\nET-CCR-D-300-1CH-03,50,0.3,55,1,For D5 types\nET-CCR-D-300-1CH-09,50,0.3,55,1,\n');
  const est = (ts, rows) => engine.estimate(engine.buildEstimate(ASSESS_HEAD + rows, ctDali(ts)), { margin: 0.05 })[0];
  const rows = 'P1,Study,DALI,CG1,D5,1,1,CC,,0.3,35,11.8\nP1,Study,DALI,CG2,D9,1,1,CC,,0.3,35,11.8\nP1,Study,DALI,CG3,C1,1,1,CC,,0.3,35,11.8\n';
  const lines = Object.fromEntries(engine.estimate(engine.buildEstimate(ASSESS_HEAD + rows, types), { margin: 0.05 })[0].lines.map((l) => [l.positionTypes[0], l]));
  assert.equal(lines.C1.typeRef, 'ET-CCR-D-300-1CH-02');
  assert.equal(lines.D5.typeRef, 'ET-CCR-D-300-1CH-03');
  assert.equal(lines.D9.typeRef, 'ET-CCR-D-300-1CH-09');      // never a driver kept for others
  // with no free driver, D9 gets none, and says why
  const z = est('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels,Details\n'
    + 'ET-CCR-D-300-1CH-02,50,0.3,55,1,For C1 types\n', rows);
  assert.match(z.unmatched.find((u) => u.positionTypes[0] === 'D9').reason, /"For" notes/);
});

test('the matrix rules drivers out per PositionType and the engine picks among the rest', () => {
  const types = ctDali('ElementTypeRef,MaxPower(W),CurrentRange,NodeMaxForwardVoltage(fV),Channels\n'
    + 'ET-CCR-D-300-1CH-01,50,0.3,55,1\nET-CCR-D-300-2CH-01,50,0.3,55,2\n');
  const m = engine.buildEstimate(ASSESS_HEAD + 'P1,Study,DALI,CG1,A2a,2,1,CC,,0.3,35,11.8\n'
    + 'P1,Study,DALI,CG1,B1,1,1,CC,,0.3,35,11.8\n', types);
  const byPt = (o = {}) => Object.fromEntries(engine.estimate(m, { margin: 0.05, ...o })[0].lines.map((l) => [l.positionTypes[0], l]));
  assert.equal(byPt().A2a.typeRef, 'ET-CCR-D-300-1CH-01');
  const out = byPt({ ruledOut: { A2a: ['ET-CCR-D-300-1CH-01'] } });
  assert.equal(out.A2a.typeRef, 'ET-CCR-D-300-2CH-01');       // the other allowed one
  assert.equal(out.B1.typeRef, 'ET-CCR-D-300-1CH-01');        // only that PositionType
  assert.ok(out.A2a.fitTypes.includes('ET-CCR-D-300-1CH-01'));  // still shown as fitting
  // all ruled out: nothing picked, and it says why
  const none = engine.estimate(m, { margin: 0.05, ruledOut: { A2a: ['ET-CCR-D-300-1CH-01', 'ET-CCR-D-300-2CH-01'] } })[0];
  assert.match(none.unmatched.find((u) => u.positionTypes[0] === 'A2a').reason, /ruled out in the matrix/);
  // a forced type still wins
  const k = byPt().A2a.key;
  assert.equal(byPt({ ruledOut: { A2a: ['ET-CCR-D-300-1CH-01'] }, forced: { [`P1|${k}`]: 'ET-CCR-D-300-1CH-01' } }).A2a.typeRef, 'ET-CCR-D-300-1CH-01');
});
