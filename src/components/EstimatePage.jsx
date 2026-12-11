import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../api.js';
import { listSessions } from '../persist.js';
import { compareEstimate, ESTIMATE_WARNING, compareDesign, hubLock, LOCKS, changeWords, removals, isFeed, estimatePatchRows, filterRequirements, filterValue, PIVOT_COLUMNS, generateEstimatePatch, estimatePatchTypes, isOwnLine, channelClass, channelsOf, isDriverType, resolveSpec, zoneViews, withTrialLoads, LIMITS, noteTargets, modelPositionTypes } from '../engine.js';
import { effectiveDrivers } from '../state.js';
import { ratingsOf } from '../typeFaults.js';
import { openReport } from '../bugReports.js';
import { isEmbedded } from '../embed.js';
import { hash } from '../core/errorId.js';
import KebabMenu from './KebabMenu.jsx';
import { LoadCheckBanner, LoadCheckDialog, loadTypes } from './LoadCheck.jsx';
import NewTypeDialog from './NewTypeDialog.jsx';
import Tooltip from './Tooltip.jsx';
import ViewToggle from './ViewToggle.jsx';

// Tender estimate - Positions rolled up by DJ 100053, no links and no drivers.
// There is nothing to assign here, so there is no tray and no bins: the question
// is only how many drivers of what, per hub, and the answer is a count you can
// patch in as Elements.

const fmt = (n) => (n == null ? null : (Number.isInteger(n) ? n : +n.toFixed(1)));

// Why a count is what it is, in the terms someone will argue with it in.
// the wording lives with the sizing (LIMITS) so the MCP tool says the same thing
const LIMIT_ICON = { fV: 'horizontal_align_right', 'node W': 'horizontal_align_right', 'driver W': 'horizontal_align_right', outputs: 'call_split' };
const LIMIT = Object.fromEntries(Object.entries(LIMITS).map(([k, v]) => [k, { ...v, icon: LIMIT_ICON[k] }]));

// line flags are icons; the only chips are the driver ElementType and the PositionTypes
// Material Symbols only, not in the Material Icons font this app ships
const SYMBOL = {
  horizontal_align_right: 'M760-160v-640h80v640h-80ZM480-280l-56-56 104-104H120v-80h408L424-624l56-56 200 200-200 200Z',
  tonality_2: 'M480-80q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm40-718v636q121-15 200.5-106T800-480q0-121-79.5-212T520-798Zm-80 38v-38q-30 5-59 13.5T326-760h114Zm0 120v-40H230q-8 9-14 19t-12 21h236Zm0 120v-40H170l-4 20-4 20h278Zm0 120v-40H162l4 20 4 20h270Zm0 120v-40H204q6 11 12 21t14 19h210Zm0 118v-38H326q26 16 55 24.5t59 13.5Zm80-318Z',
  instant_mix: 'M200-160v-280h-80v-80h240v80h-80v280h-80Zm0-440v-200h80v200h-80Zm160 0v-80h80v-120h80v120h80v80H360Zm80 440v-360h80v360h-80Zm240 0v-120h-80v-80h240v80h-80v120h-80Zm0-280v-360h80v360h-80Z',
};
// supplied marks: E in a triangle = emergency, orange asterisk = feed
const MARK = {
  // symbol_E on Material's 24 grid: teal triangle border, white inside, black E
  emergency: ['0 0 24 24', <>
    <path fill="#08a8ac" d="M12 1.5 23 21H1z" />
    <path fill="#fff" d="M12 5.6 19.56 19H4.44z" />
    <path fill="#000" d="M9.6 10.4h4.6v1.5h-3v1.4h2.7v1.4h-2.7v1.4h3v1.5H9.6z" />
  </>],
  feed: ['0 0 407 351', <path fill="#ff8200" d="M180 44H230V142L315 93L340 136L255 185L304 271L261 296L205 199L149 296L106 271L155 185L70 136L95 93L180 142Z" />],
};
const Icon = ({ name, cls, label }) => (MARK[name]
  ? <svg className={`est-ico est-svg ${cls}`} viewBox={MARK[name][0]} role="img" aria-label={label}>{MARK[name][1]}</svg>
  : SYMBOL[name]
  ? <svg className={`est-ico est-svg ${cls}`} viewBox="0 -960 960 960" role="img" aria-label={label}><path d={SYMBOL[name]} fill="currentColor" /></svg>
  : <span className={`material-icons est-ico ${cls}`} role="img" aria-label={label}>{name}</span>);
const PtChips = ({ pts }) => <span className="est-pills">{(pts?.length ? pts : ['-']).map((pt) => <span key={pt} className="est-pill est-pill-pt">{pt}</span>)}</span>;

const PICK_LABEL = { single: 'Single output', fewest: 'Fewest drivers', spareOutputs: 'Spare outputs' };

// [driver pref, output pref, label, singular, what ticking it means]
const SEPARATE = [
  ['restrictControlGroup', null, 'ControlGroups', 'ControlGroup', ['A ControlGroup is dimmed and switched as one.',
    ['Per driver:', 'a driver carries one ControlGroup.'],
    ['Per output:', 'always - an output is dimmed as one, so it can never carry two, though a 2-output driver can serve two groups.']]],
  ['splitByType', 'nodeSplitByType', 'Fitting types', 'fitting type', [
    ['Per driver:', 'fittings of different PositionTypes never share a driver.'],
    ['Per output:', 'never share an output, though a driver may carry one type per output.']]],
  ['splitByLocation', 'nodeSplitByLocation', 'Rooms', 'room', [
    ['Per driver:', 'a driver only serves one room.'],
    ['Per output:', 'each output serves one room, though a driver may serve one room per output.']]],
];
const PICK_INFO = ['Which driver type wins when several fit.',
  ['Single output:', 'the simplest part, leaving consolidation to the detail design.'],
  ['Fewest drivers:', 'the most efficient.'],
  ['Spare outputs:', 'room for fittings added late.'],
  'Emergency stock always loses.'];

// Load against the whole rating, the spare margin hatched at the end, so the
// bar's full width is the driver's real capacity (8WQAAN).
const LoadBar = ({ load, rated, keep }) => (
  <div className="est-bar">
    <i style={{ width: `${Math.min(100, Math.round((load / rated) * 100))}%` }} />
    {keep < 1 && <b className="est-spare" style={{ width: `${Math.round((1 - keep) * 100)}%` }} />}
  </div>
);

// What the shown hubs' estimate needs against the drivers the DesignDB already places there.
// Folded to one line by default: the totals are what you look for, the types when they differ.
function DesignVsEstimate({ zones, state, dispatch }) {
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState(0);
  const [msg, setMsg] = useState(null);
  const input = useRef(null);
  const placed = useMemo(() => api.placedByHub(zones), [zones, read]);
  if (!zones.length) return null;
  // a resumed session keeps the model but not the DesignDB's hub rows, unless the browser still lets it re-read the file
  const attach = async (file) => {
    if (!file) return;
    setMsg('Reading…');
    try {
      const model = await api.attachDesignDb(file, state.presets);
      if (model) dispatch({ type: 'SET_MODEL', model });
      setRead((n) => n + 1);
      setMsg(null);
    } catch (e) {
      setMsg(e.message);
    }
  };
  if (!placed) {
    return (
      <div className="small text-secondary mt-2">
        Design vs estimate: the DesignDB's hubs aren't loaded, so there is nothing to compare.
        {!isEmbedded() && <>
          {' '}<button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => input.current?.click()}>Attach the DesignDB</button>
          <input ref={input} type="file" accept=".xlsx,.xlsm" hidden onChange={(e) => { attach(e.target.files[0]); e.target.value = ''; }} />
          {msg && <> {msg}</>}
        </>}
      </div>
    );
  }
  const diff = compareDesign(zones, placed);
  const total = diff.reduce((n, r) => ({ add: n.add + r.add, remove: n.remove + r.remove }), { add: 0, remove: 0 });
  const locked = zones.filter((z) => hubLock(z.zone, placed));
  return (
    <div className="mt-2 small">
      <button type="button" className="pv-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="est-caret">{open ? '▾' : '▸'}</span>
        <strong>Design vs estimate</strong>{zones.length > 1 ? ` (${zones.length} hubs)` : ''}: {total.add || total.remove ? changeWords(total).toLowerCase() : locked.length ? 'nothing to patch' : 'the DesignDB matches the estimate'}
        {locked.length > 0 && ` (${locked.length === zones.length && zones.length === 1 ? 'left alone' : `${locked.length} left alone`}: ${[...new Set(locked.map((z) => LOCKS[hubLock(z.zone, placed)]))].join('; ')})`}
      </button>
      {open && (
        <table className="table table-sm w-auto mt-1 mb-0">
          <thead><tr><th>Driver</th><th className="text-end">Estimate</th><th className="text-end">In DesignDB</th><th>Add / remove</th></tr></thead>
          <tbody>
            {diff.map((r) => (
              <tr key={r.typeRef} className={r.add || r.remove ? '' : 'text-secondary'}>
                <td>{r.label}</td><td className="text-end">{r.estimate}</td><td className="text-end">{r.design}</td><td>{changeWords(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

const Info = ({ text }) => (
  <Tooltip content={text}>
    <span className="material-icons est-info" tabIndex={0} aria-label={[text].flat(2).join(' ')}>info_outline</span>
  </Tooltip>
);

// How the patch lays out its rows. The choice is a pref, so it sticks across
// hubs and sessions; the preview is the rows the patch will append, as named.
const ROW_MODES = [
  [false, 'One row per type per hub', 'Quantity is the driver count. The Name lists every ControlGroup the row covers.'],
  [true, 'One row per driver', 'Quantity 1 each. Each Name lists the ControlGroups that driver carries - dealt out in order when groups share drivers.'],
];

// A tick approves the hub's estimate as it stands. Once that estimate changes, the tick is cleared.
// The Filter is left out: narrowing the view isn't a change to a hub's drivers.
const hubSig = (z) => hash(JSON.stringify(estimatePatchRows([z], { perDriver: false })));
function useApproval(model, opts, zone, approvedHubs, dispatch) {
  const [sigs, setSigs] = useState({});
  const unfiltered = JSON.stringify({ ...opts, rowFilter: null });
  useEffect(() => {
    let stale = false;
    api.estimate(JSON.parse(unfiltered), zone).then((e) => !stale && setSigs(Object.fromEntries(e.map((z) => [z.zone, hubSig(z)]))));
    return () => { stale = true; };
  }, [model, unfiltered, zone]);
  useEffect(() => {
    const stale = Object.keys(sigs).filter((h) => h in approvedHubs && approvedHubs[h] !== sigs[h]);
    if (stale.length) dispatch({ type: 'APPROVE_HUB', sigs: Object.fromEntries(stale.map((h) => [h, null])), on: false });
  }, [sigs, approvedHubs]);
  const approved = useMemo(() => new Set(Object.keys(sigs).filter((h) => approvedHubs[h] === sigs[h])), [sigs, approvedHubs]);
  const approve = (hubs, on) => dispatch({ type: 'APPROVE_HUB', sigs: Object.fromEntries(hubs.map((h) => [h, sigs[h]])), on });
  return [approved, approve];
}

// The hubs a standalone patch covers: the ones approved on the page, all of them, or one.
const SCOPES = [['selected', 'Selected hubs'], ['all', 'All hubs'], ['one', 'One hub']];

// `others`: hubs saved in this branch+set (overlay only), ticked into the same patch.
// Standalone, the whole job is estimated and the scope picks the hubs out of it.
function PatchDialog({ opts, zone, others, perDriver, onPerDriver, onCopy, onClose, model, presets,
  approvedHubs, dispatch, scopePref, onScope }) {
  const standalone = !isEmbedded();
  const [estimates, setEstimates] = useState([]);
  const [picked, setPicked] = useState(() => new Set(others.map((s) => s.key)));
  useEffect(() => {
    let stale = false;
    (standalone ? api.estimate(opts)
      : Promise.all([api.estimate(opts, zone), api.estimateHubs(others.filter((s) => picked.has(s.key)), opts)])
        .then(([here, more]) => [...here, ...more]))
      .then((e) => !stale && setEstimates(e));
    return () => { stale = true; };
  }, [JSON.stringify(opts), zone, picked]);
  // routed to one hub, that hub; otherwise the last choice, or the approved hubs when there are any
  const [approved, onApprove] = useApproval(model, opts, null, approvedHubs, dispatch);
  const [scope, setScope] = useState(() => (zone ? 'one' : Object.keys(approvedHubs).length ? scopePref ?? 'selected' : scopePref === 'one' ? 'one' : 'all'));
  const hubs = estimates.map((z) => z.zone);
  const [oneHub, setOneHub] = useState(zone ?? null);
  const only = oneHub ?? hubs[0];
  const chosen = !standalone ? estimates
    : estimates.filter((z) => scope === 'all' || (scope === 'one' ? z.zone === only : approved.has(z.zone)));
  const have = api.placedByHub(chosen, Object.fromEntries(others.filter((s) => s.hubText)
    .flatMap((s) => s.zones.map((h) => [h, s.hubText]))));
  const rows = estimatePatchRows(chosen, { perDriver, have });
  const locked = chosen.filter((z) => hubLock(z.zone, have));
  const gone = removals(chosen, have, opts.rowFilter && Object.values(opts.rowFilter).some((v) => v?.length) ? 'a filter is hiding assessment rows' : null);
  // removals are opt-in: nothing leaves the design unless ticked here
  const [removing, setRemoving] = useState(() => new Set());
  const ticked = gone.filter((r) => r.n && removing.has(r.key));
  const omit = ticked.flatMap((r) => r.omit);
  const requantify = ticked.flatMap((r) => r.requantify);
  const toggleRemove = (key) => setRemoving((p) => { const n = new Set(p); if (!n.delete(key)) n.add(key); return n; });
  const types = estimatePatchTypes(chosen, { model, presets }).length;
  const pick = (v) => { setScope(v); onScope(v); };
  const tick = (key) => setPicked((p) => { const n = new Set(p); if (!n.delete(key)) n.add(key); return n; });

  return (
    <div className="nt-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="fd-dialog est-patch" role="dialog" aria-label="Copy Elements patch">
        <div className="fd-head">
          <b>Copy Elements patch</b>
          <button className="btn btn-sm btn-link ms-auto p-0" onClick={onClose}>close</button>
        </div>
        <fieldset className="est-patch-modes">
          <legend>Rows</legend>
          {ROW_MODES.map(([v, label, help]) => (
            <label key={label}>
              <input type="radio" name="patch-rows" checked={perDriver === v} onChange={() => onPerDriver(v)} />
              <span><b>{label}</b><small>{help}</small></span>
            </label>
          ))}
        </fieldset>
        {standalone && (
          <fieldset className="est-patch-modes">
            <legend>Hubs</legend>
            {SCOPES.map(([v, label]) => (
              <Fragment key={v}>
                <label>
                  <input type="radio" name="patch-hubs" checked={scope === v} onChange={() => pick(v)} />
                  <span><b>{label}</b>
                    {v === 'selected' && scope !== 'selected' && <small>{hubs.filter((h) => approved.has(h)).length} of {hubs.length} approved</small>}
                    {v === 'all' && <small>{hubs.length} hub{hubs.length === 1 ? '' : 's'}</small>}
                  </span>
                  {v === 'one' && scope === 'one' && (
                    <select className="form-select form-select-sm est-patch-one" value={only ?? ''} aria-label="Hub"
                      onChange={(e) => setOneHub(e.target.value)}>
                      {hubs.map((h) => <option key={h} value={h}>{h}</option>)}
                    </select>
                  )}
                </label>
                {v === 'selected' && scope === 'selected' && (
                  <details className="est-patch-hubs">
                    <summary>{hubs.filter((h) => approved.has(h)).length} of {hubs.length} approved</summary>
                    <div className="est-patch-list">
                      <div className="est-patch-all">
                        <button type="button" className="btn btn-sm btn-link p-0" onClick={() => onApprove(hubs, true)}>All</button>
                        {' · '}
                        <button type="button" className="btn btn-sm btn-link p-0" onClick={() => onApprove(hubs, false)}>None</button>
                      </div>
                      {hubs.map((h) => (
                        <label key={h}>
                          <input type="checkbox" checked={approved.has(h)} onChange={() => onApprove([h])} />
                          <span>{h}</span>
                        </label>
                      ))}
                    </div>
                  </details>
                )}
              </Fragment>
            ))}
          </fieldset>
        )}
        {others.length > 0 && (
          <fieldset className="est-patch-modes">
            <legend>Hubs</legend>
            <label><input type="checkbox" checked disabled /><span><b>{zone ?? 'This hub'}</b></span></label>
            {others.map((s) => (
              <label key={s.key}>
                <input type="checkbox" checked={picked.has(s.key)} onChange={() => tick(s.key)} />
                <span><b>{s.zones.join(', ')}</b></span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="est-patch-preview">
          <table className="table table-sm mb-0">
            <thead><tr><th>Name</th><th>ElementType</th><th>ContextRef</th><th>Quantity</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}><td>{r.name || <em className="text-secondary">blank</em>}</td>
                  <td><code>{r.typeRef}</code></td><td>{r.contextRef}</td><td>{r.quantity}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        {(!have || locked.length > 0 || gone.length > 0) && (
          <div className="est-patch-notes small">
            {!have && <p className="text-danger">The DesignDB's drivers aren't loaded, so this adds the whole estimate, on top of any already there.</p>}
            {gone.length > 0 && <>
              <p>More in the design than the estimate needs. Tick to remove:</p>
              {gone.map((r) => (
                <label key={r.key} className="d-block">
                  <input type="checkbox" disabled={!r.n} checked={!!r.n && removing.has(r.key)} onChange={() => toggleRemove(r.key)} />{' '}
                  {r.zone}: remove {r.n || r.surplus} × {r.label}
                  {r.why && <em className="text-secondary"> ({r.n ? `${r.surplus - r.n} stay: ` : 'stays: '}{r.why})</em>}
                </label>
              ))}
            </>}
            {Object.entries(LOCKS).map(([why, words]) => {
              const hit = locked.filter((z) => hubLock(z.zone, have) === why).map((z) => z.zone);
              return hit.length > 0 && <p key={why} className="mb-1">{hit.length} hub{hit.length === 1 ? '' : 's'} left alone, {words}: {hit.join(', ')}</p>;
            })}
          </div>
        )}
        <div className="fd-foot">
          <span className="est-meta">{standalone && scope === 'selected' && !chosen.length ? 'Approve hubs to patch them' : <>
            {rows.length} row{rows.length === 1 ? '' : 's'}{standalone && ` from ${chosen.length} hub${chosen.length === 1 ? '' : 's'}`} appended, each needing a Ref{omit.length + requantify.length > 0 && `, ${omit.length} removed${requantify.length ? `, ${requantify.length} reduced` : ''}`}
            {types > 0 && ` · ${types} driver type${types === 1 ? '' : 's'} added or changed`}</>}</span>
          <button className="btn btn-sm btn-primary ms-auto" onClick={() => onCopy(generateEstimatePatch(chosen, { perDriver, model, presets, have, omit, requantify }))}
            disabled={!rows.length && !ticked.length}>Copy patch</button>
        </div>
      </div>
    </div>
  );
}

export default function EstimatePage({ state, dispatch, zone, trial, setTrial }) {
  const { prefs } = state;
  // Load check: what is shown reads `model`, what is patched or exported reads `state.model`.
  const trying = Object.keys(trial);
  const model = useMemo(() => withTrialLoads(state.model, trial), [state.model, trial]);
  const [zones, setZones] = useState([]);
  const [matrixOpen, setMatrixOpen] = useState(false);
  const [loadsOpen, setLoadsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(null);
  const [patchOpen, setPatchOpen] = useState(false);

  const opts = {
    restrictControlGroup: prefs.restrictControlGroup,
    splitByType: prefs.splitByType,
    splitByLocation: prefs.splitByLocation,
    nodeSplitByType: prefs.nodeSplitByType,
    nodeSplitByLocation: prefs.nodeSplitByLocation,
    pickBy: prefs.pickBy ?? (prefs.preferSingleOutput === false ? 'fewest' : 'single'),
    allowLocal: prefs.allowLocal,
    margin: prefs.margin,
    forced: state.forcedTypes,
    ownLine: state.ownLine,
    ruledOut: state.ruledOut,
    // the pivot filters an Excel user would set; the overlay sends one hub's rows already
    rowFilter: isEmbedded() ? null : state.rowFilter,
  };
  const [approved, approve] = useApproval(state.model, opts, zone, state.approvedHubs, dispatch);
  // the matrix spans every hub of the job, whichever hub this page is on
  const [jobZones, setJobZones] = useState(null);
  useEffect(() => {
    if (!matrixOpen) { setJobZones(null); return undefined; }
    let stale = false;
    api.estimate(opts, null, model).then((z) => !stale && setJobZones(z)).catch((e) => setError(e.message));
    return () => { stale = true; };
  }, [matrixOpen, zones]);
  useEffect(() => {
    let stale = false;
    api.estimate(opts, zone, model).then((z) => !stale && setZones(z)).catch((e) => setError(e.message));
    return () => { stale = true; };
  }, [model, zone, prefs.restrictControlGroup, prefs.splitByType, prefs.splitByLocation,
      prefs.nodeSplitByType, prefs.nodeSplitByLocation, prefs.allowLocal, prefs.pickBy, prefs.preferSingleOutput, prefs.margin, state.forcedTypes, state.ownLine, state.ruledOut, state.rowFilter]);

  // Overlay: hubs estimated in other frames of this branch+set, not this one.
  const otherHubs = useMemo(() => {
    if (!patchOpen) return [];
    const here = new Set((model.requirements || []).map((r) => r.zone));
    return listSessions().map((s) => ({ ...s, zones: [...new Set((s.model.requirements || []).map((r) => r.zone))] }))
      .filter((s) => s.zones.some((z) => !here.has(z)));
  }, [patchOpen, model]);

  const setPref = (p) => dispatch({ type: 'SET_PREFS', prefs: p });
  // the options bar and the pivot header both stick; the header sits under the bar, whatever height it wraps to
  const barRef = useRef(null);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => el.parentElement.style.setProperty('--est-bar-h', `${el.offsetHeight}px`));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const marginPct = Math.round((prefs.margin ?? 0) * 100);

  // hub by hub: only standalone over the whole job - the overlay already sends one hub
  const canStep = !isEmbedded() && !zone && zones.length > 1;
  const [hubAt, setHubAt] = useState(0);
  const at = Math.min(hubAt, zones.length - 1);
  // stepping, every figure is the shown hub's (JZAJZ7)
  const stepped = canStep && prefs.hubByHub ? zones[at]?.zone : null;
  const placed = useMemo(() => api.placedByHub(zones), [zones, model]);
  const totals = useMemo(() => {
    const byType = new Map();
    let drivers = 0;
    let unmatched = 0;
    let skipped = 0;
    for (const z of stepped ? zones.filter((x) => x.zone === stepped) : zones) {
      drivers += z.drivers;
      for (const u of z.unmatched) if (u.feed) continue; else if (u.skipped) skipped += u.qty; else unmatched += u.qty;
      for (const l of z.lines) byType.set(l.typeRef, (byType.get(l.typeRef) ?? 0) + l.count);
    }
    return { drivers, unmatched, skipped, byType: [...byType.entries()].sort() };
  }, [zones, stepped]);

  // Beside the hub's actual drivers, per type - only for one hub that has any.
  // An estimate-only hub has nothing to compare, and saying "0 in the hub" for
  // every type would read as a fault.
  const views = zone ? zoneViews(model, zone) : null;
  const compare = useMemo(() => {
    if (!zone || !views?.cables) return null;
    const hub = effectiveDrivers(model, state.addedDrivers, state.deletedDrivers).filter((d) => d.zone === zone);
    // nothing to compare against yet - silence, not a match or a fault
    if (!hub.length) return null;
    return compareEstimate(zones.find((z) => z.zone === zone), hub);
  }, [model, zone, zones, state.addedDrivers, state.deletedDrivers, views?.cables]);

  // A quantity is a count unless its PositionType states a UoM - 'm' for linear.
  // A line can sum rows of several types, so it only takes a unit they all share.
  const reqByRef = useMemo(() => new Map((model.requirements || []).map((r) => [r.ref, r])), [model]);
  const amount = (qty, refs) => {
    const units = new Set((refs ?? []).map((ref) => reqByRef.get(ref)?.uom ?? null));
    if (units.size > 1) return `${fmt(qty)} (mixed units)`;
    const [unit] = units;
    return unit ? `${fmt(qty)} ${unit}` : `qty ${fmt(qty)}`;
  };
  // '25 W per m' for strip, '25 W each' for a counted fitting (BERMQB)
  const unitOf = (refs) => {
    const units = new Set((refs ?? []).map((ref) => reqByRef.get(ref)?.uom ?? null));
    return units.size === 1 ? [...units][0] : null;
  };
  // the pivot's figures, from the assessment rows themselves
  const rowsOf = (refs) => (refs ?? []).map((ref) => reqByRef.get(ref)).filter(Boolean);
  const powerOf = (refs) => rowsOf(refs).reduce((n, r) => n + (r.loadW ?? 0), 0);
  // series volts of every CC fitting; none on CV, so no total
  const fvLabel = (refs) => {
    const rs = rowsOf(refs).filter((r) => r.fvPer != null);
    return rs.length ? `${fmt(rs.reduce((n, r) => n + r.fvPer * r.qty, 0))} V` : '–';
  };
  // a line serving several groups sits under all of them together: the driver is shared
  const cgOf = (l) => l.groupQty?.map(([g]) => g || '-').join(', ') || l.controlGroup
    || [...new Set(rowsOf(l.rows).map((r) => r.controlGroup || '-'))].join(', ') || '-';
  const [notSized, setNotSized] = useState(false);
  const groupsOf = (z) => {
    const m = new Map();
    const add = (l, unmatched) => {
      const cg = cgOf(l);
      if (!m.has(cg)) m.set(cg, { cg, g: `${z.zone}#${cg}`, items: [] });
      m.get(cg).items.push({ l, k: `${z.zone}|${l.key}`, unmatched });
    };
    // "not sized" in the header filters straight to those lines (XH36LA)
    if (!notSized) z.lines.forEach((l) => add(l, false));
    z.unmatched.filter((u) => !notSized || (u.skipped && !u.feed)).forEach((u) => add(u, true));
    return [...m.values()];
  };
  const unmatchedLabel = (skipped = false) => {
    const byUnit = new Map();
    for (const z of zones) {
      if (stepped && z.zone !== stepped) continue;
      for (const u of z.unmatched.filter((x) => !x.feed && !!x.skipped === skipped)) {
        for (const ref of u.rows ?? []) {
          const r = reqByRef.get(ref);
          if (r) byUnit.set(r.uom ?? '', (byUnit.get(r.uom ?? '') ?? 0) + r.qty);
        }
      }
    }
    return [...byUnit].map(([unit, q]) => (unit ? `${fmt(q)} ${unit}` : `qty ${fmt(q)}`)).join(' + ');
  };

  // scoped to one hub when routed from the landing page, whole job otherwise
  const rows = zone || stepped ? model.requirements.filter((r) => r.zone === (zone || stepped)) : model.requirements;
  // a filter is only offered for a column this export has; values counted over the scope
  const columns = useMemo(() => [...new Set(rows.flatMap((r) => Object.keys(r.cols ?? {})))], [rows]);
  const pivots = PIVOT_COLUMNS.map((names) => names.find((c) => columns.includes(c))).filter(Boolean);
  const filters = opts.rowFilter ? [...new Set([...pivots, ...Object.keys(opts.rowFilter)])].map((col) => {
    const n = new Map();
    for (const r of rows) n.set(filterValue(r, col), (n.get(filterValue(r, col)) ?? 0) + 1);
    return [col, [...n].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))];
  }) : [];
  const filtersOn = Object.values(opts.rowFilter ?? {}).filter((vs) => vs?.length).length;
  const [bar, setBar] = useState(null); // which toolbar menu is open
  useEffect(() => {
    if (!bar) return undefined;
    const onDoc = (e) => { if (!e.target.closest?.('.hub-menuwrap')) setBar(null); };
    const onKey = (e) => { if (e.key === 'Escape') setBar(null); };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); window.removeEventListener('keydown', onKey); };
  }, [bar]);
  // fixed to the viewport, so a short page can't clip a menu inside its scroller (report 4Y859E)
  const [barAt, setBarAt] = useState(null);
  const menuAt = barAt && { position: 'fixed', top: barAt.bottom + 6, left: Math.min(barAt.left, window.innerWidth - 300),
    maxHeight: window.innerHeight - barAt.bottom - 16, overflowY: 'auto' };
  const menuButton = (id, icon, label, badge) => (
    <button type="button" className={`hub-tb ${bar === id ? 'is-open' : ''}`} aria-expanded={bar === id}
      onClick={(e) => { setBarAt(e.currentTarget.getBoundingClientRect()); setBar((o) => (o === id ? null : id)); }}>
      <span className="material-icons">{icon}</span>{label}
      {badge ? <span className="badge text-bg-primary">{badge}</span> : null}
      <span className="material-icons caret">expand_more</span>
    </button>
  );
  // the header's figures count what the Filter keeps, like the totals do (3LD8AJ)
  const kept = filterRequirements(rows, opts.rowFilter);
  const hiddenRows = rows.length - kept.length;
  const posTypes = new Set(kept.map((r) => r.positionType).filter(Boolean));
  const hubCount = new Set(kept.map((r) => r.zone)).size;
  // a line opens to its rows, and its rows to the arithmetic behind the count
  const [open, setOpen] = useState(() => new Set());
  // one working at a time, in a dialog: several open inline was too busy (report TZY2VC)
  const [working, setWorking] = useState(null);
  const [newFor, setNewFor] = useState(null); // an unmatched lot's rows, for New type for these
  // the driver type select stays out of the way until asked for from ⋮ (SSCMMX)
  const [forcing, setForcing] = useState(null);
  // one driver type for every line a PositionType is on (5SVFZX)
  const [forcingPt, setForcingPt] = useState(null);
  // every PositionType against every driver type, as the engine sized them: edits in bulk
  // now and then, so it is not wallpaper (5KEFGM)
  // a nudge on one open in three: either the note flashes, or (7SKR2E) it asks to be agreed to first
  const [nudge] = useState(() => { const r = Math.random(); return r < 1 / 3 ? 'flash' : r < 2 / 3 ? 'confirm' : null; });
  const flash = nudge === 'flash';
  const [agreed, setAgreed] = useState(nudge !== 'confirm');
  const toggle = (set, k) => set((p) => { const n = new Set(p); if (!n.delete(k)) n.add(k); return n; });
  // A generated LE position (_GENERATIVE-LEn-m) is one fitting each, so it is one hub row per type, not one per fitting
  const groupLE = (zs) => {
    const out = []; const le = new Map();
    for (const z of zs) {
      const m = /^_GENERATIVE-(LE[\w-]*?)-\d+$/.exec(z.zone);
      if (!m) { out.push(z); continue; }
      if (!le.has(m[1])) { const g = { ...z, zone: `${m[1]} local equipment`, drivers: 0, loadW: 0, lines: [], unmatched: [], n: 0 }; le.set(m[1], g); out.push(g); }
      const g = le.get(m[1]); g.n++; g.drivers += z.drivers; g.loadW += z.loadW;
      g.lines.push(...z.lines.map((l) => ({ ...l, key: `${z.zone}|${l.key}` })));
      g.unmatched.push(...z.unmatched.map((u) => ({ ...u, key: `${z.zone}|${u.key}` })));
    }
    for (const g of le.values()) g.zone = `${g.zone} (${g.n} points, one fitting each)`;
    return out;
  };
  const shown = groupLE(canStep && prefs.hubByHub ? zones.slice(at, at + 1) : zones).filter((z) => !notSized || groupsOf(z).length);
  // Total Power / Total Forward Voltage: hidden unless asked for from the header's ⋮
  const showP = !!prefs.pvPower;
  const showV = !!prefs.pvFv;
  const showN = !!prefs.pvName;   // Driver Name, beside Driver Type (RDTQNJ)
  const showC = prefs.pvCtl !== false; // Control Type, shown unless turned off
  // click a header to sort the hubs and the groups in each, again to reverse; ⋮ resets (95QTPK)
  const [sort, setSort] = useState(null);
  const keyOf = ({ cg, items }, col) => {
    const refs = items.flatMap((i) => i.l.rows ?? []);
    const m = items.filter((i) => !i.unmatched);
    const types = [...new Set(m.map((i) => i.l.typeRef))];
    return {
      name: cg, power: powerOf(refs), fv: rowsOf(refs).reduce((n, r) => n + (r.fvPer ?? 0) * r.qty, 0),
      type: types.join(', '), dname: types.map(nameOf).join(', '),
      ctl: [...new Set(rowsOf(refs).map((r) => r.controlType).filter(Boolean))].join(', '),
      count: m.reduce((n, i) => n + i.l.count, 0), limit: items.length === 1 ? items[0].l.limit ?? '' : '',
    }[col];
  };
  const hubKey = (z, col) => ({ name: z.zone, power: z.loadW, count: z.drivers })[col];
  const cmp = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b
    : String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true }));
  const sorted = (list, key) => (!sort || !list.length || key(list[0], sort.col) === undefined ? list
    : [...list].sort((a, b) => cmp(key(a, sort.col), key(b, sort.col)) * sort.dir));
  const Th = ({ col, className, children }) => (
    <th className={className} aria-sort={sort?.col === col ? (sort.dir > 0 ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="pv-sort" onClick={() => setSort((o) => ({ col, dir: o?.col === col ? -o.dir : 1 }))}>
        {children}{sort?.col === col && <span className="material-icons">{sort.dir > 0 ? 'arrow_upward' : 'arrow_downward'}</span>}
      </button>
    </th>
  );
  const lineKeys = shown.flatMap((z) => groupsOf(z).flatMap(({ g, items }) => [g, ...items.map((i) => i.k)]));

  // the line's rows are one channelClass (the engine splits on it), so one chip says it all
  const ChannelIcon = ({ refs }) => {
    const r = (refs ?? []).map((ref) => reqByRef.get(ref)).find(Boolean);
    const c = r ? channelClass(r) : null;
    if (!c) return null;
    const ch = channelsOf(r);
    const label = `${c === 'multi' ? 'Colour' : 'Tunable'} · ${ch} ch`;
    return (
      <Tooltip content={[[c === 'multi' ? 'Colour change' : 'Tunable', ''],
        ch > 1 ? `${ch} channels per fitting: one output each, all on one driver` : 'Check the channels by hand',
        `+ve ${r.posNodes ?? '-'} · −ve ${r.negNodes ?? '-'}${r.posNodes === 1 && r.negNodes > 1 ? ' (common +)' : ''}`,
        `ControlAddressCount ${r.addressCount ?? '-'}`]}>
        <span className={`est-ch est-ch-${c}`} tabIndex={0}>
          <Icon name={c === 'multi' ? 'instant_mix' : 'tonality_2'} label={label} />{label}
        </span>
      </Tooltip>
    );
  };
  // ControlType badges, coloured as Kaizen's Bootstrap badges page (134871)
  const CT_BG = { dali: '#ce2121', phase: '#487dcd', switch: '#921caa', local: '#e97100', dmx: '#e72ea0' };
  const CtBadges = ({ refs }) => {
    const cts = [...new Set((refs ?? []).map((ref) => reqByRef.get(ref)?.controlType).filter(Boolean))];
    return cts.map((ct) => <span key={ct} className="est-ct" style={{ background: CT_BG[ct.toLowerCase()] ?? '#64748b' }}>{ct.toUpperCase()}</span>);
  };

  const RowTable = ({ refs }) => {
    const rs = refs.map((ref) => reqByRef.get(ref)).filter(Boolean);
    const hasFv = rs.some((r) => r.fvPer > 0);
    // a driver kept to one ControlGroup says it once, on the line
    const showCg = !prefs.restrictControlGroup;
    return (
    <table className="est-rowtable">
      <thead><tr>{showCg && <th>ControlGroup</th>}<th>PositionType</th><th>Room</th><th className="text-end">Qty × W each</th>{hasFv && <th className="text-end">Qty × fV each</th>}<th>Drive</th><th /></tr></thead>
      <tbody>
        {rs.map((r) => {
          const part = resolveSpec(r.positionType);
          const u = r.uom ? ` ${r.uom}` : '';
          return (
            <tr key={r.ref} data-code={r.ref}>
              {showCg && <td className="est-mono">{r.controlGroup}</td>}
              <td className="est-type">{r.positionType}{part && <small>{part.name}</small>}</td>
              <td>{r.location}</td>
              <td className="est-load">{fmt(r.qty)}{u} × {fmt(r.wPer)} W{r.uom ? `/${r.uom}` : ''} = <b>{fmt(r.loadW)} W</b>{Object.hasOwn(trial, r.positionType) && <span className="est-trial">checking</span>}</td>
              {hasFv && <td className="est-load">{r.fvPer > 0 && <>{fmt(r.qty)}{u} × {fmt(r.fvPer)} V{r.uom ? `/${r.uom}` : ''} = <b>{fmt(r.qty * r.fvPer)} V</b></>}</td>}
              <td>
                <span className={`est-drive is-${(r.powerType ?? '').toLowerCase()}`}>
                  {!r.powerType ? 'no CC/CV' : r.powerType === 'CV' ? `CV ${r.voltageV ?? ''} V`
                    : `CC ${r.currentA != null ? `${Math.round(r.currentA * 1000)} mA` : '?'}${r.fvPer != null ? ` · ${fmt(r.fvPer)} V` : ''}`}
                </span>
              </td>
              <td className="text-end">
                <KebabMenu title="Row actions" items={[...(r.positionType && !prefs.splitByType ? [{
                  label: isOwnLine(r.positionType, state.ownLine)
                    ? `Bundle ${r.positionType} again` : `Own line for every ${r.positionType}`,
                  onClick: () => dispatch({ type: 'OWN_LINE', positionType: r.positionType }),
                }] : []), ...(r.positionType ? [{
                  label: `Driver type for every ${r.positionType}`, icon: 'swap_horiz',
                  onClick: () => setForcingPt(r.positionType),
                }] : []), {
                  label: 'Report an issue', icon: 'flag',
                  onClick: (e) => openReport(e.currentTarget.closest('tr')),
                }]} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
  };

  // Every driver type in the library, the ones that fit these fittings first.
  // Anything may be forced: an emergency driver, or a case-by-case call.
  const driverTypes = useMemo(() => (model.inventory ?? []).filter(isDriverType)
    .map((t) => t.typeRef).sort(), [model]);
  const ForceType = ({ k, l }) => {
    const fits = l.fitTypes ?? [];
    const auto = l.considered?.find((c) => c.auto)?.typeRef;
    return (
      <label className="est-force" onClick={(e) => e.stopPropagation()}>
        Driver type
        <select className="form-select form-select-sm" value={state.forcedTypes[k] ?? ''}
          onChange={(e) => dispatch({ type: 'FORCE_TYPE', key: k, typeRef: e.target.value || null })}>
          <option value="">Automatic{auto ? ` - ${auto}` : ''}</option>
          {fits.length > 0 && <optgroup label="Fits these fittings">
            {fits.map((t) => <option key={t} value={t}>{t}</option>)}
          </optgroup>}
          <optgroup label={l.feed ? 'Sized by watts only' : 'Does not match - will be flagged'}>
            {driverTypes.filter((t) => !fits.includes(t)).map((t) => <option key={t} value={t}>{t}</option>)}
          </optgroup>
        </select>
      </label>
    );
  };

  const ptsOf = (l) => l.positionTypes ?? (l.rows ?? []).map((ref) => reqByRef.get(ref)?.positionType);
  // every line a type may be forced on, across all hubs
  const forceable = (from = zones) => from.flatMap((z) => [...z.lines, ...z.unmatched.filter((u) => !u.skipped || u.key.startsWith('no-power-type'))]
    .map((l) => ({ k: `${z.zone}|${l.key}`, l })));
  // driver types whose notes say which PositionTypes they are for ("For A2 type's")
  const noted = useMemo(() => noteTargets(model.inventory, modelPositionTypes(model)), [model]);

  // Rows PositionTypes, columns driver types; each cell is what the engine made of
  // that pair over every line the PositionType is on. A cell says which drivers are
  // allowed, not which one: click one that fits to rule it out (or back in), and the
  // engine picks among the rest, so a single- and a dual-output part can both stay in.
  // Called as a function, not <DriverMatrix />: a component made in render remounts
  // on every change and the scroll jumps back to the top.
  const DriverMatrix = () => {
    const scope = jobZones ?? zones;
    const items = forceable(scope);
    const pts = [...new Set(items.flatMap(({ l }) => ptsOf(l)).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const linesOf = (pt) => items.filter(({ l }) => ptsOf(l).includes(pt));
    const noteFor = (t, pt) => noted.get(t)?.positionTypes.includes(pt);
    // a "For" note is exclusive both ways (same rule as the engine's byNote)
    const keptElse = (t, pt) => (noted.get(t) ? !noteFor(t, pt) : [...noted.values()].some((n) => n.positionTypes.includes(pt)));
    const isOut = (pt, t) => !!state.ruledOut[pt]?.includes(t);
    const cols = driverTypes.filter((t) => items.some(({ l }) => l.typeRef === t || l.fitTypes?.includes(t))
      || pts.some((pt) => noteFor(t, pt)));
    const fitsPair = (pt, t) => { const ls = linesOf(pt); return ls.length > 0 && !keptElse(t, pt) && ls.every(({ l }) => l.fitTypes?.includes(t)); };
    const cell = (pt, t) => {
      const ls = linesOf(pt);
      return {
        ls,
        used: ls.filter(({ l }) => l.typeRef === t).length,
        fits: fitsPair(pt, t),
        out: isOut(pt, t),
        only: isOnly(pt, t),
        forced: ls.some(({ k }) => state.forcedTypes[k] === t),
        note: noteFor(t, pt),
        elsewhere: keptElse(t, pt),
        viaNote: ls.some(({ l }) => l.typeRef === t && l.viaNote),
      };
    };
    const rule = (pairs, on) => dispatch({ type: 'RULE_OUT', pairs, on });
    // "only" is every other fitting driver ruled out for the PositionType.
    // shortcut: a driver type added later starts allowed, so "only" is not sticky; store it if that bites.
    const fitsFor = (pt) => cols.filter((t) => fitsPair(pt, t));
    const isOnly = (pt, t) => !isOut(pt, t) && fitsFor(pt).length > 1 && fitsFor(pt).every((x) => x === t || isOut(pt, x));
    // allowed -> only -> ruled out -> allowed; a PositionType with one fitting driver skips "only"
    const cycle = (pt, t) => {
      const others = fitsFor(pt).filter((x) => x !== t);
      if (isOut(pt, t)) rule([[pt, t]], false);
      else if (isOnly(pt, t) || !others.length) rule([[pt, t, true], ...others.map((x) => [pt, x, false])]);
      else rule([[pt, t, false], ...others.map((x) => [pt, x, true])]);
    };
    const anyOut = Object.keys(state.ruledOut).length > 0;
    const close = () => setMatrixOpen(false);
    const facts = (t) => {
      const x = (model.inventory ?? []).find((y) => y.typeRef === t);
      return x ? [ratingsOf(x), `${x.nodes?.length ?? 1} out`].join(" · ") : "";
    };
    return (
      <div className="nt-backdrop" onClick={(e) => e.target === e.currentTarget && close()}>
        <div className="fd-dialog dm-dialog" role="dialog" aria-label="PositionType × driver matrix">
          <div className="fd-head">
            <b>PositionType × driver</b>
            <small className="text-secondary">{`${scope.length} hub${scope.length === 1 ? '' : 's'}`} · the engine picks among the drivers left in; click one that fits to cycle allowed, only, ruled out</small>
            {anyOut && <button className="btn btn-sm btn-link p-0 ms-auto" onClick={() => rule(null)}>Allow all</button>}
            <button className={`btn btn-sm btn-link p-0${anyOut ? '' : ' ms-auto'}`} onClick={close}>close</button>
          </div>
          <div className="dm-scroll">
            <table className="dm-table">
              <thead><tr>
                <th className="dm-corner">PositionType</th>
                {cols.map((t) => {
                  const where = pts.filter((pt) => cell(pt, t).fits);
                  const allOut = where.length > 0 && where.every((pt) => isOut(pt, t));
                  return (
                    <th key={t} className="dm-col">
                      <Tooltip content={[...(typeFacts(t) ?? []), ['Fits', where.join(', ') || 'none here'],
                        ['Click', allOut ? 'allow it everywhere it fits' : 'rule it out everywhere']]}>
                        <button type="button" disabled={!where.length} aria-label={`${t}: ${facts(t)}`}
                          onClick={() => rule(where.map((pt) => [pt, t]), !allOut)}>
                          <span>{t}</span><small>{nameOf(t)}</small><small>{facts(t)}</small>
                        </button>
                      </Tooltip>
                    </th>
                  );
                })}
              </tr></thead>
              <tbody>
                {pts.map((pt) => (
                  <tr key={pt}>
                    <th className="dm-pt">{pt}<small>{linesOf(pt).length} line{linesOf(pt).length === 1 ? '' : 's'}{!fitsFor(pt).length && !linesOf(pt).some(({ l }) => l.typeRef) ? ' · no driver' : ''}</small></th>
                    {cols.map((t) => {
                      const c = cell(pt, t);
                      const use = c.used === c.ls.length ? 'all' : c.used ? 'some' : null;
                      const why = [
                        use === 'all' ? 'Used on every line' : use ? `Used on ${c.used} of ${c.ls.length} lines` : null,
                        c.forced ? 'forced by hand on a line' : c.viaNote ? 'picked by its Use With/For note' : use ? 'automatic pick' : null,
                        c.note ? `its note: "${noted.get(t).text}"` : null,
                        c.out ? 'ruled out: the engine will not pick it' : c.only ? 'only: the one driver the engine may pick'
                          : c.elsewhere ? (noted.get(t) ? `its note keeps it for ${noted.get(t).positionTypes.join(', ') || 'types not on this set'}` : `${pt} has its own driver by note`)
                          : c.fits ? 'allowed: fits these fittings' : 'does not fit these fittings',
                        c.fits ? (c.out ? 'click to allow it' : c.only || fitsFor(pt).length < 2 ? 'click to rule it out' : 'click to make it the only one') : null,
                      ].filter(Boolean).join(' · ');
                      return (
                        <td key={t} className={`dm-cell${use ? ` is-${use}` : ''}${c.fits ? ' is-fit' : ''}${c.out ? ' is-out' : ''}${c.only ? ' is-only' : ''}${c.note ? ' is-note' : ''}${c.note && !c.fits ? ' is-bad' : ''}`}>
                          <button type="button" title={why} aria-label={`${pt} · ${t}: ${why}`} 
                            disabled={!c.fits} onClick={() => cycle(pt, t)}>
                            {use === 'all' ? '●' : use === 'some' ? '◐' : c.out ? '✕' : c.fits ? '○' : ''}
                            {c.forced && <span className="material-icons dm-pin">push_pin</span>}
                            {c.only && <span className="dm-only">only</span>}
                            {c.note && <span className="dm-note">For</span>}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="dm-legend">
            <span>● used</span><span>◐ on some lines</span><span>○ allowed, not picked</span><span><span className="dm-only">only</span> the only one allowed</span><span>✕ ruled out</span>
            <span><span className="material-icons dm-pin">push_pin</span> forced by hand on a line (wins over the matrix)</span>
            <span><span className="dm-note">For</span> named in the driver's own notes (Use With/For)</span>
            <span><span className="dm-swatch is-bad" /> named but does not match</span>
          </div>
        </div>
      </div>
    );
  };

  const ForcePositionType = ({ pt }) => {
    const lines = forceable().filter(({ l }) => ptsOf(l).includes(pt));
    const fits = driverTypes.filter((t) => lines.every(({ l }) => (l.fitTypes ?? []).includes(t)));
    const now = new Set(lines.map(({ k }) => state.forcedTypes[k] ?? ''));
    const mixed = lines.filter(({ l }) => ptsOf(l).some((x) => x && x !== pt)).length;
    const close = () => setForcingPt(null);
    return (
      <div className="nt-backdrop" onClick={(e) => e.target === e.currentTarget && close()}>
        <div className="fd-dialog" role="dialog" aria-label={`Driver type for every ${pt}`}>
          <div className="fd-head">
            <b>Driver type for every {pt}</b>
            <button className="btn btn-sm btn-link ms-auto p-0" onClick={close}>close</button>
          </div>
          <label className="est-force">
            {lines.length} line{lines.length === 1 ? '' : 's'}
            <select className="form-select form-select-sm" value={now.size === 1 ? [...now][0] : ''}
              onChange={(e) => {
                dispatch({ type: 'FORCE_TYPE', keys: lines.map(({ k }) => k), typeRef: e.target.value || null });
                close();
              }}>
              <option value="">Automatic</option>
              {fits.length > 0 && <optgroup label="Fits every line">
                {fits.map((x) => <option key={x} value={x}>{x}</option>)}
              </optgroup>}
              <optgroup label={isFeed(pt) ? 'Sized by watts only' : 'Does not match every line - will be flagged'}>
                {driverTypes.filter((x) => !fits.includes(x)).map((x) => <option key={x} value={x}>{x}</option>)}
              </optgroup>
            </select>
          </label>
          {mixed > 0 && <small className="text-secondary">{mixed} of these also carr{mixed === 1 ? 'ies' : 'y'} other fitting types, which change with it.</small>}
        </div>
      </div>
    );
  };

  // The engine's own inputs, as a short trace: fittings → driver → per driver →
  // drivers. Blue is always load (what the fittings draw), black is capacity.
  const Working = ({ l, zone: z, k }) => {
    const w = l.working;
    if (!w) return null;
    const n = w.outputs;
    const unit = unitOf(l.rows);
    const u = unit ? ` ${unit}` : '';
    const W = unit ? `W/${unit}` : 'W';
    const N = (v, s, load) => <span className={`est-tr-n${load ? ' est-tr-load' : ''}`}>{fmt(v)}{s && ` ${s}`}</span>;
    const Step = ({ i, title, children }) => (
      <div className="est-tr-step">
        <span className={`est-tr-dot${i === '=' ? ' is-end' : ''}`}>{i}</span>
        <div className="est-tr-k">{title}</div>
        {children}
      </div>
    );
    const usable = w.maxPowerW * w.keep;
    const cap = l.count * usable;
    const report = (e) => openReport(e.currentTarget.closest('td'), {
      // allowlisted: refs and numbers only, no location names
      estimate: {
        zone: z, typeRef: l.typeRef, count: l.count, qty: l.qty, perDriver: l.perDriver, outputs: l.outputs,
        perNode: l.perNode, limit: l.limit, loadW: l.loadW, controlGroup: l.controlGroup,
        positionTypes: l.positionTypes, rows: l.rows, working: w, forced: l.forced, mismatch: l.mismatch, pieceIssue: l.pieceIssue,
        // the forced map's keys can carry room names
        opts: { ...opts, forced: undefined },
      },
    });
    const pt = (t) => <span className="est-pill est-pill-pt">{t || '-'}</span>;
    const fittings = w.fittings?.length ? w.fittings
      : [{ positionType: l.positionTypes?.join(', '), qty: l.qty, refs: l.rows, wPer: w.wPer, fvPer: w.fvPer }];
    const taken = l.considered?.find((c) => c.taken);
    const others = (l.considered ?? []).filter((c) => !c.taken);
    const how = l.viaNote ? `Use With/For · its ${l.viaNote.col}: "${l.viaNote.text}"${taken?.mismatch ? ` · does not match: ${taken.mismatch}` : ''}`
      : taken?.mismatch ? `forced · does not match: ${taken.mismatch}`
      : l.forced && !l.forcedIssue ? 'forced' : `auto · ${PICK_LABEL[opts.pickBy]?.toLowerCase() ?? 'fit'}`;
    const spare = `${Math.round((1 - w.keep) * 100)}% spare`;
    const Row = ({ label, lim, load, capacity, fits }) => (
      <tr className={lim ? 'is-limit' : ''}>
        <td>{label}{lim && <span className="est-tr-lim"> limit</span>}</td>
        <td>{load}</td><td>{capacity}</td><td><b>{fits}</b></td>
      </tr>
    );
    const perOut = Math.min(w.perNodeFv ?? Infinity, w.perNodeW ?? Infinity);
    // every number in a sum carries its unit, so no figure has to be decoded
    const what = unit ? unit : 'fittings';
    const up = (a, b) => (a % b ? ' (rounded up)' : '');
    const outsOf = (x) => `${x} output${x === 1 ? '' : 's'}`;
    // tunable / colour: a fitting is `ch` outputs, so the driver is `sets` of them
    const ch = w.channels ?? 1;
    const sets = w.slots ?? n;
    const setsOf = (x) => (ch > 1 ? `${x} set${x === 1 ? '' : 's'} of ${ch} outputs` : outsOf(x));
    // the type's own node names, {<OP.1,<OP.2} (J5KE96)
    const nodes = (model.inventory ?? []).find((t) => t.typeRef === l.typeRef)?.nodes ?? [];
    const outName = (j) => nodes[j]?.name || `O${j + 1}`;

    // Per driver, then per output: the packer's own split where there is one,
    // else fill order for plain division. Grouped runs have no split.
    const drivers = w.packing
      ? w.packing.drivers.map((d) => ({ w: d.w, outs: d.outs.map((o) => ({
        label: o.items.map((it) => `${it.pt ?? '-'}${it.q !== 1 ? ` (${fmt(it.q)}${u})` : ''}`).join(' + '),
        fv: o.fv > 0 && w.packing.fvCap != null ? [o.fv, w.packing.fvCap] : null,
        w: [o.w, w.packing.wCap],
      })) }))
      : !w.runList && !w.packed && w.wPer
        ? Array.from({ length: l.count }, (_, i) => {
          const m = Math.max(0, Math.min(l.perDriver, l.qty - i * l.perDriver));
          const per = Number.isFinite(perOut) ? perOut : Math.ceil(l.perDriver / sets);
          const bySet = Array.from({ length: sets }, (_, j) => Math.max(0, Math.min(per, m - j * per)));
          // each set's count on each of its channels, then any outputs left over
          const outs = [...bySet.flatMap((c) => Array(ch).fill(c)), ...Array(n - sets * ch).fill(0)];
          return { w: m * w.wPer, outs: outs.map((c, j) => (c ? {
            label: `${fittings[0].positionType || '-'} ×${fmt(c)}${u}${ch > 1 ? ` · ch ${(j % ch) + 1}` : ''}`,
            fv: w.fvPer && w.maxFvV ? [c * w.fvPer, w.maxFvV * w.keep] : null,
            w: w.maxLoadW ? [c * w.wPer, w.maxLoadW * w.keep] : null,
          } : null)) };
        })
        : null;

    return (
      <div className="est-tr">
        <Step i="1" title="Fittings">
          {fittings.map((f, i) => (
            <div className="est-tr-line" key={i}>
              {pt(f.positionType)}
              <span className="est-tr-n est-tr-load">{fmt(f.qty)}{unitOf(f.refs) ? ` ${unitOf(f.refs)}` : ''} × {fmt(f.wPer)} {unitOf(f.refs) ? `W/${unitOf(f.refs)}` : 'W'}{f.fvPer ? ` · ${fmt(f.fvPer)} V each` : ''}</span>
            </div>
          ))}
          <div className="est-tr-sub">Σ {N(l.loadW, 'W', true)}{w.mixed ? ' · each packed at its own size' : ''}</div>
          {w.segments && (
            <div className="est-tr-sub">
              {w.segments.n} segment{w.segments.n === 1 ? '' : 's'} in the DesignDB, {fmt(w.segments.total)}{u} · each kept whole on one output
              {w.segments.used === 'assessment' && ' · not used: the assessment quantity needs more drivers'}
            </div>
          )}
          {l.pieceIssue && <div className="est-tr-sub est-tr-warn">{l.pieceIssue}{u}: sized on whichever needs more drivers.</div>}
          {ch > 1 && <div className="est-tr-sub est-tr-ch"><ChannelIcon refs={l.rows} /> {ch} outputs per fitting, on one driver · each sized for the whole fitting</div>}
        </Step>

        <Step i="2" title="Driver">
          <div className="est-tr-line">
            <TypePill t={l.typeRef} />
            <span className="est-tr-n">{fmt(usable)} W · {n} output{n === 1 ? '' : 's'}{w.maxFvV ? ` · ${fmt(w.maxFvV * w.keep)} V each` : ''}</span>
          </div>
          <div className="est-tr-sub">Rated {w.maxPowerW} W{w.maxFvV ? ` · ${w.maxFvV} V` : ''} − {spare} · {how}</div>
          {l.forcedIssue && <div className="est-tr-sub est-tr-warn">Forced type not used: {l.forcedIssue}</div>}
          {l.noteIssue && <div className="est-tr-sub est-tr-warn">Driver note: {l.noteIssue}</div>}
          {l.emIssue && <div className="est-tr-sub est-tr-warn">Emergency driver on {l.emIssue}, which is not an E/Em type: check it is meant to be emergency.</div>}
          {others.length > 0 && (
            <details className="est-tr-alt">
              <summary>{others.length} alternative{others.length === 1 ? '' : 's'}</summary>
              <ul>
                {others.map((c) => (
                  <li key={c.typeRef}>
                    <TypePill t={c.typeRef} />
                    {c.count == null ? ' not sized' : ` ${c.count} drv · ${c.spareOutputs} output${c.spareOutputs === 1 ? '' : 's'} spare`}
                    {' · '}{c.mismatch ? `does not match: ${c.mismatch}` : c.auto ? 'auto pick' : `lost on ${c.lostOn}`}
                    <button type="button" className="btn btn-sm btn-link est-tr-use"
                      onClick={() => dispatch({ type: 'FORCE_TYPE', key: k, typeRef: c.auto ? null : c.typeRef })}>use</button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Step>

        <Step i="3" title={w.packing ? 'Packing' : 'Per driver'}>
          {w.packing ? (
            <div className="est-tr-sub">
              Largest first, onto the first output with room ·{' '}
              {w.packing.fvCap != null && <>{N(w.packing.fvCap, 'V')} · </>}{N(w.packing.wCap, 'W')} per output · {N(w.packing.dCap, 'W')} per driver
            </div>
          ) : w.runList ? <>
            <table className="est-tr-t">
              <thead><tr><th>Group</th><th>Qty</th><th>Per output</th><th>Outputs</th></tr></thead>
              <tbody>{w.runList.map((r) => (
                <tr key={r.label}>
                  <td>{r.label || '-'}</td><td>{N(r.qty, unit, true)}</td><td>{r.per}</td><td><b>{r.outputs}</b></td>
                </tr>
              ))}</tbody>
            </table>
            <table className="est-tr-t">
              <tbody>
                <tr className={l.limit === 'outputs' ? 'is-limit' : ''}>
                  <td>By outputs{l.limit === 'outputs' && <span className="est-tr-lim"> limit</span>}</td>
                  <td>{outsOf(l.outputs)} ÷ {n} per driver{up(l.outputs, n)}</td><td><b>{Math.ceil(l.outputs / n)}</b></td>
                </tr>
                <tr className={l.limit === 'driver W' ? 'is-limit' : ''}>
                  <td>By W / driver{l.limit === 'driver W' && <span className="est-tr-lim"> limit</span>}</td>
                  <td>{fmt(l.qty)} {what} ÷ {w.perDriverW} per driver{up(l.qty, w.perDriverW)}</td><td><b>{w.byWatts}</b></td>
                </tr>
              </tbody>
            </table>
          </> : <>
            <table className="est-tr-t">
              <thead><tr><th /><th>Load</th><th>Capacity</th><th>Fits</th></tr></thead>
              <tbody>
                {w.perNodeFv != null && <Row label="V / output" lim={l.limit === 'fV'}
                  load={N(w.fvPer, 'V', true)} capacity={N(w.maxFvV * w.keep, 'V')} fits={w.perNodeFv} />}
                {w.perNodeW != null && <Row label="W / output" lim={l.limit === 'node W'}
                  load={N(w.wPer, W, true)} capacity={N(w.maxLoadW * w.keep, 'W')} fits={w.perNodeW} />}
                <Row label="W / driver" lim={l.limit === 'driver W'}
                  load={N(w.wPer, W, true)} capacity={N(usable, 'W')} fits={w.perDriverW} />
              </tbody>
            </table>
            {Number.isFinite(perOut) && (
              <div className="est-tr-sub">{perOut * sets <= w.perDriverW
                ? <>{perOut} per {ch > 1 ? 'set' : 'output'} × {setsOf(sets)} = <b>{l.perDriver}</b>{u} per driver</>
                : <>{perOut} per {ch > 1 ? 'set' : 'output'} × {setsOf(sets)}, but W caps it at <b>{l.perDriver}</b>{u} per driver</>}</div>
            )}
          </>}
        </Step>

        <Step i="=" title="Drivers">
          <div className="est-tr-eq">
            {w.runList || w.packed ? <><b>{l.count}</b> drivers</>
              : <>{fmt(l.qty)} {what} ÷ {l.perDriver} per driver{up(l.qty, l.perDriver)} = <b>{l.count}</b> driver{l.count === 1 ? '' : 's'}</>}
          </div>
          <div className="est-tr-legend"><span><i className="sw-used" />used</span><span><i className="sw-free" />free</span>{w.keep < 1 && <span><i className="sw-res" />{spare}</span>}</div>
          {drivers ? drivers.map((d, i) => (
            <div className="est-tr-drv" key={i}>
              <span>D{i + 1}</span>
              <div>
                <LoadBar load={d.w} rated={w.maxPowerW} keep={w.keep} />
                <div className="est-tr-sub">{N(d.w, 'W', true)} / {N(usable, 'W')}</div>
                {n > 1 || d.outs.some((o) => o?.fv || o?.w) ? (
                  <div className="est-tr-outs">{d.outs.map((o, j) => (o ? (
                    <span className="est-tr-out" key={j}>
                      {outName(j)} {o.label}
                      {o.fv && <> · {N(o.fv[0], 'V', true)} / {N(o.fv[1], 'V')}</>}
                      {o.w && (w.packing || !o.fv) && <> · {N(o.w[0], 'W', true)} / {N(o.w[1], 'W')}</>}
                    </span>
                  ) : <span className="est-tr-out is-spare" key={j}>{outName(j)} spare</span>))}</div>
                ) : null}
              </div>
            </div>
          )) : (
            <div className="est-tr-drv">
              <span>Σ</span>
              <div><LoadBar load={l.loadW} rated={l.count * w.maxPowerW} keep={w.keep} /></div>
            </div>
          )}
          <div className="est-tr-sub">Σ {N(l.loadW, 'W', true)} / {N(cap, 'W')} · {Math.round((l.loadW / cap) * 100)}%</div>
        </Step>

        <div className="est-tr-foot">
          <span className="est-tr-load">Load</span> · Capacity
          <button type="button" className="btn btn-sm btn-link est-flag" onClick={report}
            title="Send this working with a note about what is wrong">
            <span className="material-icons">flag</span> Calculation looks wrong
          </button>
        </div>
      </div>
    );
  };

  // hover facts, from the same fields the driver type cards show
  const typeFacts = (ref) => {
    const t = (model.inventory ?? []).find((x) => x.typeRef === ref);
    return t ? [
      ['Name', t.name || '-'],
      ['Drive', t.powerType ?? '-'],
      ['Rated', ratingsOf(t)],
      ['Outputs', `${t.nodes?.length ?? 1}${t.ballast ? ` · ${t.ballast}CH` : ''}`],
    ] : null;
  };
  const nameOf = (ref) => (model.inventory ?? []).find((x) => x.typeRef === ref)?.name || '';
  const TypePill = ({ t }) => <Tooltip content={typeFacts(t)}><span className="est-pill est-pill-type" tabIndex={0}>{t}</span></Tooltip>;
  const reasonOf = (u) => (u.feed ? 'No driver' : u.reason ?? 'No ElementType in the DesignDB can take these');
  const canForce = (u) => !u.skipped || u.key.startsWith('no-power-type');

  // the cells after the label, for one line or one unmatched lot
  const LineCells = ({ l, k, unmatched, zone: z }) => {
    const lim = LIMIT[l.limit];
    return <>
      {showP && <td className="n">{fmt(unmatched ? powerOf(l.rows) : l.loadW)} W</td>}
      {showV && <td className="n">{fvLabel(l.rows)}</td>}
      <td>{unmatched ? <span className={l.feed ? 'pv-note' : 'dp-fault'}>{reasonOf(l)}</span> : <span className="est-typecell">
        <TypePill t={l.typeRef} />
        <KebabMenu title="Line actions" items={[...(l.working ? [{
          label: `How ${l.count} was worked out`, icon: 'calculate',
          onClick: () => setWorking(k),
        }] : []), {
          label: 'Change driver type', icon: 'swap_horiz',
          onClick: () => { setForcing(k); if (!open.has(k)) toggle(setOpen, k); },
        }]} />
      </span>}</td>
      {showN && <td className="pv-name">{unmatched ? '' : nameOf(l.typeRef)}</td>}
      {showC && <td className="pv-ct"><CtBadges refs={l.rows} /></td>}
      <td className="n">{unmatched ? '–' : l.count}</td>
      <td className="pv-flags">
        <ChannelIcon refs={l.rows} />
        {!l.forced && l.positionTypes?.some((pt) => /Em?$/.test(pt) && isOwnLine(pt, state.ownLine)) && (
          <Tooltip content={[['May be emergency', ''], `${l.positionTypes.filter((pt) => /Em?$/.test(pt)).join(', ')} ends in E or Em, so it may be an emergency fitting and has its own line. If it is, change the driver type (⋮) to an emergency driver.`]}>
            <Icon name="emergency" cls="est-em" label="May be emergency" />
          </Tooltip>
        )}
        {l.positionTypes?.length > 0 && l.positionTypes.every(isFeed) && <Tooltip content="Feed"><Icon name="feed" cls="est-feed" label="Feed" /></Tooltip>}
        {l.pieceIssue && (
          <Tooltip content={[['Segments don\u2019t add up', ''], `${l.pieceIssue}. Sized on whichever needs more drivers.`]}>
            <Icon name="report_problem" cls="est-forced bad" label="Segments don't add up" />
          </Tooltip>
        )}
        {l.viaNote && (
          <Tooltip content={[['Use With/For', ''], `Picked because its ${l.viaNote.col} says "${l.viaNote.text}".`,
            l.mismatch ? `Does not match: ${l.mismatch}` : 'The engine checked it fits these fittings.'].filter(Boolean)}>
            <span className={`est-usefor${l.mismatch ? ' bad' : ''}`} tabIndex={0}>
              <Icon name="sticky_note_2" cls="" label="Use With/For" />Use For
            </span>
          </Tooltip>
        )}
        {l.emIssue && (
          <Tooltip content={[['Emergency driver on an ordinary type', ''], `${l.emIssue} is not an E/Em type but got ${l.typeRef}. Check it is meant to be emergency, or force another type (⋮).`]}>
            <Icon name="report_problem" cls="est-forced bad" label="Emergency driver on an ordinary type" />
          </Tooltip>
        )}
        {l.noteIssue && (
          <Tooltip content={[['Driver note', ''], l.noteIssue]}>
            <Icon name="report_problem" cls="est-forced bad" label="Driver note not used" />
          </Tooltip>
        )}
        {l.forced && (
          <Tooltip content={[['Forced', ''], l.mismatch ? `Does not match: ${l.mismatch}` : l.forcedIssue ?? 'On this line instead of the automatic pick.']}>
            <Icon name={l.mismatch || l.forcedIssue ? 'report_problem' : 'push_pin'} cls={`est-forced${l.mismatch || l.forcedIssue ? ' bad' : ''}`} label="Forced" />
          </Tooltip>
        )}
      </td>
      <td className="pv-lim">
        {!unmatched && (
          <Tooltip content={[[`${lim?.label ?? l.limit} limited`, ''], lim?.blurb].filter(Boolean)}>
            <span><Icon name={lim?.icon ?? 'help_outline'} cls={`est-lim-${l.limit.replace(' ', '')}`} label={`${lim?.label ?? l.limit} limited`} /> {lim?.label ?? l.limit}</span>
          </Tooltip>
        )}
      </td>
      <td className="text-end" data-code={l.typeRef}>
        {unmatched && !l.skipped && (
          <KebabMenu title="Line actions" items={[{ label: 'New driver type for these…', icon: 'add_circle_outline', onClick: () => setNewFor(l.rows) }]} />
        )}
        {working === k && (
          <div className="nt-backdrop text-start" onClick={(e) => e.target === e.currentTarget && setWorking(null)}>
            <div className="fd-dialog est-working-dialog" role="dialog" aria-label="How the count was worked out">
              <div className="fd-head">
                <b className="est-tr-title">How {l.count} × <TypePill t={l.typeRef} /> was worked out</b>
                <button className="btn btn-sm btn-link ms-auto p-0" onClick={() => setWorking(null)}>close</button>
              </div>
              <Working l={l} zone={z} k={k} />
            </div>
          </div>
        )}
      </td>
    </>;
  };

  const Detail = ({ l, k, unmatched }) => (
    <tr className="pv-detail">
      <td colSpan={6 + showP + showV + showN + showC}>
        <div className="est-body">
          {(unmatched ? canForce(l) : forcing === k || state.forcedTypes[k]) && <ForceType k={k} l={l} />}
          <RowTable refs={l.rows ?? []} />
          {!unmatched && !l.working && <div className="est-howto">Sized by watts: {fmt(l.loadW)} W</div>}
        </div>
      </td>
    </tr>
  );

  const copyPatch = async (script) => {
    setError(null);
    try {
      await api.copyPatch(script);
      setPatchOpen(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      setError(e.message || 'Could not copy');
    }
  };

  const exportCsv = async () => {
    const rows = [['Hub', 'ElementTypeRef', 'Quantity', 'Fittings', 'Load (W)', 'Limited by']];
    for (const z of await api.estimate(opts, zone)) {
      for (const l of z.lines) rows.push([z.zone, l.typeRef, l.count, l.qty, fmt(l.loadW), l.limit]);
    }
    // last, so the header stays the first row for anything that reads this back
    rows.push([], ['NOTE', ESTIMATE_WARNING]);
    const csv = rows.map((r) => r.map((v) => `"${String(v ?? '')}"`).join(',')).join('\r\n');
    const stamp = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    await api.saveCsv(`${csv}\r\n`, `DriverEstimate-${stamp}.csv`);
  };

  // every hub, whatever the Filter shows: approval is per hub, so the book is too
  const exportXlsx = async (byHub = false) => {
    const all = await api.estimate({ ...opts, rowFilter: null }, null);
    const signed = new Set(all.filter((z) => state.approvedHubs[z.zone] === hubSig(z)).map((z) => z.zone));
    const { estimateWorkbook } = await import('../estimateXlsx.js');
    const bytes = await estimateWorkbook({ assessment: api.rawAssessment(), zones: all, requirements: state.model.requirements,
      approved: signed, options: opts, byHub, placed: api.placedByHub(all) });
    const stamp = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    api.saveXlsx(bytes, `DriverAssessment-${byHub ? 'ByHub-' : ''}${stamp}.xlsx`);
  };

  return (
    <div className="container-fluid py-3 drivers-page" onScroll={() => bar && setBar(null)}>
      <div className="est-top">
      <div className="est-summary">
      <div className="dp-head">
        <h5 className="mb-0">Secondary Power Assessment</h5>
        {zone && <span className="est-hub">{zone}</span>}
        {zone && <ViewToggle model={model} zone={zone} current="estimate" dispatch={dispatch} />}
        {/* An early design has hubs and Elements but no cables: the space layout is
            still where they are arranged, so the quiet way in is here too. */}
        {zone && (
          <button type="button" className="space-link" title="Hub layout" aria-label="Open the hub layout"
            onClick={() => dispatch({ type: 'SET_VIEW', view: { page: 'layout', zone, from: 'estimate' } })}>
            <span className="material-icons">straighten</span>
          </button>
        )}
        {totals.unmatched > 0 && (
          <span className="dp-need" title="No ElementType in the DesignDB can take these, so no driver is counted for them">
            {unmatchedLabel()} unmatched
          </span>
        )}
        {hiddenRows > 0 && (
          <span className="dp-need" title="Left out by the Filter menu - they are not in this estimate">
            {hiddenRows} row(s) filtered out
          </span>
        )}
        {totals.skipped > 0 && (
          <button type="button" className={`dp-need est-need-filter${notSized ? ' is-on' : ''}`} aria-pressed={notSized}
            title={notSized ? 'Showing only these lines - click to show everything again'
              : 'Rows with no CC/CV SecondaryPowerType or no power - no driver is sized for them. Click to show only these lines.'}
            onClick={() => setNotSized((v) => !v)}>
            {unmatchedLabel(true)} not sized
            {notSized && <span className="material-icons" aria-hidden="true">close</span>}
          </button>
        )}
      </div>
      <div className="est-meta">
        {kept.length}{hiddenRows ? ` of ${rows.length}` : ''} row{rows.length === 1 ? '' : 's'} · {posTypes.size} PositionType{posTypes.size === 1 ? '' : 's'}
        {zone ? '' : ` · ${hubCount} hub${hubCount === 1 ? '' : 's'}`}
        {views?.cables ? '' : ' · no links yet'}
      </div>

      <div className="est-hero">
        <div className="est-big">{totals.drivers}<small>driver{totals.drivers === 1 ? '' : 's'}</small></div>
        {totals.byType.map(([t, n]) => <span key={t} className="est-chip"><b>{n}</b> × <TypePill t={t} /></span>)}
      </div>

      {/* the patch appends rows it cannot ref; that is the next job */}
      {totals.drivers > 0 && <div className="est-meta mb-2">Patch drivers get no Ref: give each appended row one before committing.</div>}

      <LoadCheckBanner model={state.model} trial={trial} setTrial={setTrial}>
        The counts below use them. The patch and CSV keep the design loads.
      </LoadCheckBanner>

      {forcingPt && <ForcePositionType pt={forcingPt} />}
      {matrixOpen && DriverMatrix()}
      {loadsOpen && <LoadCheckDialog model={state.model} zone={zone} trial={trial} setTrial={setTrial} onClose={() => setLoadsOpen(false)} />}

      {patchOpen && (
        <PatchDialog opts={opts} zone={zone} others={otherHubs} perDriver={!!prefs.patchPerDriver}
          onPerDriver={(v) => setPref({ patchPerDriver: v })}
          onCopy={copyPatch} onClose={() => setPatchOpen(false)} model={state.model} presets={state.presets}
          approvedHubs={state.approvedHubs} dispatch={dispatch}
          scopePref={prefs.patchScope} onScope={(v) => setPref({ patchScope: v })} />
      )}
      {newFor && (() => {
        const rs = newFor.map((ref) => reqByRef.get(ref)).filter(Boolean);
        const one = (f) => { const v = [...new Set(rs.map(f).filter((x) => x != null && x !== ''))]; return v.length === 1 ? v[0] : undefined; };
        const ch = Math.max(1, ...rs.map(channelsOf));
        return (
          <NewTypeDialog inventory={model.inventory} dispatch={dispatch} onClose={() => setNewFor(null)}
            seed={{ powerType: one((r) => r.powerType), currentA: one((r) => (r.powerType === 'CC' ? r.currentA : null)),
              controlType: one((r) => r.controlType), outputs: ch > 1 ? ch : undefined }} />
        );
      })()}

      {!agreed && (
        <div className="nt-backdrop">
          <div className="fd-dialog est-agree" role="alertdialog" aria-modal="true" aria-labelledby="est-agree-h">
            <div className="fd-head"><span className="material-icons text-warning">warning</span><b id="est-agree-h">Check every calculation</b></div>
            <p className="est-agree-body">{ESTIMATE_WARNING}</p>
            <div className="fd-foot">
              <button type="button" className="btn btn-sm btn-primary ms-auto" autoFocus onClick={() => setAgreed(true)}>I understand</button>
            </div>
          </div>
        </div>
      )}

      {/* Always shown, never dismissable: the count is a starting point. */}
      <div className={`est-warn${flash ? ' is-flash' : ''}`} role="note">
        <span className="material-icons">warning</span>
        <div><strong>Check every calculation.</strong> {ESTIMATE_WARNING}</div>
      </div>
      </div>

      </div>

      {/* one slim row like the hub layout's; each menu makes the estimate looser,
          and the count higher. All off is the tightest answer, rarely the one to price. */}
      <div ref={barRef} className="hub-bar est-bar-top" data-debug-id="estimate-options">
        {filters.length > 0 && (
          <span className="hub-menuwrap">
            {menuButton('filter', 'filter_alt', 'Filter', filtersOn)}
            {bar === 'filter' && (
              <div style={menuAt} className="hub-menu is-wide est-filters">
                {filters.map(([col, values]) => {
                  const off = opts.rowFilter?.[col] ?? [];
                  const shown = values.filter(([v]) => !off.includes(v)).length;
                  const set = (vs) => dispatch({ type: 'SET_ROW_FILTER', field: col, values: vs });
                  return (
                    <details key={col} className="est-filter" ref={(el) => { if (el && off.length) el.open = true; }}>
                      <summary>
                        <span className="grow">{col}</span>
                        <b>{shown === values.length ? 'All' : `${shown} of ${values.length}`}</b>
                        {!pivots.includes(col) && (
                          <button type="button" className="btn-close btn-sm ms-1" aria-label={`Remove the ${col} filter`}
                            onClick={(e) => { e.preventDefault(); set(null); }} />
                        )}
                      </summary>
                      <div className="est-filter-vals">
                        {/* like Excel: ticks or clears every value, part-ticked when some are off */}
                        <label className="hub-mi">
                          <input type="checkbox" className="form-check-input m-0" checked={off.length === 0}
                            ref={(el) => { if (el) el.indeterminate = off.length > 0 && shown > 0; }}
                            onChange={() => set(off.length === 0 ? values.map(([v]) => v) : [])} />
                          <span className="grow">(Select All)</span>
                        </label>
                        {values.map(([v, n]) => (
                          <label key={v} className="hub-mi">
                            <input type="checkbox" className="form-check-input m-0" checked={!off.includes(v)}
                              onChange={(e) => set(e.target.checked ? off.filter((x) => x !== v) : [...off, v])} />
                            <span className="grow rv-ref">{v || '(blank)'}</span><span className="hint">{n}</span>
                          </label>
                        ))}
                      </div>
                    </details>
                  );
                })}
                <div className="hub-mdiv" />
                {filtersOn > 0 && (
                  <button type="button" className="hub-mi"
                    onClick={() => filters.forEach(([col]) => dispatch({ type: 'SET_ROW_FILTER', field: col, values: pivots.includes(col) ? [] : null }))}>
                    <span className="material-icons">filter_alt_off</span><span className="grow">Clear all filters</span>
                  </button>
                )}
                <div className="hub-mi">
                  <span className="material-icons">add</span>
                  <select className="form-select form-select-sm" value="" aria-label="Filter on another column"
                    onChange={(e) => e.target.value && dispatch({ type: 'SET_ROW_FILTER', field: e.target.value, values: [] })}>
                    <option value="">Add column…</option>
                    {columns.filter((c) => !filters.some(([f]) => f === c)).map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
              </div>
            )}
          </span>
        )}

        <span className="hub-menuwrap">
          {menuButton('separate', 'call_split', 'Keep separate')}
          {bar === 'separate' && (
            <div style={menuAt} className="hub-menu is-wide">
        <table className="est-grid">
          <thead><tr><th /><th>per driver</th><th>per output</th></tr></thead>
          <tbody>
            {SEPARATE.map(([dk, nk, label, what, info]) => (
              <tr key={dk}>
                <td>{label} <Info text={info} /></td>
                <td>
                  <input type="checkbox" aria-label={`${label} apart per driver`} checked={!!prefs[dk]}
                    title={`Never put two ${what}s on one driver`}
                    onChange={(e) => setPref({ [dk]: e.target.checked })} />
                </td>
                <td>
                  {/* no output pref: always apart, never a choice */}
                  <input type="checkbox" aria-label={`${label} apart per output`}
                    checked={!nk || !!prefs[dk] || !!prefs[nk]} disabled={!nk || !!prefs[dk]}
                    title={!nk ? `Always: an output can never carry two ${what}s`
                      : prefs[dk] ? `Implied: a driver already carries one ${what}` : `Never put two ${what}s on one output`}
                    onChange={(e) => setPref({ [nk]: e.target.checked })} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
            </div>
          )}
        </span>

        <span className="hub-menuwrap">
          {menuButton('types', 'tune', 'Driver types')}
          {bar === 'types' && (
            <div style={menuAt} className="hub-menu is-wide">
        <label className="est-c">
          Pick by
          <select className="form-select form-select-sm est-pick" value={opts.pickBy}
            onChange={(e) => setPref({ pickBy: e.target.value })}>
            {Object.entries(PICK_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <Info text={PICK_INFO} />
        </label>
        <label className="est-c">
          <input type="checkbox" checked={!!prefs.allowLocal}
            onChange={(e) => setPref({ allowLocal: e.target.checked })} />
          Allow Local drivers
          <Info text="Local drivers are switched and unaddressed. Unless this is on, they are left out of sizing, and flagged if a hub already has one." />
        </label>
        <label className="est-c">
          Spare
          <input type="number" className="form-control form-control-sm margin-input"
            min="0" max="50" step="1" value={marginPct}
            onChange={(e) => setPref({ margin: Math.min(50, Math.max(0, Number(e.target.value) || 0)) / 100 })} />
          %
          <Info text={`Capacity left free on every driver and output, for late changes. At ${marginPct}% each is filled to ${100 - marginPct}% of its rating.`} />
        </label>
        <button type="button" className="btn btn-sm btn-link est-c p-0"
          onClick={() => dispatch({ type: 'SET_VIEW', view: { page: 'types', back: state.view } })}>
          <span className="material-icons small-icon">tune</span> Edit driver types…
        </button>
            </div>
          )}
        </span>

        <span className="hub-menuwrap">
          {menuButton('view', 'visibility', 'View')}
          {bar === 'view' && (
            <div style={menuAt} className="hub-menu">
              {open.size ? (
                <button type="button" className="hub-mi" onClick={() => { setOpen(new Set()); setBar(null); }}>
                  <span className="material-icons">unfold_less</span><span className="grow">Collapse all rows</span>
                </button>
              ) : (
                <button type="button" className="hub-mi" onClick={() => { setOpen(new Set(lineKeys)); setBar(null); }}>
                  <span className="material-icons">unfold_more</span><span className="grow">Expand all rows</span>
                </button>
              )}
              <div className="hub-mdiv" />
              <button type="button" className="hub-mi" onClick={() => { setMatrixOpen(true); setBar(null); }}
                title="Every PositionType against every driver type, to allow or rule them out in bulk">
                <span className="material-icons">grid_on</span><span className="grow">PositionType × driver matrix</span>
              </button>
              <button type="button" className="hub-mi" disabled={!loadTypes(state.model, zone).length}
                onClick={() => { setLoadsOpen(true); setBar(null); }}>
                <span className="material-icons">bolt</span><span className="grow">Check Other Load</span>
              </button>
              {canStep && <>
                <div className="hub-mdiv" />
                <label className="hub-mi">
                  <input type="checkbox" className="form-check-input m-0" checked={!!prefs.hubByHub}
                    onChange={(e) => setPref({ hubByHub: e.target.checked })} />
                  <span className="grow">One hub at a time</span>
                </label>
              </>}
            </div>
          )}
        </span>

        {canStep && prefs.hubByHub && (
          <span className="est-step-hubs">
            <button type="button" className="hub-tb" disabled={at === 0} aria-label="Previous hub"
              onClick={() => setHubAt(at - 1)}><span className="material-icons">chevron_left</span></button>
            <select className="form-select form-select-sm" value={at} aria-label="Hub"
              onChange={(e) => setHubAt(Number(e.target.value))}>
              {zones.map((z, i) => <option key={z.zone} value={i}>{z.zone}</option>)}
            </select>
            <span className="est-meta">{at + 1} of {zones.length}</span>
            <button type="button" className="hub-tb" disabled={at === zones.length - 1} aria-label="Next hub"
              onClick={() => setHubAt(at + 1)}><span className="material-icons">chevron_right</span></button>
          </span>
        )}

        <span className="flex-grow-1" />
        <span className="hub-menuwrap">
          {menuButton('export', 'download', 'Export')}
          {bar === 'export' && (
            <div style={menuAt} className="hub-menu">
              <button type="button" className="hub-mi" onClick={() => { exportCsv(); setBar(null); }}>
                <span className="material-icons">download</span><span className="grow">Export CSV</span></button>
              {!isEmbedded() && (
                <button type="button" className="hub-mi" onClick={() => { exportXlsx().catch((e) => setError(e.message)); setBar(null); }}
                  title="Every hub: the assessment as given, then a sheet per variation with the working. Approved hubs are green.">
                  <span className="material-icons">table_view</span><span className="grow">Export XLSX by driver type</span></button>
              )}
              {!isEmbedded() && (
                <button type="button" className="hub-mi" onClick={() => { exportXlsx(true).catch((e) => setError(e.message)); setBar(null); }}
                  title="Every hub: the assessment as given, then a sheet per hub with its variations and the working. Approved hubs are green.">
                  <span className="material-icons">table_view</span><span className="grow">Export XLSX by hub</span></button>
              )}
              <button type="button" className="hub-mi" onClick={() => { setPatchOpen(true); setBar(null); }}
                title="An ExcelScript that appends these drivers to the Elements sheet">
                <span className="material-icons">{copied ? 'check' : 'content_copy'}</span><span className="grow">{copied ? 'Copied' : 'Copy Elements patch…'}</span></button>
            </div>
          )}
        </span>
      </div>

      {zone && !rows.length && (
        <div className="alert alert-secondary py-2 small">
          No assessment rows for {zone}. The host sends them from the hub's Positions (DJ 100053) - if
          this hub has Positions, the DataJoin overlay may be out of date.
        </div>
      )}

      {/* only ever a flag: agreement is the expected case and says nothing */}
      {compare?.mismatch && rows.length > 0 && (
        <div className="alert alert-danger py-2 small">
          <strong>Estimate and hub disagree</strong>
          {' - '}estimate {compare.rows.reduce((n, r) => n + r.estimate, 0)} driver(s),
          hub has {compare.rows.reduce((n, r) => n + r.hub, 0)}.
          <ul className="mb-0 mt-1">
            {compare.rows.filter((r) => r.estimate !== r.hub).map((r) => (
              <li key={r.typeRef}>
                <code>{r.typeRef}</code>: estimate {r.estimate}, hub {r.hub}
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <div className="alert alert-danger py-2 mt-2">{error}</div>}

      <DesignVsEstimate zones={shown} state={state} dispatch={dispatch} />

      {/* a pivot: Hub > ControlGroup, the totals as values, the driver as helper columns */}
      <div className="est-pivot-wrap mt-3">
        <table className="est-pivot">
          <thead>
            <tr>
              <Th col="name">Hub / ControlGroup</Th>
              {showP && <Th col="power" className="n">Total Power</Th>}{showV && <Th col="fv" className="n">Total Forward Voltage</Th>}
              <Th col="type">Driver Type</Th>{showN && <Th col="dname">Driver Name</Th>}{showC && <Th col="ctl">Control Type</Th>}
              <Th col="count" className="n">Driver Count</Th><th>Flags</th><Th col="limit">Limited By</Th>
              <th className="text-end">
                {/* the totals are there to check against, not to read every time */}
                <KebabMenu title="Columns" items={[
                  { label: 'Total Power', icon: showP ? 'check_box' : 'check_box_outline_blank', onClick: () => setPref({ pvPower: !showP }) },
                  { label: 'Total Forward Voltage', icon: showV ? 'check_box' : 'check_box_outline_blank', onClick: () => setPref({ pvFv: !showV }) },
                  { label: 'Driver Name', icon: showN ? 'check_box' : 'check_box_outline_blank', onClick: () => setPref({ pvName: !showN }) },
                  { label: 'Control Type', icon: showC ? 'check_box' : 'check_box_outline_blank', onClick: () => setPref({ pvCtl: !showC }) },
                  ...(sort ? [{ label: 'Reset sorting', icon: 'sort', onClick: () => setSort(null) }] : []),
                ]} />
              </th>
            </tr>
          </thead>
          {sorted(shown, hubKey).map((z) => {
            const groups = sorted(groupsOf(z), keyOf);
            const hubTypes = new Set(z.lines.map((l) => l.typeRef));
            return (
              <tbody key={z.zone}>
                <tr className={`pv-hub${approved.has(z.zone) ? ' is-approved' : ''}`}>
                  <td>
                    {!isEmbedded() && !z.n && (
                      <input type="checkbox" className="form-check-input pv-approve" checked={approved.has(z.zone)}
                        onChange={() => approve([z.zone])} disabled={trying.length > 0}
                        title={trying.length ? 'Stop checking other loads to approve' : 'Approve for the Elements patch'} aria-label={`Approve ${z.zone} for the Elements patch`} />
                    )}
                    {z.zone}
                  </td>{showP && <td className="n">{fmt(z.loadW)} W</td>}{showV && <td />}
                  <td>{hubTypes.size === 1 ? <TypePill t={[...hubTypes][0]} /> : null}</td>
                  {showN && <td className="pv-name">{hubTypes.size === 1 ? nameOf([...hubTypes][0]) : null}</td>}
                  {showC && <td />}
                  <td className="n">{z.drivers}</td>
                  <td>{placed?.[z.zone] && <span className="pv-note">{Object.values(placed[z.zone]).reduce((n, t) => n + t.n, 0)} in design{hubLock(z.zone, placed) ? ', left alone' : ''}</span>}</td><td /><td />
                </tr>
                {groups.map(({ cg, g, items }) => {
                  const one = items.length === 1 ? items[0] : null;
                  const isOpen = open.has(one ? one.k : g);
                  const refs = items.flatMap((i) => i.l.rows ?? []);
                  const matched = items.filter((i) => !i.unmatched);
                  const types = [...new Set(matched.map((i) => i.l.typeRef))];
                  const typeCell = one ? null : !matched.length ? <span className="pv-note">{reasonOf(items[0].l)}</span>
                    : types.length === 1
                      ? <><TypePill t={types[0]} /> <span className="pv-note">· {items.length} lines{prefs.splitByType ? ', fitting types kept apart' : ''}</span></>
                      : <span className="pv-note">Mixed: {types.join(', ')}</span>;
                  return [
                    <tr key={g} className={`pv-cg${one?.unmatched && !one.l.feed ? ' is-off' : ''}${isOpen ? ' open' : ''}`}>
                      <td>
                        <button type="button" className="pv-toggle" aria-expanded={isOpen}
                          onClick={() => toggle(setOpen, one ? one.k : g)}>
                          <span className="est-caret">{isOpen ? '▾' : '▸'}</span>{cg}
                        </button>
                      </td>
                      {one ? <LineCells {...one} zone={z.zone} /> : <>
                        {showP && <td className="n">{fmt(powerOf(refs))} W</td>}
                        {showV && <td className="n">{fvLabel(refs)}</td>}
                        <td>{typeCell}</td>
                        {showN && <td className="pv-name">{types.length === 1 ? nameOf(types[0]) : null}</td>}
                        {showC && <td className="pv-ct"><CtBadges refs={refs} /></td>}
                        <td className="n">{matched.reduce((n, i) => n + i.l.count, 0) || '–'}</td>
                        <td /><td /><td />
                      </>}
                    </tr>,
                    one && isOpen && <Detail key={`${g}-d`} {...one} />,
                    ...(!one && isOpen ? items.flatMap((i) => [
                      <tr key={i.k} className={`pv-line${i.unmatched && !i.l.feed ? ' is-off' : ''}${open.has(i.k) ? ' open' : ''}`}>
                        <td>
                          <button type="button" className="pv-toggle" aria-expanded={open.has(i.k)} onClick={() => toggle(setOpen, i.k)}>
                            <span className="est-caret">{open.has(i.k) ? '▾' : '▸'}</span>
                            {i.unmatched && !i.l.feed ? amount(i.l.qty, i.l.rows) : <PtChips pts={i.l.positionTypes} />}
                          </button>
                        </td>
                        <LineCells {...i} zone={z.zone} />
                      </tr>,
                      open.has(i.k) && <Detail key={`${i.k}-d`} {...i} />,
                    ]) : []),
                  ];
                })}
              </tbody>
            );
          })}
        </table>
      </div>
    </div>
  );
}
