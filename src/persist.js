// Full-session autosave to localStorage (#3): model + assignments + prefs, so a
// reload can restore everything without re-uploading the CSVs.
// Per tool, so a driver session and an LCP session on the same machine cannot
// read each other's saved work.
let PREFIX = 'driverassignmenttool.session.v1';

// Standalone: one slot. Embedded: one slot per hub, per set, per branch - 
// the host posts hub by hub into the same iframe, so a single constant key
// would have every hub overwrite the last.
//
//   driverassignmenttool.session.v1:<branchId>:<systemSetId>:<hubRef>
//
let key = PREFIX;
let typesKey = `${PREFIX}.types`;

export function setStoragePrefix(p) {
  PREFIX = `${p}.session.v1`;
  key = PREFIX;
  typesKey = `${PREFIX}.types`;
}
let scope = null; // { branchId, systemSetId } - set only when embedded

const parse = (k) => {
  const [, branchId, systemSetId, hubRef] = k.split(':');
  return { branchId, systemSetId: Number(systemSetId), hubRef };
};

const allKeys = () => {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(`${PREFIX}:`));
  } catch { return []; }
};

const typeKeys = () => {
  try {
    return Object.keys(localStorage).filter((k) => k.startsWith(`${PREFIX}.types:`));
  } catch { return []; }
};

// systemSetIds are sequential within a branch, so anything below the one the
// host just sent is superseded and can go. This is the only eviction that runs
// in normal operation - it keeps storage bounded without guessing.
function evictSupersededSets(branchId, systemSetId) {
  if (!Number.isFinite(systemSetId)) return; // non-numeric: can't order, don't delete
  for (const k of [...allKeys(), ...typeKeys()]) {
    const p = parse(k);
    if (p.branchId !== String(branchId)) continue;
    if (Number.isFinite(p.systemSetId) && p.systemSetId < systemSetId) {
      try { localStorage.removeItem(k); } catch { /* ignore */ }
    }
  }
}

export function setSessionKey(branchId, systemSetId, hubRef) {
  key = `${PREFIX}:${branchId ?? ''}:${systemSetId ?? ''}:${hubRef ?? ''}`;
  // An ElementType is the project's, not the hub's. The host opens one hub per
  // frame, so a correction made in one hub would otherwise have to be made again
  // in every other hub that uses the type - and the patch would then carry the
  // same edit several times over. Types get their own slot, per branch+set.
  typesKey = `${PREFIX}.types:${branchId ?? ''}:${systemSetId ?? ''}`;
  scope = { branchId: String(branchId ?? ''), systemSetId: Number(systemSetId) };
  evictSupersededSets(scope.branchId, scope.systemSetId);
}

// The options a person sets - what to keep separate, spare capacity, labels.
// They are how this person works, not facts about one hub, so they follow them
// from hub to hub and set to set rather than resetting at every entry point.
export function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(`${PREFIX}.prefs`) ?? '{}') ?? {};
  } catch { return {}; }
}

export function savePrefs(prefs) {
  try { localStorage.setItem(`${PREFIX}.prefs`, JSON.stringify(prefs)); } catch { /* storage disabled */ }
}

// The type corrections made anywhere in this set. Keyed by typeRef, so the last
// edit of a type wins - which is what you want when the same type is corrected
// from two hubs.
export function loadTypes() {
  try {
    return JSON.parse(localStorage.getItem(typesKey) ?? '{}') ?? {};
  } catch { return {}; }
}

// Sizes typed in the space layout and TBC flags set here. Like presets they
// belong to the set, not the hub, so they sit beside the presets slot. So does
// ownLine and ruledOut: they are per PositionType, which is the project's (report RAJ9XJ).
const EMPTY_EXTRAS = { typeSizes: {}, tbc: {}, recipes: {}, jboxes: {}, ownLine: [], ruledOut: {} };
export function loadTypeExtras() {
  try {
    const v = JSON.parse(localStorage.getItem(`${typesKey}:extras`) ?? '{}') ?? {};
    return { typeSizes: v.typeSizes ?? {}, tbc: v.tbc ?? {}, recipes: v.recipes ?? {}, jboxes: v.jboxes ?? {},
      ownLine: v.ownLine ?? [], ruledOut: v.ruledOut ?? {} };
  } catch { return { ...EMPTY_EXTRAS }; }
}

function saveTypeExtras({ typeSizes = {}, tbc = {}, recipes = {}, jboxes = {}, ownLine = [], ruledOut = {} }) {
  const extras = { typeSizes, tbc, recipes, jboxes, ownLine, ruledOut };
  try {
    if (Object.values(extras).every((v) => !Object.keys(v).length)) localStorage.removeItem(`${typesKey}:extras`);
    else localStorage.setItem(`${typesKey}:extras`, JSON.stringify(extras));
  } catch { /* quota, or storage disabled */ }
}

export function saveTypes(presets) {
  try {
    if (!presets || !Object.keys(presets).length) localStorage.removeItem(typesKey);
    else localStorage.setItem(typesKey, JSON.stringify(presets));
  } catch { /* quota, or storage disabled - the hub slot still has them */ }
}

// Every saved hub in the current branch+set, current one first. This is what
// makes "patch all hubs" possible: each slot holds its own full model, so the
// patch can be built from memory without revisiting each hub.
export function listSessions() {
  if (!scope) return [];
  const out = [];
  for (const k of allKeys()) {
    const p = parse(k);
    if (p.branchId !== scope.branchId) continue;
    if (p.systemSetId !== scope.systemSetId) continue;
    try {
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      const session = JSON.parse(raw);
      if (session?.model) out.push({ key: k, hubRef: p.hubRef, ...session });
    } catch { /* skip unreadable slot */ }
  }
  return out.sort((a, b) => (a.key === key ? -1 : b.key === key ? 1 : a.hubRef.localeCompare(b.hubRef)));
}

export function saveSession(state, hubText = null) {
  if (!state.model) return;
  saveTypes(state.presets);   // shared across every hub of this set
  saveTypeExtras(state);
  const payload = JSON.stringify({
    model: state.model,
    assignments: state.assignments,
    addedDrivers: state.addedDrivers,
    deletedDrivers: state.deletedDrivers,
    fixNodeSyntax: state.fixNodeSyntax,
    prefs: state.prefs,
    presets: state.presets,
    layouts: state.layouts,
    forcedTypes: state.forcedTypes,
    approvedHubs: state.approvedHubs,
    hubText,
    rowFilter: state.rowFilter,
    ownLine: state.ownLine,
    view: state.view,
    savedAt: Date.now(),
  });
  try {
    localStorage.setItem(key, payload);
  } catch {
    // quota exceeded, or storage disabled entirely - third-party iframe storage
    // is partitioned in Chrome and blocked outright under Safari ITP / Firefox
    // strict, so these guards degrade this to "no resume" rather than a throw.
    //
    // ponytail: evict every other slot and retry once. Costs the other hubs'
    // saved work, which is why superseded-set eviction above runs first and
    // usually makes this unreachable. LRU by savedAt if that stops holding.
    for (const k of allKeys()) {
      if (k !== key) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
    }
    try { localStorage.setItem(key, payload); } catch { /* give up silently */ }
  }
}

export function loadSession() {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

export function clearSession() {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

// The DesignDB's FileSystemFileHandle and the save it was read at, so a reload
// and resume can still tell the workbook has been saved since. Handles only
// survive in IndexedDB (localStorage takes strings). Standalone, one slot.
const idb = () => new Promise((resolve, reject) => {
  const req = indexedDB.open(`${PREFIX}.files`, 1);
  req.onupgradeneeded = () => req.result.createObjectStore('kv');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const kv = (mode, fn) => idb().then((db) => new Promise((resolve, reject) => {
  const tx = db.transaction('kv', mode);
  const req = fn(tx.objectStore('kv'));
  tx.oncomplete = () => { db.close(); resolve(req?.result); };
  tx.onerror = () => { db.close(); reject(tx.error); };
}));
export const saveDesignDbHandle = (v) => kv('readwrite', (s) => (v ? s.put(v, 'designdb') : s.delete('designdb'))).catch(() => {});
export const loadDesignDbHandle = () => kv('readonly', (s) => s.get('designdb')).catch(() => null);
