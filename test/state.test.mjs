// Reducer self-check for the round-2 features (multi-select, redo, revert,
// restore). state.js is pure (no React), so it runs directly under node.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as st from '../src/state.js';
import { cgColor, diffRows, initialState, reducer, severityOf, zoneControlGroups } from '../src/state.js';

const model = {
  baseline: {
    'D|OP.1': { toEntityType: 'Link', refs: ['X1'] },
    'D|OP.2': { toEntityType: '', refs: [] },
  },
  inventory: [], drivers: [{ ref: 'D' }], links: [],
};
const init = () => reducer(initialState, { type: 'INIT', model });

test('SELECT_LINKS: plain replaces, additive toggles', () => {
  let s = init();
  s = reducer(s, { type: 'SELECT_LINKS', linkRef: 'X1', additive: false });
  assert.deepEqual(s.selectedLinks, ['X1']);
  s = reducer(s, { type: 'SELECT_LINKS', linkRef: 'X2', additive: true });
  assert.deepEqual(s.selectedLinks, ['X1', 'X2']);
  s = reducer(s, { type: 'SELECT_LINKS', linkRef: 'X1', additive: true });
  assert.deepEqual(s.selectedLinks, ['X2']);
  s = reducer(s, { type: 'SELECT_LINKS', linkRef: 'X2', additive: false });
  assert.deepEqual(s.selectedLinks, []); // plain click on the only selection deselects
});

test('MOVE_MANY moves several and clears the selection', () => {
  let s = init();
  s = reducer(s, { type: 'SELECT_LINKS', linkRef: 'X1', additive: false });
  s = reducer(s, { type: 'MOVE_MANY', linkRefs: ['X1'], toKey: 'D|OP.2' });
  assert.deepEqual(s.assignments['D|OP.2'].refs, ['X1']);
  assert.deepEqual(s.assignments['D|OP.1'].refs, []);
  assert.deepEqual(s.selectedLinks, []);
});

test('UNDO then REDO round-trips', () => {
  let s = init();
  s = reducer(s, { type: 'MOVE_MANY', linkRefs: ['X1'], toKey: 'D|OP.2' });
  const moved = JSON.stringify(s.assignments);
  s = reducer(s, { type: 'UNDO' });
  assert.deepEqual(s.assignments['D|OP.1'].refs, ['X1']); // back to baseline
  s = reducer(s, { type: 'REDO' });
  assert.equal(JSON.stringify(s.assignments), moved); // forward again
});

test('a new action clears the redo stack', () => {
  let s = init();
  s = reducer(s, { type: 'MOVE_MANY', linkRefs: ['X1'], toKey: 'D|OP.2' });
  s = reducer(s, { type: 'UNDO' });
  assert.equal(s.redo.length, 1);
  s = reducer(s, { type: 'MOVE_MANY', linkRefs: ['X1'], toKey: 'D|OP.2' });
  assert.equal(s.redo.length, 0);
});

test('REVERT_KEY resets one node to baseline', () => {
  let s = init();
  s = reducer(s, { type: 'MOVE_MANY', linkRefs: ['X1'], toKey: 'D|OP.2' });
  s = reducer(s, { type: 'REVERT_KEY', key: 'D|OP.1' });
  assert.deepEqual(s.assignments['D|OP.1'].refs, ['X1']);
});

test('RESTORE loads a saved session incl. prefs', () => {
  const saved = { model, assignments: { 'D|OP.2': { toEntityType: 'Link', refs: ['X1'] } },
    addedDrivers: [], prefs: { label: ['ref', 'controlGroup'] }, view: { page: 'landing' } };
  const s = reducer(initialState, { type: 'RESTORE', saved });
  assert.equal(s.model, model);
  assert.deepEqual(s.assignments['D|OP.2'].refs, ['X1']);
  assert.deepEqual(s.prefs.label, ['ref', 'controlGroup']);
});

test('distribute mode: mark nodes then DISTRIBUTE applies + clears', () => {
  let s = init();
  s = reducer(s, { type: 'START_DISTRIBUTE', group: 'G' });
  assert.equal(s.distributeGroup, 'G');
  s = reducer(s, { type: 'TOGGLE_DIST_NODE', key: 'D|OP.2' });
  assert.deepEqual(s.distributeNodes, ['D|OP.2']);
  s = reducer(s, { type: 'TOGGLE_DIST_NODE', key: 'D|OP.2' }); // toggle off
  assert.deepEqual(s.distributeNodes, []);
  s = reducer(s, { type: 'TOGGLE_DIST_NODE', key: 'D|OP.2' });
  s = reducer(s, { type: 'DISTRIBUTE', placements: { 'D|OP.2': ['X1'] } });
  assert.deepEqual(s.assignments['D|OP.2'].refs, ['X1']);
  assert.deepEqual(s.assignments['D|OP.1'].refs, []); // X1 moved off its baseline node
  assert.equal(s.distributeGroup, null);
  assert.deepEqual(s.distributeNodes, []);
});

test('SET_PREFS merges label config', () => {
  let s = init();
  s = reducer(s, { type: 'SET_PREFS', prefs: { label: ['loadW', 'controlGroup'] } });
  assert.deepEqual(s.prefs.label, ['loadW', 'controlGroup']);
});

test('severityOf: FAIL > MISMATCH > WARN > none, regardless of node/link scoping', () => {
  // CC/CV type, voltage, and mA current checks always carry node+link - a naive
  // filter that drops scoped flags (the DriverBin bug) must not affect this.
  assert.equal(severityOf([]), null);
  assert.equal(severityOf([{ level: 'WARN', node: 'OP.1' }]), 'WARN');
  assert.equal(severityOf([{ level: 'WARN' }, { level: 'MISMATCH', node: 'OP.1', link: 'X1' }]), 'MISMATCH');
  assert.equal(severityOf([{ level: 'MISMATCH', node: 'OP.1', link: 'X1' }, { level: 'FAIL' }]), 'FAIL');
});

test('regression guard: driver-level rollup must not drop node/link-scoped flags', () => {
  // This is the exact shape of the bug: TypeMatch/CVVoltage/CurrentMatch flags
  // always set `node` and usually `link`. A driver-level view built by filtering
  // those out (as DriverBin.jsx once did) silently loses every CC/CV + mA issue.
  const flags = [
    { driver: 'D1', node: 'OP.1', link: 'X1', level: 'MISMATCH', check: 'TypeMatch' },
    { driver: 'D1', node: 'OP.1', link: 'X1', level: 'MISMATCH', check: 'CurrentMatch' },
  ];
  const correct = flags.filter((f) => f.driver === 'D1');
  const buggyOldFilter = correct.filter((f) => !f.node && !f.link);
  assert.equal(severityOf(correct), 'MISMATCH');
  assert.equal(severityOf(buggyOldFilter), null); // the bug: mismatches vanish
});

test('zoneControlGroups + cgColor: distinct groups get evenly-spaced, distinguishable hues', () => {
  const model = { links: [
    { zone: 'Z', controlGroup: 'A' }, { zone: 'Z', controlGroup: 'B' }, { zone: 'Z', controlGroup: 'C' },
    { zone: 'OTHER', controlGroup: 'D' },
  ] };
  const groups = zoneControlGroups(model, 'Z');
  assert.deepEqual(groups, ['A', 'B', 'C']);
  const hues = groups.map((g) => cgColor(g, groups).border);
  assert.equal(new Set(hues).size, 3); // all distinct
  assert.deepEqual(cgColor(null, groups), { border: '#94a3b8', bg: '#eef2f7', text: '#64748b' });
});

// ---- embed mode ----

test('INIT carries the host view and context; RESTORE keeps the context', () => {
  const view = { page: 'zone', zone: 'HUB-B1' };
  const context = { systemSetId: 108835, hubRef: 'p50123', hubLabel: 'HUB-B1' };
  const s = reducer(initialState, { type: 'INIT', model, view, context });
  assert.deepEqual(s.view, view);         // embedded opens straight on focusZone
  assert.deepEqual(s.context, context);
  // a resume must not blank out which hub/set the host said we are looking at
  const r = reducer(s, { type: 'RESTORE', saved: { model, assignments: {}, view } });
  assert.deepEqual(r.context, context);
});

test('INIT without a view falls back to the landing page (standalone unchanged)', () => {
  const s = reducer(initialState, { type: 'INIT', model });
  assert.deepEqual(s.view, { page: 'landing' });
  assert.equal(s.context, null);
});

test('diffRows counts changed nodes - the number reported to the host as dat:dirty', () => {
  let s = init();
  assert.equal(diffRows(s).length, 0);                 // baseline is not dirty
  s = reducer(s, { type: 'MOVE_MANY', linkRefs: ['X1'], toKey: 'D|OP.2' });
  assert.equal(diffRows(s).length, 2);                 // moved out of one node, into another
  s = reducer(s, { type: 'UNDO' });
  assert.equal(diffRows(s).length, 0);
});

test('RESTORE pins the view when told to - an embedded resume must not leave the hub', () => {
  const here = { page: 'zone', zone: 'HUB-B1' };
  const elsewhere = { page: 'zone', zone: 'HUB-D' };
  const s = reducer(initialState, { type: 'INIT', model, view: here });
  // the saved session was left on a different screen; embedded we ignore that
  const saved = { model, assignments: {}, view: elsewhere };
  assert.deepEqual(reducer(s, { type: 'RESTORE', saved, view: here }).view, here);
  // standalone (no pin) still follows the saved view
  assert.deepEqual(reducer(s, { type: 'RESTORE', saved }).view, elsewhere);
});

test('the review lists cables, not driver nodes - the shape LinksMap is patched in', () => {
  const model = {
    baseline: {
      'D1|OP.1': { toEntityType: 'Link', refs: ['L1', 'L2'] },
      'D2|OP.1': { toEntityType: 'Link', refs: [] },
    },
    drivers: [], links: [],
  };
  const state = {
    model,
    assignments: {
      'D1|OP.1': { toEntityType: 'Link', refs: ['L1'] },
      'D2|OP.1': { toEntityType: 'Link', refs: ['L2'] },
    },
    addedDrivers: [], presets: {},
  };
  // one cable moved - one row, naming where it was and where it is
  assert.deepEqual(st.linkDiffRows(state), [
    { ref: 'L2', from: 'D1|OP.1', to: 'D2|OP.1', isNew: false },
  ]);
  // the node view of the same change is two rows, which is why it read oddly
  assert.equal(st.diffRows(state).length, 2);
});

test('a cable returned to the tray reads as a move to nothing', () => {
  const model = { baseline: { 'D1|OP.1': { toEntityType: 'Link', refs: ['L1'] } }, drivers: [], links: [] };
  const state = {
    model,
    assignments: { 'D1|OP.1': { toEntityType: 'Link', refs: [] } },
    addedDrivers: [], presets: {},
  };
  assert.deepEqual(st.linkDiffRows(state), [{ ref: 'L1', from: 'D1|OP.1', to: null, isNew: false }]);
});

test('a corrected driver type counts as a change the host should hear about', () => {
  const model = { baseline: { 'D1|OP.1': { toEntityType: 'Link', refs: ['L1'] } }, drivers: [], links: [] };
  const clean = {
    model,
    assignments: { 'D1|OP.1': { toEntityType: 'Link', refs: ['L1'] } },
    addedDrivers: [], presets: {},
  };
  assert.equal(st.changeCount(clean), 0);
  // nothing moved, but a type was rewritten - the patch has work to do
  const edited = { ...clean, presets: { 'ET-X': { typeRef: 'ET-X', maxPowerW: 30 } } };
  assert.equal(st.linkDiffRows(edited).length, 0);
  assert.equal(st.changeCount(edited), 1);
});

test('removing an added driver forgets it; removing a real one marks it deleted', () => {
  const base = {
    ...initialState,
    model: {
      baseline: { 'D1|OP.1': { toEntityType: 'Link', refs: ['L1'] } },
      drivers: [{ ref: 'D1', typeRef: 'T', zone: 'Z', nodes: [{ name: 'OP.1' }] }],
      links: [], inventory: [{ typeRef: 'T', nodes: [{ name: 'OP.1' }] }],
    },
    assignments: {
      'D1|OP.1': { toEntityType: 'Link', refs: ['L1'] },
      'E5000X|OP.1': { toEntityType: 'Link', refs: ['L2'] },
    },
    addedDrivers: [{ ref: 'E5000X', typeRef: 'T', zone: 'Z' }],
  };

  // added here, so it never reached the workbook - nothing to delete
  const gone = reducer(base, { type: 'REMOVE_DRIVER', ref: 'E5000X' });
  assert.deepEqual(gone.addedDrivers, []);
  assert.deepEqual(gone.deletedDrivers, []);
  assert.ok(!('E5000X|OP.1' in gone.assignments), 'its cables go back to the tray');

  // really in the design: the row gets marked, not removed
  const del = reducer(base, { type: 'REMOVE_DRIVER', ref: 'D1' });
  assert.deepEqual(del.deletedDrivers, ['D1']);
  assert.ok(!('D1|OP.1' in del.assignments));
  assert.deepEqual(st.effectiveDrivers(del.model, del.addedDrivers, del.deletedDrivers)
    .map((d) => d.ref), ['E5000X'], 'a deleted driver stops being one of the hub’s');

  // and it can be taken back
  const back = reducer(del, { type: 'RESTORE_DRIVER', ref: 'D1' });
  assert.deepEqual(back.deletedDrivers, []);
  assert.ok('D1|OP.1' in back.assignments);
});

test('correcting a banned node name renames it and keeps every cable on it', () => {
  const model = {
    inventory: [{ typeRef: 'T-DT8', powerType: 'CV', maxPowerW: 185, outputVoltageV: 24,
      ballast: 1, nodes: [{ name: 'OP.1:2', maxFvV: null, maxLoadW: null }] }],
    drivers: [{ ref: 'E1', zone: 'Z', typeRef: 'T-DT8', nodes: [{ name: 'OP.1:2' }] }],
    baseline: { 'E1|OP.1:2': { toEntityType: 'Link', refs: ['X1', 'X2'] } },
    links: [],
  };
  const base = {
    ...initialState,
    model,
    assignments: { 'E1|OP.1:2': { toEntityType: 'Link', refs: ['X1', 'X2'] } },
  };
  const fixed = reducer(base, {
    type: 'FIX_NODE_SYNTAX',
    types: [{ typeRef: 'T-DT8', nodeNames: ['OP.1-2'] }],
  });
  // the key is re-spelled and the cables come with it - a rename, not a move
  assert.ok(!('E1|OP.1:2' in fixed.assignments));
  assert.deepEqual(fixed.assignments['E1|OP.1-2'].refs, ['X1', 'X2']);
  // one node still, and every rating left exactly as the DesignDB has it
  assert.deepEqual(fixed.presets['T-DT8'].nodeNames, ['OP.1-2']);
  assert.equal(fixed.presets['T-DT8'].outputs, 1);
  assert.equal(fixed.presets['T-DT8'].maxPowerW, 185);
  assert.equal(fixed.presets['T-DT8'].addresses, 1);
  // and the patch is told to sweep LinksMap
  assert.equal(fixed.fixNodeSyntax, true);
});

// A type invented from the datasheet is a preset before the model is rebuilt
// from it, so "Create and add" used to look it up in the inventory, find
// nothing, and throw on template.nodes - which unmounted the app to a blank
// screen. It reads the preset instead.
test('ADD_DRIVER works for a type that is still only a preset', () => {
  let s = init();
  const preset = { typeRef: 'ET-NEW-01', name: 'New part', powerType: 'CC', currentA: 0.5, maxPowerW: 50, outputs: 2 };
  s = reducer(s, { type: 'SET_PRESET', preset });
  s = reducer(s, { type: 'ADD_DRIVER', typeRef: 'ET-NEW-01', zone: 'HUB-A' });
  assert.equal(s.addedDrivers.length, 1);
  assert.equal(s.addedDrivers[0].typeRef, 'ET-NEW-01');
  const added = s.addedDrivers[0].ref;
  // its outputs are assignable straight away, as they are for a known type
  assert.equal(Object.keys(s.assignments).filter((k) => k.startsWith(`${added}|`)).length, 2);
});

test('ADD_DRIVER for a type that exists nowhere leaves the state alone', () => {
  const s = init();
  assert.equal(reducer(s, { type: 'ADD_DRIVER', typeRef: 'ET-NOPE', zone: 'HUB-A' }), s);
});

test('SET_LAYOUTS keeps the space layout in the session', () => {
  let s = init();
  const layouts = { 'HUB-A': { bays: [[{ ref: 'E1' }]], opts: [{}], tray: [] } };
  s = reducer(s, { type: 'SET_LAYOUTS', layouts });
  assert.deepEqual(s.layouts, layouts);
  // and a restore brings it back
  const back = reducer(initialState, { type: 'RESTORE', saved: { model, assignments: {}, layouts } });
  assert.deepEqual(back.layouts, layouts);
});

test('ADD_DRIVER adds the quantity asked for, one by default', async () => {
  const engine = await import('../src/engine.js');
  const { reducer, initialState } = await import('../src/state.js');
  const model = engine.buildModel(null,
    'LinkRef,PullZone,LinkSumPower(W),LinkCurrent,LinkForwardVoltage(Vf),SecondaryPowerType,ControlGroupText\nL1,HUB,5,0.35,10,CC,CG\n',
    'ElementTypeRef,Driver Restrictions,Node Restrictions,Channels\nT1,50W | 0.35A,55fV,2\n');
  const s0 = { ...initialState, model };
  assert.equal(reducer(s0, { type: 'ADD_DRIVER', typeRef: 'T1', zone: 'HUB' }).addedDrivers.length, 1);
  const s3 = reducer(s0, { type: 'ADD_DRIVER', typeRef: 'T1', zone: 'HUB', quantity: 3 });
  assert.equal(s3.addedDrivers.length, 3);
  assert.equal(new Set(s3.addedDrivers.map((d) => d.ref)).size, 3);
});

test('RESTORE keeps the saved work but takes the host\'s fresh assessment rows', () => {
  const stale = { ...model, requirements: [{ zone: 'P5015', qty: 1 }] };
  const fresh = { ...model, zones: ['3FB'], requirements: [{ zone: '3FB', qty: 9 }] };
  const r = reducer(initialState, { type: 'RESTORE', saved: { model: stale, assignments: {} }, fresh });
  assert.deepEqual(r.model.requirements, fresh.requirements);
  assert.ok(r.model.zones.includes('3FB'));
  assert.equal(r.model.links, stale.links);       // the work's own model is kept
  // no fresh model (standalone Resume) - the saved one, untouched
  assert.equal(reducer(initialState, { type: 'RESTORE', saved: { model: stale, assignments: {} } }).model, stale);
});

test('INIT and RESTORE start from the options last set, not the defaults', () => {
  const last = { restrictControlGroup: false, margin: 0.2 };
  const i = reducer(initialState, { type: 'INIT', model, prefs: last });
  assert.equal(i.prefs.restrictControlGroup, false);
  assert.equal(i.prefs.margin, 0.2);
  assert.equal(i.prefs.splitByType, st.DEFAULT_PREFS.splitByType);   // unset ones stay default
  const saved = { model, assignments: {}, prefs: { restrictControlGroup: true, margin: 0.1 } };
  const r = reducer(initialState, { type: 'RESTORE', saved, prefs: last });
  assert.equal(r.prefs.margin, 0.2);
  assert.equal(reducer(initialState, { type: 'INIT', model }).prefs.margin, st.DEFAULT_PREFS.margin);
});

test('own-line choices are the set\'s, so another hub opens with them (report RAJ9XJ)', () => {
  assert.deepEqual(reducer(initialState, { type: 'INIT', model, ownLine: ['B02E'] }).ownLine, ['B02E']);
  const saved = { model, assignments: {}, ownLine: ['OLD'] };
  assert.deepEqual(reducer(initialState, { type: 'RESTORE', saved, ownLine: ['B02E'] }).ownLine, ['B02E']);
  assert.deepEqual(reducer(initialState, { type: 'RESTORE', saved }).ownLine, ['OLD'], 'no set slot: the hub\'s own');
});

test('Ctrl+Z undoes a forced driver type and an own-line toggle (report TRF856)', () => {
  let s = init();
  s = reducer(s, { type: 'FORCE_TYPE', key: 'HUB-A|k1', typeRef: 'ET-X' });
  s = reducer(s, { type: 'OWN_LINE', positionType: 'W03a' });
  s = reducer(s, { type: 'UNDO' });
  assert.deepEqual(s.ownLine, []);
  assert.equal(s.forcedTypes['HUB-A|k1'], 'ET-X');
  s = reducer(s, { type: 'UNDO' });
  assert.deepEqual(s.forcedTypes, {});
  s = reducer(s, { type: 'REDO' });
  assert.equal(s.forcedTypes['HUB-A|k1'], 'ET-X');
});

test('APPROVE_HUB ticks hubs for the patch, outside undo, and survives a restore', () => {
  let s = init();
  s = reducer(s, { type: 'APPROVE_HUB', sigs: { 'HUB-A': 'a1' } });
  s = reducer(s, { type: 'APPROVE_HUB', sigs: { 'HUB-B': 'b1' } });
  assert.deepEqual(s.approvedHubs, { 'HUB-A': 'a1', 'HUB-B': 'b1' });
  s = reducer(s, { type: 'APPROVE_HUB', sigs: { 'HUB-A': 'a1' } });
  assert.deepEqual(s.approvedHubs, { 'HUB-B': 'b1' });
  // on: true re-approves at the estimate given, replacing the one ticked before
  s = reducer(s, { type: 'APPROVE_HUB', sigs: { 'HUB-B': 'b2', 'HUB-C': 'c1' }, on: true });
  assert.deepEqual(s.approvedHubs, { 'HUB-B': 'b2', 'HUB-C': 'c1' });
  assert.equal(s.undo.length, 0);
  s = reducer(s, { type: 'APPROVE_HUB', sigs: { 'HUB-B': null, 'HUB-C': null }, on: false });
  assert.deepEqual(s.approvedHubs, {});
  const back = reducer(init(), { type: 'RESTORE', saved: { model, assignments: {}, approvedHubs: { 'HUB-C': 'c1' } } });
  assert.deepEqual(back.approvedHubs, { 'HUB-C': 'c1' });
});

// ---- state machine: transitions that left the state in a shape nothing draws ----

test('Escape clears the selection and never selects "no cable"', () => {
  let s = reducer(init(), { type: 'SELECT_LINKS', linkRef: null, additive: false });
  assert.deepEqual(s.selectedLinks, []);
  s = reducer(s, { type: 'SELECT_LINKS', linkRef: 'X1', additive: false });
  s = reducer(s, { type: 'SELECT_LINKS', linkRef: null, additive: false });
  assert.deepEqual(s.selectedLinks, []);
  // and a null never lands on a node
  s = reducer(s, { type: 'MOVE_MANY', linkRefs: [null], toKey: 'D|OP.2' });
  assert.deepEqual(s.assignments['D|OP.2'].refs, []);
  assert.equal(s.undo.length, 0);
});

test('dropping a cable back where it is is not an undo step', () => {
  let s = reducer(init(), { type: 'MOVE', linkRef: 'X1', toKey: 'D|OP.1' });
  assert.equal(s.undo.length, 0);
  s = reducer(s, { type: 'MOVE', linkRef: 'X9', toKey: null });
  assert.equal(s.undo.length, 0);
  s = reducer(s, { type: 'MOVE_MANY', linkRefs: ['X1', 'X1'], toKey: 'D|OP.2' });
  assert.deepEqual(s.assignments['D|OP.2'].refs, ['X1']);
});

test('REVERT_KEY brings a moved cable back rather than copying it', () => {
  let s = reducer(init(), { type: 'MOVE', linkRef: 'X1', toKey: 'D|OP.2' });
  s = reducer(s, { type: 'REVERT_KEY', key: 'D|OP.1' });
  assert.deepEqual(s.assignments['D|OP.1'].refs, ['X1']);
  assert.deepEqual(s.assignments['D|OP.2'].refs, []);
});

const dt8 = () => {
  const m = {
    inventory: [{ typeRef: 'T-DT8', powerType: 'CV', maxPowerW: 185, outputVoltageV: 24,
      ballast: 1, nodes: [{ name: 'OP.1:2', maxFvV: null, maxLoadW: null }] }],
    drivers: [{ ref: 'E1', zone: 'Z', typeRef: 'T-DT8', nodes: [{ name: 'OP.1:2' }] }],
    baseline: { 'E1|OP.1:2': { toEntityType: 'Link', refs: ['X1', 'X2'] } },
    links: [],
  };
  return reducer(initialState, { type: 'INIT', model: m });
};
const FIX = { type: 'FIX_NODE_SYNTAX', types: [{ typeRef: 'T-DT8', nodeNames: ['OP.1-2'] }] };

test('undo across a node-name correction keeps the cables on the corrected node', () => {
  let s = reducer(dt8(), { type: 'MOVE', linkRef: 'X1', toKey: null });
  s = reducer(s, FIX);
  // a type correction, like any preset: not a step of its own
  assert.equal(s.undo.length, 1);
  s = reducer(s, { type: 'UNDO' });
  assert.deepEqual(Object.keys(s.assignments), ['E1|OP.1-2']);
  assert.deepEqual(s.assignments['E1|OP.1-2'].refs, ['X1', 'X2']);
  assert.equal(s.fixNodeSyntax, true);
  s = reducer(s, { type: 'REDO' });
  assert.deepEqual(s.assignments['E1|OP.1-2'].refs, ['X2']);
});

test('discarding a node-name correction puts the keys back and stops the sweep', () => {
  let s = reducer(dt8(), FIX);
  s = reducer(s, { type: 'DELETE_PRESET', typeRef: 'T-DT8' });
  assert.deepEqual(s.assignments['E1|OP.1:2'].refs, ['X1', 'X2']);
  assert.ok(!('E1|OP.1-2' in s.assignments));
  assert.equal(s.fixNodeSyntax, false);
});

test('a preset that changes a type\'s outputs takes an added driver\'s cables with it', () => {
  const two = { typeRef: 'T-NEW', powerType: 'CV', maxPowerW: 100, outputVoltageV: 24, outputs: 2, invented: true };
  let s = reducer(init(), { type: 'SET_PRESET', preset: two });
  s = reducer(s, { type: 'ADD_DRIVER', typeRef: 'T-NEW', zone: 'Z' });
  const ref = s.addedDrivers[0].ref;
  s = reducer(s, { type: 'MOVE', linkRef: 'A', toKey: `${ref}|OP.1` });
  s = reducer(s, { type: 'MOVE', linkRef: 'B', toKey: `${ref}|OP.2` });
  // renamed by position, and the output that is gone hands its cable back to the tray
  s = reducer(s, { type: 'SET_PRESET', preset: { ...two, outputs: 1, nodeNames: ['OP.1-2'] } });
  assert.deepEqual(Object.keys(s.assignments).filter((k) => k.startsWith(ref)), [`${ref}|OP.1-2`]);
  assert.deepEqual(s.assignments[`${ref}|OP.1-2`].refs, ['A']);
  // the undo steps were taken along, so going back cannot revive OP.2
  s = reducer(s, { type: 'UNDO' });
  assert.ok(!(`${ref}|OP.2` in s.assignments));
});

test('a type that exists only as a preset cannot be discarded under a driver added as one', () => {
  const p = { typeRef: 'T-NEW', powerType: 'CV', maxPowerW: 100, outputVoltageV: 24, outputs: 1, invented: true };
  let s = reducer(init(), { type: 'SET_PRESET', preset: p });
  s = reducer(s, { type: 'ADD_DRIVER', typeRef: 'T-NEW', zone: 'Z' });
  assert.equal(st.presetPinned(s, 'T-NEW'), true);
  assert.equal(reducer(s, { type: 'DELETE_PRESET', typeRef: 'T-NEW' }), s);
  s = reducer(s, { type: 'REMOVE_DRIVER', ref: s.addedDrivers[0].ref });
  s = reducer(s, { type: 'DELETE_PRESET', typeRef: 'T-NEW' });
  assert.deepEqual(s.presets, {});
  // undo brings the driver back with no type to describe it: drawn with no outputs, not a crash
  s = reducer(s, { type: 'UNDO' });
  assert.deepEqual(st.effectiveDrivers(s.model, s.addedDrivers, [])[1].nodes, []);
});

test('removing a driver the hub does not have changes nothing', () => {
  const s = init();
  assert.equal(reducer(s, { type: 'REMOVE_DRIVER', ref: 'NOPE' }), s);
  assert.equal(reducer(s, { type: 'RESTORE_DRIVER', ref: 'D' }), s);
});

test('a resumed session still sweeps the banned node out of LinksMap', async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const { saveSession, loadSession } = await import('../src/persist.js');
  saveSession(reducer(dt8(), FIX));
  const back = reducer(initialState, { type: 'RESTORE', saved: loadSession() });
  assert.equal(back.fixNodeSyntax, true);
  delete globalThis.localStorage;
});

test('zoneStats: unrated drivers stay out of usage and are counted', () => {
  const m = {
    zones: ['Z'], inventory: [],
    drivers: [
      { ref: 'A', zone: 'Z', maxPowerW: 100, nodes: [{ name: 'A-1' }] },
      { ref: 'B', zone: 'Z', maxPowerW: null, undetermined: true, nodes: [{ name: 'B-1' }] },
    ],
    links: [{ ref: 'L1', zone: 'Z', loadW: 50 }, { ref: 'L2', zone: 'Z', loadW: 30 }],
  };
  const a = { [st.keyOf('A', 'A-1')]: { refs: ['L1'] }, [st.keyOf('B', 'B-1')]: { refs: ['L2'] } };
  const s = st.zoneStats('Z', m, a, [], [], []);
  assert.equal(s.pct, 50);
  assert.equal(s.capacity, 100);
  assert.equal(s.unratedDrivers, 1);
  assert.equal(s.unratedLoad, 30);
});

test('the review list copies as markdown tables, empty sections left out', async () => {
  const { changesMarkdown } = await import('../src/state.js');
  const md = changesMarkdown({ hub: 'HUB-A', types: [], added: [], deleted: [], fixNodeSyntax: false,
    moved: [{ ref: 'X1', from: null, to: 'E1|OP.1' }], at: (k) => (k ? k.replace('|', ' · ') : 'tray') });
  assert.match(md, /## Driver assignment changes - HUB-A/);
  assert.match(md, /\| X1 \| tray \| E1 · OP\.1 \|/);
  assert.doesNotMatch(md, /Drivers added/);
});

test('RULE_OUT toggles drivers per PositionType, undoably, and none clears them', () => {
  let s = reducer(initialState, { type: 'INIT', model, ruledOut: { A: ['T1'] } });
  assert.deepEqual(s.ruledOut, { A: ['T1'] });
  s = reducer(s, { type: 'RULE_OUT', pairs: [['A', 'T2'], ['B', 'T2']], on: true });
  assert.deepEqual(s.ruledOut, { A: ['T1', 'T2'], B: ['T2'] });
  s = reducer(s, { type: 'RULE_OUT', pairs: [['B', 'T2']], on: false });
  assert.deepEqual(s.ruledOut, { A: ['T1', 'T2'] });
  assert.deepEqual(reducer(s, { type: 'UNDO' }).ruledOut, { A: ['T1', 'T2'], B: ['T2'] });
  assert.deepEqual(reducer(s, { type: 'RULE_OUT' }).ruledOut, {});
  // a pair's own flag wins: "only T1 for A" in one step
  assert.deepEqual(reducer(s, { type: 'RULE_OUT', pairs: [['A', 'T1', false], ['A', 'T3', true]], on: true }).ruledOut,
    { A: ['T2', 'T3'] });
});
