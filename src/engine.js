// Client-side port of the former Python sidecar (parsing + DriverHealthCheck
// validation + export). Pure functions - the renderer owns all state. Runs in
// the browser and under node (see test/engine.test.mjs).
import Papa from 'papaparse';
import { readCsv, sameRefs, outRef, PLACEHOLDER_REF } from './core/csv.js';
import { BANNED_NODE, fixNodeName, bannedNodes } from './core/nodes.js';
import {
  script, header, json, linkSection, deleteSection, layoutSection, addSection,
  sweepSection, quantitySection, LINK_COLS, ELEM_COLS, LAYOUT_COLS, CLEAR,
} from './core/patch.js';

export { sameRefs, outRef, PLACEHOLDER_REF } from './core/csv.js';
export { BANNED_NODE, fixNodeName, bannedNodes } from './core/nodes.js';
import { CURRENT_TOLERANCE, num, g, s, parseDriverRestrictions, parseNodeRestrictions, parseTypes, fingerprintCompatible } from './assessment/ratings.js';
export { parseDriverRestrictions, parseNodeRestrictions, parseTypes, fingerprintCompatible } from './assessment/ratings.js';
import { parseAssessment } from './assessment/requirements.js';
import { estimateModel } from './assessment/index.js';
export { parseAssessment } from './assessment/requirements.js';
export { noteTargets, modelPositionTypes } from './assessment/useFor.js';
import { ESTIMATE_WARNING, fpKey, isLocal, sum, isEmergency, pickType, estimate, hubLock } from './assessment/sizing.js';
export { ESTIMATE_WARNING, PICK_BY, channelClass, channelsOf, setsOf, widthOf, isOwnLine, packLine, isFeed, planFromRequirements, PIVOT_COLUMNS, filterValue, filterRequirements, designPerFitting, linkParts, withTrialLoads, estimate, LIMITS, compareDesign, hubLock, LOCKS, changeWords, removals } from './assessment/sizing.js';

// Only the signature columns are required - everything else is read defensively,
// so adding columns to future CSVs (or dropping optional ones) won't break old
// or new files (backwards/forwards compatible).
const FORM_ESSENTIAL = ['ElementRef', 'Node'];
const LINK_ESSENTIAL = ['LinkRef'];

const pct = (x) => `${Math.round(x * 100)}%`;

// Autodetect which CSV a dropped file is, by its header signature. Order
// matters: form rows also carry ElementTypeRef, so the type library is only
// what has the type column WITHOUT the per-element one.
export function detectKind(text) {
  const { meta } = Papa.parse(text, { header: true, preview: 1 });
  const f = meta.fields || [];
  if (f.includes('LinkRef')) return 'links';
  if (f.includes('ElementRef') && f.includes('Node')) return 'form';
  // Before 'types': the assessment also names ElementTypes-ish columns, but only
  // it groups fittings by their secondary power destination.
  if (f.includes('Link_SecondaryPowerRef') && f.includes('SumPower')) return 'assessment';
  if (f.includes('ElementTypeRef')) return 'types';
  return null;
}

// Same refs, any order. Cables come back to a node in whatever order they were
// dropped, so an order-sensitive compare reports "changed" for a row that is
// electrically identical to the import - and then exports and patches it.

// Fill each driver's blank ratings from its type. A value stated on the hub row
// is an explicit override and is left alone - which is also why loading a
// library can never change how existing (standalone) data behaves.
function applyTypes(drivers, library) {
  const byType = Object.fromEntries(library.map((t) => [t.typeRef, t]));
  for (const d of drivers) {
    const t = byType[d.typeRef];
    if (!t) continue;
    if (d.maxPowerW == null) {
      d.powerType = t.powerType;
      d.maxPowerW = t.maxPowerW;
      d.currentA = t.currentA;
      d.outputVoltageV = t.outputVoltageV;
      d.undetermined = t.undetermined;
      d.driverRestrictions = d.driverRestrictions || t.driverRestrictions;
    }
    for (const node of d.nodes) {
      const tn = t.nodes.find((x) => x.name === node.name) ?? t.nodes[0];
      if (!tn) continue;
      if (node.maxLoadW == null) node.maxLoadW = tn.maxLoadW;
      if (node.maxFvV == null) node.maxFvV = tn.maxFvV;
    }
  }
}

function parseForm(text) {
  const { rows, fields } = readCsv(text, FORM_ESSENTIAL, 'Driver Assignment CSV');
  const drivers = new Map();
  const baseline = {};
  rows.forEach((row, i) => {
    const ref = s(row.ElementRef);
    const node = s(row.Node);
    if (!ref) throw new Error(`Driver Assignment CSV: row ${i + 2} has no ElementRef`);
    const key = `${ref}|${node}`;
    if (key in baseline) throw new Error(`Driver Assignment CSV: duplicate ElementRef+Node row: ${key}`);

    if (!drivers.has(ref)) {
      const d = parseDriverRestrictions(row['Driver Restrictions']);
      drivers.set(ref, {
        ref, typeRef: row.ElementTypeRef, parentRef: row.ParentElementRef, zone: row.Pullzone,
        // Human names, when the exporter sends them. A ref identifies a driver;
        // a name is how anyone actually talks about one.
        name: s(row.ElementName ?? row.Name),
        typeName: s(row.ElementTypeName ?? row.TypeName),
        controlType: s(row.ControlType) || null,
        powerType: d.powerType, maxPowerW: d.maxPowerW, currentA: d.currentA, outputVoltageV: d.outputVoltageV,
        undetermined: d.maxPowerW == null,
        driverRestrictions: row['Driver Restrictions'], nodeRestrictions: row['Node Restrictions'],
        nodes: [],
      });
    }
    const n = parseNodeRestrictions(row['Node Restrictions']);
    drivers.get(ref).nodes.push({ name: node, maxFvV: n.maxFvV, maxLoadW: n.maxLoadW });

    const refs = s(row.ToEntityRefs).split(',').map((r) => r.trim()).filter(Boolean);
    baseline[key] = { toEntityType: s(row.ToEntityType), refs, controlGroup: s(row.ControlGroup) };
  });
  return { drivers: [...drivers.values()], baseline, originalRows: rows, fieldnames: fields };
}

// A hub with no cables yet is the circumstance the estimate mode exists for, so
// a header-only links file parses to nothing rather than throwing.
//
// One cable can come out of the link list as several rows: LinkList (DJ 101585)
// gives a row per LinkRef x room x PositionType, and each row carries only its
// own destinations' load (#LinkDataRaw is one row per LinksMap row). So the rows
// are parts of one cable and add up: 110084 X500427 is B2b 3W + B2c 9W = 12W, and
// 109833 X500641 is 4.5W in each of two rooms = 9W. Taking one row's figures
// halved X500641's load.
//
// Columns that must agree across the rows, blank meaning "not stated". When they
// don't, the cable still loads, carrying `clash`, and validate() fails it: one
// bad cable should not take the whole hub down (report EECDB2).
const LINK_AGREE = ['PullZone', 'LinkTypeRef', 'ControlGroupText', 'SecondaryPowerType',
  'LinkCurrent', 'LinkVoltage(V)', 'ControlType'];

export const linkClashMessage = (l) =>
  `${l.ref}: its rows in the Links CSV disagree on ${l.clash.join(', ')} - fix the cable in the DesignDB`;

function parseLinks(text) {
  const { rows } = readCsv(text, LINK_ESSENTIAL, 'Links Assignment CSV', true);
  const byRef = new Map();
  rows.forEach((row, i) => {
    const ref = s(row.LinkRef);
    if (!ref) throw new Error(`Links Assignment CSV: row ${i + 2} has no LinkRef`);
    if (byRef.has(ref)) byRef.get(ref).push(row); else byRef.set(ref, [row]);
  });
  return [...byRef].map(([ref, rs]) => {
    const distinct = (col) => [...new Set(rs.map((r) => s(r[col])).filter(Boolean))];
    const stated = (col) => distinct(col)[0] ?? '';
    const sum = (col) => {
      const v = rs.map((r) => num(r[col])).filter((n) => n != null);
      return v.length ? +v.reduce((a, b) => a + b, 0).toFixed(6) : null;
    };
    const pt = stated('SecondaryPowerType');
    const clash = LINK_AGREE.filter((c) => (c === 'LinkCurrent' || c === 'LinkVoltage(V)'
      ? new Set(distinct(c).map(Number)).size : distinct(c).length) > 1);
    const link = {
      ref, zone: stated('PullZone'), typeRef: stated('LinkTypeRef'),
      loadW: sum('LinkSumPower(W)'), currentA: num(stated('LinkCurrent')),
      voltageV: num(stated('LinkVoltage(V)')), fvV: sum('LinkForwardVoltage(Vf)'), // in series
      powerType: pt === 'CC' || pt === 'CV' ? pt : null,
      controlGroup: stated('ControlGroupText'), location: distinct('ToLocationName').join('; '),
      positionType: distinct('PositionType').join(', '), threadCount: distinct('ThreadCount').join(', '),
      controlType: stated('ControlType'),
      parts: rs.map((r) => ({ pt: s(r.PositionType), w: num(r['LinkSumPower(W)']) ?? 0, fv: num(r['LinkForwardVoltage(Vf)']) })), // load check
    };
    // column names only: a value can be a location name, and flags are sent in bug reports
    if (clash.length) link.clash = clash;
    return link;
  });
}

// Which of the three modes the data puts us in, and why. The tool should not
// depend on which file someone happened to drop: the circumstance is what the
// data says - cables and drivers, cables alone, or neither.
//
//   assign      cables to place, drivers to place them on
//   greenfield  cables, but no drivers yet - size them, then place
//   estimate    no cables at all - count drivers from the Positions (DJ 100053)
//
// `reason` is written to be shown to a person, because being in the wrong mode
// is confusing and the fix is usually another CSV.
export function detectMode({ drivers = 0, links = 0, requirements = 0 } = {}) {
  if (links > 0) {
    return drivers > 0
      ? { mode: 'assign', reason: `${links} cables and ${drivers} drivers` }
      : { mode: 'greenfield', reason: `${links} cables, no drivers yet` };
  }
  if (requirements > 0) {
    return { mode: 'estimate', reason: `no cables yet - ${requirements} requirement rows from the Positions` };
  }
  return {
    mode: null,
    reason: drivers > 0
      ? 'drivers but no cables - run the Links Assignment, or DJ 100053 for a tender estimate'
      : 'nothing to work from - drop the Links Assignment CSV, or DJ 100053 for a tender estimate',
  };
}

// The catalogue as the DESIGN states it: every type the hub rows use, plus the
// whole library. Where both describe a type the library supplies the ratings but
// the node list is whichever is longer - the same rule buildInventory uses, so an
// observed 2CH instance is not reduced to 1CH by a thinner library row.
function designInventory(drivers, library) {
  const inventory = buildInventory(drivers);
  for (const t of library) {
    const seen = inventory.get(t.typeRef);
    const merged = seen && seen.nodes.length > t.nodes.length ? { ...t, nodes: seen.nodes } : t;
    inventory.set(t.typeRef, { ...merged, name: t.name || seen?.name || '' });
  }
  return inventory;
}

function buildInventory(drivers) {
  const inv = new Map();
  for (const d of drivers) {
    const cur = inv.get(d.typeRef);
    if (!cur || d.nodes.length > cur.nodes.length) {
      inv.set(d.typeRef, {
        typeRef: d.typeRef, name: d.typeName, powerType: d.powerType, maxPowerW: d.maxPowerW,
        currentA: d.currentA, outputVoltageV: d.outputVoltageV, undetermined: d.undetermined,
        driverRestrictions: d.driverRestrictions, nodeRestrictions: d.nodeRestrictions,
        controlType: d.controlType ?? null, nodes: d.nodes,
      });
    }
  }
  return inv;
}

// Greenfield (links-only) export shape: exactly the columns exportCsv writes for
// a driver added in the UI, which is all a hub with no drivers can produce.
const DEFAULT_FIELDNAMES = [
  'Pullzone', 'ParentElementRef', 'ElementRef', 'ElementName', 'ElementTypeRef', 'ElementTypeName',
  'Driver Restrictions', 'Node Restrictions', 'CurrentNodePowerInfo', 'Node', 'ToEntityType',
  'ToEntityRefs', 'ControlGroup',
];
const EMPTY_FORM = { drivers: [], baseline: {}, originalRows: [], fieldnames: DEFAULT_FIELDNAMES };

// formText is optional: a hub can start with cables and no drivers at all - that
// is the case this tool exists to fix. Without it the type library is the only
// possible source of inventory, so it becomes required instead.
// `assessmentText` is the third mode: Positions rolled up by DJ 100053, with no
// links and no drivers anywhere. The model then carries requirements instead of
// links, and nothing downstream that assigns cables applies to it.
export function buildModel(formText, linksText, typesText, presets, assessmentText, zoneAlias) {
  const presetTypes = (presets || []).map(presetToType);
  if (!formText?.trim() && !typesText?.trim() && !presetTypes.length) {
    throw new Error('No Driver Assignment CSV and no driver type library - nothing to build drivers from.');
  }
  const { drivers, baseline, originalRows, fieldnames } = formText?.trim() ? parseForm(formText) : EMPTY_FORM;
  const links = parseLinks(linksText);
  // A job can be part designed and part still at tender, so requirements sit
  // beside the cables rather than instead of them - mode is per hub.
  const requirements = assessmentText?.trim() ? parseAssessment(assessmentText, zoneAlias) : [];
  const library = typesText ? parseTypes(typesText) : [];
  if (library.length) applyTypes(drivers, library);
  // Snapshot the design's own ratings BEFORE a preset rewrites the drivers.
  // buildInventory reads them back off the driver rows, so taking it afterwards
  // would record our own numbers as the design's - which is precisely the
  // confusion this exists to prevent.
  const designDB = designInventory(drivers, library);
  if (presetTypes.length) applyPresets(drivers, presetTypes);
  const zones = [...new Set([...drivers.map((d) => d.zone), ...links.map((l) => l.zone),
    ...requirements.map((r) => r.zone)])].sort();

  // The catalogue is the whole library plus any type only seen in the hub rows,
  // so a hub can be given a driver type it does not currently contain - the
  // per-hub payload alone could only ever offer what was already there.
  //
  // Where both describe a type, the library supplies the ratings but the node
  // list is whichever is longer - same rule buildInventory already uses, so an
  // observed 2CH instance is not reduced to 1CH by a thinner library row.
  const inventory = designInventory(drivers, library);
  // A preset overrides outright for SIZING, node list included: the channel count
  // was typed in, so a longer observed one is stale data. But what the DesignDB
  // said is kept beside it, because a preset on an existing type is a proposed
  // change and not a fact - the page has to be able to show the design's own
  // numbers rather than quietly showing ours in their place.
  for (const t of presetTypes) {
    const prior = designDB.get(t.typeRef) ?? null;
    inventory.set(t.typeRef, { ...t, designDB: prior, name: t.name || prior?.name || '' });
  }
  const seen = detectMode({ drivers: drivers.length, links: links.length, requirements: requirements.length });
  if (!seen.mode) throw new Error(`This hub has ${seen.reason}.`);
  return {
    zones, drivers, links, baseline, originalRows, fieldnames,
    requirements,
    mode: seen.mode,
    modeReason: seen.reason,
    inventory: [...inventory.values()].sort((a, b) => a.typeRef.localeCompare(b.typeRef)),
  };
}

// The estimate model. No links, no drivers, no baseline to diff against - the
// only shared ground with the other two modes is the inventory, which is where
// the sizing gets its parts.
export function buildEstimate(assessmentText, typesText, presets, zoneAlias) {
  const m = estimateModel(assessmentText, typesText, (presets || []).map(presetToType), zoneAlias);
  return {
    zones: m.zones,
    drivers: [], links: [], baseline: {}, originalRows: [], fieldnames: DEFAULT_FIELDNAMES,
    requirements: m.requirements,
    mode: 'estimate',
    modeReason: detectMode({ requirements: m.requirements.length }).reason,
    inventory: m.inventory,
  };
}

// A hub with nothing pointing at it yet - no drivers, no cables, no fittings. It
// still gets a button, because laying out an empty hub is the first thing done
// with one, so the model is the hub and the type library and nothing else.
export function buildEmpty(zone, typesText, presets) {
  const presetTypes = (presets || []).map(presetToType);
  const inventory = new Map((typesText?.trim() ? parseTypes(typesText) : []).map((t) => [t.typeRef, t]));
  for (const t of presetTypes) {
    const prior = inventory.get(t.typeRef) ?? null;
    inventory.set(t.typeRef, { ...t, designDB: prior, name: t.name || prior?.name || '' });
  }
  // several zones: the hubs of a DesignDB opened alone, whose drivers come from its Elements
  const many = Array.isArray(zone);
  return {
    zones: many ? zone : [zone],
    drivers: [], links: [], baseline: {}, originalRows: [], fieldnames: DEFAULT_FIELDNAMES,
    requirements: [],
    mode: 'empty',
    modeReason: many ? 'the DesignDB alone - its hubs and drivers, no cables'
      : 'nothing points at this hub yet - no drivers, cables or fittings',
    inventory: [...inventory.values()].sort((a, b) => a.typeRef.localeCompare(b.typeRef)),
  };
}

// ':' is spoken for elsewhere in Parameters syntax, so it is banned inside a
// node name (page 140180). A node written OP.1:2 means the same thing as OP.1-2
// - one node carrying two physical outputs - so correcting it is a rename and
// nothing moves: the node keeps its identity, and every cable on it stays on it.

// A project that has not been onboarded to Lighting DesignDB V4.6: driver
// ElementTypes exist, and not one of them states any of the ten attributes the
// checks run on (page 140180). Nothing in this tool works against that - every
// driver reads as undetermined, nothing can be sized, every check is skipped - 
// and the fix is the same nine or ten rows for the whole job, so it is worth
// saying so once and walking through them rather than flagging each type.
//
// ANY type stating ANY of them means someone has started, and then this is not
// an onboarding, it is an ordinary gap for the types page to flag.
// Only the electrical ratings count. BallastCountPerUoM and ControlType are
// commonly already filled in on a project that has never seen V4.6 - on set
// 109311 every driver carries BallastCountPerUoM 1 and nothing else at all - 
// and neither of them on its own makes a driver sizeable or checkable. Counting
// them said "somebody has started" about a project where nobody had.
export function statedAttributes(t) {
  const d = t.designDB ?? t;
  const node = d.nodes?.[0] ?? {};
  return [d.maxPowerW, d.currentA, d.outputVoltageV, node.maxLoadW, node.maxFvV, d.nodeCurrentA]
    .filter((v) => v != null && v !== '').length;
}

// An LED driver names its outputs OP.n - "one `<`-prefixed node per LED output"
// (page 140180). The library the host sends is wider than that: the same rule
// that lets a driver through lets a Crestron DIN module through too, and its
// nodes are DALI B 1, L1/N1, NET. Those are control gear, they have none of
// these attributes and never will, and they were the irrelevant rows.
export function isDriverType(t) {
  return (t?.nodes ?? []).some((n) => /^OP[.\d]/i.test(String(n.name ?? '')));
}

// The project's driver types - every one the host sent, not just the open hub's.
// A driver type belongs to the job, and filling it in once should settle it
// everywhere it is used.
export const driverTypes = (model) => (model?.inventory ?? []).filter(isDriverType);

export function needsSetup(model) {
  const types = driverTypes(model);
  if (types.length < 1) return false;
  return types.every((t) => statedAttributes(t) === 0);
}

// Types still empty in the DesignDB but filled in this session, waiting on the
// patch. The setup offer is judged on the DesignDB, so it says these apart (MBVCAZ).
export const filledHere = (model, presets) => driverTypes(model)
  .filter((t) => statedAttributes(t) === 0 && presets?.[t.typeRef]
    && statedAttributes(presets[t.typeRef]) > 0).length;

// ---- validation (port of DriverHealthCheck.sql, 7 checks) ----
function makeCtx(model) {
  return {
    model,
    linksByRef: Object.fromEntries(model.links.map((l) => [l.ref, l])),
    inventoryByType: Object.fromEntries(model.inventory.map((t) => [t.typeRef, t])),
  };
}

function materializeAdded(ctx, added) {
  return (added || []).flatMap((a) => {
    const t = ctx.inventoryByType[a.typeRef];
    return t ? [{ ...t, ref: a.ref, zone: a.zone, parentRef: '', added: true }] : [];
  });
}
const effectiveDrivers = (ctx, added) => [...ctx.model.drivers, ...materializeAdded(ctx, added)];

function validateDriver(ctx, assignments, driver, opts = {}) {
  const flags = [];
  const flag = (level, check, message, node = null, link = null) =>
    flags.push({ driver: driver.ref, node, link, level, check, message });

  const perNode = {};
  for (const node of driver.nodes) {
    const entry = assignments[`${driver.ref}|${node.name}`] || {};
    const refs = entry.refs || [];
    perNode[node.name] = refs.filter((r) => ctx.linksByRef[r]).map((r) => ctx.linksByRef[r]);
    const unknown = refs.filter((r) => !ctx.linksByRef[r]);
    if (unknown.length) flag('WARN', 'EntityLoad', `no load data for ${unknown.join(', ')} (not in Links CSV)`, node.name);
  }
  // A Local driver in a hub is flagged whether or not it has cables yet
  const ct = driver.controlType ?? ctx.inventoryByType[driver.typeRef]?.controlType;
  if (!opts.allowLocal && isLocal(ct)) {
    flag('WARN', 'ControlType', `${driver.typeRef} is a Local control type driver`);
  }
  const allLinks = Object.values(perNode).flat();
  if (!allLinks.length) return flags;

  // 0. A cable whose rows disagree (parseLinks) - its figures cannot be trusted
  for (const [nn, links] of Object.entries(perNode)) {
    for (const l of links) if (l.clash) flag('FAIL', 'LinkRows', linkClashMessage(l), nn, l.ref);
  }

  // 1. Driver Type Match
  if (driver.powerType == null) {
    flag('WARN', 'TypeMatch', 'driver CC/CV type undeclared - type match not verified');
  } else {
    for (const [nn, links] of Object.entries(perNode)) {
      for (const l of links) {
        if (l.powerType && l.powerType !== driver.powerType) {
          flag('MISMATCH', 'TypeMatch', `${l.ref} is ${l.powerType} on a ${driver.powerType} driver`, nn, l.ref);
        }
      }
    }
  }

  // 2. CV Voltage
  if (driver.powerType === 'CV') {
    if (driver.outputVoltageV == null) {
      flag('WARN', 'CVVoltage', 'output voltage undeclared - voltage not verified');
    } else {
      for (const [nn, links] of Object.entries(perNode)) {
        for (const l of links) {
          if (!l.voltageV) flag('WARN', 'CVVoltage', `${l.ref} has no voltage data - voltage not verified`, nn, l.ref);
          else if (Math.abs(l.voltageV - driver.outputVoltageV) > 1e-6) {
            flag('MISMATCH', 'CVVoltage', `${l.ref} is ${g(l.voltageV)}V, driver outputs ${g(driver.outputVoltageV)}V`, nn, l.ref);
          }
        }
      }
    }
  }

  // 3. Driver total wattage + 4. no-split single ref
  const total = allLinks.reduce((sum, l) => sum + (l.loadW ?? 0), 0);
  if (driver.maxPowerW == null) {
    flag('WARN', 'TotalWattage', `MaxPower undeclared - ${g(total)}W assigned, not verified`);
  } else {
    if (total > driver.maxPowerW) flag('FAIL', 'TotalWattage', `total ${g(total)}W exceeds MaxPower ${g(driver.maxPowerW)}W`);
    if (driver.nodes.length === 1) {
      for (const [nn, links] of Object.entries(perNode)) {
        for (const l of links) {
          if (l.loadW != null && l.loadW > driver.maxPowerW) {
            flag('FAIL', 'NoSplit', `${l.ref} alone (${g(l.loadW)}W) exceeds MaxPower ${g(driver.maxPowerW)}W on a 1CH driver`, nn, l.ref);
          }
        }
      }
    }
  }

  // 3b. Per-node wattage cap
  for (const node of driver.nodes) {
    const links = perNode[node.name];
    if (node.maxLoadW == null || !links.length) continue;
    const nodeTotal = links.reduce((sum, l) => sum + (l.loadW ?? 0), 0);
    if (nodeTotal > node.maxLoadW) flag('FAIL', 'NodeWattage', `node load ${g(nodeTotal)}W exceeds node max ${g(node.maxLoadW)}W`, node.name);
  }

  // 5. Series forward voltage
  for (const node of driver.nodes) {
    const links = perNode[node.name];
    if (!links.length || node.maxFvV == null) continue;
    const known = links.map((l) => l.fvV).filter((v) => v != null);
    if (known.length < links.length) flag('WARN', 'SeriesFV', 'forward voltage missing on some links - fV not verified', node.name);
    const sumFv = known.reduce((a, b) => a + b, 0);
    if (sumFv > node.maxFvV) flag('FAIL', 'SeriesFV', `series fV ${g(sumFv)} exceeds node max ${g(node.maxFvV)}fV`, node.name);
  }

  // 6. Current match (CC, 10% band)
  if (driver.powerType === 'CC') {
    if (driver.currentA == null) {
      flag('WARN', 'CurrentMatch', 'current range undeclared - current not verified');
    } else {
      for (const [nn, links] of Object.entries(perNode)) {
        const currents = links.map((l) => l.currentA).filter((c) => c != null);
        if (!currents.length) continue; // CC cables need not carry current data - nothing to verify
        const lo = Math.min(...currents);
        const hi = Math.max(...currents);
        if (hi - lo > 1e-6) { flag('MISMATCH', 'CurrentMatch', `non-uniform link currents (${g(lo)}–${g(hi)}A) - mixed fixture types`, nn); continue; }
        const delta = Math.abs(currents[0] - driver.currentA) / driver.currentA;
        if (delta > CURRENT_TOLERANCE) flag('MISMATCH', 'CurrentMatch', `link current ${g(currents[0])}A deviates ${pct(delta)} from driver ${g(driver.currentA)}A`, nn);
        else if (delta > 0) flag('WARN', 'CurrentMatch', `link current ${g(currents[0])}A is ${pct(delta)} off ${g(driver.currentA)}A (expected input-power margin)`, nn);
      }
    }
  }

  // 7. ControlGroup uniformity
  for (const [nn, links] of Object.entries(perNode)) {
    const groups = [...new Set(links.map((l) => l.controlGroup).filter(Boolean))].sort();
    if (groups.length > 1) flag('FAIL', 'ControlGroup', `node serves multiple ControlGroups: ${groups.join(', ')}`, nn);
  }

  return flags;
}

export function validate(model, assignments, added, opts = {}) {
  const ctx = makeCtx(model);
  return effectiveDrivers(ctx, added).flatMap((d) => validateDriver(ctx, assignments || {}, d, opts));
}

function suggestCtx(ctx, linkRef, assignments) {
  const link = ctx.linksByRef[linkRef];
  if (!link) return [];
  const targets = [];
  for (const driver of ctx._drivers) {
    if (driver.zone !== link.zone) continue;
    for (const node of driver.nodes) {
      const key = `${driver.ref}|${node.name}`;
      const entry = assignments[key] || {};
      if (entry.refs?.length && entry.toEntityType === 'Position') continue;
      const trial = { ...assignments };
      for (const [k, v] of Object.entries(assignments)) {
        if (v.refs?.includes(linkRef)) trial[k] = { ...v, refs: v.refs.filter((r) => r !== linkRef) };
      }
      trial[key] = { toEntityType: 'Link', refs: [...(trial[key]?.refs || []), linkRef] };
      const bad = validateDriver(ctx, trial, driver).some((f) => f.level === 'FAIL' || f.level === 'MISMATCH');
      if (!bad) targets.push({ driver: driver.ref, node: node.name });
    }
  }
  return targets;
}

export function eligibility(model, zone, assignments, added) {
  const ctx = makeCtx(model);
  ctx._drivers = effectiveDrivers(ctx, added);
  const zoneDrivers = ctx._drivers.filter((d) => d.zone === zone);
  const nodesByLink = {};
  const impossibleByLink = {};
  for (const link of model.links.filter((l) => l.zone === zone)) {
    nodesByLink[link.ref] = suggestCtx(ctx, link.ref, assignments || {}).map((t) => `${t.driver}|${t.node}`);
    impossibleByLink[link.ref] = zoneDrivers.filter((d) => !fingerprintCompatible(link, d)).map((d) => d.ref);
  }
  return { nodesByLink, impossibleByLink };
}

// Distribute a set of cables across marked nodes, capacity-aware and *even* (#2):
// each cable (largest first) goes to the least-loaded eligible node (water-filling),
// respecting node watt/fV limits and the driver total, skipping incompatible nodes.
// Returns placements per node + anything that didn't fit.
// `margin` (0–1) is headroom kept free on every cap - a driver run at its rated
// maximum has nothing left for the next design revision, and real parts derate.
export function distributeGroup(model, assignments, added, linkRefs, nodeKeys, margin = 0) {
  const ctx = makeCtx(model);
  const byRef = Object.fromEntries(effectiveDrivers(ctx, added).map((d) => [d.ref, d]));
  const a = assignments || {};
  const loadOf = (key) => (a[key]?.refs || []).map((r) => ctx.linksByRef[r]).filter(Boolean);
  const info = {};
  const usedW = {};
  const usedFv = {};
  const count = {};
  const capW = {};
  const capFv = {};
  const drvUsedW = {};
  const drvCap = {};
  const derate = (v) => (v == null ? Infinity : v * (1 - margin));

  for (const key of nodeKeys) {
    const [dref, nname] = key.split('|');
    const driver = byRef[dref];
    const node = driver?.nodes.find((n) => n.name === nname);
    if (!node) continue;
    info[key] = { driver, node };
    const placed = loadOf(key);
    usedW[key] = placed.reduce((s, l) => s + (l.loadW ?? 0), 0);
    usedFv[key] = placed.reduce((s, l) => s + (l.fvV ?? 0), 0);
    count[key] = placed.length;
    capW[key] = derate(node.maxLoadW);
    capFv[key] = derate(node.maxFvV);
    if (drvCap[dref] === undefined) {
      drvCap[dref] = derate(driver.maxPowerW);
      drvUsedW[dref] = driver.nodes.reduce((s, n) => s + loadOf(`${dref}|${n.name}`).reduce((t, l) => t + (l.loadW ?? 0), 0), 0);
    }
  }

  const cables = linkRefs.map((r) => ctx.linksByRef[r]).filter(Boolean).sort((x, y) => (y.loadW ?? 0) - (x.loadW ?? 0));
  const placements = {};
  const unplaced = [];
  for (const cable of cables) {
    const w = cable.loadW ?? 0;
    const fv = cable.fvV ?? 0;
    let best = null;
    for (const key of nodeKeys) {
      const it = info[key];
      if (!it || !fingerprintCompatible(cable, it.driver)) continue;
      if (usedW[key] + w > capW[key] || usedFv[key] + fv > capFv[key] || drvUsedW[it.driver.ref] + w > drvCap[it.driver.ref]) continue;
      // even spread: prefer the least-loaded eligible node, then the one with fewer cables
      if (best === null || usedW[key] < usedW[best] - 1e-9
        || (Math.abs(usedW[key] - usedW[best]) <= 1e-9 && count[key] < count[best])) best = key;
    }
    if (best === null) { unplaced.push(cable.ref); continue; }
    (placements[best] ??= []).push(cable.ref);
    usedW[best] += w;
    usedFv[best] += fv;
    count[best] += 1;
    drvUsedW[info[best].driver.ref] += w;
  }
  return { placements, unplaced };
}

// ---- driver type presets (patched or invented in the UI) ----
// The type library is exported from DesignDB and is often thinner than the
// hardware: a type that declares only "185W" can hold cables but can't be sized
// against (see sizingCandidates). A preset is the missing declaration, supplied
// by a human here and patched back into the ElementTypes sheet.
// OP.n is the house convention, but a type that already names its outputs keeps
// those names: the preset is a statement about ratings, not about node identity,
// and renaming a node would strand every Element pointing at the old one.
// `channels` is the old shape, kept readable so a saved session restores.
const outputsOf = (p) => Math.max(1, Math.floor(p.outputs ?? p.channels ?? 1));
const nodeList = (p) => Array.from(
  { length: outputsOf(p) },
  (_, i) => ({
    name: p.nodeNames?.[i] ?? `OP.${i + 1}`,
    maxLoadW: p.nodeMaxLoadW ?? null,
    maxFvV: p.nodeMaxFvV ?? null,
  }),
);

// Restriction strings are composed, not stored: exportCsv writes them into the
// form CSV for added drivers, so a preset has to look exactly like a library row.
export function presetToType(p) {
  const rating = p.powerType === 'CC' && p.currentA != null ? `${g(p.currentA)}A`
    : p.powerType === 'CV' && p.outputVoltageV != null ? `${g(p.outputVoltageV)}V` : null;
  return {
    typeRef: p.typeRef,
    name: p.name ?? '',
    powerType: p.powerType ?? null,
    maxPowerW: p.maxPowerW ?? null,
    currentA: p.powerType === 'CC' ? p.currentA ?? null : null,
    outputVoltageV: p.powerType === 'CV' ? p.outputVoltageV ?? null : null,
    undetermined: p.maxPowerW == null,
    driverRestrictions: p.maxPowerW == null ? ''
      : `${g(p.maxPowerW)}W${rating ? ` | ${rating}` : ''}`,
    nodeRestrictions: [
      p.nodeMaxLoadW != null ? `${g(p.nodeMaxLoadW)}W` : null,
      p.nodeMaxFvV != null ? `${g(p.nodeMaxFvV)}fV` : null,
    ].filter(Boolean).join(' | '),
    nodes: nodeList(p),
    // Straight from the datasheet when the preset came from the catalogue;
    // undefined on a hand-typed one, and then simply not written.
    nodeCurrentA: p.nodeCurrentA ?? null,
    // DALI addresses, which is what a ref's nCH counts - NOT the output count.
    // A SoloDrive 560/A is two outputs on one address.
    ballast: p.addresses ?? p.ballast ?? null,
    controlType: p.controlType ?? null,
    preset: true,
    invented: !!p.invented,
    origin: p.origin ?? 'edited',
  };
}

// A preset is an explicit human statement, so unlike the library it OVERWRITES
// rather than fills blanks - including on drivers already in the hub. Patching
// a type and then watching its five existing drivers keep warning would read as
// the patch not having worked.
function applyPresets(drivers, presetTypes) {
  const byType = Object.fromEntries(presetTypes.map((t) => [t.typeRef, t]));
  for (const d of drivers) {
    const t = byType[d.typeRef];
    if (!t) continue;
    d.powerType = t.powerType;
    d.maxPowerW = t.maxPowerW;
    d.currentA = t.currentA;
    d.outputVoltageV = t.outputVoltageV;
    d.undetermined = t.undetermined;
    d.driverRestrictions = t.driverRestrictions || d.driverRestrictions;
    // Copies, so the design's own snapshot (designInventory holds these nodes) is
    // left as the DesignDB has it. A driver keeps its own node names, except a
    // banned ':' the type now spells with '-': the assignment keys were
    // re-spelled with it (state.js nodeChanges), so the node has to follow.
    d.nodes = d.nodes.map((node) => {
      const has = (name) => t.nodes.some((x) => x.name === name);
      const name = !has(node.name) && has(fixNodeName(node.name)) ? fixNodeName(node.name) : node.name;
      const tn = t.nodes.find((x) => x.name === name) ?? t.nodes[0];
      return tn ? { ...node, name, maxLoadW: tn.maxLoadW, maxFvV: tn.maxFvV } : { ...node, name };
    });
  }
}

// Datasheet-backed parts, from the Driver Specs page group. Offered in the
// editor as a starting point, and used to check what someone types against what
// the part actually is. See catalogue.js.
export {
  NO_SUPPLY, PARTS, allParts, atCurrent, checkOf, checked, combine, matchPart, matchParts, resolveSpec, reachableW, setSharedParts, sharedAmendment, sharedSize, sharedSupply,
} from './catalogue.js';

// A CC part's datasheet gives a RANGE; the design picks one value out of it and
// says so twice - in the ref (ET-CCR-D-1050-…) and in the name ("at 1050mA").
// nextTypeRef below writes that convention; these two read it back.
//
// Both return amps, or null when there is nothing to read. They are deliberately
// narrow: a number that is not clearly a milliamp figure is not guessed at.
// CCR only: the same slot on a CVR ref is the output VOLTAGE, so reading it as
// milliamps turns ET-CVR-D-24-2CH-01 into 0.024A.
// The milliamps out of a CC ref. Projects do not agree on where it goes:
// ET-CCR-D-350-1CH-01 puts it before the channel count and ET-CCR-D-1CH-500-01
// after it, and both are live. So rather than a fixed position, take the one
// plain number among the segments - the channel count carries CH, the trailing
// -01 is the variant, and what is left is the current.
export function currentFromRef(typeRef) {
  const parts = String(typeRef ?? '').split('-');
  // CCR only: the same slot on a CVR ref is the output VOLTAGE, so reading it as
  // milliamps turns ET-CVR-D-24-2CH-01 into 0.024A.
  if (parts.length < 4 || !/^ET$/i.test(parts[0]) || !/^CCR$/i.test(parts[1])) return null;
  const middle = parts.slice(2, -1);                 // drop ET, CCR and the variant
  const mA = middle.find((p) => /^\d{2,4}$/.test(p));
  return mA ? Number(mA) / 1000 : null;
}

const NAME_MA = /(\d{2,4})\s*mA/i;
export function currentFromName(name) {
  const m = NAME_MA.exec(String(name ?? ''));
  return m ? Number(m[1]) / 1000 : null;
}

// Which mode a single hub is in. The overlay already decides this per hub - it
// sends links for a hub that has cables and an assessment for one that does not
// - so a model holding both is the honest shape, and a job can be part designed
// and part still at tender.
export function zoneMode(model, zone) {
  const links = (model.links || []).filter((l) => l.zone === zone).length;
  if (links) {
    const drivers = (model.drivers || []).filter((d) => d.zone === zone).length;
    return drivers ? 'assign' : 'size';
  }
  if ((model.requirements || []).some((r) => r.zone === zone)) return 'estimate';
  return null;
}

// The two views of a hub - its cables on driver nodes, and the estimate from its
// Positions - are interchangeable whatever the hub holds, because putting one
// beside the other is how a mismatch gets noticed. This says which of them have
// anything to show, so a view with nothing can say why rather than look broken.
export function zoneViews(model, zone) {
  const has = (list) => (list || []).some((x) => x.zone === zone);
  return {
    cables: has(model.links) || has(model.drivers),
    assessment: has(model.requirements),
  };
}

// The estimate's count beside what the hub actually has, per driver type. Hub
// drivers are the Driver Assignment rows plus any added in this session, less
// any marked for deletion. Only the differing types are worth a person's eye,
// but every type is returned so the screen can show the agreement too.
export function compareEstimate(plan, drivers) {
  const rows = new Map();
  const row = (t) => rows.get(t) ?? rows.set(t, { typeRef: t, estimate: 0, hub: 0 }).get(t);
  for (const l of plan?.lines ?? []) row(l.typeRef).estimate += l.count;
  for (const d of drivers || []) row(d.typeRef).hub += 1;
  const list = [...rows.values()].sort((a, b) => a.typeRef.localeCompare(b.typeRef));
  return { rows: list, mismatch: list.some((r) => r.estimate !== r.hub) };
}

// The ref IS the spec in this library (ET-CCR-D-350-2CH-01 = CC, 350mA, 2CH), so
// the next free one is composed from the ratings being entered rather than a
// counter. A sibling's stem wins when there is one: naming is per-project and
// the library's own convention beats anything hardcoded here.
export function nextTypeRef(inventory, draft) {
  const { powerType, currentA, outputVoltageV, stem: given } = draft || {};
  // nCH is DALI addresses. Falls back to the output count only because most
  // parts have one address per output and a draft may not have said yet.
  const channels = draft?.addresses ?? draft?.channels ?? draft?.outputs;
  const mA = currentA != null ? Math.round(currentA * 1000) : null;
  const rating = powerType === 'CV' ? outputVoltageV : mA;
  if (!powerType || rating == null || !channels) return '';
  const inv = inventory || [];
  const sibling = inv.find((t) => t.powerType === powerType
    && (t.ballast ?? t.nodes.length) === Math.floor(channels)
    && !isEmergency(t.typeRef)
    && (powerType === 'CV'
      ? t.outputVoltageV === outputVoltageV
      : t.currentA != null && Math.round(t.currentA * 1000) === mA));
  const stem = given || (sibling ? sibling.typeRef.replace(/-\d+$/, '')
    : `ET-${powerType === 'CV' ? 'CVR' : 'CCR'}-D-${g(rating)}-${Math.floor(channels)}CH`);
  const taken = new Set(inv.map((t) => t.typeRef));
  for (let n = 1; n <= 99; n += 1) {
    const ref = `${stem}-${String(n).padStart(2, '0')}`;
    if (!taken.has(ref)) return ref;
  }
  return `${stem}-XX`;
}

// ---- driver sizing (greenfield / bulk add) ----
// Both live in the core now - the placeholder Ref and the `~2` tag that keeps
// two added rows apart in memory are not a driver idea. Re-exported so every
// call site and test keeps working unchanged.

export function nextDriverRef(taken) {
  if (!taken.has(PLACEHOLDER_REF)) return PLACEHOLDER_REF;
  let n = 2;
  while (taken.has(`${PLACEHOLDER_REF}~${n}`)) n += 1;
  return `${PLACEHOLDER_REF}~${n}`;
}

// Suggest the drivers a zone needs for its unassigned cables, and where each
// cable would go. Sizing is analytic (load + series forward voltage against the
// derated ratings) with a retry: mixed cable sizes can defeat the estimate, so
// if the packer leaves anything over, add a driver and pack again.
export function planDrivers(model, assignments, added, zone, opts = {}) {
  const { restrictControlGroup = true, margin = 0.05, allowLocal = false } = opts;
  const ctx = makeCtx(model);
  const a = assignments || {};
  const assigned = new Set(Object.values(a).flatMap((e) => e.refs || []));
  const pool = model.links.filter((l) => l.zone === zone && !assigned.has(l.ref) && !!l.powerType);

  const buckets = new Map();
  for (const l of pool) {
    // fingerprint always splits (a CC cable can't share a CV driver); the
    // ControlGroup split is optional but on by default - check 7 FAILs a node
    // serving two groups, so mixing them would only create work.
    const key = `${restrictControlGroup ? `${l.controlGroup || '-'} · ` : ''}${fpKey(l)}${l.controlType ? ` · ${l.controlType}` : ''}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(l);
  }

  const taken = new Set([...model.drivers.map((d) => d.ref), ...(added || []).map((d) => d.ref)]);
  const drivers = [];
  const proposals = [];
  const placements = {};
  const unplaced = [];
  const unmatched = [];

  for (const [key, links] of [...buckets.entries()].sort()) {
    const choice = pickType(ctx.model.inventory, links, margin, allowLocal);
    if (!choice) { unmatched.push({ key, count: links.length }); continue; }
    const refs = links.map((l) => l.ref);
    let count = Math.min(choice.count, refs.length);
    let mine = [];
    let result = { placements: {}, unplaced: refs };
    for (;;) {
      mine = [];
      const trial = new Set([...taken]);
      for (let i = 0; i < count; i += 1) {
        const ref = nextDriverRef(trial);
        trial.add(ref);
        mine.push({ ref, typeRef: choice.t.typeRef, zone });
      }
      const nodeKeys = mine.flatMap((d) => choice.t.nodes.map((n) => `${d.ref}|${n.name}`));
      result = distributeGroup(model, a, [...(added || []), ...drivers, ...mine], refs, nodeKeys, margin);
      if (!result.unplaced.length || count >= refs.length) break;
      count += 1;
    }
    mine.forEach((d) => taken.add(d.ref));
    drivers.push(...mine);
    proposals.push({ key, typeRef: choice.t.typeRef, count: mine.length, cables: refs.length });
    Object.assign(placements, result.placements);
    unplaced.push(...result.unplaced);
  }
  return { drivers, proposals, placements, unplaced, unmatched };
}

// ---- export ----
const quote = (v) => (v == null || v === '' ? '' : `"${String(v).replace(/"/g, '""')}"`);

function derivedControlGroup(ctx, refs) {
  return [...new Set(refs.map((r) => ctx.linksByRef[r]?.controlGroup).filter(Boolean))].sort().join(',');
}

export function exportCsv(model, assignments, added) {
  const ctx = makeCtx(model);
  const a = assignments || {};
  const lines = [model.fieldnames.map(quote).join(',')];

  for (const row of model.originalRows) {
    const key = `${row.ElementRef}|${row.Node}`;
    // a banned ':' node corrected here holds its cables under the corrected
    // name; the row keeps the name the DesignDB still has until the patch runs
    const entry = a[key] ?? a[`${row.ElementRef}|${fixNodeName(row.Node)}`];
    const out = { ...row };
    if (entry && !sameRefs(entry.refs, model.baseline[key]?.refs)) {
      const refs = entry.refs || [];
      out.ToEntityRefs = refs.join(',');
      out.ToEntityType = entry.toEntityType || (refs.length ? 'Link' : '');
      out.ControlGroup = derivedControlGroup(ctx, refs);
    }
    lines.push(model.fieldnames.map((c) => quote(out[c])).join(','));
  }

  for (const add of added || []) {
    const t = ctx.inventoryByType[add.typeRef];
    if (!t) continue;
    for (const node of t.nodes) {
      const refs = a[`${add.ref}|${node.name}`]?.refs || [];
      const row = {
        Pullzone: add.zone, ParentElementRef: '', ElementRef: outRef(add.ref), ElementTypeRef: add.typeRef,
        ElementName: '', ElementTypeName: t.name ?? '',
        'Driver Restrictions': t.driverRestrictions, 'Node Restrictions': t.nodeRestrictions,
        CurrentNodePowerInfo: '', Node: node.name, ToEntityType: refs.length ? 'Link' : '',
        ToEntityRefs: refs.join(','), ControlGroup: derivedControlGroup(ctx, refs),
      };
      lines.push(model.fieldnames.map((c) => quote(row[c] ?? '')).join(','));
    }
  }
  return `${lines.join('\r\n')}\r\n`;
}

// Rows (ElementRef+Node) whose link refs differ from the imported baseline, or
// that belong to a driver added in the UI - i.e. exactly what the Review diff
// shows. Shared by the CSV diff view and the patch script below.
export function changedRows(model, assignments, addedDrivers) {
  const a = assignments || {};
  const addedRefs = new Set((addedDrivers || []).map((d) => d.ref));
  const keys = new Set([...Object.keys(model.baseline), ...Object.keys(a)]);
  const rows = [];
  for (const key of keys) {
    const [elementRef, node] = key.split('|');
    const refs = a[key]?.refs || [];
    const was = model.baseline[key]?.refs || [];
    if (!addedRefs.has(elementRef) && sameRefs(refs, was)) continue;
    rows.push({ key, elementRef: outRef(elementRef), node, refs });
  }
  rows.sort((x, y) => x.elementRef.localeCompare(y.elementRef) || x.node.localeCompare(y.node));
  return rows;
}

// ---- patch script (ExcelScript LinksMap merge) ----
// JS port of the DB-Merge macro: for every link ref in a changed assignment
// row, patch LinksMap's FromLinkEndContext* columns to point at the new
// ElementRef+Node. Only rows that actually changed from the imported baseline
// (or belong to a UI-added driver) are patched - same scope as the Review diff.
const TYPE_SHEET = 'ElementTypes';
const ELEMENT_SHEET = 'Elements';

// ---- ElementTypes ----
// Patch-or-append: an existing Ref has its ratings written, one that is not there
// is added. Ratings only. IsTBC and IsPropertiesTBC are the designer's, and
// IsPropertiesTBC is cleared on a changed row per the house rule, not set.
const TYPE_COLS = ['Ref', 'Name', 'Parameters', 'MaxPower(W)', 'OutputVoltage(V)',
  'CurrentRange', 'NodeMaxPower(W)', 'NodeCurrent', 'BallastCountPerUoM', 'ControlType',
  'NodeMaxForwardVoltage(fV)', 'IsPropertiesTBC', 'InternalNotesText'];

// The driver attributes added in Lighting DesignDB V4.6 (page 140180). A book
// from before it has none of them, so the patch creates the ones it needs rather
// than failing on the first lookup. Ref/Name/IsPropertiesTBC/InternalNotesText
// are NOT in here: they predate V4.6, and a workbook missing those is not an
// ElementTypes sheet at all.
const V46_COLS = ['Parameters', 'MaxPower(W)', 'OutputVoltage(V)', 'CurrentRange',
  'NodeMaxPower(W)', 'NodeCurrent', 'BallastCountPerUoM', 'ControlType',
  'NodeMaxForwardVoltage(fV)'];

const NEW_TYPE_NOTE = 'Defined in the Driver Assignment Tool. Ratings supplied by hand, '
  + 'not read from a datasheet - confirm against it before commit.';

const typeSection = (types) => `    // --- CHANGE / ADD: ElementTypes ---\n`
  + `    const typePatches = [\n${json(types)}\n    ];\n`
  + `    let row_ET = data_ET.length;\n`
  + `    for (const t of typePatches) {\n`
  + `      let row = -1;\n`
  + `      for (let i = 1; i < data_ET.length; i++) {\n`
  + `        if (String(data_ET[i][col_ET_Ref]) === t.ref) { row = i; break; }\n`
  + `      }\n`
  + `      const isNew = row === -1;\n`
  + `      if (isNew) {\n`
  + `        row = row_ET;\n`
  + `        row_ET++;\n`
  + `        WS_ET.getCell(row, col_ET_Ref).setValue(t.ref);\n`
  + `        WS_ET.getCell(row, col_ET_Name).setValue(t.name);\n`
  + `        WS_ET.getCell(row, col_ET_InternalNotesText).setValue(${JSON.stringify(NEW_TYPE_NOTE)});\n`
  + `      }\n`
  + `      if (t.maxPowerW !== null) { setElectrical(WS_ET.getCell(row, col_ET_MaxPowerW), t.maxPowerW); }\n`
  + `      if (t.outputVoltageV !== null) { setElectrical(WS_ET.getCell(row, col_ET_OutputVoltageV), t.outputVoltageV); }\n`
  + `      if (t.currentA !== null) { setElectrical(WS_ET.getCell(row, col_ET_CurrentRange), t.currentA); }\n`
  + `      setElectrical(WS_ET.getCell(row, col_ET_Parameters), t.parameters);\n`
  + `      if (t.nodeMaxLoadW !== null) { setElectrical(WS_ET.getCell(row, col_ET_NodeMaxPowerW), t.nodeMaxLoadW); }\n`
  + `      if (t.nodeCurrentA !== null) { setElectrical(WS_ET.getCell(row, col_ET_NodeCurrent), t.nodeCurrentA); }\n`
  + `      if (t.addresses !== null) { setElectrical(WS_ET.getCell(row, col_ET_BallastCountPerUoM), t.addresses); }\n`
  + `      if (t.controlType !== null) { setElectrical(WS_ET.getCell(row, col_ET_ControlType), t.controlType); }\n`
  + `      if (t.nodeMaxFvV !== null) { setElectrical(WS_ET.getCell(row, col_ET_NodeMaxForwardVoltagefV), t.nodeMaxFvV); }\n`
  + `      WS_ET.getCell(row, col_ET_IsPropertiesTBC).${CLEAR};\n`
  + `      console.log((isNew ? "Added type " : "Updated type ") + t.ref);\n`
  + `    }\n\n`;

function patchablePresets(sessions) {
  const out = new Map();
  for (const sn of sessions || []) {
    const known = new Set((sn.model?.inventory ?? []).map((t) => t.typeRef));
    const used = new Set((sn.addedDrivers ?? []).map((d) => d.typeRef));
    for (const p of sn.presets ?? []) {
      const t = presetToType(p);
      if (t.invented ? used.has(t.typeRef) : known.has(t.typeRef)) out.set(t.typeRef, t);
    }
  }
  return [...out.values()].sort((a, b) => a.typeRef.localeCompare(b.typeRef));
}

const typeRow = (t) => ({
  ref: t.typeRef,
  name: t.name || t.typeRef,
  parameters: `{${t.nodes.map((n) => `<${n.name}`).join(',')}}`,
  maxPowerW: t.maxPowerW ?? null,
  outputVoltageV: t.powerType === 'CV' ? t.outputVoltageV ?? null : null,
  currentA: t.powerType === 'CC' ? t.currentA ?? null : null,
  nodeMaxLoadW: t.nodes[0]?.maxLoadW ?? null,
  nodeCurrentA: t.nodeCurrentA ?? null,
  addresses: t.ballast ?? null,
  controlType: t.controlType || null,
  nodeMaxFvV: t.nodes[0]?.maxFvV ?? null,
});

// A driver added here does not exist in the workbook yet, so the cables repointed
// at it would otherwise name an Element that is not there. One row per driver:
// each has its own cables, and whoever resolves the placeholder Refs needs a row
// per physical driver to resolve.
//
// Elements.ContextRef is a foreign key BY Ref, and a hub's zone label is
// COALESCE(ExtRef, Ref) - on a project whose hub Positions carry ExtRefs (P8110
// labelled CSB) the label is not a key at all. The host sends the real Position
// Ref in dat:init's context, the only place it appears.
function addedElements(sessions) {
  const out = [];
  for (const sn of sessions || []) {
    const byType = new Map((sn.model?.inventory ?? []).map((t) => [t.typeRef, t]));
    const hubRef = sn.hubRef ?? sn.context?.hubRef ?? null;
    const hubLabel = sn.context?.hubLabel ?? null;
    // a driver broken out of a quantity row is appended by the space layout's
    // patch, with its placement; writing it here too would add it twice
    for (const d of (sn.addedDrivers ?? []).filter((x) => !x.split)) {
      // Never the label: it is COALESCE(ExtRef, Ref), so on a hub with an ExtRef it
      // is not a key. Failing the host's Ref, an assessment row for the hub has it.
      const known = hubRef && (!hubLabel || hubLabel === d.zone || hubRef === d.zone)
        ? hubRef
        : sn.model?.requirements?.find((r) => r.zone === d.zone)?.hubRef ?? null;
      // A hub is usually a Position - DJ 101681 takes it from
      // Link_SecondaryPowerRef, which is the PSU-HUB Position - but it does not
      // have to be one. Until the host sends the kind this falls back rather
      // than knows, and says so instead of writing a silent guess.
      const hubType = sn.context?.hubContextType ?? null;
      const notes = [];
      if (!known) notes.push(`CHECK ContextRef: left blank - the Position Ref of ${d.zone} is not known`);
      if (!hubType) notes.push('CHECK ContextType: assumed Position - the host did not say whether this hub is a Position or an Element');
      out.push({
        ref: PLACEHOLDER_REF,
        name: byType.get(d.typeRef)?.name || '',
        typeRef: d.typeRef,
        contextType: hubType ?? 'Position',
        contextRef: known ?? '',
        quantity: 1,
        note: notes.join(' · '),
      });
    }
  }
  return out;
}

function deletedElements(sessions) {
  const out = [];
  for (const sn of sessions || []) {
    for (const ref of sn.deletedDrivers ?? []) out.push(outRef(ref));
  }
  return [...new Set(out)].sort();
}

// Where a cable goes when it is on no driver: the hub Position, with no node.
// That is what LinksMap holds for an unassigned cable, so returning one to the
// tray is a patch like any other. Without the hub's Position Ref we cannot write
// a valid one, so those are left alone rather than pointed somewhere wrong.
function linkPatches(sessions) {
  const out = [];
  for (const sn of sessions || []) {
    const hubRef = sn.hubRef ?? sn.context?.hubRef ?? null;
    const rows = changedRows(sn.model, sn.assignments, sn.addedDrivers);
    const onADriver = new Set(rows.flatMap((r) => r.refs));
    for (const row of rows) {
      for (const ref of row.refs) {
        out.push({ ref, type: 'Element', to: row.elementRef, node: row.node });
      }
    }
    if (!hubRef) continue;
    const trayed = rows.flatMap((r) => (sn.model.baseline[r.key]?.refs ?? [])
      .filter((ref) => !onADriver.has(ref)));
    for (const ref of [...new Set(trayed)].sort()) {
      out.push({ ref, type: 'Position', to: hubRef, node: '' });
    }
  }
  return out;
}

export function generatePatchScriptMulti(sessions) {
  const links = linkPatches(sessions);
  const layout = (sessions || []).flatMap((sn) => sn.layoutItems ?? []);
  const hubSizes = (sessions || []).flatMap((sn) => sn.hubSizes ?? []);
  const sweep = (sessions || []).some((sn) => sn.fixNodeSyntax);
  const types = patchablePresets(sessions).map(typeRow);
  const adds = addedElements(sessions);
  const omits = deletedElements(sessions);
  if (!links.length && !types.length && !adds.length && !omits.length && !sweep
    && !layout.length && !hubSizes.length) return script('');

  // Each sheet is declared only if it is used: the column lookups throw on a
  // workbook without them, and a session that changes nothing on a sheet must
  // not make the script depend on it.
  const needElements = adds.length > 0 || omits.length > 0
    || layout.length > 0 || hubSizes.length > 0;
  // an OMIT cascades into LinksMap, so the sheet is needed even if no cable moved
  const needLinks = links.length > 0 || omits.length > 0 || sweep;
  const decl = [
    needLinks ? header('LinksMap', 'X', LINK_COLS) : '',
    types.length ? header(TYPE_SHEET, 'ET', TYPE_COLS, V46_COLS) : '',
    needElements ? header(ELEMENT_SHEET, 'E', ELEM_COLS, LAYOUT_COLS) : '',
  ].join('');

  // OMIT, then CHANGE, then ADD.
  return script(decl + '\n'
    + (omits.length ? deleteSection(omits, [...new Set(links.map((l) => l.ref))].sort()) : '')
    + (types.length ? typeSection(types) : '')
    + (sweep ? sweepSection() : '')
    + (links.length ? linkSection(links) : '')
    + (layout.length || hubSizes.length ? layoutSection(layout, hubSizes) : '')
    + (adds.length ? addSection(adds) : ''));
}

// ---- estimate -> Elements rows ----
// The estimate produces drivers that do not exist yet, so this only APPENDS.
// One row per hub + type carrying a Quantity, which is why six identical drivers
// are one row and not six. No LinksMap section: at tender stage there are no
// links to repoint.
// Names a driver after the ControlGroups it carries. One row per driver deals
// the line's fittings out in ControlGroup order, so a driver spanning two groups
// says so; one row per type per hub names the row after every group in it.
const cgName = (pairs) => pairs.map(([g]) => g).filter(Boolean).join(', ');
// Quantities can be fractional (metres of strip), so each driver takes an equal
// slice of the running total and is named after every group that slice overlaps.
function driverNames(l) {
  const pairs = l.groupQty ?? [];
  const total = pairs.reduce((n, [, q]) => n + q, 0);
  return Array.from({ length: l.count }, (_, d) => {
    const lo = (d * total) / l.count;
    const hi = ((d + 1) * total) / l.count;
    let at = 0;
    const mine = pairs.filter(([, q]) => { const s = at; at += q; return s < hi && at > lo; });
    return cgName(mine.length ? mine : pairs);
  });
}

// The Elements rows an estimate patch appends - also what the patch dialog previews.
// have: placedByHub's result. Only the shortfall is appended, and nothing to a locked hub.
export function estimatePatchRows(estimates, { perDriver = false, have = null } = {}) {
  // Same as the assignment path: the hub is usually a Position but does not have
  // to be one, and at estimate stage there is no host context at all to ask.
  return (estimates || []).filter((z) => !hubLock(z.zone, have)).flatMap((z) => {
    const left = Object.fromEntries(Object.entries(have?.[z.zone] ?? {}).map(([t, v]) => [t, v.n]));
    return z.lines.flatMap((l) => {
    // shortcut: the drivers already there are taken to be the first of each line's, not matched by Name
    const used = Math.min(left[l.typeRef] ?? 0, l.count);
    if (used) left[l.typeRef] -= used;
    if (used && used === l.count) return [];
    const row = (name, quantity) => ({
      ref: PLACEHOLDER_REF,
      name,
      typeRef: l.typeRef,
      contextType: z.hubContextType ?? 'Position',
      contextRef: z.hubRef ?? '',
      quantity,
      note: [
        z.hubRef ? '' : `CHECK ContextRef: the Position Ref of ${z.zone} is not known`,
        z.hubContextType ? '' : 'CHECK ContextType: assumed Position',
      ].filter(Boolean).join(' · '),
    });
    return perDriver
      ? driverNames(l).slice(used).map((n) => row(n, 1))
      : [row(cgName(l.groupQty ?? []), l.count - used)];
    });
  });
}

// Driver types defined from the estimate: every edit and every new type, used or
// not, because at tender the point is to define the types.
export const estimatePatchTypes = (_estimates, { model, presets } = {}) => {
  const list = Object.values(presets || {});
  return patchablePresets([{ model, presets: list, addedDrivers: list }]);
};

export function generateEstimatePatch(estimates, patchOpts = {}) {
  const adds = estimatePatchRows(estimates, patchOpts);
  const types = estimatePatchTypes(estimates, patchOpts).map(typeRow);
  const { omit = [], requantify = [] } = patchOpts;
  const warn = `// ${ESTIMATE_WARNING}\n`;
  if (!adds.length && !types.length && !omit.length && !requantify.length) return warn + script('');
  return warn + script(`${types.length ? header(TYPE_SHEET, 'ET', TYPE_COLS, V46_COLS) : ''}`
    + `${omit.length ? header('LinksMap', 'X', LINK_COLS) : ''}`
    + `${adds.length || omit.length || requantify.length ? header(ELEMENT_SHEET, 'E', ELEM_COLS) : ''}\n`
    + `${types.length ? typeSection(types) : ''}${omit.length ? deleteSection(omit, []) : ''}`
    + `${requantify.length ? quantitySection(requantify) : ''}${adds.length ? addSection(adds) : ''}`);
}

export function generatePatchScript(model, assignments, addedDrivers, presets, context) {
  return generatePatchScriptMulti([{ model, assignments, addedDrivers, presets, context }]);
}
