// The driver tool's answers to core/domain.js.
//
// Every driver-specific reading of a capacity that used to sit inline in
// DriverBin lives here: what the bars mean, which cap actually binds, and what
// the chip beside a ref says. Nothing in core knows a watt from a way.
import { makeDomain } from '../core/domain.js';
import { driverLoad } from '../state.js';
import * as api from '../api.js';

export const drivers = makeDomain({
  id: 'drivers',
  name: 'Driver Assignment Tool',
  msgPrefix: 'dat',
  storagePrefix: 'driverassignmenttool',

  // One bar: watts against MaxPower(W). A type with no MaxPower has no bar to
  // draw and no capacity to check - `cap: null` says so rather than drawing an
  // empty one, and the screen turns it into a sentence.
  capacities: (driver, { assignments, links } = {}) => {
    const load = driverLoad(driver, assignments ?? {}, links ?? {});
    return [{
      label: 'driver total',
      used: load,
      cap: driver.maxPowerW ?? null,
      unit: 'W',
      title: driver.driverRestrictions || 'Driver Restrictions',
    }];
  },

  // A watt bar belongs where the maximum it measures belongs. When the type
  // states a NodeMaxPower(W) the limit is the output's own, so the bar is on the
  // output. When it does not, the only limit is the driver total, which already
  // has its bar on the driver - repeating it on every output drew the same shared
  // figure several times and made it look like each output had that much to
  // itself. Forward voltage is always per output, so the fV bar stays there.
  slotCapacities: (driver, node, { watts = 0, fv = 0, ghostWatts = null, ghostFv = null } = {}) => {
    const out = [];
    if (node.maxLoadW != null) {
      out.push({
        label: null, used: watts, cap: node.maxLoadW, unit: 'W', projected: ghostWatts,
        title: `NodeMaxPower(W) for ${node.name}`,
      });
    }
    if (node.maxFvV != null) {
      out.push({ label: null, used: fv, cap: node.maxFvV, unit: 'fV', projected: ghostFv });
    }
    return out;
  },

  // CC 0.35A / CV 24V - the one thing a designer checks first.
  badge: (driver) => ({
    kind: driver.powerType ?? 'unknown',
    text: `${driver.powerType ?? '?'}${
      driver.powerType === 'CC' && driver.currentA ? ` ${driver.currentA}A`
        : driver.powerType === 'CV' && driver.outputVoltageV ? ` ${driver.outputVoltageV}V` : ''}`,
  }),

  // A bigger driver is drawn bigger, because the grid is scanned for headroom.
  widthOf: (driver) => (driver.undetermined
    ? 260
    : Math.max(230, Math.min(140 + driver.maxPowerW * 1.8, 560))),

  groupOf: (link) => link?.controlGroup ?? null,
  groupLabel: 'ControlGroup',

  terms: {
    container: 'driver', containers: 'drivers',
    group: 'zone', groups: 'zones',
    slot: 'output', slots: 'outputs',
  },
  slotSummary: (driver, node, { watts = 0 } = {}) =>
    (driver.undetermined ? 'undetermined' : `${watts.toFixed(1)}W`),
  setupNotice: () => true,
  spaceLayout: true,

  slotsOf: (type) => type?.nodes?.map((n) => n.name) ?? [],

  // A hub the host sends with no cables - only a requirement assessment - is the
  // tender case, and lands on the estimate rather than a tray. A hub with cables
  // keeps its assessment too, so the two views can be compared.
  overlay: { version: '1.15', where: 'DJ 101681', file: 'sysex-overlay-DJ101681.sql' },

  parseInit: (msg, types) => {
    api.setTbcText(msg.tbc);
    const { hubRef, hubLabel } = msg.context ?? {};
    api.setZoneAlias(hubRef && hubLabel && hubRef !== hubLabel ? { [hubRef]: hubLabel } : {});
    api.setDriverExtras({ compositions: msg.compositions, elements: msg.elements });
    if (!msg.links?.trim() && !msg.assessment?.trim()) return api.parseEmpty(msg.focusZone, types);
    try {
      // Drivers with no cables yet ("4 of this driver in this hub") still come in
      // the form, and the estimate builder takes no form, so they go through
      // parseText, which lands on the estimate with the drivers kept (P6248).
      return msg.assessment && !msg.links?.trim() && !api.hasRows(msg.form)
        ? api.parseEstimate(msg.assessment, types)
        : api.parseText(msg.form, msg.links, types, msg.assessment);
    } catch (e) {
      // the host posts data, not a file - "CSV" sent people looking for one (report FTGR6Z)
      throw new Error(e.message.replace(/\b([\w ]+?) CSV\b/g, '$1 data from DataJoin'));
    }
  },

  validate: (model, assignments, added, opts) => api.validate(assignments, added, opts),
  eligibility: (model, zone, assignments, added) => api.eligibility(zone, assignments, added),
  rebuild: (presets) => api.rebuild(presets),
  adopt: (model) => api.setModel(model),
});

export default drivers;
