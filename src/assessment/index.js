// The assessment engine without a browser: DataJoin rows (or CSV text) in, sized
// hubs out, every value JSON-safe. DAT's Assessment view runs these same modules
// through engine.js; dat-cli runs this for the Kaizen MCP tool. One engine.
import { parseAssessment } from './requirements.js';
import { parseTypes } from './ratings.js';
import { estimate, ESTIMATE_WARNING, LIMITS } from './sizing.js';

export { parseAssessment, parseTypes, estimate, ESTIMATE_WARNING, LIMITS };

const hasData = (x) => (Array.isArray(x) ? x.length > 0 : !!x?.trim());

// Requirements plus the catalogue to size them against. `presetTypes` are
// explicit human statements, so they overwrite the library's ratings.
export function estimateModel(assessment, types, presetTypes = [], zoneAlias = {}) {
  const requirements = parseAssessment(assessment, zoneAlias);
  const library = hasData(types) ? parseTypes(types) : [];
  if (!library.length && !presetTypes.length) {
    throw new Error('No driver type library - nothing to size the estimate against.');
  }
  const inventory = new Map(library.map((t) => [t.typeRef, t]));
  for (const t of presetTypes) {
    const prior = inventory.get(t.typeRef) ?? null;
    inventory.set(t.typeRef, { ...t, designDB: prior, name: t.name || prior?.name || '' });
  }
  return {
    zones: [...new Set(requirements.map((r) => r.zone))].sort(),
    requirements,
    inventory: [...inventory.values()].sort((a, b) => a.typeRef.localeCompare(b.typeRef)),
  };
}

// `uom` maps PositionTypeRef -> 'm' for assessments that carry no UoM column
// (DJ 100874), as DAT does from the DesignDB. Options are estimate()'s.
export function assess({ assessment, types, zone = null, options = {}, zoneAlias = {}, uom = {} } = {}) {
  const model = estimateModel(assessment, types, [], zoneAlias);
  for (const r of model.requirements) if (uom[r.positionType]) r.uom = uom[r.positionType];
  return { warning: ESTIMATE_WARNING, limits: LIMITS, zones: model.zones, hubs: estimate(model, options, zone) };
}
