import { fixNodeName, nextDriverRef, outRef, presetToType, sameRefs } from './engine.js';

// Added drivers all export as the same placeholder ref; outRef strips the
// internal tag that keeps them apart. Re-exported so components have one import.
export { outRef };

export const keyOf = (driverRef, node) => `${driverRef}|${node}`;

// available cable-label fields (block face) - order here is display order
export const LABEL_FIELDS = [
  { key: 'ref', label: 'Ref' },
  { key: 'loadW', label: 'Load (W)' },
  { key: 'currentA', label: 'Current (A)' },
  { key: 'voltageV', label: 'Voltage (V)' },
  { key: 'fvV', label: 'fV' },
  { key: 'controlGroup', label: 'ControlGroup' },
  { key: 'location', label: 'Location' },
  { key: 'positionType', label: 'Position type' },
];
// label: current behaviour. The two sizing knobs live here so they survive a
// reload like every other UI pref.
// The estimate constraints default conservative: at tender stage a tight answer
// has quietly made design decisions nobody has taken yet.
export const DEFAULT_PREFS = {
  label: ['loadW', 'fvV'],
  restrictControlGroup: true,
  margin: 0.05,
  splitByType: true,
  splitByLocation: false,
  nodeSplitByType: false,
  nodeSplitByLocation: false,
  pickBy: 'single',           // how the estimate picks a driver type: single | fewest | spareOutputs
  allowLocal: false,    // Local control type drivers: left out of sizing, flagged in a hub
  patchPerDriver: false, // estimate patch: one row per driver, not one per type per hub
  hubByHub: false,      // estimate: show one hub at a time (standalone, whole job)
  pvPower: false,       // estimate pivot: show the Total Power column
  pvFv: false,          // estimate pivot: show the Total Forward Voltage column
  pvName: false,        // estimate pivot: show the Driver Name column
  snapMm: 5,            // resize grid in the space layout
};

export const initialState = {
  model: null,
  assignments: {},
  addedDrivers: [],
  undo: [],
  redo: [],
  flags: [],
  selectedLinks: [],    // link refs selected for click-move / best-fit (multi, #8)
  suggestions: null,    // Set of "driver|node" keys that would pass (derived from eligibility)
  draggingLink: null,   // link ref mid-drag, for ghost preview
  eligibility: null,    // {nodesByLink, impossibleByLink} for the current zone
  focusNode: null,      // "driver|node" - fill-this-node mode (reverse flow, #3)
  distributeGroup: null, // ControlGroup being distributed across marked nodes (#2)
  distributeNodes: [],   // node keys marked as distribution targets
  prefs: DEFAULT_PREFS, // persisted UI prefs (label config)
  presets: {},          // typeRef -> driver type preset patched/invented here
  layouts: {},          // hub -> { bays, opts, tray, enclosures } from the space layout
  typeSizes: {},        // typeRef -> { size } typed in the space layout
  tbc: {},              // ref -> { sheet, isTBC, isPropertiesTBC } set here
  recipes: {},          // wrapper typeRef -> [part] arranged here
  jboxes: {},           // driver Element ref -> junction box count set here
  forcedTypes: {},      // `${hub}|${estimate line key}` -> typeRef chosen by hand
  approvedHubs: {},     // hub label -> its estimate when ticked for the Elements patch (standalone)
  rowFilter: {},        // requirement field -> values left out of the estimate (engine ROW_FILTERS)
  ownLine: [],          // PositionTypeRefs toggled against the estimate's own-line default (engine isOwnLine)
  ruledOut: {},         // PositionTypeRef -> driver typeRefs the estimate may not pick for it (the matrix)
  demo: false,          // demo dataset loaded → show the tutorial
  deletedDrivers: [],   // refs of DesignDB drivers to mark IsDeleted in the patch
  fixNodeSyntax: false, // sweep banned ':' nodes out of LinksMap in the patch
  context: null,        // embed mode: { systemSetId, hubRef, hubLabel } from the host
  view: { page: 'landing' },
};

const CLEAR_MODES = { selectedLinks: [], suggestions: null, focusNode: null, distributeGroup: null, distributeNodes: [] };

const cloneAssignments = (a) =>
  Object.fromEntries(Object.entries(a).map(([k, v]) => [k, { ...v, refs: [...v.refs] }]));

// An existing ElementType in the shape a preset is held in, so a correction that
// only touches the node names leaves every rating exactly as the DesignDB has it.
const typeAsPreset = (t) => ({
  typeRef: t.typeRef,
  name: t.name ?? '',
  powerType: t.powerType ?? null,
  maxPowerW: t.maxPowerW ?? null,
  currentA: t.currentA ?? null,
  outputVoltageV: t.outputVoltageV ?? null,
  outputs: t.nodes?.length ?? 1,
  addresses: t.ballast ?? null,
  nodeNames: t.nodes?.map((n) => n.name) ?? null,
  nodeMaxLoadW: t.nodes?.[0]?.maxLoadW ?? null,
  nodeMaxFvV: t.nodes?.[0]?.maxFvV ?? null,
  nodeCurrentA: t.nodeCurrentA ?? null,
  controlType: t.controlType ?? null,
  invented: false,
});

// ---- a type's node list changing under the cables already on it ----
// Assignments are keyed by node name, so a preset that renames or removes a node
// has to take the keys with it, in the undo and redo steps as well: presets stay
// out of undo, and a step restored later would otherwise bring back keys for
// nodes no driver has, with the cables on them neither placed nor in the tray.

const typeNodes = (state, typeRef) => (state.presets[typeRef]
  ? presetToType(state.presets[typeRef]).nodes
  : state.model?.inventory?.find((t) => t.typeRef === typeRef)?.nodes) ?? [];

// What the DesignDB itself says the type's nodes are; null when the type only exists as a preset.
function designNodes(state, typeRef) {
  const t = state.model?.inventory?.find((x) => x.typeRef === typeRef);
  if (!t || t.designDB === null) return null;
  return t.designDB?.nodes ?? t.nodes ?? [];
}

function nodeChanges(state, typeRef, oldNodes, newNodes) {
  const now = newNodes.map((n) => n.name);
  const rename = new Map();
  const drop = new Set();
  // A driver from the form keeps its own node names, except a banned ':' the
  // type now spells with '-' (engine applyPresets). The baseline has the names it came with.
  const ofType = new Set((state.model?.drivers ?? []).filter((d) => d.typeRef === typeRef).map((d) => d.ref));
  for (const key of Object.keys(state.model?.baseline ?? {})) {
    const at = key.indexOf('|');
    const ref = key.slice(0, at);
    const node = key.slice(at + 1);
    const fixed = fixNodeName(node);
    if (fixed === node || !ofType.has(ref)) continue;
    if (now.includes(node)) rename.set(keyOf(ref, fixed), key);
    else if (now.includes(fixed)) rename.set(key, keyOf(ref, fixed));
  }
  // One added here takes the type's node list as it stands, so its keys follow by position.
  const added = new Set([state, ...state.undo, ...state.redo].flatMap((x) => x.addedDrivers ?? [])
    .filter((d) => d.typeRef === typeRef).map((d) => d.ref));
  for (const ref of added) {
    oldNodes.forEach((n, i) => {
      if (now[i] == null) drop.add(keyOf(ref, n.name));        // the output is gone: its cables go back to the tray
      else if (now[i] !== n.name) rename.set(keyOf(ref, n.name), keyOf(ref, now[i]));
    });
  }
  return { rename, drop };
}

function respell(assignments, { rename, drop }) {
  const out = {};
  for (const [k, v] of Object.entries(assignments)) {
    if (drop.has(k)) continue;
    const to = rename.get(k) ?? k;
    out[to] = out[to]
      ? { ...out[to], toEntityType: out[to].toEntityType || v.toEntityType, refs: [...out[to].refs, ...v.refs] }
      : v;
  }
  return out;
}

// the fields of `state` a node change touches; {} when it touches none
function respellAll(state, ch) {
  if (!ch.rename.size && !ch.drop.size) return {};
  const step = (x) => ({ ...x, assignments: respell(x.assignments, ch) });
  return { assignments: respell(state.assignments, ch), undo: state.undo.map(step), redo: state.redo.map(step) };
}

// Does any correction still held rename a banned ':' node? That is what the LinksMap sweep is for.
const stillFixes = (state, presets) => Object.values(presets).some((p) => {
  const t = state.model?.inventory?.find((x) => x.typeRef === p.typeRef);
  return (t?.designDB?.nodes ?? t?.nodes ?? []).some((n) => fixNodeName(n.name) !== n.name
    && (p.nodeNames ?? []).includes(fixNodeName(n.name)));
});

// A type that exists only as a preset, with a driver added here that is one.
// DELETE_PRESET refuses it, so the pages don't offer it: remove the driver first.
export const presetPinned = (state, typeRef) => !!state.presets[typeRef]
  && !designNodes(state, typeRef) && state.addedDrivers.some((d) => d.typeRef === typeRef);

// what an undo step restores: the cables, the drivers, and the estimate's driver-type choices (report TRF856)
const snapOf = (s) => ({
  assignments: s.assignments, addedDrivers: s.addedDrivers, deletedDrivers: s.deletedDrivers,
  forcedTypes: s.forcedTypes, ownLine: s.ownLine, ruledOut: s.ruledOut,
});

// every mutation pushes the prior state onto undo and drops the redo stack
function withUndo(state, next) {
  return {
    ...state,
    ...next,
    undo: [...state.undo, snapOf(state)],
    redo: [],
  };
}

export function reducer(state, action) {
  switch (action.type) {
    case 'INIT':
      return {
        ...initialState,
        model: action.model,
        assignments: cloneAssignments(action.model.baseline),
        prefs: { ...DEFAULT_PREFS, ...(action.prefs ?? {}) },
        demo: !!action.demo,
        context: action.context ?? null,
        // Type corrections belong to the set, not the hub - the ones made in
        // another hub of this set arrive here already applied.
        presets: action.presets ?? {},
        typeSizes: action.typeSizes ?? {},
        tbc: action.tbc ?? {},
        recipes: action.recipes ?? {},
        jboxes: action.jboxes ?? {},
        ownLine: action.ownLine ?? [],
        ruledOut: action.ruledOut ?? {},
        layouts: action.layouts ?? {},
        // an estimate has no cables to assign, so it never lands on a zone
        view: action.view ?? (action.model.mode === 'estimate'
          ? { page: 'estimate' }
          : initialState.view),
      };

    case 'MOVE': {
      const { linkRef, toKey } = action; // toKey null = back to tray
      if (linkRef == null) return state;
      const target = state.assignments[toKey];
      if (toKey && target?.refs.length && target.toEntityType === 'Position') return state; // uniformity
      // already where it is going: not an edit, so not an undo step
      const placed = Object.values(state.assignments).some((e) => e.refs.includes(linkRef));
      if (toKey ? target?.refs.includes(linkRef) : !placed) return { ...state, ...CLEAR_MODES };
      const assignments = cloneAssignments(state.assignments);
      for (const entry of Object.values(assignments)) {
        entry.refs = entry.refs.filter((r) => r !== linkRef);
      }
      if (toKey) {
        assignments[toKey] = assignments[toKey] ?? { toEntityType: '', refs: [] };
        assignments[toKey].refs.push(linkRef);
        assignments[toKey].toEntityType = 'Link';
      }
      return withUndo(state, { assignments, ...CLEAR_MODES });
    }

    case 'MOVE_MANY': {
      // move several links at once - a ControlGroup (#2) or a multi-selection (#8).
      const { toKey } = action; // toKey null = unassign all
      const linkRefs = [...new Set(action.linkRefs)].filter((r) => r != null);
      if (!linkRefs.length) return { ...state, ...CLEAR_MODES };
      const target = state.assignments[toKey];
      if (toKey && target?.refs.length && target.toEntityType === 'Position') return state;
      const assignments = cloneAssignments(state.assignments);
      const moving = new Set(linkRefs);
      for (const entry of Object.values(assignments)) {
        entry.refs = entry.refs.filter((r) => !moving.has(r));
      }
      if (toKey) {
        assignments[toKey] = assignments[toKey] ?? { toEntityType: '', refs: [] };
        assignments[toKey].refs.push(...linkRefs);
        assignments[toKey].toEntityType = 'Link';
      }
      return withUndo(state, { assignments, ...CLEAR_MODES });
    }

    case 'DISTRIBUTE': {
      // spread a ControlGroup across the marked nodes (#2) - placements: {nodeKey: [refs]}
      const { placements } = action;
      const moving = new Set(Object.values(placements).flat());
      if (!moving.size) return { ...state, ...CLEAR_MODES };
      const assignments = cloneAssignments(state.assignments);
      for (const entry of Object.values(assignments)) entry.refs = entry.refs.filter((r) => !moving.has(r));
      for (const [key, refs] of Object.entries(placements)) {
        if (!refs.length) continue;
        assignments[key] = assignments[key] ?? { toEntityType: '', refs: [] };
        assignments[key].refs.push(...refs);
        assignments[key].toEntityType = 'Link';
      }
      return withUndo(state, { assignments, ...CLEAR_MODES });
    }

    case 'REVERT_KEY': {
      // reset one node back to the imported baseline (#5)
      const { key } = action;
      const assignments = cloneAssignments(state.assignments);
      const base = state.model.baseline[key];
      // a cable it started with may have been moved elsewhere since: it comes back, not copied
      const back = new Set(base?.refs ?? []);
      for (const entry of Object.values(assignments)) entry.refs = entry.refs.filter((r) => !back.has(r));
      assignments[key] = base
        ? { toEntityType: base.toEntityType, refs: [...base.refs] }
        : { toEntityType: '', refs: [] }; // added-driver node has no baseline
      return withUndo(state, { assignments, ...CLEAR_MODES });
    }

    // A row with a Quantity broken into single drivers. It keeps its Ref as one of
    // them; the rest are added under the placeholder, each marked with the row it
    // came from. A quantity row never has cables, so there is nothing to move.
    case 'SPLIT_QUANTITY': {
      const { ref, typeRef, zone, quantity } = action;
      if (!(quantity > 1) || state.addedDrivers.some((d) => d.split === ref)) return state;
      const template = state.model.inventory.find((t) => t.typeRef === typeRef);
      const taken = new Set([...state.model.drivers.map((d) => d.ref), ...state.addedDrivers.map((d) => d.ref)]);
      const assignments = cloneAssignments(state.assignments);
      const added = [];
      for (let i = 1; i < quantity; i += 1) {
        const r = nextDriverRef(taken);
        taken.add(r);
        for (const node of template?.nodes ?? []) assignments[keyOf(r, node.name)] = { toEntityType: '', refs: [] };
        added.push({ ref: r, typeRef, zone, split: ref });
      }
      return withUndo(state, { assignments, addedDrivers: [...state.addedDrivers, ...added] });
    }

    case 'ADD_DRIVER': {
      const { typeRef, zone, quantity = 1 } = action;
      const taken = new Set([
        ...state.model.drivers.map((d) => d.ref),
        ...state.addedDrivers.map((d) => d.ref),
      ]);
      const n = Math.max(1, Math.floor(quantity) || 1);
      // A type invented from the datasheet is a preset first: the model is
      // rebuilt from presets in an effect, so "Create and add" dispatches
      // SET_PRESET and lands here before the inventory has heard of it. Reading
      // the preset directly is what the rebuild would have produced anyway.
      const template = state.model.inventory.find((t) => t.typeRef === typeRef)
        ?? (state.presets[typeRef] ? presetToType(state.presets[typeRef]) : null);
      if (!template) return state;
      const assignments = cloneAssignments(state.assignments);
      const added = [];
      for (let i = 0; i < n; i += 1) {
        const ref = nextDriverRef(taken);
        taken.add(ref);
        for (const node of template.nodes ?? []) {
          assignments[keyOf(ref, node.name)] = { toEntityType: '', refs: [] };
        }
        added.push({ ref, typeRef, zone });
      }
      return withUndo(state, { assignments, addedDrivers: [...state.addedDrivers, ...added] });
    }

    // Removing a driver is two different things. One added here has no row in
    // the workbook yet, so it simply stops existing. One that is really in the
    // DesignDB cannot be un-added: the row is marked IsDeleted and patched, the
    // same way the workbook would have it done by hand.
    case 'REMOVE_DRIVER': {
      const { ref } = action;
      const added = state.addedDrivers.some((d) => d.ref === ref);
      if (!added && !state.model.drivers.some((d) => d.ref === ref)) return state;
      const assignments = cloneAssignments(state.assignments);
      // its cables go back to the tray either way - a deleted driver cannot keep
      // them, and the patch has to repoint them somewhere
      for (const key of Object.keys(assignments)) {
        if (key.split('|')[0] === ref) delete assignments[key];
      }
      return withUndo(state, {
        assignments,
        addedDrivers: state.addedDrivers.filter((d) => d.ref !== ref),
        deletedDrivers: added ? state.deletedDrivers : [...new Set([...state.deletedDrivers, ref])],
      });
    }

    case 'RESTORE_DRIVER': {
      const { ref } = action;
      if (!state.deletedDrivers.includes(ref)) return state;
      const driver = state.model.drivers.find((d) => d.ref === ref);
      const assignments = cloneAssignments(state.assignments);
      for (const node of driver?.nodes ?? []) {
        const key = keyOf(ref, node.name);
        assignments[key] = assignments[key] ?? { toEntityType: '', refs: [] };
      }
      return withUndo(state, {
        assignments,
        deletedDrivers: state.deletedDrivers.filter((r) => r !== ref),
      });
    }

    // Correct every banned ':' node on the job at once. A rename, not a move:
    // the node keeps its identity, so the cables on it stay on it - the
    // assignment keys are just re-spelled. The LinksMap half is swept across the
    // whole sheet by the patch, because a node written this way is used by hubs
    // this session has never opened.
    case 'FIX_NODE_SYNTAX': {
      const { types } = action;      // [{ typeRef, nodeNames }]
      if (!types.length) return state;
      // A type correction, so like any preset it is not an undo step: the keys
      // are re-spelled in the undo and redo steps too, one type at a time.
      let next = state;
      for (const t of types) {
        const cur = next.model.inventory.find((x) => x.typeRef === t.typeRef);
        if (!cur) continue;
        const preset = {
          ...(next.presets[t.typeRef] ?? typeAsPreset(cur)),
          typeRef: t.typeRef,
          nodeNames: t.nodeNames,
          outputs: t.nodeNames.length,
        };
        const ch = nodeChanges(next, t.typeRef, typeNodes(next, t.typeRef), presetToType(preset).nodes);
        next = { ...next, ...respellAll(next, ch), presets: { ...next.presets, [t.typeRef]: preset } };
      }
      return next === state ? state : { ...next, fixNodeSyntax: true };
    }

    case 'APPLY_PLAN': {
      // A whole suggestion - drivers plus their cables - is ONE undo step: it was
      // one decision, and undoing it a driver at a time would be unusable.
      const { drivers, placements } = action;
      if (!drivers.length) return state;
      const byType = Object.fromEntries(state.model.inventory.map((t) => [t.typeRef, t]));
      const moving = new Set(Object.values(placements).flat());
      const assignments = cloneAssignments(state.assignments);
      for (const entry of Object.values(assignments)) entry.refs = entry.refs.filter((r) => !moving.has(r));
      for (const d of drivers) {
        for (const node of byType[d.typeRef]?.nodes ?? []) {
          assignments[keyOf(d.ref, node.name)] = { toEntityType: '', refs: [] };
        }
      }
      for (const [key, refs] of Object.entries(placements)) {
        assignments[key] = { toEntityType: refs.length ? 'Link' : '', refs: [...refs] };
      }
      return withUndo(state, {
        assignments,
        addedDrivers: [...state.addedDrivers, ...drivers],
        ...CLEAR_MODES,
      });
    }

    case 'UNDO': {
      if (!state.undo.length) return state;
      const prev = state.undo[state.undo.length - 1];
      const snap = snapOf(state);
      return { ...state, ...prev, undo: state.undo.slice(0, -1), redo: [...state.redo, snap], ...CLEAR_MODES };
    }

    case 'REDO': {
      if (!state.redo.length) return state;
      const nextS = state.redo[state.redo.length - 1];
      const snap = snapOf(state);
      return { ...state, ...nextS, redo: state.redo.slice(0, -1), undo: [...state.undo, snap], ...CLEAR_MODES };
    }

    case 'RESTORE': { // full session restore from localStorage (#3)
      // The saved model is the one the work was done against, so it stays. But
      // the assessment rows are read-only data from the host, never edited here:
      // the host's fresh copy always wins, or a session saved before a hub had
      // them (or under an older reading of them) hides them for good.
      const fresh = action.fresh;
      const model = fresh ? {
        ...action.saved.model,
        requirements: fresh.requirements ?? [],
        zones: [...new Set([...(action.saved.model.zones ?? []), ...(fresh.zones ?? [])])].sort(),
      } : action.saved.model;
      return {
        ...initialState,
        model,
        assignments: action.saved.assignments,
        addedDrivers: action.saved.addedDrivers ?? [],
        deletedDrivers: action.saved.deletedDrivers ?? [],
        fixNodeSyntax: !!action.saved.fixNodeSyntax,
        // the options last set anywhere win over the ones this hub was saved with
        prefs: { ...DEFAULT_PREFS, ...(action.saved.prefs ?? {}), ...(action.prefs ?? {}) },
        // the hub's own saved presets, plus any made in another hub since
        presets: { ...(action.saved.presets ?? {}), ...(action.presets ?? {}) },
        typeSizes: { ...(action.saved.typeSizes ?? {}), ...(action.typeSizes ?? {}) },
        tbc: { ...(action.saved.tbc ?? {}), ...(action.tbc ?? {}) },
        recipes: { ...(action.saved.recipes ?? {}), ...(action.recipes ?? {}) },
        jboxes: { ...(action.saved.jboxes ?? {}), ...(action.jboxes ?? {}) },
        forcedTypes: action.saved.forcedTypes ?? {},
        approvedHubs: action.saved.approvedHubs ?? {},
        rowFilter: action.saved.rowFilter ?? {},
        // the set's, like the type extras above - the hub's own copy is only a fallback
        ownLine: action.ownLine ?? action.saved.ownLine ?? [],
        ruledOut: action.ruledOut ?? action.saved.ruledOut ?? {},
        layouts: action.saved.layouts ?? {},
        context: state.context, // host context outlives a resume
        // action.view pins where to land. Embedded that is the hub the host
        // opened this frame on: a resume must restore the *work*, not navigate
        // somewhere else, because the surrounding modal is hub-specific and the
        // user has no way back.
        view: action.view ?? action.saved.view ?? { page: 'landing' },
      };
    }

    // Presets are catalogue-level, like prefs: they change what CAN be built, not
    // what has been. Keeping them out of the undo stack means Ctrl+Z stays about
    // cable moves, and a preset cannot be silently un-defined under a driver
    // that is using it.
    case 'SET_PRESET': {
      const p = action.preset;
      const ch = nodeChanges(state, p.typeRef, typeNodes(state, p.typeRef), presetToType(p).nodes);
      return { ...state, ...respellAll(state, ch), presets: { ...state.presets, [p.typeRef]: p } };
    }
    case 'DELETE_PRESET': {
      const p = state.presets[action.typeRef];
      if (!p) return state;
      const design = designNodes(state, action.typeRef);
      // the type exists only as this preset, and a driver added here is one: remove the driver first
      if (presetPinned(state, action.typeRef)) return state;
      const presets = { ...state.presets };
      delete presets[action.typeRef];
      const ch = design ? nodeChanges(state, action.typeRef, presetToType(p).nodes, design) : null;
      return {
        ...state,
        ...(ch ? respellAll(state, ch) : {}),
        presets,
        fixNodeSyntax: state.fixNodeSyntax && stillFixes(state, presets),
      };
    }
    // A size typed in the space layout, and a TBC flag. Both belong to the set
    // like presets, and stay out of undo for the same reason. null clears one.
    case 'SET_TYPE_SIZE': {
      const typeSizes = { ...state.typeSizes };
      if (action.size) typeSizes[action.typeRef] = { size: action.size };
      else delete typeSizes[action.typeRef];
      return { ...state, typeSizes };
    }
    case 'SET_TBC': {
      const tbc = { ...state.tbc };
      if (action.flags) tbc[action.ref] = action.flags;
      else delete tbc[action.ref];
      return { ...state, tbc };
    }
    // A wrapper's parts arranged here, and a driver Element's junction boxes.
    // The set's, like sizes; null clears.
    case 'SET_RECIPE': {
      const recipes = { ...state.recipes };
      if (action.parts?.length) recipes[action.typeRef] = action.parts;
      else delete recipes[action.typeRef];
      return { ...state, recipes };
    }
    case 'SET_JBOXES': {
      const jboxes = { ...state.jboxes };
      if (action.count == null) delete jboxes[action.ref];
      else jboxes[action.ref] = action.count;
      return { ...state, jboxes };
    }
    case 'SET_MODEL': // rebuilt with the current presets; assignments survive
      return { ...state, model: action.model };

    // The space layout, kept per hub. It belongs to the session rather than to
    // the screen: going to the allocation tab and back must not lose the bays.
    // Out of undo, which the layout keeps its own stack for.
    case 'SET_LAYOUTS':
      return { ...state, layouts: action.layouts };

    case 'FORCE_TYPE': {
      const forcedTypes = { ...state.forcedTypes };
      for (const key of action.keys ?? [action.key]) {   // keys: every line of a PositionType at once
        if (action.typeRef) forcedTypes[key] = action.typeRef;
        else delete forcedTypes[key];
      }
      return withUndo(state, { forcedTypes });
    }
    // out of undo, like the layouts: approving a hub isn't an edit to the design
    case 'APPROVE_HUB': {
      // `sigs`: hub -> the estimate being approved; toggled unless `on` says which way
      const approvedHubs = { ...state.approvedHubs };
      for (const [z, sig] of Object.entries(action.sigs)) {
        if (action.on ?? !(z in approvedHubs)) approvedHubs[z] = sig; else delete approvedHubs[z];
      }
      return { ...state, approvedHubs };
    }
    // `pairs`: [PositionType, typeRef, on?] to rule out (on) or back in; a pair's own
    // `on` beats the action's, so one undoable step can do both; none clears them all
    case 'RULE_OUT': {
      if (!action.pairs) return withUndo(state, { ruledOut: {} });
      const ruledOut = { ...state.ruledOut };
      for (const [pt, t, on = action.on] of action.pairs) {
        const left = (ruledOut[pt] ?? []).filter((x) => x !== t);
        ruledOut[pt] = on ? [...left, t] : left;
        if (!ruledOut[pt].length) delete ruledOut[pt];
      }
      return withUndo(state, { ruledOut });
    }
    case 'OWN_LINE': {
      const ownLine = state.ownLine.filter((t) => t !== action.positionType);
      if (ownLine.length === state.ownLine.length) ownLine.push(action.positionType);
      return withUndo(state, { ownLine });
    }
    case 'SET_ROW_FILTER':
      // null drops the column from the filter list, [] keeps it listed with nothing left out
      if (action.values == null) {
        const { [action.field]: _, ...rest } = state.rowFilter;
        return { ...state, rowFilter: rest };
      }
      return { ...state, rowFilter: { ...state.rowFilter, [action.field]: action.values } };
    case 'SET_PREFS':
      return { ...state, prefs: { ...state.prefs, ...action.prefs } };
    case 'SET_FLAGS':
      return { ...state, flags: action.flags };
    case 'SET_ELIGIBILITY':
      return { ...state, eligibility: action.eligibility };
    case 'SELECT_LINKS': {
      // additive (Ctrl/⌘) toggles; plain click selects one (or deselects if it was the only one)
      const { linkRef, additive } = action;
      if (linkRef == null) return { ...state, ...CLEAR_MODES }; // Escape: nothing selected, every mode off
      const cur = state.selectedLinks;
      let selectedLinks;
      if (additive) selectedLinks = cur.includes(linkRef) ? cur.filter((r) => r !== linkRef) : [...cur, linkRef];
      else selectedLinks = cur.length === 1 && cur[0] === linkRef ? [] : [linkRef];
      return { ...state, ...CLEAR_MODES, selectedLinks };
    }
    case 'SET_SUGGESTIONS':
      return { ...state, suggestions: action.suggestions };
    case 'FOCUS_NODE':
      return { ...state, ...CLEAR_MODES, focusNode: state.focusNode === action.key ? null : action.key };
    case 'START_DISTRIBUTE': // toggle distribute mode for a ControlGroup
      return { ...state, ...CLEAR_MODES, distributeGroup: state.distributeGroup === action.group ? null : action.group };
    case 'TOGGLE_DIST_NODE': { // mark/unmark a node as a distribution target
      const marked = state.distributeNodes.includes(action.key)
        ? state.distributeNodes.filter((k) => k !== action.key)
        : [...state.distributeNodes, action.key];
      return { ...state, distributeNodes: marked };
    }
    case 'SET_DRAGGING':
      return { ...state, draggingLink: action.linkRef };
    case 'SET_VIEW':
      return { ...state, ...CLEAR_MODES, view: action.view };
    default:
      return state;
  }
}

// ---- derived helpers ----

export function effectiveDrivers(model, addedDrivers, deletedDrivers) {
  const byType = Object.fromEntries(model.inventory.map((t) => [t.typeRef, t]));
  const gone = new Set(deletedDrivers ?? []);
  return [
    ...model.drivers.filter((d) => !gone.has(d.ref)),
    // nodes: [] for a type nothing describes any more, so nothing downstream reads undefined
    ...(addedDrivers ?? []).map((a) => ({ nodes: [], typeRef: a.typeRef, ...byType[a.typeRef], ref: a.ref, zone: a.zone, added: true, split: a.split ?? null })),
  ];
}

// Everything the hub holds that the driver form never mentioned. The form is built
// from cables, so an early design - "4 of this driver in this hub", no cables yet,
// as set 106449 has it - never reaches it. Those Elements exist in the DB, so they
// are drawn and placed, but never marked added: no patch appends them.
export function hubElements(model, drivers, rows, zone) {
  const byType = Object.fromEntries((model?.inventory ?? []).map((t) => [t.typeRef, t]));
  const known = new Set((drivers ?? []).map((d) => d.ref));
  return Object.values(rows?.elements ?? {})
    .filter((e) => e.typeRef && !known.has(e.ref))
    .map((e) => {
      const t = byType[e.typeRef];
      return {
        ...(t ?? { nodes: [] }),
        typeRef: e.typeRef, ref: e.ref, zone,
        name: e.name || '', typeName: t?.name ?? '', fromDb: true,
      };
    });
}

export function linksByRef(model) {
  return Object.fromEntries(model.links.map((l) => [l.ref, l]));
}

export function driverLoad(driver, assignments, links) {
  let total = 0;
  for (const node of driver.nodes) {
    for (const ref of assignments[keyOf(driver.ref, node.name)]?.refs ?? []) {
      total += links[ref]?.loadW ?? 0;
    }
  }
  return total;
}

export function assignedRefs(assignments) {
  const set = new Set();
  for (const entry of Object.values(assignments)) entry.refs.forEach((r) => set.add(r));
  return set;
}

// Order-insensitive: pulling a cable off a node and dropping it back leaves the
// row exactly as imported, so it must not read as pending.
export function isPending(key, assignments, baseline) {
  return !sameRefs(assignments[key]?.refs, baseline[key]?.refs);
}

// Every node that differs from the imported baseline, plus every node of a
// driver added in the UI. This is the "Review changes (N)" list; it is also the
// changeCount reported to an embedding host, so there is one definition.
export function diffRows(state) {
  const { assignments, addedDrivers, model } = state;
  const added = new Set(addedDrivers.map((d) => d.ref));
  const rows = [];
  const keys = new Set([...Object.keys(model.baseline), ...Object.keys(assignments)]);
  for (const key of [...keys].sort()) {
    const oldRefs = model.baseline[key]?.refs ?? [];
    const newRefs = assignments[key]?.refs ?? [];
    const isNew = added.has(key.split('|')[0]);
    if (isNew || !sameRefs(oldRefs, newRefs)) {
      rows.push({ key, oldRefs, newRefs, isNew });
    }
  }
  return rows;
}

// The same changes, one row per CABLE rather than per driver node. This is the
// shape the patch is written in - LinksMap is patched a link at a time, its
// FromLinkEndContext* repointed - and the shape people describe the work in:
// "L104 moved off D2 onto the new driver", not "D2.OP.1 lost L104".
export function linkDiffRows(state) {
  const { assignments, addedDrivers, model } = state;
  const added = new Set(addedDrivers.map((d) => d.ref));
  const placed = (map) => {
    const m = new Map();
    for (const [key, v] of Object.entries(map ?? {})) {
      for (const ref of v?.refs ?? []) m.set(ref, key);
    }
    return m;
  };
  const was = placed(model.baseline);
  const now = placed(assignments);
  const rows = [];
  for (const ref of [...new Set([...was.keys(), ...now.keys()])].sort()) {
    const from = was.get(ref) ?? null;
    const to = now.get(ref) ?? null;
    if (from === to) continue;
    rows.push({ ref, from, to, isNew: !!to && added.has(to.split('|')[0]) });
  }
  return rows;
}

// What the host's "N unsaved" means, and what the Review badge counts: cables
// moved plus types corrected. A type correction is a real edit to the workbook - 
// counting only cables reported 0 changes on a session that had rewritten a
// driver's ratings, which reads as nothing to patch.
export function changeCount(state) {
  return linkDiffRows(state).length + provisionalTypes(state).length
    + (state.addedDrivers?.length ?? 0) + (state.deletedDrivers?.length ?? 0);
}

export function zoneStats(zone, model, assignments, addedDrivers, flags, deletedDrivers) {
  const links = linksByRef(model);
  const drivers = effectiveDrivers(model, addedDrivers, deletedDrivers).filter((d) => d.zone === zone);
  const refs = new Set(drivers.map((d) => d.ref));
  let load = 0;
  let capacity = 0;
  // Unrated drivers (no max power) have no capacity, so their cables stay out of
  // the usage ratio; they are counted separately so the total says what it leaves out.
  let unratedDrivers = 0;
  let unratedLoad = 0;
  for (const d of drivers) {
    if (d.undetermined || d.maxPowerW == null) {
      unratedDrivers += 1;
      unratedLoad += driverLoad(d, assignments, links);
      continue;
    }
    load += driverLoad(d, assignments, links);
    capacity += d.maxPowerW;
  }
  // completion = share of ALL the zone's cables that are placed (incl. undetermined)
  const assigned = assignedRefs(assignments);
  const cables = model.links.filter((l) => l.zone === zone);
  const assignedCount = cables.filter((l) => assigned.has(l.ref)).length;
  const zoneFlags = flags.filter((f) => refs.has(f.driver));
  return {
    pct: capacity ? Math.round((100 * load) / capacity) : 0,
    completionPct: cables.length ? Math.round((100 * assignedCount) / cables.length) : 100,
    assignedCount,
    cableCount: cables.length,
    load,
    capacity,
    unratedDrivers,
    unratedLoad,
    fails: zoneFlags.filter((f) => f.level === 'FAIL' || f.level === 'MISMATCH').length,
    warns: zoneFlags.filter((f) => f.level === 'WARN').length,
  };
}

// Tray drill-down filter (#9). Values: 'all' | 'CC' | 'CV' | 'A:<mA>' | 'V:<v>'.
// The same predicate drives which drivers stay visible (hide the rest).
const near = (a, b) => a != null && b != null && Math.abs(a - b) < 1e-6;
export function linkMatchesFilter(link, filter) {
  if (filter === 'all') return true;
  if (filter === 'CC' || filter === 'CV') return link.powerType === filter;
  if (filter.startsWith('A:')) return link.powerType === 'CC' && near(link.currentA, Number(filter.slice(2)));
  if (filter.startsWith('V:')) return link.powerType === 'CV' && near(link.voltageV, Number(filter.slice(2)));
  return true;
}
export function driverMatchesFilter(driver, filter) {
  if (filter === 'all' || driver.undetermined) return true; // undetermined = wildcard, always shown
  if (filter === 'CC' || filter === 'CV') return driver.powerType === filter;
  if (filter.startsWith('A:')) return driver.powerType === 'CC' && near(driver.currentA, Number(filter.slice(2)));
  if (filter.startsWith('V:')) return driver.powerType === 'CV' && near(driver.outputVoltageV, Number(filter.slice(2)));
  return true;
}
// Distinct filter options present among a zone's cables.
export function filterOptions(zoneLinks) {
  const currents = [...new Set(zoneLinks.filter((l) => l.powerType === 'CC' && l.currentA != null).map((l) => l.currentA))].sort((a, b) => a - b);
  const voltages = [...new Set(zoneLinks.filter((l) => l.powerType === 'CV' && l.voltageV != null).map((l) => l.voltageV))].sort((a, b) => a - b);
  return { currents, voltages };
}

// Provision/mains links (LV-PROV, N/A) have no secondary power type - they don't
// belong on normal secondary drivers, so they go in a separate tray lane (#6).
export function isProvision(link) {
  return !link.powerType;
}

// Worst level present in a flags list - single source of truth so driver/node/
// block severity can never drift out of sync (FAIL > MISMATCH > WARN > none).
// MISMATCH covers wrong CC/CV type, wrong CV voltage, and out-of-band CC current
// (mA) - all genuinely serious electrical mismatches, same rank as FAIL.
export function severityOf(flagsList) {
  if (flagsList.some((f) => f.level === 'FAIL')) return 'FAIL';
  if (flagsList.some((f) => f.level === 'MISMATCH')) return 'MISMATCH';
  if (flagsList.some((f) => f.level === 'WARN')) return 'WARN';
  return null;
}

// Driver status relative to the current selection (#1, #8): impossible if it
// can't take ANY selected link; candidate if it has a node eligible for ALL of
// them (intersection); else full (right type, no shared room).
export function driverStatus(driverRef, selectedLinks, eligibility) {
  if (!selectedLinks?.length || !eligibility) return 'neutral';
  if (selectedLinks.some((ref) => (eligibility.impossibleByLink[ref] ?? []).includes(driverRef))) return 'impossible';
  const sets = selectedLinks.map((ref) => new Set(eligibility.nodesByLink[ref] ?? []));
  const hasNode = [...sets[0]].some((k) => k.startsWith(`${driverRef}|`) && sets.every((s) => s.has(k)));
  return hasNode ? 'candidate' : 'full';
}

// Intersection of eligible nodes across the selection - the green "best-fit" set.
export function intersectionSuggestions(selectedLinks, eligibility) {
  if (!selectedLinks?.length || !eligibility) return null;
  const sets = selectedLinks.map((ref) => new Set(eligibility.nodesByLink[ref] ?? []));
  return new Set([...sets[0]].filter((k) => sets.every((s) => s.has(k))));
}

// Block-face text from the configured label fields (fixed display order).
export function labelText(link, fields) {
  const unit = { loadW: 'W', currentA: 'A', voltageV: 'V', fvV: 'fV' };
  const parts = [];
  for (const { key } of LABEL_FIELDS) {
    if (!fields.includes(key)) continue;
    const v = link[key];
    if (v == null || v === '') continue;
    parts.push(`${v}${unit[key] ?? ''}`);
  }
  return parts.length ? parts.join(' · ') : link.ref; // always show something
}

export function nodeCountFor(linkRef, eligibility) {
  return (eligibility?.nodesByLink?.[linkRef] ?? []).length;
}

// Tray links that could legally land on a focused node (#3, by inverting nodesByLink).
export function linksForNode(nodeKey, eligibility) {
  const out = new Set();
  for (const [ref, keys] of Object.entries(eligibility?.nodesByLink ?? {})) {
    if (keys.includes(nodeKey)) out.add(ref);
  }
  return out;
}

const fingerprintKey = (l) =>
  l.powerType === 'CC' ? `CC·${l.currentA ?? '?'}A`
    : l.powerType === 'CV' ? `CV·${l.voltageV ?? '?'}V`
    : 'other';

// Orphan links (no eligible node) clustered by electrical fingerprint, each matched
// to the inventory driver type that would accept them (#7).
export function orphanClusters(trayLinks, eligibility, inventory) {
  const clusters = {};
  for (const l of trayLinks) {
    if (l.powerType == null) continue; // provisions handled separately
    if (nodeCountFor(l.ref, eligibility) > 0) continue;
    const key = fingerprintKey(l);
    (clusters[key] ??= { key, powerType: l.powerType, currentA: l.currentA, voltageV: l.voltageV, links: [] })
      .links.push(l);
  }
  const matchType = (c) => inventory.find((t) => {
    if (t.powerType !== c.powerType) return false;
    if (c.powerType === 'CC' && c.currentA && t.currentA) return Math.abs(c.currentA - t.currentA) / t.currentA <= 0.10;
    if (c.powerType === 'CV' && c.voltageV && t.outputVoltageV) return Math.abs(c.voltageV - t.outputVoltageV) <= 0.5;
    return true;
  });
  return Object.values(clusters).map((c) => ({ ...c, type: matchType(c) }));
}

// Types whose ratings were supplied here rather than read from DesignDB, with
// how many drivers now depend on each. Shown in Review so whoever runs the
// export knows a rating was supplied here rather than read from the DesignDB.
export function provisionalTypes(state) {
  const { presets, model, addedDrivers } = state;
  const all = [...model.drivers, ...addedDrivers];
  return Object.values(presets ?? {})
    .map((p) => ({
      typeRef: p.typeRef,
      invented: !!p.invented,
      origin: p.origin ?? 'edited',
      pinned: presetPinned(state, p.typeRef),
      drivers: all.filter((d) => d.typeRef === p.typeRef).length,
    }))
    .sort((a, b) => a.typeRef.localeCompare(b.typeRef));
}

// Ordered around the colour wheel so neighbouring hubs get pleasantly distinct,
// well-spaced hues rather than random clashes.
const ACCENTS = [
  '#7C5CFC', '#3A86FF', '#2EC4B6', '#4CB944', '#FFC857', '#FF8A5B',
  '#EF476F', '#C74BD1', '#118AB2', '#06D6A0', '#F4A259', '#8338EC',
];
// Colour by hub name in sorted order (#) so the palette walks the wheel by zone.
export function zoneAccent(zone, zones) {
  const i = zones ? zones.indexOf(zone) : 0;
  return ACCENTS[(i < 0 ? 0 : i) % ACCENTS.length];
}

// All distinct ControlGroups present in one zone's links, sorted - lets colour
// assignment spread hues evenly across however many groups actually exist there,
// instead of relying on hash luck to keep a handful of groups visually apart.
export function zoneControlGroups(model, zone, groupOf = (l) => l.controlGroup) {
  // which field groups a cable is the domain's call - ControlGroup on a driver,
  // Link_ControlDetails on a panel
  return [...new Set(model.links.filter((l) => l.zone === zone)
    .map((l) => groupOf(l)).filter(Boolean))].sort();
}

function hashHue(str) {
  let h = 0;
  for (const c of str) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 360;
}

// ControlGroup colour. When the zone's full group list is known, each group gets
// an evenly-spaced hue around the wheel - maximally distinct for however many
// groups are present. Falls back to a stable hash-based hue without it.
export function cgColor(cg, groups) {
  if (!cg) return { border: '#94a3b8', bg: '#eef2f7', text: '#64748b' };
  let hue;
  if (groups && groups.length) {
    const i = groups.indexOf(cg);
    hue = i >= 0 ? Math.round((i / groups.length) * 360) : hashHue(cg);
  } else {
    hue = hashHue(cg);
  }
  return {
    border: `hsl(${hue} 62% 40%)`,
    bg: `hsl(${hue} 72% 95%)`,
    text: `hsl(${hue} 62% 27%)`,
  };
}

// The Review changes list as markdown. `at` words a node key as the modal does.
export function changesMarkdown({ hub, types, added, deleted, fixNodeSyntax, moved, at }) {
  const out = [`## Driver assignment changes${hub ? ` - ${hub}` : ''}`];
  const table = (title, head, rows) => {
    if (!rows.length) return;
    const line = (cells) => `| ${cells.map((c) => String(c ?? '').replaceAll('|', '\\|')).join(' | ')} |`;
    out.push('', `### ${title} (${rows.length})`, '', line(head), line(head.map(() => '---')), ...rows.map(line));
  };
  table('Driver types', ['ElementType', 'Change'],
    types.map((t) => [t.typeRef, t.invented ? 'new type' : 'ratings overwritten']));
  table('Drivers added', ['Driver', 'Type', 'Hub'], added.map((d) => [outRef(d.ref), d.typeRef, d.zone]));
  table('Drivers deleted', ['Driver', 'Type'], deleted.map((d) => [outRef(d.ref), d.typeRef]));
  table('Cables moved', ['Cable', 'Was on', 'Now on'], moved.map((r) => [r.ref, at(r.from), at(r.to)]));
  if (fixNodeSyntax) out.push('', 'Every `:` in a LinksMap node name becomes `-`.');
  return `${out.join('\n')}\n`;
}
