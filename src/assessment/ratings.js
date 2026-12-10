import { readCsv } from '../core/csv.js';

// Driver ElementType ratings: parsing the Driver/Node Restrictions strings and
// the type library, and whether a fitting's power fingerprint fits a driver.

export const CURRENT_TOLERANCE = 0.10;

// Tolerant of spacing and case around the separator. The strict form
// (/(\d+)W(\s\|\s(\d+)([AV]))?/) silently produced powerType:null on "180W|24V"
// or "180W | 24v", which reads downstream as "driver type undeclared" - the
// driver then matches nothing in the inventory and its cables report "nowhere
// to go". Exporters vary here; a whitespace difference must not look like
// missing data.
// mA is accepted and normalised to amps. The cells hold amps (schema page 137573)
// and so does this app, but the ref, the datasheets and half the humans say
// milliamps, so "50W | 350mA" turns up. It used to fail the unit group and read
// as "driver type undeclared" - which now means the type is refused for sizing
// and quietly disappears from the catalogue. Same class of bug as the spacing
// one above: a notation difference must not look like missing data.
const DRIVER_RE = /(?<Watts>\d+(\.\d+)?)\s*W(\s*\|\s*(?<Value>\d+(\.\d+)?)\s*(?<Unit>m?[AV]))?/i;
const NODE_FV_RE = /(?<FV>\d+(\.\d+)?)\s*fV/i;
const NODE_W_RE = /(?<W>\d+(\.\d+)?)\s*W/i;

// ---- helpers ----
export const num = (v) => {
  if (v == null || String(v).trim() === '') return null;
  const f = Number(v);
  return Number.isNaN(f) ? null : f;
};
export const g = (n) => (Number.isInteger(n) ? String(n) : String(+n.toFixed(6)));
export const s = (v) => (v == null ? '' : String(v).trim());


// ---- parsing ----
export function parseDriverRestrictions(raw) {
  const m = DRIVER_RE.exec(raw || '');
  if (!m) return { powerType: null, maxPowerW: null, currentA: null, outputVoltageV: null };
  const watts = Number(m.groups.Watts);
  const { Value } = m.groups;
  const Unit = m.groups.Unit?.toUpperCase(); // case-insensitive match above
  if (Unit === 'A') return { powerType: 'CC', maxPowerW: watts, currentA: Number(Value), outputVoltageV: null };
  if (Unit === 'MA') return { powerType: 'CC', maxPowerW: watts, currentA: Number(Value) / 1000, outputVoltageV: null };
  if (Unit === 'V') return { powerType: 'CV', maxPowerW: watts, currentA: null, outputVoltageV: Number(Value) };
  if (Unit === 'MV') return { powerType: 'CV', maxPowerW: watts, currentA: null, outputVoltageV: Number(Value) / 1000 };
  return { powerType: null, maxPowerW: watts, currentA: null, outputVoltageV: null };
}

export function parseNodeRestrictions(raw) {
  const w = NODE_W_RE.exec(raw || '');
  const fv = NODE_FV_RE.exec(raw || '');
  return { maxLoadW: w ? Number(w.groups.W) : null, maxFvV: fv ? Number(fv.groups.FV) : null };
}

// ---- driver type library ----
// The per-hub export carries no "Driver Restrictions": the hub rows name an
// ElementTypeRef and the ratings live in a type library exported once. This
// parses that library into inventory-shaped entries, joined on ElementTypeRef.
//
// Two row shapes are accepted, because the tool does not get to pick the
// exporter's: one row per type+Node (same shape as the form CSV, node limits
// per row), or one row per type with a channel count. Anything without a Node
// column is treated as the latter.
const TYPE_ESSENTIAL = ['ElementTypeRef'];
const channelCount = (row) => {
  const n = num(row.Channels ?? row.Nodes ?? row.NodeCount ?? row.ChannelCount);
  return n && n > 0 ? Math.floor(n) : 1;
};

// A library may state the ElementTypes columns outright instead of the composed
// "Driver Restrictions" string, and when it does they win - the composed form is
// order-dependent and loses the rating whenever a driver-level fV sits between
// the watts and it:
//
//   "50W | 0.35A"        -> CC, 50W, 0.35A
//   "50W | 55fV | 0.35A" -> undeclared
//
// which is one of the ways a type ends up unusable for sizing.
const hasExplicit = (row) => ['MaxPower(W)', 'CurrentRange', 'OutputVoltage(V)']
  .some((c) => num(row[c]) != null);

function explicitRatings(row) {
  const maxPowerW = num(row['MaxPower(W)']);
  const currentA = num(row.CurrentRange);
  const outputVoltageV = num(row['OutputVoltage(V)']);
  const powerType = currentA != null ? 'CC' : outputVoltageV != null ? 'CV' : null;
  const rating = powerType === 'CC' ? `${g(currentA)}A`
    : powerType === 'CV' ? `${g(outputVoltageV)}V` : null;
  return {
    powerType,
    maxPowerW,
    currentA: powerType === 'CC' ? currentA : null,
    outputVoltageV: powerType === 'CV' ? outputVoltageV : null,
    // composed for export, where the form CSV still carries the string form - 
    // and composed in the order that survives a round trip
    driverRestrictions: maxPowerW == null ? ''
      : `${g(maxPowerW)}W${rating ? ` | ${rating}` : ''}`,
  };
}

function explicitNode(row) {
  const maxLoadW = num(row['NodeMaxPower(W)']);
  const maxFvV = num(row['NodeMaxForwardVoltage(fV)']);
  return { maxLoadW, maxFvV };
}

// [label, ...CSV columns it may arrive under]
const NOTE_COLUMNS = [['Details', 'Details'], ['ExtRef', 'ExtRef'], ['Internal notes', 'InternalNotesText'],
  ['External notes', 'ExternalNotesText'], ['Description', 'Description'], ['Name', 'ElementTypeName', 'Name', 'TypeName']];

export function parseTypes(text) {
  const { rows } = readCsv(text, TYPE_ESSENTIAL, 'Driver Type CSV');
  const types = new Map();
  for (const row of rows) {
    const typeRef = s(row.ElementTypeRef);
    if (!typeRef) continue;
    const node = s(row.Node);
    const explicit = hasExplicit(row);
    if (!types.has(typeRef)) {
      const d = explicit ? explicitRatings(row) : parseDriverRestrictions(row['Driver Restrictions']);
      const nodeStr = s(row['Node Restrictions']);
      types.set(typeRef, {
        typeRef,
        name: s(row.ElementTypeName ?? row.Name ?? row.TypeName),
        powerType: d.powerType, maxPowerW: d.maxPowerW,
        currentA: d.currentA, outputVoltageV: d.outputVoltageV,
        undetermined: d.maxPowerW == null,
        driverRestrictions: explicit ? d.driverRestrictions : s(row['Driver Restrictions']),
        nodeRestrictions: nodeStr || composeNodeRestrictions(explicit ? explicitNode(row) : {}),
        ballast: num(row.BallastCountPerUoM),
        controlType: s(row.ControlType) || null,
        // free text that may say which PositionTypes it is for (see useFor.js), most deliberate first
        notes: NOTE_COLUMNS.map(([col, ...keys]) => ({ col, text: s(keys.map((k) => row[k]).find((v) => s(v))) }))
          .filter((n) => n.text),
        nodes: [],
      });
    }
    const t = types.get(typeRef);
    const n = explicit ? explicitNode(row) : parseNodeRestrictions(row['Node Restrictions']);
    // Parameters names the outputs ({<OP.1-2} is ONE node carrying two) where no Node column does
    const named = node ? [node] : s(row.Parameters).replace(/[{}<\s]/g, '').split(',').filter((x) => /^OP\./.test(x));
    if (named.length) {
      for (const nm of named) if (!t.nodes.some((x) => x.name === nm)) t.nodes.push({ name: nm, ...n });
    } else if (!t.nodes.length) {
      for (let i = 1; i <= channelCount(row); i += 1) t.nodes.push({ name: `OP.${i}`, ...n });
    }
  }
  return [...types.values()].sort((a, b) => a.typeRef.localeCompare(b.typeRef));
}

const composeNodeRestrictions = (n) => [
  n.maxLoadW != null ? `${g(n.maxLoadW)}W` : null,
  n.maxFvV != null ? `${g(n.maxFvV)}fV` : null,
].filter(Boolean).join(' | ');

export function fingerprintCompatible(link, driver) {
  if (driver.undetermined) return true;
  if (link.powerType && driver.powerType && link.powerType !== driver.powerType) return false;
  if (driver.powerType === 'CC' && link.currentA && driver.currentA
    && Math.abs(link.currentA - driver.currentA) / driver.currentA > CURRENT_TOLERANCE) return false;
  if (driver.powerType === 'CV' && link.voltageV && driver.outputVoltageV
    && Math.abs(link.voltageV - driver.outputVoltageV) > 0.5) return false;
  return true;
}
