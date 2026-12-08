import { useEffect, useState } from 'react';

const P = {
  pencil: 'M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4',
  script: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7',
  direction: 'M12 3l2.5 5.5L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.5-.5z',
  bible: 'M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2zM4 19V5M8 7h7',
  shots: 'M3 6h18v12H3zM7 6v12M17 6v12M3 10h4M3 14h4M17 10h4M17 14h4',
  export: 'M12 3v12M7 10l5 5 5-5M4 19h16',
  settings: 'M12 9a3 3 0 100 6 3 3 0 000-6zM19.4 15a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-2.7 1.1V21a2 2 0 11-4 0v-.1A1.6 1.6 0 009 19.4a1.6 1.6 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1A1.6 1.6 0 003 14H3a2 2 0 110-4h.1A1.6 1.6 0 004.6 9a1.6 1.6 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1A1.6 1.6 0 009 4.6V4.5a2 2 0 114 0v.1a1.6 1.6 0 002.7 1.1l.1-.1a2 2 0 112.8 2.8l-.1.1a1.6 1.6 0 00-.3 1.8V10a1.6 1.6 0 001.5 1H21a2 2 0 110 4h-.1a1.6 1.6 0 00-1.5 1z',
  plus: 'M12 5v14M5 12h14', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13', copy: 'M8 8h12v12H8zM4 16V4h12',
  up: 'M12 19V5M5 12l7-7 7 7', down: 'M12 5v14M19 12l-7 7-7-7', dup: 'M8 8h12v12H8zM4 16V4h12M14 11v6M11 14h6',
  play: 'M7 4l13 8-13 8z', pause: 'M7 4h4v16H7zM13 4h4v16h-4z', close: 'M6 6l12 12M18 6L6 18', check: 'M4 12l5 5L20 6',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z', save: 'M5 3h12l4 4v14H3V3zM7 3v6h9V3M7 21v-7h10v7', open: 'M3 7h6l2 2h10v10H3z', file: 'M6 3h9l4 4v14H6zM14 3v5h5',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3', redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3', camera: 'M3 7h4l2-3h6l2 3h4v12H3zM12 10a3.5 3.5 0 100 7 3.5 3.5 0 000-7z',
  move: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3', rotate: 'M20 12a8 8 0 11-3-6.2M20 4v5h-5',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z', image: 'M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15.5 9a1.5 1.5 0 100-.01',
  terminal: 'M4 5h16v14H4zM7 9l3 3-3 3M12 15h5', refresh: 'M20 11a8 8 0 00-14.9-3M4 4v4h4M4 13a8 8 0 0014.9 3M20 20v-4h-4', folder: 'M3 6h6l2 2h10v11H3z',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0', map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14', shirt: 'M8 3l-5 3 2 5 3-1v11h8V10l3 1 2-5-5-3a4 4 0 01-8 0z',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 018 0v4', unlock: 'M6 11h12v10H6zM8 11V7a4 4 0 017.5-2', expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', focus: 'M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4M12 9a3 3 0 100 6 3 3 0 000-6z',
  film: 'M4 4h16v16H4zM8 4v16M16 4v16M4 8h4M4 12h4M4 16h4M16 8h4M16 12h4M16 16h4', wand: 'M15 4V2M15 10V8M11 6h2M17 6h2M5 21l11-11-2-2L3 19z',
};
export function Icon({ name, size = 16, stroke = 1.8, style }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" style={style} aria-hidden="true">
      <path d={P[name] || P.file} />
    </svg>
  );
}

export function Btn({ icon, children, kind = '', sm, ...rest }) {
  return (
    <button className={`btn ${kind} ${sm ? 'sm' : ''}`} {...rest}>
      {icon && <Icon name={icon} size={sm ? 14 : 16} />}
      {children}
    </button>
  );
}

export function Chips({ options, value, onChange, multi }) {
  const vals = multi ? value || [] : [value];
  return (
    <div className="chips">
      {options.map((o) => {
        const id = o.id ?? o; const label = o.label ?? o;
        const on = vals.includes(id);
        return (
          <button key={id} className={`chip ${on ? 'on' : ''}`} title={o.hint || ''}
            onClick={() => onChange(multi ? (on ? vals.filter((v) => v !== id) : [...vals, id]) : id)}>{label}</button>
        );
      })}
    </div>
  );
}

export function Segmented({ options, value, onChange }) {
  return (
    <div className="segmented">
      {options.map((o) => <button key={o.id} className={value === o.id ? 'on' : ''} onClick={() => onChange(o.id)} title={o.hint || ''}>{o.label}</button>)}
    </div>
  );
}

export function Modal({ title, onClose, children, width }) {
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="modalbg" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal" style={width ? { width } : null}>
        <div className="row" style={{ marginBottom: 6 }}>
          <h2 className="grow" style={{ margin: 0 }}>{title}</h2>
          <Btn kind="ghost" icon="close" onClick={onClose} />
        </div>
        {children}
      </div>
    </div>
  );
}

export function Empty({ title, children }) {
  return <div className="empty"><h3>{title}</h3><div>{children}</div></div>;
}

// A name you can rename in place: click it (or the pencil), type, Enter to keep, Esc to cancel
// Click to rename. With onPick, clicking the name picks it and only the pencil renames.
export function NameField({ value, onRename, onPick, style, title = 'Rename' }) {
  const [edit, setEdit] = useState(null);
  if (edit !== null) {
    const done = (keep) => { const v = edit.trim(); setEdit(null); if (keep && v && v !== value) onRename(v); };
    return <input className="inp" autoFocus value={edit} onChange={(e) => setEdit(e.target.value)} onBlur={() => done(true)} onKeyDown={(e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') { e.stopPropagation(); done(false); } }} style={{ padding: '2px 6px', fontSize: 'inherit', fontWeight: 600, minWidth: 0, ...style }} />;
  }
  return (
    <span className="namefield" style={{ cursor: onPick ? 'pointer' : 'text', display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, ...style }} onClick={() => (onPick ? onPick() : setEdit(value))} title={onPick ? undefined : title}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value}</span>
      <span role="button" aria-label="Rename" title={title} style={{ display: 'inline-flex', cursor: 'text', flex: 'none' }} onClick={(e) => { e.stopPropagation(); setEdit(value); }}><Icon name="pencil" size={12} style={{ opacity: 0.55 }} /></span>
    </span>
  );
}
