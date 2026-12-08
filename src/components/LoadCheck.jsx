import { useState } from 'react';
import { designPerFitting, linkParts } from '../engine.js';

const fmt = (n) => +(+n).toFixed(2);

export const loadTypes = (model, zone) => {
  const here = (x) => !zone || x.zone === zone;
  return [...new Set([
    ...(model.requirements ?? []).filter(here).map((r) => r.positionType),
    ...(model.links ?? []).filter(here).flatMap((l) => linkParts(l).map((p) => p.pt)),
  ].filter(Boolean))].sort();
};

// "/m" for a linear PositionType, nothing for a counted fitting
const unitsOf = (model) => new Map((model.requirements ?? []).filter((r) => r.uom).map((r) => [r.positionType, `/${r.uom}`]));

export function LoadCheckDialog({ model, zone, trial, setTrial, onClose }) {
  const per = designPerFitting(model);
  const units = unitsOf(model);
  const apply = (e) => {
    e.preventDefault();
    const next = { ...trial };
    for (const pt of loadTypes(model, zone)) delete next[pt];
    for (const { value, dataset: { pt, key } } of e.currentTarget.querySelectorAll('input')) {
      if (value !== '') next[pt] = { ...next[pt], [key]: Number(value) };
    }
    setTrial(next);
    onClose();
  };
  const cell = (pt, key, unit) => {
    const design = per[pt]?.[key];
    return (
      <>
        <td className="text-nowrap">{design ? `${fmt(design)} ${unit}` : '-'}</td>
        <td className="text-nowrap">
          <input className="form-control form-control-sm d-inline-block" data-pt={pt} data-key={key} type="number" min="0" step="any"
            aria-label={`Check ${pt} at ${unit}`} defaultValue={trial[pt]?.[key] ?? ''} disabled={!design} /> {unit}
        </td>
      </>
    );
  };
  return (
    <div className="nt-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="fd-dialog lc-dialog" role="dialog" aria-label="Check Other Load" onSubmit={apply}>
        <div className="fd-head">
          <b>Check Other Load</b>
          <button type="button" className="btn btn-sm btn-link ms-auto p-0" onClick={onClose}>close</button>
        </div>
        <small className="text-secondary">Try another load or forward voltage per fitting, or per metre where marked. Nothing is saved, and the patch and CSV keep the design figures.</small>
        <table className="table table-sm align-middle mb-0 lc-table">
          <thead><tr><th>PositionType</th><th>Load</th><th>Check at</th><th>Forward voltage</th><th>Check at</th></tr></thead>
          <tbody>
            {loadTypes(model, zone).map((pt) => (
              <tr key={pt}>
                <td><b>{pt}</b>{!per[pt] && <div className="text-secondary small">not in the Assessment</div>}</td>
                {cell(pt, 'w', `W${units.get(pt) ?? ''}`)}
                {cell(pt, 'vf', `Vf${units.get(pt) ?? ''}`)}
              </tr>
            ))}
          </tbody>
        </table>
        <button className="btn btn-sm btn-primary align-self-end">Check</button>
      </form>
    </div>
  );
}

export function LoadCheckButton({ model, zone, trial, setTrial, className = 'btn btn-sm btn-outline-secondary' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} disabled={!loadTypes(model, zone).length}>
        <span className="material-icons small-icon align-middle">bolt</span> Check Other Load
      </button>
      {open && <LoadCheckDialog model={model} zone={zone} trial={trial} setTrial={setTrial} onClose={() => setOpen(false)} />}
    </>
  );
}

export function LoadCheckBanner({ model, trial, setTrial, children }) {
  const types = Object.keys(trial);
  if (!types.length) return null;
  const units = unitsOf(model);
  const text = (pt) => [['w', 'W'], ['vf', 'Vf']].filter(([k]) => trial[pt][k] !== undefined)
    .map(([k, u]) => `${fmt(trial[pt][k])} ${u}${units.get(pt) ?? ''}`).join(', ');
  return (
    <div className="alert alert-warning py-2 small mb-2" role="status">
      <strong>Checking other loads.</strong> {children}
      {types.map((pt) => (
        <button type="button" key={pt} className="btn btn-sm btn-outline-dark ms-2 py-0" aria-label={`Stop checking ${pt}`}
          onClick={() => setTrial(({ [pt]: _, ...rest }) => rest)}>{pt} {text(pt)} ×</button>
      ))}
    </div>
  );
}
