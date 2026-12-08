import { useMemo, useState } from 'react';
import * as api from '../api.js';
import {
  assignedRefs, driverMatchesFilter, effectiveDrivers, filterOptions, isPending, isProvision,
  keyOf, linksByRef, linksForNode, orphanClusters, zoneAccent, zoneControlGroups, zoneStats,
} from '../state.js';
import DriverBin from './DriverBin.jsx';
import { withTrialLoads } from '../engine.js';
import IssuesBadge from './IssuesBadge.jsx';
import LabelConfig from './LabelConfig.jsx';
import { LoadCheckBanner, LoadCheckDialog, loadTypes } from './LoadCheck.jsx';
import ReviewModal from './ReviewModal.jsx';
import Search from './Search.jsx';
import SetupNotice from './SetupNotice.jsx';
import ViewMenu from './ViewMenu.jsx';
import ViewToggle from './ViewToggle.jsx';
import { useDomain } from '../core/domain.js';
import Tooltip from './Tooltip.jsx';
import Tray from './Tray.jsx';

function buildFlagIndex(flags) {
  const byDriver = new Map();
  const byNode = new Map();
  const byLink = new Map();
  const push = (map, key, f) => map.set(key, [...(map.get(key) ?? []), f]);
  for (const f of flags) {
    push(byDriver, f.driver, f);
    if (f.node != null) push(byNode, `${f.driver}|${f.node}`, f);
    if (f.link) push(byLink, f.link, f);
  }
  return { byDriver, byNode, byLink };
}

export default function ZonePage({ state: design, dispatch, zone, onResetToCurrentSet, trial, setTrial }) {
  // what is drawn reads the checked loads; ReviewModal gets `design`
  const state = useMemo(() => ({ ...design, model: withTrialLoads(design.model, trial) }), [design, trial]);
  const domain = useDomain();
  const { model, assignments, addedDrivers, flags, eligibility, focusNode } = state;
  const [showReview, setShowReview] = useState(false);
  const [showLoads, setShowLoads] = useState(false);
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [showInfo, setShowInfo] = useState(false); // #5 expected/info warnings collapsed by default
  const [trayFilter, setTrayFilter] = useState('all'); // #9 drills tray AND driver grid
  const [distNote, setDistNote] = useState(null);

  const links = useMemo(() => linksByRef(model), [model]);
  const accent = zoneAccent(zone, model.zones);
  const zoneCables = model.links.filter((l) => l.zone === zone && !isProvision(l));
  const trayFilterOptions = useMemo(() => filterOptions(zoneCables), [zoneCables]);
  // evenly-spaced ControlGroup hues need the full set present in this zone
  const cgGroups = useMemo(() => zoneControlGroups(model, zone, domain.groupOf), [model, zone, domain]);

  // #5 actionable = FAIL/MISMATCH; info = WARN (hidden from block styling unless toggled on)
  const shownFlags = showInfo ? flags : flags.filter((f) => f.level !== 'WARN');
  const flagIndex = useMemo(() => buildFlagIndex(shownFlags), [shownFlags]);
  const stats = zoneStats(zone, model, assignments, addedDrivers, flags, state.deletedDrivers);

  const zoneDrivers = effectiveDrivers(model, addedDrivers, state.deletedDrivers)
    .filter((d) => d.zone === zone);
  // "N issues" popup: every actionable (FAIL/MISMATCH) flag belonging to a driver
  // in this zone - always shown regardless of the info-warnings toggle above.
  const zoneDriverRefs = useMemo(() => new Set(zoneDrivers.map((d) => d.ref)), [zoneDrivers]);
  const zoneIssues = useMemo(() => flags
    .filter((f) => zoneDriverRefs.has(f.driver) && (f.level === 'FAIL' || f.level === 'MISMATCH'))
    .map((f) => ({ ...f, key: `${f.driver}|${f.node ?? ''}|${f.link ?? ''}|${f.check}` })),
    [flags, zoneDriverRefs]);
  // #9 the tray filter also hides drivers that can't take the filtered cables
  const filtered = zoneDrivers.filter((d) => driverMatchesFilter(d, trayFilter));
  const shownDrivers = problemsOnly
    ? filtered.filter((d) => (flagIndex.byDriver.get(d.ref) ?? [])
        .some((f) => f.level === 'FAIL' || f.level === 'MISMATCH'))
    : filtered;

  const assigned = assignedRefs(assignments);
  const allTray = model.links.filter((l) => l.zone === zone && !assigned.has(l.ref));
  const provisionLinks = allTray.filter(isProvision);          // #6
  let mainTray = allTray.filter((l) => !isProvision(l));

  // #3 fill-this-node: narrow the tray to what the focused node can accept
  const focusEligible = focusNode ? linksForNode(focusNode, eligibility) : null;
  const visibleTray = focusEligible ? mainTray.filter((l) => focusEligible.has(l.ref)) : mainTray;

  // #7 orphan clusters → recommended driver to add
  const orphans = useMemo(
    () => (eligibility ? orphanClusters(mainTray, eligibility, model.inventory) : []),
    [eligibility, mainTray, model.inventory],
  );

  const onNodeClick = (key) => {
    if (state.distributeGroup) { dispatch({ type: 'TOGGLE_DIST_NODE', key }); return; } // mark target
    if (state.selectedLinks.length) { dispatch({ type: 'MOVE_MANY', linkRefs: state.selectedLinks, toKey: key }); return; }
    dispatch({ type: 'FOCUS_NODE', key });
  };

  const confirmDistribute = async () => {
    const refs = mainTray.filter((l) => (l.controlGroup || '-') === state.distributeGroup).map((l) => l.ref);
    const { placements, unplaced } = await api.distribute(assignments, addedDrivers, refs, state.distributeNodes);
    dispatch({ type: 'DISTRIBUTE', placements });
    setDistNote(unplaced.length ? `${unplaced.length} cable${unplaced.length > 1 ? 's' : ''} didn't fit - still in the tray.` : null);
  };

  const cablesPending = zoneDrivers.reduce((n, d) => n + d.nodes.reduce((m, node) => {
    const key = keyOf(d.ref, node.name);
    return m + (d.added
      ? (assignments[key]?.refs.length ? 1 : 0)
      : (isPending(key, assignments, model.baseline) ? 1 : 0));
  }, 0), 0);
  // A corrected driver type is a change to the workbook too. Counting only
  // cables left the badge at zero on a session whose whole work was fixing a
  // type's ratings, which reads as nothing to patch.
  const typesPending = Object.keys(state.presets ?? {}).length;
  const pendingCount = cablesPending + typesPending + (state.deletedDrivers?.length ?? 0);

  return (
    <div className={`zone-page ${state.draggingLink ? 'is-dragging' : ''}`} style={{ '--zone-accent': accent }}>
      <header className="zone-header">
        {/* a one-zone model (the usual embedded payload) has no list to go back to */}
        {model.zones.length > 1 && (
          <button className="btn btn-sm btn-outline-secondary d-flex align-items-center"
            onClick={() => dispatch({ type: 'SET_VIEW', view: { page: 'landing' } })}>
            <span className="material-icons small-icon">arrow_back</span> Zones
          </button>
        )}
        {/* embedded there is no import screen, so this is the only place the user
            can tell which hub and which point in time they are looking at */}
        {state.context && (
          <span className="badge badge-context" title="Sent by the host system">
            {state.context.hubLabel ?? state.context.hubRef} · Set {state.context.systemSetId}
          </span>
        )}
        <span className="zone-dot" style={{ background: accent }} />
        <h5 className="mb-0">{zone}</h5>
        <ViewToggle model={model} zone={zone} current="zone" dispatch={dispatch} />
        {/* completion, tray and drivers-needed used to live only on Landing - 
            which an embedded, single-hub user never sees. Same numbers, same copy. */}
        <Tooltip content="Cables assigned to a driver node">
          <span className="fw-semibold text-secondary">
            {stats.completionPct}% · {stats.assignedCount}/{stats.cableCount} cables
          </span>
        </Tooltip>
        <span className={`fw-semibold ${stats.pct > 100 ? 'text-danger' : 'text-secondary'}`}>
          {stats.pct}% usage
        </span>
        {stats.unratedDrivers > 0 && (
          <Tooltip content={`Usage covers rated drivers only. ${stats.unratedDrivers} driver${stats.unratedDrivers === 1 ? ' has' : 's have'} no rating, so ${stats.unratedLoad.toFixed(0)}W of cables on ${stats.unratedDrivers === 1 ? 'it is' : 'them are'} not in the total.`}>
            <span className="badge badge-warn">{stats.unratedDrivers} unrated, not in usage</span>
          </Tooltip>
        )}
        {allTray.length > 0 && (
          <Tooltip content="Cables not yet assigned to any driver node">
            <span className="badge badge-tray">{allTray.length} tray</span>
          </Tooltip>
        )}
        {orphans.length > 0 && (
          <Tooltip content="Fingerprint clusters with no eligible node - drivers needed">
            <span className="badge badge-warn">{orphans.length} need</span>
          </Tooltip>
        )}
        <IssuesBadge issues={zoneIssues} />
        {stats.warns > 0 && <span className="badge badge-info-muted">{stats.warns} info</span>}
        <div className="ms-auto d-flex align-items-center gap-3">
          <Search model={model} dispatch={dispatch} />
          <LabelConfig fields={state.prefs.label} dispatch={dispatch} />
          <ViewMenu badge={[showInfo, problemsOnly].filter(Boolean).length}>
            {(close) => (
              <>
                {[['Info warnings', showInfo, setShowInfo], ['Problems only', problemsOnly, setProblemsOnly]].map(([label, on, set]) => (
                  <label key={label} className="hub-mi form-switch">
                    <input type="checkbox" className="form-check-input m-0" checked={on} onChange={(e) => set(e.target.checked)} />
                    <span className="grow">{label}</span>
                  </label>
                ))}
                <div className="hub-mdiv" />
                <button type="button" className="hub-mi" disabled={!loadTypes(design.model, zone).length}
                  onClick={() => { close(); setShowLoads(true); }}>
                  <span className="material-icons">bolt</span><span className="grow">Check Other Load…</span>
                </button>
                {domain.spaceLayout && (
                  <button type="button" className="hub-mi" onClick={() => dispatch({ type: 'SET_VIEW', view: { page: 'layout', zone } })}>
                    <span className="material-icons">straighten</span>
                    <span className="grow">{`${domain.terms.group[0].toUpperCase()}${domain.terms.group.slice(1)} layout`}</span>
                  </button>
                )}
              </>
            )}
          </ViewMenu>
        </div>
      </header>

      {domain.setupNotice() && <SetupNotice state={state} dispatch={dispatch} className="zone-notice" />}

      <div className="zone-toolbar">
        <button className="btn btn-sm btn-outline-primary"
          onClick={() => dispatch({ type: 'SET_VIEW', view: { page: 'drivers', zone } })}>
          <span className="material-icons small-icon align-middle">add</span> {domain.terms.container}
        </button>
        <button className="btn btn-sm btn-outline-secondary" disabled={!state.undo.length}
          onClick={() => dispatch({ type: 'UNDO' })} title="Undo (Ctrl+Z)">
          <span className="material-icons small-icon align-middle">undo</span> Undo
        </button>
        <button className="btn btn-sm btn-outline-secondary" disabled={!state.redo.length}
          onClick={() => dispatch({ type: 'REDO' })} title="Redo (Ctrl+Shift+Z)">
          <span className="material-icons small-icon align-middle">redo</span> Redo
        </button>
        <button className="btn btn-sm btn-primary" data-tour="review" onClick={() => setShowReview(true)}>
          Review{pendingCount > 0 && <span className="badge text-bg-light ms-1">{pendingCount}</span>}
        </button>
        {/* embedded, resume is silent - this is the only way back to the data the
            host posted, so it stays visible rather than hiding behind a menu */}
        {onResetToCurrentSet && (
          <button className="btn btn-sm btn-outline-secondary ms-auto"
            title="Discard your saved work for this hub and reload the data the host sent"
            onClick={() => {
              if (pendingCount && !window.confirm(
                'Discard your changes for this hub and reload the current set?')) return;
              onResetToCurrentSet();
            }}>
            <span className="material-icons small-icon align-middle">restart_alt</span> Reset to current set
          </button>
        )}
      </div>

      <LoadCheckBanner model={design.model} trial={trial} setTrial={setTrial}>
        Bars and warnings use them. The patch and CSV keep the design loads.
      </LoadCheckBanner>

      {distNote && (
        <div className="orphan-bar" style={{ background: '#eef6ff', borderColor: '#cfe2ff' }}>
          <span className="material-icons small-icon align-middle text-secondary">info</span>
          <span className="small">{distNote}</span>
          <button className="btn btn-sm btn-link p-0 ms-2" onClick={() => setDistNote(null)}>dismiss</button>
        </div>
      )}

      {orphans.length > 0 && (
        <div className="orphan-bar">
          <span className="material-icons small-icon align-middle text-warn">report_problem</span>
          {orphans.map((o) => (
            <span key={o.key} className="orphan-chip">
              {o.links.length} × {o.key} nowhere to go
              {o.type
                ? <button className="btn btn-sm btn-warning ms-2 py-0"
                    onClick={() => dispatch({ type: 'ADD_DRIVER', typeRef: o.type.typeRef, zone })}>
                    + {o.type.typeRef}
                  </button>
                : <span className="text-secondary ms-2">no matching driver type in inventory</span>}
            </span>
          ))}
        </div>
      )}

      <div className="zone-body">
        <Tray trayLinks={visibleTray} provisionLinks={provisionLinks} state={state} dispatch={dispatch}
          focusActive={!!focusNode} filter={trayFilter} setFilter={setTrayFilter} filterOpts={trayFilterOptions}
          onConfirmDistribute={confirmDistribute} groups={cgGroups} />

        <div className={`driver-grid is-${domain.binLayout}`} data-tour="grid">
          {shownDrivers.map((d) => (
            <DriverBin key={d.ref} driver={d} state={state} dispatch={dispatch}
              links={links} accent={accent} flagIndex={flagIndex} onNodeClick={onNodeClick} groups={cgGroups} />
          ))}
          {/* A hub that starts with cables and no drivers lands here first: the
              empty grid is the main surface, so the way forward goes on it. */}
          {!shownDrivers.length && (problemsOnly || trayFilter !== 'all' ? (
            <p className="text-secondary p-4">
              {problemsOnly ? 'No drivers with problems in this zone.' : 'No drivers match this filter.'}
            </p>
          ) : (
            <div className="empty-grid">
              <span className="material-icons empty-grid-icon">power</span>
              <div className="fw-semibold mb-1">No drivers in {zone} yet</div>
              <p className="text-secondary small mb-3">
                {allTray.length
                  ? `${allTray.length} cable${allTray.length > 1 ? 's' : ''} waiting - size the drivers from their load and forward voltage.`
                  : 'Add a driver to start assigning cables.'}
              </p>
              <button className="btn btn-lg btn-primary"
                onClick={() => dispatch({ type: 'SET_VIEW', view: { page: 'drivers', zone } })}>
                <span className="material-icons align-middle">add</span> Add {domain.terms.containers}
              </button>
            </div>
          ))}
        </div>
      </div>

      {showLoads && <LoadCheckDialog model={design.model} zone={zone} trial={trial} setTrial={setTrial} onClose={() => setShowLoads(false)} />}
      {showReview && <ReviewModal state={design} dispatch={dispatch} onClose={() => setShowReview(false)} />}
    </div>
  );
}
