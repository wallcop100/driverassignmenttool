// Driver types whose notes say which PositionTypes they are for: "For A2, A6, A8a type's".
// The link only ever runs driver -> PositionType, and it is human text in whichever
// column the designer reached for (Details, Description, notes, ExtRef, even the Name).
// So it is read loosely: a ref that is a PositionType here is that type; one that is not
// stands for its lettered family ("A2" is A2a, A2b, A2c; never A20 or the emergency A2E).
// Refs that name no PositionType in this model are ignored, which is what keeps wattages,
// model numbers and the like out of it.
// shortcut: ranges ("A1-A3") and words ("all downlights") are not read; add when a project uses them.
const TOKEN = /[A-Za-z]+\d+[A-Za-z]*/g;

export function expandRef(token, pts) {
  if (pts.has(token)) return [token];
  return [...pts].filter((p) => p.startsWith(token) && /^[a-z]+$/.test(p.slice(token.length)));
}

// typeRef -> { typeRef, col, text, positionTypes }: the first note column naming any
export function noteTargets(inventory, pts) {
  const out = new Map();
  for (const t of inventory ?? []) {
    for (const n of t.notes ?? []) {
      const hit = [...new Set((n.text.match(TOKEN) ?? []).flatMap((x) => expandRef(x, pts)))];
      if (hit.length) { out.set(t.typeRef, { typeRef: t.typeRef, col: n.col, text: n.text, positionTypes: hit }); break; }
    }
  }
  return out;
}

export const modelPositionTypes = (model) => new Set((model.requirements ?? []).map((r) => r.positionType).filter(Boolean));
