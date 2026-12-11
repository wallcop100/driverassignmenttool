import { PLACEHOLDER_REF } from '../core/csv.js';
import { g, fingerprintCompatible } from './ratings.js';
import { noteTargets, modelPositionTypes } from './useFor.js';

// Driver sizing from a requirement assessment: how many of which driver type a
// hub needs, and why. Pure functions over a model - DAT's Assessment view and
// the dat-cli runner (Kaizen MCP) both call this, so there is one engine.

// Shown on the assessment view and written into anything it exports. The
// estimate sizes from roll-ups and a transcribed catalogue - it is a starting
// count, not a design, and nothing downstream checks it.
export const ESTIMATE_WARNING = 'Estimate only - driver counts are calculated from the Secondary Power '
  + 'Assessment (DJ 100053) and then checked against the Driver ElementTypes. You are responsible for '
  + 'double-checking any estimate made.';

export const fpKey = (l) => (l.powerType === 'CC' ? `CC·${g(l.currentA ?? 0)}A` : `CV·${g(l.voltageV ?? 0)}V`);
// A DALI fitting needs a DALI driver; a Local (switched) one cannot take its
// address. A blank on either side is a mismatch: we cannot show it fits.
const ctKey = (v) => String(v ?? '').trim().toLowerCase();
const controlTypeOk = (l, t) => !!ctKey(l.controlType) && ctKey(l.controlType) === ctKey(t.controlType);
export const isLocal = (v) => ctKey(v) === 'local';
export const sum = (xs) => xs.reduce((a, b) => a + b, 0);

// Emergency drivers are stock for the emergency circuit, not spare capacity - 
// they lose every tie against an ordinary type that fits just as well.
// ponytail: recognised by ref, the only signal the export carries.
export const isEmergency = (ref) => /(^|[-_ ])EM([-_ ]|\d|$)/i.test(String(ref));

// Sizing is only as honest as the ratings, so a type has to DECLARE them to be a
// candidate: CC/CV, its current or output voltage, and a max power. An
// undeclared type passes every compatibility test by default and its blank node
// limits read as infinite - that made the least-documented type in the library
// win every bucket (most watts, no fV ceiling, so always the fewest drivers).
// It is still fine to *hold* cables (validation only warns); it is not fine to
// recommend buying one.
// Why a type sizingCandidates would turn away does not fit, in a reader's terms.
function mismatchOf(t, links, allowLocal) {
  if (!allowLocal && isLocal(t.controlType)) return 'a Local driver, left out of sizing';
  if (links.some((l) => l.powerType !== t.powerType)) return `a ${t.powerType ?? '?'} driver for ${links[0].powerType} fittings`;
  if (!links.every((l) => fingerprintCompatible(l, t))) return 'its current or voltage does not match the fittings';
  if (!links.every((l) => controlTypeOk(l, t))) return 'its control type does not match the fittings';
  const ch = Math.max(...links.map(channelsOf));
  if (!setsOf(t, ch)) return `${t.nodes?.length ?? 0} output${t.nodes?.length === 1 ? '' : 's'} for a ${ch}-channel fitting`;
  return 'its ratings are incomplete';
}

function sizingCandidates(inventory, links, allowLocal = false) {
  return inventory.filter((t) => {
    // Local (switched, unaddressed) stock is off the table unless asked for
    if (!allowLocal && isLocal(t.controlType)) return false;
    if (!t.powerType || t.maxPowerW == null || !t.nodes.length) return false;
    if (t.powerType === 'CC' && t.currentA == null) return false;
    if (t.powerType === 'CV' && t.outputVoltageV == null) return false;
    return links.every((l) => l.powerType === t.powerType && fingerprintCompatible(l, t)
      && controlTypeOk(l, t) && setsOf(t, channelsOf(l)) > 0);
  });
}

// Choose the type that needs the fewest drivers for this bucket, then an
// ordinary type over an emergency one, then the one that wastes the least
// capacity. Types that can't take the single biggest cable are out - no amount
// of them would ever fit it.
// fewest drivers → ordinary before emergency → least wasted capacity
const betterFit = (a, b) => a.count - b.count || a.em - b.em || a.waste - b.waste;

export function pickType(inventory, links, margin, allowLocal = false) {
  const keep = (1 - margin);
  const totalW = sum(links.map((l) => l.loadW ?? 0));
  const totalFv = sum(links.map((l) => l.fvV ?? 0));
  const maxW = Math.max(...links.map((l) => l.loadW ?? 0));
  const maxFv = Math.max(...links.map((l) => l.fvV ?? 0));
  let best = null;
  for (const t of sizingCandidates(inventory, links, allowLocal)) {
    const nodeW = Math.min(...t.nodes.map((n) => n.maxLoadW ?? Infinity), t.maxPowerW) * keep;
    const nodeFv = Math.min(...t.nodes.map((n) => n.maxFvV ?? Infinity)) * keep;
    if (maxW > nodeW || maxFv > nodeFv) continue;
    const perDriverW = t.maxPowerW * keep;
    const perDriverFv = nodeFv * t.nodes.length;
    const count = Math.max(1, Math.ceil(totalW / perDriverW),
      Number.isFinite(perDriverFv) ? Math.ceil(totalFv / perDriverFv) : 1);
    const cand = { t, count, waste: count * perDriverW - totalW, em: isEmergency(t.typeRef) ? 1 : 0 };
    if (!best || betterFit(cand, best) < 0) best = cand;
  }
  return best;
}

// Size a hub from a requirement assessment. Unlike planDrivers, a row here is a
// quantity of fittings rather than a cable, so it divides freely across drivers
// and the count is arithmetic rather than packing.
//
// The arithmetic is the one page 135910 teaches: 55fV per output at 12V a fitting
// is four fittings per output, so a 2-output driver caps at eight whatever its
// wattage says. Which limit bound the count is reported, because that is the
// number a person will argue with.
// Ways to rank driver types that all fit: [key, why a loser lost on it].
const RANK = {
  em: [(c) => c.em, 'emergency stock'],
  outputs: [(c) => c.t.nodes.length, 'more outputs'],
  count: [(c) => c.count, 'more drivers'],
  spareOutputs: [(c) => -c.spareOutputs, 'fewer spare outputs'],
  waste: [(c) => c.waste, 'more spare watts'],
};
export const PICK_BY = {
  single: [RANK.outputs, RANK.count, RANK.waste],        // simplest part, consolidate later
  fewest: [RANK.count, RANK.waste],                      // most efficient
  spareOutputs: [RANK.spareOutputs, RANK.count, RANK.waste], // room for late additions
};

// A PositionTypeRef suffixed E or Em (the emergency variant) gets a line of its
// own unless toggled back into the bundle; any other type only when toggled out.
// Multi-address (>2) fittings get a line per row, for checking. Tunable ones pool like
// single colour, but never across control groups: a tunable set is one address (see setsOf).
export const channelClass = (r) => (r.addressCount > 2 || r.nodes > 2 ? 'multi'
  : r.nodes === 2 || r.addressCount === 2 ? 'tunable' : null);
// Channels one fitting needs: each is its own output, and all of them on one driver.
export const channelsOf = (r) => Math.max(1, r?.nodes || 1);
// Physical outputs one node carries: OP.1-2 is one node driving two (a tuneable pair on one
// address, e.g. DualDrive 562/A, LinDrive D2Z2C); OP.1 is one.
export const widthOf = (n) => {
  const m = /(\d+)\s*-\s*(\d+)\s*$/.exec(n?.name ?? '');
  return m ? Math.max(1, Number(m[2]) - Number(m[1]) + 1) : 1;
};
// How many ch-channel fittings-worth of outputs a driver has: a paired node wide enough is one
// set, and single nodes make one set per ch of them. Single colour: every node is one.
export const setsOf = (t, ch) => {
  const nodes = t?.nodes ?? [];
  if (ch <= 1) return nodes.length;
  const wide = nodes.filter((n) => widthOf(n) >= ch).length;
  return wide + Math.floor(nodes.filter((n) => widthOf(n) < ch).length / ch);
};
export const isOwnLine = (pt, ownLine = []) => !!pt && /Em?$/.test(pt) !== ownLine.includes(pt);

// Fittings of different sizes, packed as they are (MBTBA2): largest first onto
// each run's own outputs, then the outputs onto drivers. First-fit decreasing,
// so near-optimal rather than optimal - an estimate, not the detail design.
// A fractional quantity (strip in metres) is a last, part-sized piece - unless
// the row carries its segments from the DesignDB, which are packed as they are.
const EPS = 1e-9;
export function packLine(runs, t, keep, usePieces = false) {
  const node = t.nodes[0] ?? {};
  const fvCap = node.maxFvV != null ? node.maxFvV * keep : Infinity;
  const nodeWCap = node.maxLoadW != null ? node.maxLoadW * keep : Infinity;
  const dCap = t.maxPowerW * keep;
  const wCap = Math.min(nodeWCap, dCap);
  const outs = [];
  const runList = [];
  for (const run of runs) {
    const items = run.rows.flatMap((r) => {
      if (usePieces && r.pieces) {
        return r.pieces.map((q) => ({ pt: r.positionType || null, q, w: r.wPer * q, fv: (r.fvPer ?? 0) * q }));
      }
      const whole = Math.floor(r.qty);
      const part = r.qty - whole;
      const one = { pt: r.positionType || null, q: 1, w: r.wPer, fv: r.fvPer ?? 0 };
      return [...Array(whole).fill(one),
        ...(part > 0 ? [{ ...one, q: part, w: one.w * part, fv: one.fv * part }] : [])];
    }).sort((a, b) => b.fv - a.fv || b.w - a.w);
    const mine = [];
    for (const it of items) {
      if (it.fv > fvCap + EPS || it.w > wCap + EPS) return null;
      const o = mine.find((x) => x.fv + it.fv <= fvCap + EPS && x.w + it.w <= wCap + EPS);
      if (o) { o.fv += it.fv; o.w += it.w; o.items.push(it); } else mine.push({ run: run.label, fv: it.fv, w: it.w, items: [it] });
    }
    // the smallest fitting in the run, so each output can say why nothing more joined it
    const least = items[items.length - 1];
    for (const o of mine) o.least = least;
    runList.push({ label: run.label, qty: run.qty, outputs: mine.length, most: Math.max(...mine.map((o) => o.items.length)) });
    outs.push(...mine);
  }
  const drivers = [];
  for (const o of [...outs].sort((a, b) => b.w - a.w)) {
    const d = drivers.find((x) => x.outs.length < t.nodes.length && x.w + o.w <= dCap + EPS);
    if (d) { d.w += o.w; d.outs.push(o); } else drivers.push({ w: o.w, outs: [o] });
  }
  drivers.forEach((d, i) => d.outs.forEach((o, j) => { o.driver = i + 1; o.output = j + 1; }));
  const sum = (k) => outs.reduce((a, o) => a + o[k], 0);
  const bound = sum('fv') / fvCap >= sum('w') / wCap ? 'fV' : nodeWCap < dCap ? 'node W' : 'driver W';
  return {
    count: drivers.length, outputs: outs.length, runList, bound,
    // every output as packed, in driver order, for the working to show in full
    detail: {
      fvCap: Number.isFinite(fvCap) ? fvCap : null, wCap, dCap,
      drivers: drivers.map((d) => ({ w: d.w, outs: d.outs })),
    },
  };
}

// A PositionTypeRef starting F is a feed: no CC/CV is expected of it, so it is no warning.
export const isFeed = (pt) => /^F/i.test(pt ?? '');

export function planFromRequirements(model, zone, opts = {}) {
  const {
    restrictControlGroup = true,
    splitByType = true,
    splitByLocation = false,
    preferSingleOutput = true,
    // how to choose between driver types that all fit; preferSingleOutput is the
    // older switch between the first two
    pickBy = preferSingleOutput ? 'single' : 'fewest',
    margin = 0.05,
    forced = {},          // `${zone}|${line key}` -> typeRef chosen by hand
    ownLine = [],         // PositionTypeRefs toggled against isOwnLine's default
    ruledOut = {},        // PositionTypeRef -> driver typeRefs not to pick for it (the matrix); a forced type still wins
    // Per OUTPUT: the same rules, one level down. A driver may carry several
    // types or rooms so long as each sits on its own output. A rule already kept
    // separate per driver is implied here. ControlGroups are always apart per
    // output: an output is dimmed as one, so it cannot carry two.
    allowLocal = false,
    nodeSplitByType = false,
    nodeSplitByLocation = false,
  } = opts;
  const keep = 1 - margin;
  const all = (model.requirements || []).filter((r) => r.zone === zone);
  // driver types whose own notes name the PositionTypes they are for
  const noted = [...noteTargets(model.inventory, modelPositionTypes(model)).values()];
  // A row with no load needs no driver, and one with no CC/CV has nothing to size
  // against. Both are still listed, so a hub of them doesn't read as 0 for no reason.
  const rows = all.filter((r) => !!r.powerType && r.loadW > 0);
  // No CC/CV is one line per PositionType, so a type can be forced on them (a feed's PSU, say).
  const noPt = new Map();
  for (const r of all.filter((x) => !x.powerType)) noPt.set(r.positionType || '-', [...(noPt.get(r.positionType || '-') ?? []), r]);
  const skipped = [
    ...[...noPt].map(([pt, rs]) => [`no-power-type:${pt}`, 'No CC or CV SecondaryPowerType, so no driver is sized for these', rs]),
    ['no-load', 'No power (SumPower 0), so no driver is needed', all.filter((r) => r.powerType && !(r.loadW > 0))],
  ].filter(([, , rs]) => rs.length).map(([key, reason, rs]) => ({
    key, reason, skipped: true, qty: rs.reduce((n, r) => n + r.qty, 0), rows: rs.map((r) => r.ref),
    positionTypes: [...new Set(rs.map((r) => r.positionType).filter(Boolean))],
    feed: rs.every((r) => isFeed(r.positionType)),
    group: rs,
  }));

  // Each constraint is a coarser bucket, and a coarser bucket means more
  // drivers. That is the point: an estimate that packs everything as tightly as
  // it will go has quietly made design decisions the detail stage has not taken
  // yet, and it prices for a best case nobody has agreed to.
  const buckets = new Map();
  for (const r of rows) {
    const key = [
      fpKey(r),                                        // a CC fitting cannot share a CV driver
      r.controlType || null,                           // nor a DALI fitting a Local driver
      channelClass(r) === 'multi' ? `multi ${r.ref}` : channelClass(r), // multi-address: one line per row, to be checked
      // a tunable set is one address, so its fittings share a control group: per driver here, or per set below
      restrictControlGroup ? (r.controlGroup || '-') : null,
      splitByType || isOwnLine(r.positionType, ownLine) ? (r.positionType || '-') : null,
      splitByLocation ? (r.location || '-') : null,
    ].filter((x) => x != null).join(' · ');
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(r);
  }

  const lines = [];
  const unmatched = [];
  for (const [key, group] of [...buckets.entries()].sort()) {
    // What must fit is ONE fitting, not the group total - that is the whole
    // difference between this and packing cables.
    const units = group.map((r) => ({ ...r, loadW: r.wPer, fvV: r.fvPer }));
    const qty = group.reduce((n, r) => n + r.qty, 0);
    const totalW = group.reduce((w, r) => w + r.loadW, 0);

    // Per-output rules split the driver's rows into runs that each need their
    // own output. Only dimensions not already split per driver can differ here.
    const subs = new Map();
    for (const r of group) {
      const k = [
        !restrictControlGroup ? (r.controlGroup || '-') : null,
        !splitByType && nodeSplitByType ? (r.positionType || '-') : null,
        !splitByLocation && nodeSplitByLocation ? (r.location || '-') : null,
      ].filter((x) => x != null).join(' · ');
      if (!subs.has(k)) subs.set(k, []);
      subs.get(k).push(r);
    }
    const runs = [...subs.entries()].map(([label, rs]) => ({
      label,
      qty: rs.reduce((n, r) => n + r.qty, 0),
      wPer: Math.max(...rs.map((r) => r.wPer)),
      fvPer: Math.max(...rs.map((r) => r.fvPer ?? 0)),
      rows: rs,
    }));
    // one entry per fitting type and size, for the working's cards
    const fittings = [...group.reduce((m, r) => {
      const k = [r.positionType, r.wPer, r.fvPer].join('|');
      const f = m.get(k) ?? { positionType: r.positionType || null, wPer: r.wPer, fvPer: r.fvPer || null, qty: 0, refs: [] };
      f.qty += r.qty;
      f.refs.push(r.ref);
      return m.set(k, f);
    }, new Map()).values()];
    const mixed = group.some((r) => r.wPer !== group[0].wPer || (r.fvPer ?? 0) !== (group[0].fvPer ?? 0));
    const wPer = Math.max(...runs.map((r) => r.wPer));
    const ch = Math.max(...group.map(channelsOf));
    // DesignDB segments, each kept whole. Where they don't add up to the
    // assessment's quantity the line is flagged and sized both ways, keeping
    // whichever needs more drivers.
    const pieced = group.filter((r) => r.pieces);
    const pieceTotal = pieced.reduce((n, r) => n + r.pieces.reduce((a, q) => a + q, 0), 0);
    const pieceQty = pieced.reduce((n, r) => n + r.qty, 0);
    const pieceGap = pieced.some((r) => Math.abs(r.pieces.reduce((a, q) => a + q, 0) - r.qty) > 0.005);
    const pieceIssue = pieceGap
      ? `DesignDB segments total ${+pieceTotal.toFixed(2)} but the assessment says ${+pieceQty.toFixed(2)}` : null;

    // Rank candidates by the count THIS arithmetic gives, not by pickType's,
    // which ranks on watts. When forward voltage binds - and it usually does - 
    // the two disagree: two 35fV fittings on a 55fV node need two outputs, so a
    // 2CH part holds them on one driver while a 1CH part of the same wattage
    // needs two. Ranking on watts picks the 1CH and doubles the estimate.
    // Sizes the line on one type; null when it cannot take a fitting per output.
    const size = (t) => {
      if (t.maxPowerW == null || !t.nodes?.length) return null;
      const node = t.nodes[0] ?? {};
      // A tunable or colour fitting takes one output per channel, all on one driver,
      // and each channel is sized for the whole fitting (it may be the only one lit).
      // So the driver is `slots` sets of `ch` outputs, and every set is sized as one output.
      const slots = setsOf(t, ch);
      if (!slots) return null;
      const fit = (run) => {
        const perNodeFv = run.fvPer > 0 && node.maxFvV != null
          ? Math.floor((node.maxFvV * keep) / run.fvPer) : Infinity;
        const perNodeW = node.maxLoadW != null
          ? Math.floor((node.maxLoadW * keep) / run.wPer) : Infinity;
        return { perNodeFv, perNodeW, perNode: Math.min(perNodeFv, perNodeW),
          perDriverW: Math.floor((t.maxPowerW * keep) / run.wPer) };
      };
      const f = fit({ wPer, fvPer: Math.max(...runs.map((r) => r.fvPer)) });
      const { perNodeFv, perNodeW, perNode, perDriverW } = f;
      const calc = (usePieces) => {
      let perDriver;
      let count;
      let outputs;
      let runList = null;
      let byWatts = null;
      let packed = null;
      if (mixed || usePieces) {
        packed = packLine(runs, ch > 1 ? { ...t, nodes: t.nodes.slice(0, slots) } : t, keep, usePieces);
        if (!packed) return null;
        ({ count, outputs } = packed);
        perDriver = Math.ceil(qty / count);
      } else if (runs.length === 1) {
        perDriver = Math.min(perNode * slots, perDriverW);
        if (!(perDriver > 0)) return null;
        count = Math.ceil(qty / perDriver);
        outputs = Math.ceil(qty / Math.min(perNode, perDriverW));
      } else {
        // each run needs whole outputs of its own; the driver count follows
        runList = runs.map((run) => {
          const x = fit(run);
          const per = Math.min(x.perNode, x.perDriverW);
          return { label: run.label, qty: run.qty, wPer: run.wPer, fvPer: run.fvPer || null, per, outputs: per > 0 ? Math.ceil(run.qty / per) : 0 };
        });
        if (!runList.every((r) => r.per > 0)) return null;
        outputs = runList.reduce((n, r) => n + r.outputs, 0);
        // whole fittings, not watts: 10 x 30W on a 100W driver is 4 drivers of 3, not 3.
        byWatts = perDriverW > 0 ? Math.ceil(qty / perDriverW) : Infinity;
        count = Math.max(Math.ceil(outputs / slots), byWatts);
        perDriver = Math.ceil(qty / count);
      }
      return { perDriver, count, outputs, runList, byWatts, packed };
      };
      // a segment too big for one output rules the type out whatever the totals say
      let r = calc(pieced.length > 0);
      if (!r) return null;
      let bySegments = pieced.length > 0;
      if (pieceGap) { const d = calc(false); if (d && d.count > r.count) { r = d; bySegments = false; } }
      const { perDriver, count, outputs, runList, byWatts, packed } = r;

      const cand = {
        t,
        count,
        perDriver,
        outputs: outputs * ch,
        perNode: !packed && Number.isFinite(perNode) ? perNode : null,
        em: isEmergency(t.typeRef) ? 1 : 0,
        waste: count * t.maxPowerW * keep - totalW,
        spareOutputs: count * (ch > 1 ? t.nodes.reduce((n, x) => n + widthOf(x), 0) : t.nodes.length) - outputs * ch,
        // the inputs behind count, so the page can show its working rather than redo it
        working: {
          keep, maxPowerW: t.maxPowerW, outputs: t.nodes.length, channels: ch, slots,
          maxFvV: node.maxFvV ?? null, maxLoadW: node.maxLoadW ?? null,
          wPer, fvPer: Math.max(...runs.map((r) => r.fvPer)) || null, runs: runs.length,
          mixed,
          fittings,
          segments: pieced.length ? {
            n: pieced.reduce((a, x) => a + x.pieces.length, 0), total: pieceTotal, qty: pieceQty,
            used: bySegments ? 'segments' : 'assessment', issue: pieceIssue,
          } : null,
          packed: packed?.runList ?? null,
          packing: packed?.detail ?? null,
          perNodeFv: Number.isFinite(perNodeFv) ? perNodeFv : null,
          perNodeW: Number.isFinite(perNodeW) ? perNodeW : null,
          perDriverW,
          totalW, runList, byWatts,
        },
        // the limit that actually bound it, in the reader's terms
        limit: packed ? (count > Math.ceil(outputs / slots) ? 'driver W'
          : runs.length > 1 ? 'outputs' : packed.bound)
          : byWatts != null && byWatts > Math.ceil(outputs / slots) ? 'driver W'
          : runList ? 'outputs'
          : perNode * slots <= perDriverW
          ? (perNodeFv <= perNodeW ? 'fV' : 'node W')
          : 'driver W',
      };
      // Fewest drivers is the efficient answer, and a 2-output part usually wins
      // it - two fittings that will not sit in series still sit on one driver,
      // one per output. Early on that is the wrong instinct: it assumes a
      // consolidation the detail design may not follow, so the default is to
      // reach for the simpler single-output part and accept the higher count.
      // Emergency stock is the wrong part, not a less-preferred one, so it
      // outranks the single-output preference: never reach for an EM driver
      // just because it has one output.
      return cand;
    };
    const fits = sizingCandidates(model.inventory, units, allowLocal).map(size).filter(Boolean);
    const pts = [...new Set(group.map((r) => r.positionType).filter(Boolean))];
    const out = (t) => pts.some((p) => ruledOut[p]?.includes(t));
    // A "For" note is exclusive both ways: the driver serves only the types it names,
    // and a named type gets only its noted driver (5452's 24V CV parts differ only by profile).
    // That holds for a noted driver with no ratings yet (TBC) too (Erik, 2026-12-10).
    const notedFor = (p) => noted.some((n) => n.positionTypes.includes(p));
    const byNote = (t) => { const n = noted.find((x) => x.typeRef === t);
      return pts.every((p) => (n ? n.positionTypes.includes(p) : !notedFor(p))); };
    const cands = fits.filter((c) => !out(c.t.typeRef) && byNote(c.t.typeRef));
    // A type whose note names every PositionType on the line is the designer's own
    // pick ("For A2, A6 type's") and comes first. Emergency stock is otherwise
    // always last. Then each mode's rules in turn, and the first rule that tells
    // two apart is also why the loser lost.
    const named = pts.length ? noted.filter((n) => !out(n.typeRef) && pts.every((p) => n.positionTypes.includes(p))) : [];
    const isNamed = (c) => named.some((n) => n.typeRef === c?.t.typeRef);
    // An emergency PositionType (suffix E/Em) is exactly what the EM stock is for, so there it comes first.
    const emLine = pts.length > 0 && pts.every((p) => /Em?$/.test(p));
    const rules = [[(c) => (isNamed(c) ? 0 : 1), 'its driver note names another type'],
      emLine ? [(c) => 1 - c.em, 'not emergency stock'] : RANK.em, ...PICK_BY[pickBy] ?? PICK_BY.single];
    const better = (a, b) => rules.reduce((d, [f]) => d || f(a) - f(b), 0);
    cands.sort(better);
    const auto = cands[0];
    const lostOn = (c) => rules.find(([f]) => f(c) !== f(auto))?.[1] ?? 'tie, listed later';

    // A type forced on this line wins whatever the ranking says - it is how an
    // emergency driver, or a case-by-case call, gets in. One that does not match
    // the fittings is still sized and drawn, but flagged; one that cannot be
    // sized at all leaves the automatic pick in place, also flagged.
    const want = forced[`${zone}|${key}`] ?? null;
    let best = auto;
    let forcedIssue = null;
    let noteIssue = null;
    // A noted type that does not fit is still taken, like a forced one, and flagged.
    // One with nothing to size it on (TBC) is still taken, counted at one fitting per output, and flagged.
    if (named.length && !isNamed(auto)) {
      const n = named[0];
      const t = model.inventory.find((x) => x.typeRef === n.typeRef);
      const c = t && size(t);
      if (c) { c.mismatch = mismatchOf(t, units, allowLocal); best = c; }
      else if (t) {
        const outs = Math.max(1, t.nodes?.length ?? 0);
        best = { t, count: Math.ceil(group.length / Math.max(1, Math.floor(outs / Math.max(1, ch)))), perDriver: null, outputs: outs,
          perNode: null, limit: 'unrated', working: null, waste: 0, spareOutputs: 0, em: isEmergency(t.typeRef) ? 1 : 0 };
        noteIssue = `${n.typeRef} is named for these by its ${n.col} note ("${n.text}") but has no ratings to size on: count assumes one fitting per output`;
      }
    }
    if (want && want !== best?.t.typeRef) {
      const t = model.inventory.find((x) => x.typeRef === want);
      const c = cands.find((x) => x.t.typeRef === want) ?? (t && size(t));
      if (c) {
        if (!cands.includes(c)) c.mismatch = mismatchOf(t, units, allowLocal);
        best = c;
      } else {
        forcedIssue = t ? `${want} cannot take one of these fittings per output` : `${want} is not in the type library`;
      }
    }

    if (!best) {
      unmatched.push({ key, qty, rows: group.map((r) => r.ref),
        positionTypes: [...new Set(group.map((r) => r.positionType).filter(Boolean))], noteIssue,
        fitTypes: fits.map((c) => c.t.typeRef),
        reason: fits.length && fits.every((c) => out(c.t.typeRef)) ? `Every driver that fits these is ruled out in the matrix (${fits.map((c) => c.t.typeRef).join(', ')})`
          : fits.length ? `Driver "For" notes keep every driver that fits these for other types, or these types for a driver that does not fit (${fits.map((c) => c.t.typeRef).join(', ')})`
          : ch > 1 ? `No ElementType in the DesignDB can take these ${ch}-channel fittings (${ch} outputs on one driver)`
          : 'No ElementType in the DesignDB can take these' });
      continue;
    }

    lines.push({
      key,
      typeRef: best.t.typeRef,
      name: best.t.name || '',
      count: best.count,
      qty,
      perDriver: best.perDriver,
      outputs: best.outputs,
      perNode: best.perNode,
      limit: best.limit,
      working: best.working,
      considered: [...(cands.includes(best) ? [] : [best]), ...cands.slice(0, 6)].map((c) => ({
        typeRef: c.t.typeRef, name: c.t.name || '',
        count: c.count, outputs: c.t.nodes?.length ?? 0, spareW: Math.round(c.waste), spareOutputs: c.spareOutputs, em: !!c.em,
        taken: c === best, auto: c === auto, mismatch: c.mismatch ?? null, noted: isNamed(c),
        lostOn: c === auto || !cands.includes(c) ? null : lostOn(c) })),
      fitTypes: fits.map((c) => c.t.typeRef),   // ruled-out ones too: the matrix still shows they fit
      forced: want, forcedIssue, mismatch: best.mismatch ?? null, pieceIssue,
      // taken because a driver note names these fittings ("Use With/For"); a forced type wins over it
      viaNote: want && !forcedIssue ? null : named.find((n) => n.typeRef === best.t.typeRef) ?? null,
      noteIssue,
      // an EM driver on a fitting that is not an E/Em type, because nothing else fit or a note named it; a forced one is deliberate
      emIssue: best.em && !(want && !forcedIssue) ? pts.filter((p) => !/Em?$/.test(p)).join(', ') || null : null,
      loadW: totalW,
      controlGroup: group[0].controlGroup,
      // fittings per ControlGroup, in order, so a patch can name each driver
      groupQty: [...group.reduce((m, r) => m.set(r.controlGroup || '', (m.get(r.controlGroup || '') ?? 0) + r.qty),
        new Map())].sort(([a], [b]) => a.localeCompare(b)),
      // what the driver is actually for, and which assessment rows it answers
      positionTypes: [...new Set(group.map((r) => r.positionType).filter(Boolean))],
      locations: [...new Set(group.map((r) => r.location).filter(Boolean))],
      rows: group.map((r) => r.ref),
    });
  }

  // A type forced on a no-CC/CV line: nothing to size against but watts, so drivers
  // enough for the load at the margin, and at least one.
  const left = [];
  for (const { group, ...u } of skipped) {
    const want = forced[`${zone}|${u.key}`];
    const t = want && u.key.startsWith('no-power-type') && model.inventory?.find((x) => x.typeRef === want);
    if (!t) { left.push(u); continue; }
    const totalW = group.reduce((w, r) => w + r.loadW, 0);
    const perW = (t.maxPowerW ?? 0) * keep;
    lines.push({
      ...u, skipped: undefined, typeRef: t.typeRef, name: t.name || '',
      count: Math.max(1, perW > 0 ? Math.ceil(totalW / perW) : 1),
      limit: 'driver W', working: null, considered: [], fitTypes: [], forced: want,
      forcedIssue: null, mismatch: null, loadW: totalW, controlGroup: group[0].controlGroup,
      groupQty: [...group.reduce((m, r) => m.set(r.controlGroup || '', (m.get(r.controlGroup || '') ?? 0) + r.qty),
        new Map())].sort(([a], [b]) => a.localeCompare(b)),
      locations: [...new Set(group.map((r) => r.location).filter(Boolean))],
    });
  }

  const drivers = lines.reduce((n, l) => n + l.count, 0);
  return { zone, hubRef: all[0]?.hubRef ?? null, lines, unmatched: [...unmatched, ...left], drivers,
    // every row's power, so a hub of feeds or unsized rows doesn't read 0 W
    loadW: all.reduce((w, r) => w + (r.loadW || 0), 0) };
}

// Every hub in the assessment, sized - or just the one asked for.
// The columns an Excel user pivots the assessment on, each under its 100053 and
// 100874 name. Any other column can be added. A filter lists the values left
// out, so a value new to this export is in by default.
export const PIVOT_COLUMNS = [
  ['Link_SecondaryPowerRef'],
  ['Link_SecondaryPowerExtRef'],
  ['ControlTypeRef'],
  ['CC/CV', 'SecondaryPowerType'],
  ['MAX_SecondaryPowerNodes'],
  ['ControlAddressCount', 'Unit_ControlAddressCount'],
];
export const filterValue = (r, col) => r.cols?.[col] ?? '';
export function filterRequirements(requirements, rowFilter) {
  const out = Object.entries(rowFilter ?? {}).filter(([, vs]) => vs?.length);
  if (!out.length) return requirements;
  return requirements.filter((r) => out.every(([f, vs]) => !vs.includes(filterValue(r, f))));
}

// Load check: tried W per PositionType, laid over a copy of the model.
// The design's W per fitting (or per metre) for each PositionType, off the Assessment.
// W and Vf per fitting (per metre where the UoM is 'm'), as the Assessment states them
export function designPerFitting(model) {
  const sum = new Map();
  for (const r of model.requirements ?? []) {
    const o = sum.get(r.positionType) ?? { w: 0, vf: 0, q: 0 };
    sum.set(r.positionType, { w: o.w + r.loadW, vf: o.vf + (r.fvV ?? 0), q: o.q + r.qty });
  }
  return Object.fromEntries([...sum].filter(([pt, o]) => pt && o.q > 0 && o.w > 0)
    .map(([pt, o]) => [pt, { w: o.w / o.q, vf: o.vf > 0 ? o.vf / o.q : null }]));
}

// a session saved before `parts` existed can still be checked if its cable has one PositionType
export const linkParts = (l) => l.parts ?? [{ pt: l.positionType, w: l.loadW ?? 0, fv: l.fvV }];

// trial: { PositionType: { w?, vf? } }, each per fitting
export function withTrialLoads(model, trial) {
  if (!model || !Object.keys(trial ?? {}).length) return model;
  const per = designPerFitting(model);
  const tried = (pt, key) => (Object.hasOwn(trial, pt) && per[pt]?.[key] ? trial[pt][key] : undefined);
  return {
    ...model,
    requirements: (model.requirements ?? []).map((r) => {
      const w = tried(r.positionType, 'w'); const vf = tried(r.positionType, 'vf');
      if (w === undefined && vf === undefined) return r;
      return {
        ...r,
        ...(w !== undefined && { wPer: w, loadW: w * r.qty }),
        ...(vf !== undefined && { fvPer: vf, fvV: vf * r.qty }),
      };
    }),
    // a cable states totals, not a fitting count, so its share scales by new / design
    links: (model.links ?? []).map((l) => {
      const parts = linkParts(l);
      const hit = (key) => parts.some((p) => tried(p.pt, key) !== undefined);
      const total = (key, from) => +parts.reduce((a, p) => {
        const v = tried(p.pt, key);
        return a + (v === undefined ? p[from] ?? 0 : (p[from] ?? 0) * v / per[p.pt][key]);
      }, 0).toFixed(2);
      const w = hit('w'); const vf = hit('vf') && l.fvV != null;
      if (!w && !vf) return l;
      return { ...l, ...(w && { loadW: total('w', 'w') }), ...(vf && { fvV: total('vf', 'fv') }), trial: true };
    }),
  };
}

export function estimate(model, opts, zone) {
  const requirements = filterRequirements(model.requirements || [], opts?.rowFilter);
  if (requirements !== model.requirements) model = { ...model, requirements };
  const zones = zone ? [zone] : [...new Set(requirements.map((r) => r.zone))].sort();
  return zones.map((z) => planFromRequirements(model, z, opts));
}

// What set a line's driver count (`limit` on each line of planFromRequirements),
// in a reader's terms. Shared by the Assessment view and the MCP tool.
export const LIMITS = {
  fV: { label: 'Voltage', blurb: 'Fittings on one output are in series, so their forward voltages add up. The output ran out of voltage before the driver ran out of watts, so the count is set by how many fit on each output.' },
  'node W': { label: 'Output watts', blurb: 'Each output has its own wattage cap, and that ran out before the voltage or the driver total did.' },
  'driver W': { label: 'Driver watts', blurb: "The driver's total wattage, less the spare margin, ran out first. Its outputs had voltage to spare." },
  outputs: { label: 'Outputs', blurb: 'Groups that must stay on separate outputs ran out of outputs before the driver ran out of watts.' },
};

// Why a hub's drivers must not be added to or removed from, or null.
// A cabled hub is a designed hub: nothing in it is touched.
export function hubLock(zone, placed) {
  if (!placed) return null;
  if (!placed[zone]) return 'nocount';
  const rows = Object.values(placed[zone]).flatMap((t) => t.rows ?? []);
  if (rows.some((r) => r.cabled)) return 'cabled';
  return rows.some((r) => r.cabled === null) ? 'unknown' : null;
}

export const LOCKS = {
  cabled: 'drivers are cabled',
  unknown: "can't tell whether its drivers are cabled (update the overlay)",
  nocount: "the DesignDB's drivers for it aren't loaded",
};

// The estimate against the drivers the DesignDB already places in the same hubs, per driver type.
// add and remove are summed hub by hub, and are nothing for a locked hub.
export function compareDesign(zones, placed) {
  const by = new Map();
  const row = (t, label) => by.get(t) ?? by.set(t, { typeRef: t, label, estimate: 0, design: 0, add: 0, remove: 0 }).get(t);
  for (const z of zones) {
    const here = new Map();
    const at = (t, label) => here.get(t) ?? here.set(t, { label, d: 0 }).get(t);
    for (const l of z.lines) {
      const label = `${l.typeRef}${l.name ? ` ${l.name}` : ''}`;
      row(l.typeRef, label).estimate += l.count;
      at(l.typeRef, label).d += l.count;
    }
    for (const [t, { label, n }] of Object.entries(placed?.[z.zone] ?? {})) {
      row(t, label).design += n;
      at(t, label).d -= n;
    }
    if (hubLock(z.zone, placed)) continue;
    for (const [t, { label, d }] of here) row(t, label)[d > 0 ? 'add' : 'remove'] += Math.abs(d);
  }
  return [...by.values()].sort((a, b) => a.typeRef.localeCompare(b.typeRef));
}

export const changeWords = ({ add, remove }) => [add && `Add ${add}`, remove && `Remove ${remove}`].filter(Boolean).join(', ') || 'None';

// What a patch may take out: per unlocked hub and type, the drivers over the
// estimate and the rows that would go. Nothing is taken from a hub with a line
// that couldn't be sized, nor while a filter hides assessment rows (`blocked`):
// either way the estimate is short, and the surplus is not real.
export function removals(zones, placed, blocked = null) {
  const seen = new Map();
  for (const hub of Object.values(placed ?? {})) {
    for (const t of Object.values(hub)) for (const r of t.rows) seen.set(r.ref, (seen.get(r.ref) ?? 0) + 1);
  }
  return zones.filter((z) => placed && !hubLock(z.zone, placed)).flatMap((z) => compareDesign([z], placed)
    .filter((r) => r.remove)
    .map((r) => {
      const why = blocked ?? (z.unmatched?.length ? 'the hub has fittings that could not be sized' : null);
      const omit = [];
      const requantify = [];
      let left = r.remove;
      for (const e of why ? [] : [...placed[z.zone][r.typeRef].rows].reverse()) {
        // a Ref that names several rows, or none yet, can't be found safely in the sheet
        if (!left || e.ref === PLACEHOLDER_REF || seen.get(e.ref) > 1) continue;
        if (e.quantity <= left) omit.push(e.ref);
        else requantify.push({ ref: e.ref, quantity: e.quantity - left });
        left -= Math.min(e.quantity, left);
      }
      const n = r.remove - (why ? r.remove : left);
      return { key: `${z.zone}|${r.typeRef}`, zone: z.zone, label: r.label, n, surplus: r.remove, omit, requantify,
        why: why ?? (left ? 'some rows have a placeholder or repeated Ref' : null) };
    }));
}
