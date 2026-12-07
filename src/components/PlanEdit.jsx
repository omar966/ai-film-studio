// Top-down plan of one shot for the shot-by-shot director.
// Place mode: drag people to where they start, drag the dot on their facing line to turn them.
// Moves mode: drag a person to where they go during the shot (a ghost marks the end), drag the ghost's dot to set where they end up facing.
// The camera's start (green) and end (red) show what the shot sees.
import { useMemo, useRef, useState } from 'react';
import { titleCase } from '../export/promptBuilder.js';

// rough footprints (w along x, d along z, metres); round ones are drawn as circles
const FOOT = {
  table: [1.6, 0.9], chair: [0.5, 0.5], sofa: [2, 0.9], bed: [1.6, 2.1], door: [1, 0.12], window: [1.2, 0.12], wall: [4, 0.2], box: [0.6, 0.6],
  car: [1.8, 4.4], counter: [2.2, 0.65], shelf: [1.2, 0.4], desk: [1.4, 0.7], bench: [1.6, 0.45], stairs: [1.2, 3], fence: [3, 0.1], railing: [3, 0.1], tv: [1.2, 0.15],
};
const ROUND = { tree: 1.4, lamp: 0.4, pillar: 0.5, rock: 1.1, ball: 0.3, chromeball: 0.3 };
const snap = (v) => Math.round(v * 20) / 20;

export function PlanEdit({ layout, moves = {}, camera, characters, set, aspect = 16 / 9, mode = 'place', selected, onSelect, onPlace, onTurn, onMoveTo, onTurnEnd, onCamera, height = 320 }) {
  const svg = useRef(null);
  const [drag, setDrag] = useState(null); // { id, what: 'place' | 'turn' | 'end' | 'endturn' }
  const frozen = useRef(null);
  const W = 460, H = height;
  const chars = layout?.characters || {};

  // the area to show: the room, or what's in the shot (kept still while you drag)
  const live = useMemo(() => {
    // the people and where they go come first; furniture and the camera only when close to them
    const pts = [];
    for (const c of Object.values(chars)) pts.push([c.x, c.z]);
    for (const m of Object.values(moves)) pts.push([m.x, m.z]);
    const core = pts.length ? pts : [[0, 0]];
    const cx0 = core.reduce((n, p) => n + p[0], 0) / core.length, cz0 = core.reduce((n, p) => n + p[1], 0) / core.length;
    const near = (x, z, r) => Math.hypot(x - cx0, z - cz0) < r;
    for (const p of [...(layout?.props || []), ...(set?.props || [])]) if (near(p.x, p.z, 5)) pts.push([p.x, p.z]);
    for (const k of [camera?.start, camera?.end]) if (k && near(k.pos[0], k.pos[2], onCamera ? 14 : 6)) pts.push([k.pos[0], k.pos[2]]);
    if (!pts.length) pts.push([0, 0]);
    let [minX, maxX, minZ, maxZ] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const [x, z] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    const pad = 1.3;
    const spanX = Math.max(maxX - minX, 4.5) + pad * 2, spanZ = Math.max(maxZ - minZ, 3.5) + pad * 2;
    return { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, sc: Math.min(W / spanX, H / spanZ) };
  }, [JSON.stringify(chars), JSON.stringify(moves), set, camera, layout?.props]);
  const view = (drag && frozen.current) || live;
  const { cx, cz, sc } = view;
  const X = (x) => W / 2 + (x - cx) * sc, Z = (z) => H / 2 + (z - cz) * sc;
  const toWorld = (e) => {
    const r = svg.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) * W) / r.width, py = ((e.clientY - r.top) * H) / r.height;
    return { x: (px - W / 2) / sc + cx, z: (py - H / 2) / sc + cz };
  };

  const start = (e, id, what) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    frozen.current = live;
    onSelect?.(id);
    setDrag({ id, what: what === 'place' && mode === 'move' ? 'end' : what });
    if (what === 'place' && mode === 'move' && !moves[id]) { const c = chars[id]; onMoveTo?.(id, { x: c.x, z: c.z }); }
  };
  // the camera: drag its body to move it (it keeps looking at the same point), drag the aim dot to turn it
  const startCam = (e, which, what) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    frozen.current = live;
    setDrag({ cam: which, what, key: camera[which] });
  };
  const move = (e) => {
    if (!drag) return;
    const w = toWorld(e);
    if (drag.cam) {
      const k = drag.key;
      const tgt = k.target; // heights above the ground are worked out by the caller
      if (drag.what === 'pos') { const pos = [snap(w.x), k.pos[1], snap(w.z)]; onCamera?.(drag.cam, { pos, target: tgt }); drag.key = { ...k, pos, target: tgt }; }
      else { const t = [snap(w.x), tgt[1], snap(w.z)]; onCamera?.(drag.cam, { pos: k.pos, target: t }); drag.key = { ...k, target: t }; }
      return;
    }
    const c = chars[drag.id], m = moves[drag.id];
    if (drag.what === 'place') onPlace?.(drag.id, { x: snap(w.x), z: snap(w.z) });
    else if (drag.what === 'end') onMoveTo?.(drag.id, { x: snap(w.x), z: snap(w.z) });
    else if (drag.what === 'turn' && c) onTurn?.(drag.id, +Math.atan2(w.x - c.x, w.z - c.z).toFixed(3));
    else if (drag.what === 'endturn' && m) onTurnEnd?.(drag.id, +Math.atan2(w.x - m.x, w.z - m.z).toFixed(3));
  };
  const end = () => { setDrag(null); frozen.current = null; };

  // camera frustum, like the shot list's plan
  const fr = (k, color) => {
    if (!k) return null;
    const dx = k.target[0] - k.pos[0], dz = k.target[2] - k.pos[2];
    const ang = Math.atan2(dz, dx);
    const half = Math.atan(Math.tan(Math.atan(12 / k.lens)) * aspect);
    const L = Math.max(1.5, Math.hypot(dx, dz) * 1.15);
    const p1 = [k.pos[0] + Math.cos(ang - half) * L, k.pos[2] + Math.sin(ang - half) * L];
    const p2 = [k.pos[0] + Math.cos(ang + half) * L, k.pos[2] + Math.sin(ang + half) * L];
    return <path d={`M${X(k.pos[0])},${Z(k.pos[2])} L${X(p1[0])},${Z(p1[1])} L${X(p2[0])},${Z(p2[1])}z`} fill={color} fillOpacity="0.1" stroke={color} strokeOpacity="0.55" strokeWidth="1" />;
  };
  const camDot = (k, color, which) => {
    if (!k) return null;
    const x = Math.max(8, Math.min(W - 8, X(k.pos[0]))), y = Math.max(8, Math.min(H - 8, Z(k.pos[2])));
    const a = Math.atan2(k.target[2] - k.pos[2], k.target[0] - k.pos[0]) * 180 / Math.PI;
    const tx = X(k.target[0]), ty = Z(k.target[2]);
    const aimIn = tx > 4 && tx < W - 4 && ty > 4 && ty < H - 4;
    return (
      <g>
        {onCamera && aimIn && <line x1={x} y1={y} x2={tx} y2={ty} stroke={color} strokeOpacity="0.5" strokeDasharray="2 3" style={{ pointerEvents: 'none' }} />}
        <g transform={`translate(${x} ${y}) rotate(${a})`} style={onCamera ? { cursor: 'grab' } : undefined} onPointerDown={onCamera ? (e) => startCam(e, which, 'pos') : undefined}>
          {onCamera && <circle r="13" fill="transparent" />}
          <rect x="-7" y="-5" width="10" height="10" rx="2" fill={color} /><path d="M3,-3 L9,-6 L9,6 L3,3z" fill={color} />
        </g>
      </g>
    );
  };
  // the aim point is a ring drawn under the people (the camera usually aims at someone): grab the ring itself
  const camAim = (k, color, which) => {
    if (!k || !onCamera) return null;
    const tx = X(k.target[0]), ty = Z(k.target[2]);
    if (!(tx > 4 && tx < W - 4 && ty > 4 && ty < H - 4)) return null;
    return <circle cx={tx} cy={ty} r={R + 6} fill="none" stroke={color} strokeWidth="3" strokeDasharray="5 3" style={{ cursor: 'crosshair', pointerEvents: 'stroke' }} onPointerDown={(e) => startCam(e, which, 'aim')}><title>Drag the ring to aim the camera</title></circle>;
  };
  const prop = (p, fixed) => {
    const s = p.scale || 1;
    if (ROUND[p.type]) return <circle key={p.id || `${p.type}${p.x}${p.z}`} cx={X(p.x)} cy={Z(p.z)} r={(ROUND[p.type] * s * sc) / 2} fill={fixed ? '#2b3140' : '#3a4152'} stroke="#4a5266" strokeWidth="0.8" />;
    const [w, d] = p.foot || FOOT[p.type] || [0.8, 0.8];
    return (
      <g key={p.id || `${p.type}${p.x}${p.z}`} transform={`translate(${X(p.x)} ${Z(p.z)}) rotate(${-((p.rot || 0) * 180) / Math.PI})`}>
        <rect x={(-w * s * sc) / 2} y={(-d * s * sc) / 2} width={w * s * sc} height={d * s * sc} rx="2" fill={fixed ? '#2b3140' : '#3a4152'} stroke="#4a5266" strokeWidth="0.8" />
        {w * s * sc > 34 && <text y="3" textAnchor="middle" fontSize="8.5" fill="#8b93a7">{p.label || p.type}</text>}
      </g>
    );
  };
  const grid = [];
  for (let gx = Math.floor((-W / 2) / sc + cx); gx <= Math.ceil((W / 2) / sc + cx); gx++) grid.push(<line key={`x${gx}`} x1={X(gx)} y1="0" x2={X(gx)} y2={H} stroke="#1b2130" strokeWidth={gx === 0 ? 1.2 : 0.6} />);
  for (let gz = Math.floor((-H / 2) / sc + cz); gz <= Math.ceil((H / 2) / sc + cz); gz++) grid.push(<line key={`z${gz}`} x1="0" y1={Z(gz)} x2={W} y2={Z(gz)} stroke="#1b2130" strokeWidth={gz === 0 ? 1.2 : 0.6} />);
  const R = Math.max(7, Math.min(12, 0.24 * sc));

  return (
    <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="planedit" style={{ width: '100%', height: 'auto', display: 'block', touchAction: 'none', background: '#0b0e15', borderRadius: 10, cursor: drag ? 'grabbing' : 'default' }}
      onPointerMove={move} onPointerUp={end} onPointerLeave={end} onPointerDown={() => onSelect?.(null)}>
      {grid}
      {set?.room && (
        <g stroke="#566079" strokeWidth="2.5" fill="none">
          <path d={`M${X(-set.room.w / 2)},${Z(set.room.d / 2)} L${X(-set.room.w / 2)},${Z(-set.room.d / 2)} L${X(set.room.w / 2)},${Z(-set.room.d / 2)} L${X(set.room.w / 2)},${Z(set.room.d / 2)}`} />
          <path d={`M${X(-set.room.w / 2)},${Z(set.room.d / 2)} L${X(set.room.w / 2)},${Z(set.room.d / 2)}`} strokeDasharray="4 5" strokeWidth="1" />
        </g>
      )}
      {(set?.props || []).map((p) => prop(p, true))}
      {(layout?.props || []).map((p) => prop(p, false))}
      {fr(camera?.start, '#4ade80')}
      {camera && JSON.stringify(camera.start) !== JSON.stringify(camera.end) && fr(camera.end, '#f87171')}
      {camera && JSON.stringify(camera.start) !== JSON.stringify(camera.end) && camAim(camera.end, '#f87171', 'end')}
      {camAim(camera?.start, '#4ade80', 'start')}
      {Object.entries(moves).map(([id, m]) => {
        const c = chars[id]; if (!c) return null;
        const ch = characters.find((x) => x.id === id);
        const col = ch?.color || '#ccc';
        const rot = m.rot ?? Math.atan2(m.x - c.x, m.z - c.z);
        return (
          <g key={`m${id}`}>
            <line x1={X(c.x)} y1={Z(c.z)} x2={X(m.x)} y2={Z(m.z)} stroke={col} strokeWidth="2" strokeDasharray="5 4" markerEnd="" opacity="0.9" />
            <circle cx={X(m.x)} cy={Z(m.z)} r={R} fill="#0b0e15" stroke={col} strokeWidth="2" strokeDasharray="3 2" style={{ cursor: 'grab' }} onPointerDown={(e) => start(e, id, 'end')} />
            <line x1={X(m.x)} y1={Z(m.z)} x2={X(m.x) + Math.sin(rot) * R * 2.1} y2={Z(m.z) + Math.cos(rot) * R * 2.1} stroke={col} strokeWidth="2" opacity="0.8" />
            <circle cx={X(m.x) + Math.sin(rot) * R * 2.1} cy={Z(m.z) + Math.cos(rot) * R * 2.1} r="4.5" fill={col} style={{ cursor: 'crosshair' }} onPointerDown={(e) => start(e, id, 'endturn')} />
            <text x={X(m.x)} y={Z(m.z) + R + 11} textAnchor="middle" fontSize="9" fill={col}>{m.pose && m.pose !== 'stand' ? (typeof m.pose === 'string' ? m.pose : m.pose.label || 'pose') : 'end'}</text>
          </g>
        );
      })}
      {Object.entries(chars).map(([id, c]) => {
        const ch = characters.find((x) => x.id === id);
        const col = ch?.color || '#ccc';
        const sel = selected === id;
        const fx = Math.sin(c.rot || 0) * R * 2.1, fz = Math.cos(c.rot || 0) * R * 2.1;
        return (
          <g key={id}>
            {sel && <circle cx={X(c.x)} cy={Z(c.z)} r={R + 5} fill="none" stroke="#f5b544" strokeWidth="1.5" />}
            <line x1={X(c.x)} y1={Z(c.z)} x2={X(c.x) + fx} y2={Z(c.z) + fz} stroke={col} strokeWidth="2.4" />
            <circle cx={X(c.x)} cy={Z(c.z)} r={R} fill={col} stroke="#000" strokeWidth="1.2" style={{ cursor: mode === 'move' ? 'alias' : 'grab' }} onPointerDown={(e) => start(e, id, 'place')} />
            <text x={X(c.x)} y={Z(c.z) + 3.5} textAnchor="middle" fontSize="10" fontWeight="700" fill="#0b0e15" style={{ pointerEvents: 'none' }}>{(ch?.name || '?')[0]}</text>
            <circle cx={X(c.x) + fx} cy={Z(c.z) + fz} r="4.5" fill="#fff" stroke={col} strokeWidth="1.5" style={{ cursor: 'crosshair' }} onPointerDown={(e) => start(e, id, 'turn')} />
            <text x={X(c.x)} y={Z(c.z) - R - 5} textAnchor="middle" fontSize="10" fill={col} style={{ pointerEvents: 'none' }}>{titleCase(ch?.name || '')}{c.pose && c.pose !== 'stand' && typeof c.pose === 'string' ? ` · ${c.pose}` : ''}</text>
          </g>
        );
      })}
      {camera && JSON.stringify(camera.start) !== JSON.stringify(camera.end) && camDot(camera.end, '#f87171', 'end')}
      {camDot(camera?.start, '#4ade80', 'start')}
    </svg>
  );
}
