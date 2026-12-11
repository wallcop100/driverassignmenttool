// The Assessment as a workbook, to read rather than to edit: the assessment as
// it came in, then one sheet per variation (12V CV Single Colour DALI, 350mA CC
// Tuneable DALI, ...) laid out like a pivot - each hub, its lines under it, and
// the arithmetic behind each count. Approved hubs are green. byHub turns the
// pivot round: a sheet per hub, its variations under it, approved tabs green.
//
// SheetJS community edition cannot write fills, so the OOXML is written here
// and only zipped by SheetJS (its CFB container).
import Papa from 'papaparse';
import { changeWords, channelClass, compareDesign, ESTIMATE_WARNING, hubLock, LIMITS, LOCKS } from './assessment/sizing.js';

const n2 = (n) => (n == null ? n : +(+n).toFixed(2));

// "500mA CC Tuneable DALI" - the same split the sizing makes, in words
export function variationOf(r) {
  const power = r?.powerType === 'CC' ? `${Math.round((r.currentA ?? 0) * 1000)}mA CC`
    : r?.powerType === 'CV' ? `${n2(r.voltageV ?? 0)}V CV` : 'No CC/CV';
  const cls = r && channelClass(r);
  const colour = cls === 'tunable' ? 'Tuneable'
    : cls === 'multi' ? `${Math.max(r.nodes || 0, r.addressCount || 0)}-Channel` : 'Single Colour';
  return [power, colour, r?.controlType || 'No control'].join(' ');
}

// CV before CC, smallest first, as people list them
const variationOrder = (r) => [r?.powerType === 'CV' ? 0 : r?.powerType === 'CC' ? 1 : 2,
  r?.powerType === 'CC' ? r.currentA ?? 0 : r?.voltageV ?? 0];

// The count in one line of arithmetic: what one driver holds, then how many.
export function workingText(l) {
  const note = l.viaNote ? `Use With/For: ${l.viaNote.col} "${l.viaNote.text}"; ` : '';
  return note + countText(l) + (l.noteIssue ? `; ${l.noteIssue}` : '')
    + (l.emIssue ? `; emergency driver on ${l.emIssue}, not an E/Em type` : '');
}
function countText(l) {
  const w = l.working;
  if (!w) return l.forced ? `Forced ${l.typeRef}, sized on watts: ${n2(l.loadW)}W → ${l.count}` : '';
  const m = w.keep !== 1 ? `×${n2(w.keep)}` : '';
  const then = `⌈${n2(l.qty)} ÷ ${l.perDriver}⌉ = ${l.count}`;
  if (w.packed || w.runList) {
    const outs = Math.ceil(l.outputs / (w.channels || 1));
    const byOut = Math.ceil(outs / w.slots);
    const s = `${w.packed ? 'packed: ' : ''}⌈${outs} outputs ÷ ${w.slots}/driver⌉ = ${byOut}`;
    return byOut === l.count ? s : `${s}; ${n2(w.totalW)}W needs ${l.count}`;
  }
  const out = w.slots > 1 ? ` × ${w.slots} = ${l.perDriver}/driver` : '/driver';
  if (l.limit === 'fV') return `⌊${n2(w.maxFvV)}fV${m} ÷ ${n2(w.fvPer)}fV⌋ = ${w.perNodeFv}${w.slots > 1 ? '/output' : ''}${out}; ${then}`;
  if (l.limit === 'node W') return `⌊${n2(w.maxLoadW)}W${m} ÷ ${n2(w.wPer)}W⌋ = ${w.perNodeW}${w.slots > 1 ? '/output' : ''}${out}; ${then}`;
  return `⌊${n2(w.maxPowerW)}W${m} ÷ ${n2(w.wPer)}W⌋ = ${w.perDriverW}/driver; ${then}`;
}

const HEAD = ['Hub', 'Control groups', 'Locations', 'Position types', 'Qty', 'Load (W)', 'Driver', 'Drivers', 'Per driver', 'Limited by', 'Working'];
const WIDTHS = [18, 26, 26, 18, 9, 11, 28, 10, 12, 14, 52];
const B = 1; const G = 2; const BG = 3; // bold, green, bold green

const hubLabel = (z) => (z.hubRef && z.hubRef !== z.zone ? `${z.zone} (${z.hubRef})` : z.zone);

// One sheet's rows: each cell is a value or { v, s } with a style index.
// By driver type the sheet is one variation, grouped by hub; byHub flips it: one hub, grouped by variation.
// other: the by-hub book's catch-all, many small hubs grouped by hub, each line saying its variation.
function pivotRows(name, entries, approved, { byHub = false, other = false, placed = null } = {}) {
  const oneHub = byHub && !other;
  const signed = oneHub && approved.has(entries[0]?.z.zone);
  const rows = [[{ v: name, s: signed ? BG : B }]];
  const groups = new Map();
  for (const e of entries) {
    const k = oneHub ? e.variation : e.z.zone;
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  const total = (es, k) => n2(es.reduce((a, e) => a + (e.l[k] ?? 0), 0));
  const drivers = entries.filter((e) => !e.unmatched);
  const n = groups.size;
  const d = total(drivers, 'count');
  const ds = `${d} driver${d === 1 ? '' : 's'}`;
  rows.push([oneHub ? `${ds} in ${n} variation${n === 1 ? '' : 's'}.${signed ? ' This hub is approved.' : ''}`
    : `${ds} across ${n} hub${n === 1 ? '' : 's'}${other ? ': LE and Local hubs, and hubs with one line' : ''}. Approved hubs are green.`], []);
  rows.push((oneHub ? ['Variation', ...HEAD.slice(1)] : other ? ['Hub / variation', ...HEAD.slice(1)] : HEAD).map((v) => ({ v, s: B })));
  const head = rows.length;
  for (const [k, es] of groups) {
    const ok = approved.has(es[0].z.zone);
    const s = ok ? BG : B;
    rows.push([{ v: oneHub ? k : hubLabel(es[0].z), s }, ...Array(9).fill({ v: '', s: s & G }), { v: ok ? 'Approved' : '', s: s & G }]);
    for (const { l, unmatched, variation } of es) {
      const groups = l.groupQty ? l.groupQty.map(([g]) => g).filter(Boolean) : [];
      rows.push([other ? variation : '', groups.join(', '), (l.locations ?? []).join(', '), (l.positionTypes ?? []).join(', '), n2(l.qty), n2(l.loadW),
        unmatched ? '-' : `${l.typeRef}${l.name ? ` ${l.name}` : ''}`, unmatched ? '' : l.count, unmatched ? '' : l.perDriver,
        unmatched ? '' : LIMITS[l.limit]?.label ?? l.limit, unmatched ? [l.reason, l.noteIssue].filter(Boolean).join('; ') : workingText(l)]);
    }
  }
  rows.push([{ v: 'Total', s: B }, '', '', '', { v: total(entries, 'qty'), s: B }, { v: total(entries, 'loadW'), s: B },
    '', { v: total(drivers, 'count'), s: B }]);

  // the bill of drivers, split by whether the hub is signed off
  const by = new Map();
  for (const { z, l } of drivers) {
    const k = `${l.typeRef}${l.name ? ` ${l.name}` : ''}`;
    const t = by.get(k) ?? [0, 0];
    t[approved.has(z.zone) ? 0 : 1] += l.count;
    by.set(k, t);
  }
  // the sheet's hubs against what the DesignDB already places there: the estimate, then add or remove
  if (byHub && placed) {
    const diff = compareDesign([...new Set(entries.map((e) => e.z))], placed);
    if (diff.length) {
      rows.push([], [{ v: 'Drivers by type', s: B }, '', '', '', '', '', { v: 'Driver', s: B }, { v: 'Estimate', s: B },
        { v: 'In DesignDB', s: B }, { v: 'Add / remove', s: B }]);
      for (const r of diff) rows.push(['', '', '', '', '', '', r.label, r.estimate, r.design, changeWords(r)]);
      for (const z of new Set(entries.map((e) => e.z))) {
        const lock = hubLock(z.zone, placed);
        if (lock) rows.push(['', '', '', '', '', '', `${hubLabel(z)} left alone: ${LOCKS[lock]}`]);
      }
    }
  } else if (by.size) {
    rows.push([], [{ v: 'Drivers by type', s: B }, '', '', '', '', '', { v: 'Driver', s: B }, { v: 'Approved', s: B },
      { v: 'Not yet', s: B }, { v: 'Total', s: B }]);
    for (const [k, [a, b]] of [...by].sort()) rows.push(['', '', '', '', '', '', k, a, b, a + b]);
  }
  rows.push([], [ESTIMATE_WARNING]);
  return { rows, head, widths: WIDTHS, filter: `A${head}:K${head}`, tab: signed ? 'FF63BE7B' : null };
}

const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c])
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const col = (i) => (i < 26 ? '' : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + (i % 26));

function sheetXml({ rows, head, widths, filter, tab }) {
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => {
    const { v, s } = c != null && typeof c === 'object' ? c : { v: c, s: 0 };
    const a = `r="${col(ci)}${ri + 1}"${s ? ` s="${s}"` : ''}`;
    if (v == null || v === '') return s ? `<c ${a}/>` : '';
    return typeof v === 'number' && Number.isFinite(v) ? `<c ${a}><v>${v}</v></c>`
      : `<c ${a} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<sheetPr>${tab ? `<tabColor rgb="${tab}"/>` : ''}<pageSetUpPr fitToPage="1"/></sheetPr>` // printed one page wide
    + (head ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${head}" topLeftCell="A${head + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : '')
    // an empty <cols/> is invalid OOXML: Excel offers to "recover" and drops the sheet
    + (widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '')
    + `<sheetData>${body}</sheetData>${filter ? `<autoFilter ref="${filter}"/>` : ''}`
    + '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>'
    + '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>';
}

// Excel's rules: 31 characters, none of []:*?/\, unique ignoring case
function sheetNames(names) {
  const seen = new Set();
  return names.map((n) => {
    const base = n.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sheet';
    let name = base;
    for (let i = 2; seen.has(name.toLowerCase()); i += 1) name = `${base.slice(0, 31 - String(i).length - 1)} ${i}`;
    seen.add(name.toLowerCase());
    return name;
  });
}

// hub Ref or ExtRef -> its type (LE1, PSUHUB-D, ...), from the assessment's own columns
function hubTypes(text) {
  const out = new Map();
  for (const r of Papa.parse(text ?? '', { header: true, skipEmptyLines: true }).data) {
    const t = r.Link_SecondaryPowerTypeRef;
    if (!t) continue;
    for (const k of [r.Link_SecondaryPowerRef, r.Link_SecondaryPowerExtRef]) if (k) out.set(k, t);
  }
  return out;
}

// The assessment as the user gave it, numbers as numbers
function rawRows(text) {
  // a resumed session keeps the model, not the CSV it came from
  if (!text) return [['The assessment as given is not in a resumed session. Load the hub again to include it.']];
  const data = Papa.parse(text ?? '', { skipEmptyLines: true }).data;
  return data.map((r, i) => r.map((v) => (i === 0 ? { v, s: B }
    : v !== '' && /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i.test(v.trim()) ? Number(v) : v)));
}

// The settings the counts were made under, and the rules the engine always applies,
// so a reader can tell a design decision from an assumption.
const PICK = { single: 'Single output', fewest: 'Fewest drivers', spareOutputs: 'Spare outputs' };
function assumptionRows(o = {}) {
  const pick = o.pickBy ?? (o.preferSingleOutput === false ? 'fewest' : 'single');
  const apart = (drv, out, dflt) => ((drv ?? dflt) ? 'Per driver' : out ? 'Per output' : 'May share');
  const forced = Object.entries(o.forced ?? {});
  const rows = [
    [{ v: 'Assumptions', s: B }], [],
    ['Settings used for this export'],
    ['Area', 'Rule', 'Setting', 'What it means'].map((v) => ({ v, s: B })),
    ['Keep separate', 'ControlGroups', apart(o.restrictControlGroup, true, true),
      'A ControlGroup is dimmed as one. Per driver: one group per driver. Per output: always, since an output cannot carry two groups.'],
    ['Keep separate', 'Fitting types', apart(o.splitByType, o.nodeSplitByType, true),
      'Per driver: different PositionTypes never share a driver. Per output: they may share a driver, one type per output.'],
    ['Keep separate', 'Rooms', apart(o.splitByLocation, o.nodeSplitByLocation, false),
      'Per driver: a driver serves one room. Per output: one room per output.'],
    ['Keep separate', 'Own line', [...new Set(o.ownLine ?? [])].join(', ') || 'Default',
      'PositionTypes ending E or Em (emergency) get a line of their own; the types listed are toggled against that.'],
    ['Choice', 'Pick driver by', PICK[pick] ?? pick, 'Which type wins when several fit. Emergency stock loses, except on an emergency (E/Em) PositionType, where it wins.'],
    ['Choice', 'Spare margin', `${Math.round((o.margin ?? 0.05) * 100)}%`, 'Every driver and output is filled to the rest of its rating.'],
    ['Choice', 'Local drivers', o.allowLocal ? 'Allowed' : 'Left out', 'Switched, unaddressed stock.'],
    ['Choice', 'Forced types', forced.length ? `${forced.length} line${forced.length === 1 ? '' : 's'}` : 'None',
      forced.map(([k, t]) => `${k.split('|')[0]}: ${t}`).join('; ')],
    [],
    ['Rules the engine always applies'],
    ['Area', 'Rule', '', 'What it means'].map((v) => ({ v, s: B })),
    ['Matching', 'Power type', '', 'CC fittings only on CC drivers, CV on CV.'],
    ['Matching', 'Current / voltage', '', 'CC current within 10% of the driver\'s; CV voltage within 0.5V. A fitting with no current or voltage set is not checked, so it matches any driver of its power type.'],
    ['Matching', 'Control type', '', 'Must be the same as the driver\'s (DALI with DALI). A blank never matches.'],
    ['Matching', 'Driver ratings', '', 'A type needs its power type, current or voltage, and max power filled in to be considered.'],
    ['Tuneable', 'What counts', '', 'Two power nodes (MAX_SecondaryPowerNodes = 2), or two control addresses. More than two is multi-channel.'],
    ['Tuneable', 'Pooling', '', 'Tuneable rows pool by the Keep separate settings like single colour, but a tuneable set is one address, so only fittings in the same ControlGroup share one.'],
    ['Tuneable', 'Channels', '', 'Every channel of a fitting goes on the same driver. A paired output (OP.1-2, e.g. DualDrive 562/A) is one set; otherwise each set is one output per channel, floor(outputs ÷ channels) per driver.'],
    ['Tuneable', 'Channel sizing', '', 'Each channel is sized for the whole fitting\'s watts and fV, since one channel may be the only one lit. The driver\'s watts count the fitting once.'],
    ['Skipped', 'No CC/CV', '', 'Rows with no CC or CV SecondaryPowerType are listed but not sized.'],
    ['Skipped', 'No power', '', 'Rows with SumPower 0 need no driver.'],
    ['Linear', 'Metres', '', 'Strip is counted in whole metres per output: room for 1.5m counts as 1m.'],
  ];
  return { rows, head: 0, widths: [14, 20, 16, 100], filter: null };
}

// The sheets as data: [{ name, rows, head, widths, filter }]. Exported for the tests.
// zones: api.estimate() for every hub; requirements: model.requirements; approved: Set of hub labels;
// options: the estimate's settings, for the Assumptions sheet; byHub: a sheet per hub instead of per variation;
// placed: { [hub]: { [typeRef]: { label, n } } } drivers the DesignDB already has, or null when it was not loaded.
export function estimateSheets({ assessment, zones, requirements, approved = new Set(), options = {}, byHub = false, placed = null }) {
  const byRef = new Map((requirements ?? []).map((r) => [r.ref, r]));
  const groups = new Map();
  for (const z of zones) {
    for (const [l, unmatched] of [...z.lines.map((l) => [l, false]), ...z.unmatched.map((l) => [l, true])]) {
      const r = byRef.get(l.rows?.[0]);
      const name = variationOf(r);
      if (!groups.has(name)) groups.set(name, { order: variationOrder(r), entries: [] });
      // an unmatched line carries only its rows; the rest comes from them
      const rs = (l.rows ?? []).map((x) => byRef.get(x)).filter(Boolean);
      const uniq = (k) => [...new Set(rs.map((x) => x[k]).filter(Boolean))].sort();
      groups.get(name).entries.push({ z, unmatched, variation: name, local: r?.controlType === 'LOCAL', l: { loadW: rs.reduce((a, x) => a + (x.loadW ?? 0), 0),
        locations: uniq('location'), groupQty: uniq('controlGroup').map((g) => [g]), ...l } });
    }
  }
  const raw = rawRows(assessment);
  const vars = [...groups].sort(([a, x], [b, y]) => x.order[0] - y.order[0] || x.order[1] - y.order[1] || a.localeCompare(b));
  // by hub: the same entries, variation order kept, regrouped per hub in the estimate's hub order.
  // LE and Local hubs, and hubs of one line, share an Other tab (Erik: a job has 150+ hubs).
  let pages = vars.map(([n, { entries }]) => [n, entries, false]);
  if (byHub) {
    const leHub = hubTypes(assessment);
    const all = zones.map((z) => [hubLabel(z), vars.flatMap(([, { entries }]) => entries.filter((e) => e.z === z))]).filter(([, es]) => es.length);
    const small = ([, es]) => es.length === 1 || es.every((e) => e.local) || /^LE/i.test(leHub.get(es[0].z.zone) ?? leHub.get(es[0].z.hubRef) ?? '');
    const rest = all.filter(small).flatMap(([, es]) => es);
    pages = [...all.filter((p) => !small(p)).map(([n, es]) => [n, es, false]), ...(rest.length ? [['Other', rest, true]] : [])];
  }
  const names = sheetNames(['Assessment', 'Design vs estimate', ...pages.map(([n]) => n), 'Assumptions']);
  return [
    { name: names[0], rows: raw, head: 1, widths: (raw[0] ?? []).map(() => 14), filter: raw[0] ? `A1:${col(raw[0].length - 1)}1` : null },
    { name: names[1], ...designRows(zones, placed) },
    ...pages.map(([n, entries, other], i) => ({ name: names[i + 2], ...pivotRows(n, entries, approved, { byHub, other, placed }) })),
    { name: names[names.length - 1], ...assumptionRows(options) },
  ];
}

// Each hub whose drivers differ from what the DesignDB already places there, and why any is left alone.
function designRows(zones, placed) {
  const rows = [[{ v: 'Design vs estimate', s: B }]];
  const widths = [26, 52, 10, 12, 14];
  if (!placed) {
    rows.push(['The DesignDB\'s hubs were not loaded, so there is nothing to compare. Attach the DesignDB and export again.']);
    return { rows, widths };
  }
  const line = (r, lock) => [r.label, r.estimate, r.design, lock ? `Left alone: ${LOCKS[lock]}` : changeWords(r)];
  const head = (a) => [a, 'Driver', 'Estimate', 'In DesignDB', 'Add / remove'].map((v) => ({ v, s: B }));
  const differ = zones.map((z) => [z, compareDesign([z], placed).filter((r) => r.estimate !== r.design)]).filter(([, rs]) => rs.length);
  rows.push(['What the estimate needs against the drivers the DesignDB already places in the same hub.'], [], head(`Hubs that differ: ${differ.length} of ${zones.length}`));
  for (const [z, rs] of differ) rs.forEach((r, i) => rows.push([i ? '' : hubLabel(z), ...line(r, hubLock(z.zone, placed))]));
  return { rows, widths, head: 4 };
}

const STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFC6EFCE"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '<xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

// The .xlsx bytes (Uint8Array).
export async function estimateWorkbook(input) {
  const sheets = estimateSheets(input);
  const { CFB } = await import('xlsx');
  const ns = 'http://schemas.openxmlformats.org';
  const rel = `${ns}/officeDocument/2006/relationships`;
  const parts = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + `<Types xmlns="${ns}/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
      + '</Types>',
    '_rels/.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}/package/2006/relationships">`
      + `<Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets>`
      + sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
      + '</sheets><definedNames>'
      + sheets.map((s, i) => (s.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${s.name.replace(/'/g, "''")}'!$${s.filter.replace(/([A-Z]+)(\d+)/g, '$1$$$2').replace(':', ':$')}</definedName>` : '')).join('')
      + '</definedNames></workbook>',
    'xl/_rels/workbook.xml.rels': `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}/package/2006/relationships">`
      + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
      + `<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': STYLES,
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)])),
  };
  const zip = CFB.utils.cfb_new();
  const enc = new TextEncoder();
  for (const [p, x] of Object.entries(parts)) CFB.utils.cfb_add(zip, p, enc.encode(x));
  return new Uint8Array(CFB.write(zip, { fileType: 'zip', type: 'array' }));
}
