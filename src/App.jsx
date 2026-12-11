import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import * as api from './api.js';
import { DomainProvider } from './core/domain.js';
import driversDomain from './drivers/domain.js';
import HubLayoutLab from './components/HubLayoutLab.jsx';
import PanelLayout from './lcp/PanelLayout.jsx';
import TypesPage from './components/TypesPage.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import { BugReporter, useOpened } from 'companion-kit';
import { APP_CHANNEL, BUILD_NAME } from './build.js';
import { buildReport, domContext, noteClick, remoteReport, reportsToMarkdown } from './bugReports.js';
import { useCompanion } from './companion.js';
import { onSharedParts, setSharedParts, sharedSnapshot } from './catalogue.js';
import EstimatePage from './components/EstimatePage.jsx';
import ImportScreen from './components/ImportScreen.jsx';
import Landing from './components/Landing.jsx';
import Tutorial from './components/Tutorial.jsx';
import ZonePage from './components/ZonePage.jsx';
import * as embed from './embed.js';
import { withTrialLoads } from './engine.js';
import DesignDbRefresh from './components/DesignDbRefresh.jsx';
import { LabelContext } from './labelContext.js';
import { clearSession, loadPrefs, loadSession, loadTypeExtras, loadTypes, savePrefs, saveSession, setSessionKey } from './persist.js';
import { changeCount, diffRows, initialState, intersectionSuggestions, reducer } from './state.js';

const embedded = embed.isEmbedded();
// The host's data failing to parse is shown as a crash, so it gets the one-click report.
const Fatal = ({ message }) => { throw new Error(message); };
// A lab surface is asked for by name in the URL and linked from nowhere. Read
// once at module load, so nothing in the app can navigate into one by accident.
// Asked for by name, either in the URL or by the page that embeds the build.
// Read once at module load, so nothing in the app can navigate into one.
const lab = window.__DAT_LAB__ ?? new URLSearchParams(window.location.search).get('lab');

// `domain` is the tool's own subject - which words, which capacities, which
// rules. It defaults to the driver pack so the standalone entry needs no change;
// the LCP entry passes its own.
const withPrefs = (state, action) => reducer(state,
  (action.type === 'INIT' || action.type === 'RESTORE') && !action.prefs ? { ...action, prefs: loadPrefs() } : action);

export default function App({ domain = driversDomain }) {
  // Every way a hub is entered - host init, resume, a dropped file, the demo -
  // starts from the options last set, wherever they were set.
  const [state, dispatch] = useReducer(withPrefs, initialState);
  const { model, assignments, addedDrivers, selectedLinks } = state;
  // standalone reads the session at mount; embedded the key isn't known until
  // dat:init lands, so the init handler re-reads it under the right key.
  const [saved, setSaved] = useState(() => (embedded ? null : loadSession()));
  const [notice, setNotice] = useState(null);
  const [behind, setBehind] = useState(false);   // offer a reload on the notice
  const [fatal, setFatal] = useState(null);
  // Load check: never saved. Warnings and eligibility read `checked`; patches and exports read `model`.
  const [trial, setTrial] = useState({});
  const checked = useMemo(() => withTrialLoads(model, trial), [model, trial]);
  const companion = useCompanion();
  // The shared catalogue, once per tab; a change to it re-renders every picker and match.
  useSyncExternalStore(onSharedParts, sharedSnapshot);
  useEffect(() => { companion?.parts?.list().then((r) => r && setSharedParts(r.parts)); }, [companion]);
  useOpened(companion);
  // the trail a report carries: its areas are sent, which the kit's own trail does not record
  const pageRef = useRef(state.view.page);
  pageRef.current = state.view.page;
  useEffect(() => {
    const click = (e) => noteClick(e, pageRef.current);
    document.addEventListener('click', click, true);
    return () => document.removeEventListener('click', click, true);
  }, []);

  // Standalone keeps the ask-first banner. Embedded resumes silently - the frame
  // is flaky by nature, so coming back to your own work is the expected outcome,
  // not a question. "Reset to current set" in the toolbar is the way out.
  const resume = () => {
    const pin = embedded && state.view.page === 'zone'
      && saved.model?.zones?.includes(state.view.zone) ? state.view : undefined;
    dispatch({ type: 'RESTORE', saved, view: pin, presets: loadTypes(), ...loadTypeExtras() });
    if (!embedded) api.resumeDesignDb(saved.model).then((m) => m && dispatch({ type: 'SET_MODEL', model: m }));
    setSaved(null);
  };
  const discard = () => { clearSession(); setSaved(null); };

  // the host's payload as posted, so reset can go back to it without a reload
  const fresh = useRef(null);
  const resetToCurrentSet = () => {
    if (!fresh.current) return;
    clearSession();
    // The hub's work goes; the set's type corrections are not this hub's to
    // discard - other hubs are relying on them.
    dispatch({ type: 'INIT', ...fresh.current, presets: loadTypes(), ...loadTypeExtras() });
  };

  // the message handler below is mounted once, so it can't close over state
  const hasModel = useRef(false);
  hasModel.current = !!model;
  const stateRef = useRef(state);
  stateRef.current = state;
  const types = useRef(null);              // driver type library, from dat:types
  const payload = useRef(null);            // last dat:init, for a types rebuild

  // Embed mode: the host posts both CSVs in over postMessage. Announce readiness
  // only after mount - iframe.onload fires well before React is listening.
  useEffect(() => {
    if (!embedded) return;
    const off = embed.onInit((msg, error) => {
      if (error) { if (hasModel.current) setNotice(error); else setFatal(error); return; }
      try {
        payload.current = msg;
        // What the payload MEANS is the domain's business - the two tools are
        // sent different things by different overlays.
        const model = domain.parseInit(msg, types.current);
        const focus = msg.focusZone;
        // No match is a legitimate state - a hub with no drivers yet is exactly
        // what this tool exists to fix. Land on the list with a notice instead.
        const matched = focus && model.zones.includes(focus);
        const notes = [
          focus && !matched ? `${focus} isn't in the data the host sent - showing everything it did send.` : null,
          embed.overlayNotice(msg.overlay, domain.overlay),
        ].filter(Boolean);
        if (notes.length) setNotice(notes.join(' '));
        setBehind(embed.toolIsBehind(msg.overlay, domain.overlay));
        setSessionKey(msg.context?.branchId, msg.context?.systemSetId, msg.context?.hubRef);
        const init = {
          model,
          context: msg.context ?? null,
          // corrections already made to these types from another hub of this set
          presets: loadTypes(), ...loadTypeExtras(),
          view: matched ? { page: 'zone', zone: focus } : undefined,
        };
        fresh.current = init;
        dispatch({ type: 'INIT', ...init });

        // Silent resume: the host's data is loaded first so the frame is never
        // blank, then prior work replaces it in the same tick if there is any.
        const prior = loadSession();
        if (prior?.model) {
          dispatch({ type: 'RESTORE', saved: prior, fresh: model, view: init.view, presets: loadTypes(), ...loadTypeExtras() });
        }
      } catch (e) {
        // a bad re-init when we already have working data is a notice, not a
        // wipe - don't take the user's zone away from them
        if (hasModel.current) setNotice(e.message); else setFatal(e.message);
        embed.sendError(e.message);
      }
    },
    // dat:types normally lands just before dat:init. If it arrives late the only
    // way to fold it in is to rebuild, so do that ONLY while the model is still
    // pristine - rebuilding would otherwise discard the user's work.
    (typesText) => {
      types.current = typesText;
      if (!hasModel.current || !payload.current) return;
      // pristine means no work of any kind, not only no cable moved: a driver
      // added or deleted and a forced type are lost to a rebuild just the same
      const s = stateRef.current;
      if (diffRows(s).length || s.addedDrivers.length || s.deletedDrivers.length
        || Object.keys(s.forcedTypes).length) {
        setNotice('Driver type definitions arrived after your changes - reopen this hub to apply them.');
        return;
      }
      // the same reading of the payload as the first time, with the library now
      const init = { ...fresh.current, model: domain.parseInit(payload.current, typesText) };
      fresh.current = init;
      // what belongs to the set or the session is carried as it stands now, and
      // the person stays on the page they are on
      const here = s.view.zone == null || init.model.zones.includes(s.view.zone) ? s.view : init.view;
      dispatch({ type: 'INIT', ...init, view: here, presets: s.presets, typeSizes: s.typeSizes, tbc: s.tbc,
        recipes: s.recipes, jboxes: s.jboxes, ownLine: s.ownLine, ruledOut: s.ruledOut, layouts: s.layouts });
    });
    embed.sendReady();
    return off;
  }, []);

  // The engine calls work on the model the state holds, including a resumed one.
  // A layout effect, so it lands before any page's own effects call the engine.
  useLayoutEffect(() => { if (model) domain.adopt?.(model); }, [model]);

  // Only once a hub is loaded: before that the prefs are the defaults, and
  // saving them would wipe the ones last set.
  useEffect(() => {
    if (model) savePrefs(state.prefs);
  }, [model, state.prefs]);

  // A preset changes what the catalogue says a type is, so the model is rebuilt
  // from the CSVs api.js kept. Assignments and added drivers are untouched - 
  // they key on refs, not on model identity.
  useEffect(() => {
    if (!model) return;
    const rebuilt = domain.rebuild(state.presets);
    if (rebuilt) dispatch({ type: 'SET_MODEL', model: rebuilt });
  }, [model, state.presets]);

  useEffect(() => {
    if (!model) return;
    let stale = false;
    domain.validate(checked, assignments, addedDrivers, { allowLocal: state.prefs.allowLocal })
      .then((r) => !stale && dispatch({ type: 'SET_FLAGS', flags: r.flags }))
      .catch(console.error);
    return () => { stale = true; };
  }, [checked, assignments, addedDrivers, state.prefs.allowLocal]);

  // One eligibility fetch per zone/state change powers dim-the-impossible,
  // fill-node, target counts and orphan detection.
  const zone = state.view.page === 'zone' ? state.view.zone : null;
  useEffect(() => {
    if (!model || !zone) return;
    let stale = false;
    domain.eligibility(checked, zone, assignments, addedDrivers)
      .then((r) => !stale && dispatch({ type: 'SET_ELIGIBILITY', eligibility: r }))
      .catch(console.error);
    return () => { stale = true; };
  }, [checked, zone, assignments, addedDrivers]);

  // best-fit green nodes = intersection of the selection's eligible nodes
  useEffect(() => {
    if (!selectedLinks.length || !state.eligibility) return;
    dispatch({ type: 'SET_SUGGESTIONS', suggestions: intersectionSuggestions(selectedLinks, state.eligibility) });
  }, [selectedLinks, state.eligibility]);

  // autosave the whole session (#3) - this already observes every mutation, so
  // it is also where the host gets told the change count (no reducer side effects).
  //
  useEffect(() => {
    saveSession(state, api.hubText());
    if (embedded && model) embed.send({ type: embed.topic('dirty'), changeCount: changeCount(state) });
  }, [model, assignments, addedDrivers, state.deletedDrivers, state.fixNodeSyntax, state.prefs, state.presets, state.typeSizes, state.tbc, state.recipes, state.jboxes, state.forcedTypes, state.approvedHubs, state.rowFilter, state.ownLine, state.ruledOut, state.layouts, state.view]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') dispatch({ type: 'SELECT_LINKS', linkRef: null, additive: false });
      // Undo is the hub page's and the estimate's. Anywhere else, or while typing,
      // it would take back a cable move nobody can see (and the text undo with it).
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || !['zone', 'estimate'].includes(pageRef.current)) return;
      if (e.target.closest?.('input, select, textarea, [contenteditable]')) return;
      if (e.key.toLowerCase() === 'z') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'REDO' : 'UNDO' });
      }
      if (e.key.toLowerCase() === 'y') { e.preventDefault(); dispatch({ type: 'REDO' }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A lab is opened by name with nothing loaded, so it brings its own data:
  // otherwise the link lands on the import screen and the point is lost.
  useEffect(() => {
    if (lab && !model && !embedded) {
      api.loadDemo().then((m) => dispatch({
        // the demo is rebuilt on every reload, so only the layout is resumed
        type: 'INIT', model: m, demo: true, layouts: loadSession()?.layouts ?? {},
      }));
    }
  }, [lab, model]);

  let screen;
  if (!model && embedded && fatal) {
    screen = <Fatal message={fatal} />;
  } else if (!model && embedded) {
    // A silent blank iframe is the worst failure mode - it looks identical to a
    // broken host. Always say which of the two we are.
    screen = (
      <div className="container d-flex justify-content-center align-items-center min-vh-100">
        <div className="alert alert-secondary text-center mb-0">
          Waiting for the host to send this hub’s data…
        </div>
      </div>
    );
  } else if (!model && lab) {
    screen = <div className="container py-5 text-secondary">Loading the demo…</div>;
  } else if (!model) {
    screen = <ImportScreen dispatch={dispatch} saved={saved} onResume={resume} onDiscard={discard} />;
    // ?lab=hub opens on the layout, but must still be able to leave it: the
    // Add drivers button goes to the types page and comes back.
  } else if (state.view.page === 'layout' || (lab === 'hub' && state.view.page === 'landing')) {
    // Still a test surface. Two ways in: ?lab=hub for the standalone demo, and a
    // deliberately quiet mark on a hub's page. The overlay is bound to a hub, so
    // the hub page is the only place an embedded user can reach it from - and
    // from there it opens on that hub and goes back to it.
    const fromHub = state.view.page === 'layout';
    // a hub lays out space; a panel lays out ways
    const Layout = domain.id === 'lcp' ? PanelLayout : HubLayoutLab;
    screen = <Layout state={state} dispatch={dispatch}
      zone={fromHub ? state.view.zone : null}
      onBack={fromHub
        ? () => dispatch({ type: 'SET_VIEW', view: { page: state.view.from === 'estimate' ? 'estimate' : 'zone', zone: state.view.zone } })
        : null} />;
  } else if (state.view.page === 'estimate') {
    screen = <EstimatePage state={state} dispatch={dispatch} zone={state.view.zone}
      trial={trial} setTrial={setTrial} />;
  } else if (state.view.page === 'drivers' || state.view.page === 'types') {
    // One screen. With a hub it adds a driver to it; without one it is the
    // catalogue. 'types' is kept as a route because saved views point at it.
    screen = <TypesPage state={state} dispatch={dispatch} zone={state.view.zone ?? null} />;
  } else if (state.view.page === 'zone') {
    screen = <ZonePage state={state} dispatch={dispatch} zone={state.view.zone} trial={trial} setTrial={setTrial}
      onResetToCurrentSet={embedded ? resetToCurrentSet : null} />;
  } else {
    screen = <Landing state={state} dispatch={dispatch} />;
  }
  // What a SENT report may look up its row in (bugReports.js remoteReport picks from it).
  // a parse that failed never reached INIT, so the host's own context is all a crash has
  const context = state.context ?? payload.current?.context ?? null;
  const reportData = () => ({
    model, assignments, addedDrivers, flags: state.flags, context,
    mode: embedded ? `embed:${domain.id}` : 'standalone', overlay: payload.current?.overlay,
  });

  return (
    <DomainProvider value={domain}>
    <LabelContext.Provider value={state.prefs.label}>
      <div className="app-shell">
      {notice && (
        <div className="alert alert-warning d-flex align-items-center gap-2 py-2 mb-0">
          <span className="material-icons">info</span>
          <div className="flex-grow-1 small">{notice}</div>
          {behind && (
            <button className="btn btn-sm btn-warning d-flex align-items-center gap-1"
              title="Load the latest published tool. Your work is saved and comes back."
              onClick={() => { saveSession(stateRef.current, api.hubText()); window.location.replace(embed.freshUrl(window.location.href)); }}>
              <span className="material-icons small-icon">refresh</span>Reload tool
            </button>
          )}
          <button className="btn-close" onClick={() => setNotice(null)} />
        </div>
      )}
      {!embedded && <DesignDbRefresh state={state} dispatch={dispatch} />}
      {/* the screen as the person sees it: a lab keeps the view on 'landing',
          which would send whoever reads the report to the wrong place */}
      <ErrorBoundary context={context}
        where={lab && state.view.page === 'landing' ? `lab:${lab}` : state.view.page}
        send={companion?.report && ((r) => companion.report(remoteReport(r, reportData())))}>
        {screen}
      </ErrorBoundary>
      </div>
      {/* The build this is, bottom-right on every page so a screenshot names it. Dev is red,
          so a dev screenshot can't pass for prod. Same scheme as PS&R. */}
      <span className={`build-badge${APP_CHANNEL === 'dev' ? ' is-dev' : ''}`} data-testid="build-badge">
        {APP_CHANNEL === 'dev' ? 'DEV · ' : ''}{BUILD_NAME}
      </span>
      <BugReporter screen={state.view.page} toMarkdown={reportsToMarkdown}
        send={companion?.report} toRemote={(r) => remoteReport(r, reportData())}
        build={({ note, kind, target, capture, id, extra }) => ({
          ...buildReport({ note, kind, target, withWhere: capture, id, app: {
            screen: state.view.page, zone: state.view.zone,
            counts: model ? { drivers: model.drivers.length, links: model.links.length,
              requirements: (model.requirements || []).length, assigned: Object.keys(assignments).length } : undefined,
          } }),
          ...extra,
        })}
        where={(target, via) => {
          const d = domContext(target);
          return [state.view.page, d.dialogs.at(-1), d.areas[0], via ? `last clicked ${d.element}` : d.element].filter(Boolean).join(' · ');
        }} />
      {state.demo && model && <Tutorial dispatch={dispatch} view={state.view} />}
    </LabelContext.Provider>
    </DomainProvider>
  );
}
