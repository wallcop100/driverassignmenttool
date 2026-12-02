// The contract between the shared screens and a tool's own subject.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NEUTRAL, makeDomain } from '../../src/core/domain.js';
import drivers from '../../src/drivers/domain.js';

test('a half-written domain renders a plain box instead of throwing', () => {
  const half = makeDomain({ id: 'lcp', name: 'LCP Assignment Tool' });
  assert.equal(half.id, 'lcp');
  assert.deepEqual(half.capacities({}), []);
  assert.deepEqual(half.slotCapacities({}, {}), []);
  assert.equal(half.badge({}), null);
  assert.equal(half.widthOf({}), NEUTRAL.widthOf());
});

const D = (o = {}) => ({
  ref: 'E1', typeRef: 'T', maxPowerW: 180, powerType: 'CV', outputVoltageV: 24,
  nodes: [{ name: 'OP.1' }, { name: 'OP.2' }], ...o,
});

test('the driver total is one bar, and no MaxPower means no bar to draw', () => {
  const [bar] = drivers.capacities(D(), { assignments: {}, links: {} });
  assert.equal(bar.label, 'driver total');
  assert.equal(bar.cap, 180);
  assert.equal(bar.unit, 'W');

  const [none] = drivers.capacities(D({ maxPowerW: null }), { assignments: {}, links: {} });
  assert.equal(none.cap, null, 'a null cap is a sentence, not an empty bar');
});

test('a watt bar sits on the output only when the output has its own maximum', () => {
  // no NodeMaxPower(W): the driver total is the only limit and it already has a
  // bar on the driver, so the output shows forward voltage and no watts bar
  const shared = drivers.slotCapacities(D(), { name: 'OP.1', maxFvV: 48 }, { watts: 90, fv: 12 });
  assert.deepEqual(shared.map((c) => c.unit), ['fV']);

  // its own cap: the bar is on the output
  const own = drivers.slotCapacities(D(), { name: 'OP.1', maxLoadW: 60 }, {});
  assert.equal(own[0].cap, 60);
  assert.match(own[0].title, /NodeMaxPower\(W\) for OP\.1/);
  assert.equal(own.length, 1, 'no forward-voltage limit, no fV bar');
});

test('the badge says the one thing a designer checks first', () => {
  assert.deepEqual(drivers.badge(D()), { kind: 'CV', text: 'CV 24V' });
  assert.deepEqual(drivers.badge(D({ powerType: 'CC', currentA: 1.05, outputVoltageV: null })),
    { kind: 'CC', text: 'CC 1.05A' });
  assert.deepEqual(drivers.badge(D({ powerType: null })), { kind: 'unknown', text: '?' });
});

test('a bigger driver is drawn bigger, and an undetermined one is not', () => {
  assert.ok(drivers.widthOf(D({ maxPowerW: 360 })) > drivers.widthOf(D({ maxPowerW: 60 })));
  assert.equal(drivers.widthOf(D({ undetermined: true })), 260);
  assert.ok(drivers.widthOf(D({ maxPowerW: 9999 })) <= 560, 'and never off the screen');
});

test('a hub and a panel each offer their own layout; the neutral contract offers none', async () => {
  const { default: lcp } = await import('../../src/lcp/domain.js');
  assert.equal(NEUTRAL.spaceLayout, false, 'off unless a tool says otherwise');
  assert.equal(drivers.spaceLayout, true, 'a PSU hub is a space to lay out');
  assert.equal(lcp.spaceLayout, true, 'a panel\'s modules are arranged into its ways');
});

// P6248 (MHC, set 110280): twelve drivers on the hub, no cables yet, and an
// assessment. The estimate builder takes no form, so the drivers were dropped and
// the hub opened on "No drivers in MHC yet".
test('a hub with drivers, no cables and an assessment keeps its drivers', () => {
  const form = [
    '"Pullzone","ParentElementRef","ElementRef","ElementName","ElementTypeRef","ElementTypeName","CurrentNodePowerInfo","Node","ToEntityType","ToEntityRefs","ControlGroup"',
    '"MHC","","E50023","","ET-PictureLightDriver-01","EldoLED - DualDrive 562/A","","OP.1","","",""',
    '"MHC","","E50025","","ET-CCR-D-350-1CH-01","SoloDrive 360/A","","OP.1","","",""',
  ].join('\r\n');
  const assessment = [
    '"Link_SecondaryPowerRef","LocationName","ControlTypeRef","ControlGrouptext","PositionTypeRef","SumQuantity","CC/CV","CV_Voltage","CC_Current","SumVf","SumPower"',
    '"P6248","CORRIDOR (MH)","DALI","L102-L-02","W3","3","CC","","0.35","69","24"',
  ].join('\r\n');
  const links = '"Pullzone","LinkRef"';
  const types = [
    '"ElementTypeRef","ElementTypeName","MaxPower(W)","CurrentRange","OutputVoltage(V)","NodeMaxPower(W)","NodeMaxForwardVoltage(fV)","NodeCurrent","ControlType","BallastCountPerUoM","Channels","Parameters","IsTBC","IsPropertiesTBC"',
    '"ET-CCR-D-350-1CH-01","SoloDrive 360/A","30","0.35","","","55","","DALI","1","1","{<OP.1}","",""',
  ].join('\r\n');
  const msg = { form, links: '', assessment, focusZone: 'MHC', context: { hubRef: 'P6248', hubLabel: 'MHC' } };
  const model = drivers.parseInit(msg, types);
  assert.equal(model.mode, 'estimate');
  assert.deepEqual(model.drivers.map((d) => d.ref).sort(), ['E50023', 'E50025']);
  assert.ok(model.requirements.length > 0);
  // a header-only links block is no cables too
  assert.equal(drivers.parseInit({ ...msg, links }, types).drivers.length, 2);
  // and a hub with no drivers still opens on the plain estimate
  assert.equal(drivers.parseInit({ ...msg, form: '' }, types).drivers.length, 0);
});
