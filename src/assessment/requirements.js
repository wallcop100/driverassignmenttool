import { readCsv } from '../core/csv.js';
import { num, s } from './ratings.js';

// ---- requirement assessment (DJ 100053) ----
// At tender stage there are Positions and no Links, so nothing exists to assign.
// DJ 100053 "Control Requirement Assessment (for SP Positions)" rolls the
// fittings up per secondary-power destination and gives, per group, a quantity
// and the totals for it.
//
// A row is NOT a cable: it is N fittings that happen to share a hub, a
// ControlGroup and a fitting type. It carries the same field names a link does,
// so fingerprintCompatible and pickType work on it unchanged - plus `qty`, and
// the per-unit values that make it divisible across drivers.
const ASSESSMENT_ESSENTIAL = ['Link_SecondaryPowerRef', 'SumPower'];

// Link_SecondaryPowerRef is the hub's Position Ref (P5014), while cables and
// drivers key on its label - Pullzone, COALESCE(ExtRef,Ref) (3FA). `zoneAlias`
// maps the one to the other, so a hub's requirements land on the same hub as its
// cables rather than on a second hub named after its Ref.
export function parseAssessment(text, zoneAlias = {}) {
  const { rows } = readCsv(text, ASSESSMENT_ESSENTIAL, 'Requirement Assessment CSV');
  const out = [];
  rows.forEach((row, i) => {
    const ref = s(row.Link_SecondaryPowerRef);
    if (!ref) return;                        // 100053 already drops these; belt and braces
    // BestRef = COALESCE(ExtRef, Ref): DJ 100874 sends the ExtRef, 100053 only the Ref
    const best = s(row.Link_SecondaryPowerExtRef) || ref;
    const zone = zoneAlias[best] || zoneAlias[ref] || best;
    const qty = num(row.SumQuantity) ?? 1;
    if (qty <= 0) return;                    // a parent replaced by its own children
    // DJ 100874 renamed CC/CV, CV_Voltage, CC_Current, ControlAddressCount; 0 there means n/a
    const pt = s(row['CC/CV'] ?? row.SecondaryPowerType);
    const pos = (v) => { const n = num(v); return n ? n : null; };
    const loadW = num(row.SumPower) ?? 0;
    const fvV = num(row.SumVf);
    out.push({
      ref: `R${i + 1}`,                      // requirements are not patched; the ref is for bookkeeping
      zone,
      hubRef: ref,                           // the Position Ref, which is what Elements.ContextRef takes
      qty,
      loadW,
      fvV,
      currentA: row.CC_Current != null ? num(row.CC_Current) : pos(row.PositionCurrent),
      voltageV: row.CV_Voltage != null ? num(row.CV_Voltage) : pos(row.PositionVoltage),
      powerType: pt === 'CC' || pt === 'CV' ? pt : null,
      controlGroup: s(row.ControlGrouptext),
      location: s(row.LocationName),
      positionType: s(row.PositionTypeRef),
      // The PositionType's UoM: 'm' for linear, blank for a counted fitting. Only
      // sent from overlay V1.14; without it a quantity is a plain count.
      uom: s(row.UoM) || null,
      controlType: s(row.ControlTypeRef),
      addressCount: num(row.ControlAddressCount ?? row.Unit_ControlAddressCount),
      nodes: num(row.MAX_SecondaryPowerNodes),
      // +ve / -ve terminals: 1/2 is common-anode tunable white, 2/2 two separate channels
      posNodes: num(row['SecondaryPowerNodes_+ve']),
      negNodes: num(row['SecondaryPowerNodes_-ve']),
      // every column as exported, so the estimate can be filtered on any of them like a pivot
      cols: Object.fromEntries(Object.entries(row).map(([k, v]) => [k, s(v)])),
      // per fitting - what actually has to fit on a node
      wPer: loadW / qty,
      fvPer: fvV == null ? null : fvV / qty,
    });
  });
  if (!out.length) throw new Error('Requirement Assessment CSV: no rows with a secondary power destination');
  return out;
}
