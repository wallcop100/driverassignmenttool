import { useEffect, useRef, useState } from 'react';

// The assignment header's "View" dropdown, styled like the Assessment's toolbar menus.
export default function ViewMenu({ badge, children }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDoc); window.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div className="hub-menuwrap view-menu" ref={ref}>
      <button type="button" className={`hub-tb ${open ? 'is-open' : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="material-icons">tune</span>View
        {badge ? <span className="badge text-bg-primary">{badge}</span> : null}
        <span className="material-icons caret">expand_more</span>
      </button>
      {open && <div className="hub-menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}
