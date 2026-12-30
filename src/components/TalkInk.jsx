// The pen: draw on the 3D view while you talk. The left button draws, everything else still moves the view.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { INK, headOf, pathOf } from '../talk/marks.js';

export function TalkInk({ session, on }) {
  const [live, setLive] = useState(null); const pts = useRef(null);
  const [el, setEl] = useState(null);
  useEffect(() => { const t = setInterval(() => setEl(session.a.view?.()?.el || null), 400); setEl(session.a.view?.()?.el || null); return () => clearInterval(t); }, [session]);
  useEffect(() => {
    if (!on || !el) return undefined;
    const outer = el.parentElement || el, at = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const down = (e) => { if (e.button !== 0 || !(e.target instanceof HTMLCanvasElement) || !el.contains(e.target)) return; e.preventDefault(); e.stopImmediatePropagation(); pts.current = [at(e)]; session.penDown = true; setLive([...pts.current]); };
    const move = (e) => { if (!pts.current) return; e.stopImmediatePropagation(); const p = at(e), q = pts.current[pts.current.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 3) { pts.current.push(p); setLive([...pts.current]); } };
    const up = (e) => { if (!pts.current) return; e.stopImmediatePropagation(); const p = pts.current; pts.current = null; session.penDown = false; setLive(null); session.addMark(p); };
    const click = (e) => { if (el.contains(e.target) && e.target instanceof HTMLCanvasElement) e.stopImmediatePropagation(); };
    outer.addEventListener('pointerdown', down, true); outer.addEventListener('click', click, true); window.addEventListener('pointermove', move, true); window.addEventListener('pointerup', up, true);
    el.style.cursor = 'crosshair'; el.classList.add('inking');
    return () => { outer.removeEventListener('pointerdown', down, true); outer.removeEventListener('click', click, true); window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true); el.style.cursor = ''; el.classList.remove('inking'); session.penDown = false; };
  }, [on, el, session]);
  const g = session.marksInView(); // the marks made from where the view is now
  const [, tick] = useState(0); useEffect(() => { if (!session.tray.groups.length) return undefined; const t = setInterval(() => tick((n) => n + 1), 250); return () => clearInterval(t); }, [session, session.tray.groups.length]);
  if (!el || (!live && !g.length)) return null;
  const line = (p, k) => <g key={k}><path d={pathOf(p)} stroke="#fff" strokeWidth="7" /><path d={pathOf(p)} stroke={INK} strokeWidth="4" /></g>;
  return createPortal(
    <svg style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 30 }} fill="none" strokeLinecap="round" strokeLinejoin="round">
      {g.map((s) => <g key={s.n}>{s.kind !== 'pin' && line(s.kind === 'circle' ? [...s.pts, s.pts[0]] : s.pts, 'l')}{s.kind === 'arrow' && line(headOf(s.pts), 'h')}
        <circle cx={s.pts[0][0]} cy={s.pts[0][1]} r="12" fill={INK} stroke="#fff" strokeWidth="2" /><text x={s.pts[0][0]} y={s.pts[0][1] + 5} textAnchor="middle" fill="#fff" fontSize="14" fontWeight="700">{s.n}</text></g>)}
      {live && line(live, 'live')}
    </svg>, el);
}
