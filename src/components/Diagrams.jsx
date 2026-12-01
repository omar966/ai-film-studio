// Small animated diagrams: camera moves (for option galleries) and a top-down plan of a shot.
const CAM = (color = '#f5b544') => (
  <g>
    <path d="M-7,-9 L14,0 L-7,9" fill={color} fillOpacity="0.13" stroke={color} strokeOpacity="0.5" strokeWidth="0.8" />
    <rect x="-9" y="-4" width="9" height="8" rx="1.5" fill={color} />
    <path d="M0,-2.5 L4,-4 L4,4 L0,2.5z" fill={color} />
  </g>
);

const SPECS = {
  static: { t: ['20 25', '20 25'] },
  'push-in': { t: ['10 25', '30 25'] },
  'pull-out': { t: ['30 25', '8 25'] },
  'pan-left': { t: ['20 25', '20 25'], r: ['0', '-38'] },
  'pan-right': { t: ['20 25', '20 25'], r: ['0', '38'] },
  'tilt-up': { side: true, t: ['18 30', '18 30'], r: ['0', '-30'] },
  'tilt-down': { side: true, t: ['18 22', '18 22'], r: ['0', '30'] },
  'truck-left': { t: ['20 36', '20 14'] },
  'truck-right': { t: ['20 14', '20 36'] },
  'tracking-forward': { t: ['6 25', '26 25'], subj: ['50', '66'] },
  'tracking-back': { t: ['28 25', '12 25'], subj: ['56', '40'] },
  'orbit-left': { orbit: ['0', '-70'] },
  'orbit-right': { orbit: ['0', '70'] },
  'crane-up': { side: true, t: ['16 34', '16 10'], r: ['0', '28'] },
  'crane-down': { side: true, t: ['16 10', '16 34'], r: ['28', '0'] },
  'zoom-in': { t: ['20 25', '20 25'], s: ['1 1', '1 0.35'] },
  'zoom-out': { t: ['20 25', '20 25'], s: ['1 0.35', '1 1'] },
  'dolly-zoom': { t: ['30 25', '10 25'], s: ['1 1', '1 0.45'] },
  handheld: { t: ['20 25', '21 24', '19 26', '21 25', '20 24', '20 25'], dur: '0.9s' },
  'whip-pan': { t: ['20 25', '20 25'], r: ['0', '0', '95', '95'], dur: '1.6s' },
  'drone-flyover': { side: true, t: ['4 8', '26 20'], r: ['30', '18'] },
};

export function MovementIcon({ id, width = 96, height = 60 }) {
  const s = SPECS[id] || SPECS.static;
  const dur = s.dur || '2.2s';
  const anim = (type, values) => <animateTransform attributeName="transform" type={type} values={values.join(';')} dur={dur} repeatCount="indefinite" additive="sum" />;
  return (
    <svg width={width} height={height} viewBox="0 0 80 50">
      {s.side
        ? <line x1="0" y1="44" x2="80" y2="44" stroke="#2a3140" strokeWidth="1" />
        : <g opacity="0.5"><line x1="0" y1="25" x2="80" y2="25" stroke="#1c2230" strokeDasharray="2 3" /></g>}
      <g>
        {s.subj && anim('translate', s.subj.map((x) => `${Number(x) - 54} 0`))}
        {s.side
          ? <g transform="translate(56 26)"><circle cx="0" cy="-8" r="4" fill="#5eb1ff" /><rect x="-4" y="-4" width="8" height="22" rx="3" fill="#5eb1ff" /></g>
          : <g transform="translate(54 25)"><circle r="6" fill="#5eb1ff" /><path d="M-3 -6 L0 -10 L3 -6" fill="#5eb1ff" transform="rotate(-90)" /></g>}
      </g>
      {s.orbit ? (
        <g>
          <circle cx="54" cy="25" r="34" fill="none" stroke="#fbbf2433" strokeDasharray="2 3" />
          <g>{anim('rotate', s.orbit.map((a) => `${a} 54 25`))}<g transform="translate(20 25)">{CAM()}</g></g>
        </g>
      ) : (
        <g>
          {anim('translate', s.t)}
          <g>{s.r && anim('rotate', s.r)}<g>{s.s && anim('scale', s.s)}{CAM()}</g></g>
        </g>
      )}
    </svg>
  );
}

// Top-down plan of one shot: characters, props, camera start (green) -> end (red), frustum
export function TopDown({ shot, layout, characters, width = 108, height = 108, aspect = 16 / 9 }) {
  if (!shot?.camera || !layout) return <svg width={width} height={height} />;
  const pts = [];
  for (const c of Object.values(layout.characters || {})) pts.push([c.x, c.z]);
  for (const p of layout.props || []) pts.push([p.x, p.z]);
  const { start, end } = shot.camera;
  pts.push([start.pos[0], start.pos[2]], [end.pos[0], end.pos[2]], [start.target[0], start.target[2]]);
  let [minX, maxX, minZ, maxZ] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [x, z] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
  const pad = 1.2;
  const span = Math.max(maxX - minX, maxZ - minZ, 3) + pad * 2;
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const sc = Math.min(width, height) / span;
  const X = (x) => width / 2 + (x - cx) * sc, Z = (z) => height / 2 + (z - cz) * sc;
  const fr = (k, color) => {
    const dx = k.target[0] - k.pos[0], dz = k.target[2] - k.pos[2];
    const ang = Math.atan2(dz, dx);
    const half = Math.atan(Math.tan(Math.atan(12 / k.lens)) * aspect);
    const L = Math.max(1.2, Math.hypot(dx, dz) * 1.1);
    const p1 = [k.pos[0] + Math.cos(ang - half) * L, k.pos[2] + Math.sin(ang - half) * L];
    const p2 = [k.pos[0] + Math.cos(ang + half) * L, k.pos[2] + Math.sin(ang + half) * L];
    return <path d={`M${X(k.pos[0])},${Z(k.pos[2])} L${X(p1[0])},${Z(p1[1])} L${X(p2[0])},${Z(p2[1])}z`} fill={color} fillOpacity="0.12" stroke={color} strokeOpacity="0.6" strokeWidth="0.8" />;
  };
  const moved = JSON.stringify(start) !== JSON.stringify(end);
  return (
    <svg width={width} height={height}>
      {(layout.props || []).map((p) => <rect key={p.id} x={X(p.x) - 4} y={Z(p.z) - 4} width="8" height="8" fill="#3a4152" rx="1.5" />)}
      {fr(start, '#4ade80')}
      {moved && fr(end, '#f87171')}
      {moved && <line x1={X(start.pos[0])} y1={Z(start.pos[2])} x2={X(end.pos[0])} y2={Z(end.pos[2])} stroke="#fbbf24" strokeWidth="1.4" strokeDasharray="3 2" />}
      {Object.entries(layout.characters || {}).map(([id, c]) => {
        const ch = characters.find((x) => x.id === id);
        const fx = Math.sin(c.rot || 0) * 7, fz = Math.cos(c.rot || 0) * 7;
        const focus = shot.subjects?.includes(id);
        return (
          <g key={id} opacity={focus || !shot.subjects?.length ? 1 : 0.45}>
            <line x1={X(c.x)} y1={Z(c.z)} x2={X(c.x) + fx} y2={Z(c.z) + fz} stroke={ch?.color || '#ccc'} strokeWidth="2" />
            <circle cx={X(c.x)} cy={Z(c.z)} r="4.2" fill={ch?.color || '#ccc'} stroke="#000" strokeWidth="1" />
          </g>
        );
      })}
      <circle cx={X(start.pos[0])} cy={Z(start.pos[2])} r="3.2" fill="#4ade80" />
      {moved && <circle cx={X(end.pos[0])} cy={Z(end.pos[2])} r="3.2" fill="#f87171" />}
    </svg>
  );
}
