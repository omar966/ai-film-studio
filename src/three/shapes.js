import * as THREE from 'three';

// Objects the AI builds out of simple shapes (like modelling in Blender with primitives): a windmill is a tower,
// a cone roof and four sails; a cottage is a box with a gable roof. Each part:
//   { shape, size: [w, h, d] metres, at: [x, y, z] centre of the part's BASE relative to the object, rot: [x, y, z] degrees, color,
//     rough 0..1, metal 0..1, glow 0..5 (gives off its colour), opacity 0.05..1,
//     points: [[a, b], ...] or [[x, y, z], ...] for lathe / extrude / tube,
//     repeat: { n, step: [x, y, z], turn: degrees }  copies in a row, or around the object's centre }
export const SHAPES = ['box', 'cylinder', 'cone', 'sphere', 'roof', 'wedge', 'arch', 'disc', 'capsule', 'dome', 'ring', 'taper', 'lathe', 'extrude', 'tube'];

const mats = new Map();
const mat = (p) => {
  const c = String(p?.color || '#999'), key = `${c}|${p?.rough ?? ''}|${p?.metal ?? ''}|${p?.glow || ''}|${p?.opacity ?? ''}`;
  if (!mats.has(key)) {
    let col; try { col = new THREE.Color(c); } catch (_) { col = new THREE.Color('#999'); }
    const m = new THREE.MeshStandardMaterial({ color: col, roughness: p?.rough ?? 0.85, metalness: p?.metal ?? 0 });
    if (p?.glow) { m.emissive = col.clone(); m.emissiveIntensity = p.glow; }
    if (p?.opacity != null && p.opacity < 1) { m.transparent = true; m.opacity = p.opacity; m.depthWrite = p.opacity > 0.6; }
    if (p?.shape === 'lathe' || p?.shape === 'tube') m.side = THREE.DoubleSide;
    if (mats.size > 600) mats.clear();
    mats.set(key, m);
  }
  return mats.get(key);
};

function prism(points, depth) { // a 2D profile in the x/y plane, extruded along z and centred
  const s = new THREE.Shape(); points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }); g.translate(0, 0, -depth / 2); return g;
}

// fit a geometry into w x h x d with its base at y = 0, centred on x and z
function fit(g, w, h, d) {
  g.computeBoundingBox(); const b = g.boundingBox, sx = b.max.x - b.min.x || 1, sy = b.max.y - b.min.y || 1, sz = b.max.z - b.min.z || 1;
  g.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2); g.scale(w / sx, h / sy, d / sz); return g;
}
function geometry(shape, w, h, d, points) {
  switch (shape) {
    case 'capsule': return fit(new THREE.CapsuleGeometry(0.5, Math.max(0.01, h / Math.max(0.01, (w + d) / 2) - 1), 6, 16), w, h, d);
    case 'dome': return fit(new THREE.SphereGeometry(0.5, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), w, h, d);
    case 'ring': { const t = Math.min(w, h) ? Math.min(0.45, Math.max(0.02, d / Math.min(w, h) / 2)) : 0.1; return fit(new THREE.TorusGeometry(0.5 - t, t, 10, 32), w, h, d); } // stands up, seen from the front
    case 'taper': return fit(new THREE.CylinderGeometry(0.3, 0.5, 1, 4, 1).rotateY(Math.PI / 4), w, h, d); // a block narrowing towards the top
    case 'lathe': { // a profile [[radius, height], ...] in metres, spun around the vertical
      const g = new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(Math.max(0, r), y)), 28); return g;
    }
    case 'extrude': return prism(points, d); // an outline [[x, y], ...] in metres seen from the front, d deep
    case 'tube': return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((q) => new THREE.Vector3(...q))), Math.min(80, points.length * 8), Math.max(0.005, w / 2), 8); // a pipe, rope or branch, w thick
    case 'cylinder': { const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 20); g.scale(w, h, d); g.translate(0, h / 2, 0); return g; }
    case 'cone': { const g = new THREE.CylinderGeometry(0, 0.5, 1, 20); g.scale(w, h, d); g.translate(0, h / 2, 0); return g; }
    case 'sphere': { const g = new THREE.SphereGeometry(0.5, 20, 14); g.scale(w, h, d); g.translate(0, h / 2, 0); return g; }
    case 'disc': { const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 28); g.scale(w, Math.max(h, 0.02), d); g.translate(0, Math.max(h, 0.02) / 2, 0); return g; }
    // gable roof: ridge runs along x (the width), slopes down to the front and back edges
    case 'roof': { const g = prism([[-d / 2, 0], [d / 2, 0], [0, h]], w); g.rotateY(Math.PI / 2); return g; }
    // ramp: full height at the back (-z), zero at the front (+z)
    case 'wedge': { const g = prism([[-d / 2, 0], [d / 2, 0], [-d / 2, h]], w); g.rotateY(Math.PI / 2); return g; }
    // a wall or bridge with a round-topped opening through it (opening faces the front, +z)
    case 'arch': {
      const r = Math.min(w * 0.38, h * 0.75);
      const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(-r, 0); s.absarc(0, 0, r, Math.PI, 0, true); s.lineTo(w / 2, 0); s.lineTo(w / 2, h); s.lineTo(-w / 2, h); s.closePath();
      const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 16 }); g.translate(0, 0, -d / 2); return g;
    }
    default: { const g = new THREE.BoxGeometry(w, h, d); g.translate(0, h / 2, 0); return g; }
  }
}

const n = (v, dflt) => (Number.isFinite(Number(v)) ? Number(v) : dflt);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Clean up whatever the AI sent into valid parts (or drop them)
export function cleanParts(parts) {
  if (!Array.isArray(parts)) return [];
  return parts.slice(0, 60).map((p) => {
    const shape = SHAPES.includes(String(p.shape || p.s || '').toLowerCase()) ? String(p.shape || p.s).toLowerCase() : 'box';
    const sz = Array.isArray(p.size) ? p.size : [p.w, p.h, p.d];
    const at = Array.isArray(p.at) ? p.at : Array.isArray(p.pos) ? p.pos : [p.x, p.y, p.z];
    const rot = Array.isArray(p.rot) ? p.rot : [0, n(p.rot, 0), 0];
    const out = { shape, size: [clamp(n(sz[0], 1), 0.02, 200), clamp(n(sz[1], 1), 0.02, 200), clamp(n(sz[2], n(sz[0], 1)), 0.02, 200)].map(r2), at: [clamp(n(at[0], 0), -200, 200), clamp(n(at[1], 0), -100, 200), clamp(n(at[2], 0), -200, 200)].map(r2) };
    const rr = rot.map((v) => r2(n(v, 0) % 360)); if (rr.some((v) => v)) out.rot = rr;
    if (['lathe', 'extrude', 'tube'].includes(shape)) {
      const dim = shape === 'tube' ? 3 : 2;
      const pts = (Array.isArray(p.points) ? p.points : []).filter((q) => Array.isArray(q) && q.length >= dim).slice(0, 40).map((q) => q.slice(0, dim).map((v) => r2(clamp(n(v, 0), -200, 200))));
      if (pts.length < (shape === 'extrude' ? 3 : 2)) out.shape = shape === 'tube' ? 'cylinder' : 'box'; else {
        out.points = pts;
        // the size box of a drawn part is measured, not asked for
        const xs = pts.map((q) => Math.abs(q[0])), ys = pts.map((q) => q[1]);
        if (shape === 'lathe') out.size = [2 * Math.max(...xs), Math.max(...ys), 2 * Math.max(...xs)].map((v) => Math.max(0.02, r2(v)));
        if (shape === 'extrude') out.size = [2 * Math.max(...xs), Math.max(0.02, ...ys), out.size[2]].map(r2);
        if (shape === 'tube') out.size = [clamp(n(sz[0], n(p.thick, 0.1)), 0.01, 20), Math.max(0.02, ...ys), 0.1].map(r2);
      }
    }
    for (const [k, lo, hi] of [['rough', 0, 1], ['metal', 0, 1], ['glow', 0, 5], ['opacity', 0.05, 1]]) if (p[k] != null && Number.isFinite(Number(p[k]))) out[k] = r2(clamp(Number(p[k]), lo, hi));
    if (p.repeat && Number(p.repeat.n) > 1) out.repeat = { n: Math.round(clamp(Number(p.repeat.n), 2, 60)), step: [0, 1, 2].map((i) => r2(clamp(n(p.repeat.step?.[i], 0), -100, 100))), ...(n(p.repeat.turn, 0) ? { turn: r2(n(p.repeat.turn, 0)) } : {}) };
    if (p.color && /^#?[0-9a-f]{3,8}$/i.test(String(p.color))) out.color = String(p.color).startsWith('#') ? String(p.color) : `#${p.color}`;
    else if (p.color && typeof p.color === 'string') { try { out.color = `#${new THREE.Color(p.color.toLowerCase()).getHexString()}`; } catch (_) { /* unknown name */ } }
    return out;
  });
}
const r2 = (v) => Math.round(v * 100) / 100;

// parts with their repeats written out (at most 400 in one object)
function spread(parts) {
  const out = [];
  for (const p of parts || []) {
    const { repeat, ...q } = p;
    const N = repeat ? repeat.n : 1;
    for (let i = 0; i < N && out.length < 400; i++) {
      if (!i) { out.push(q); continue; }
      const s = repeat.step || [0, 0, 0], a = (((repeat.turn || 0) * i) * Math.PI) / 180, [x, y, z] = q.at;
      const X = x + s[0] * i, Z = z + s[2] * i; // stepped along, then turned around the object's own centre
      out.push({ ...q, at: [X * Math.cos(a) + Z * Math.sin(a), y + s[1] * i, -X * Math.sin(a) + Z * Math.cos(a)], ...(repeat.turn ? { rot: [q.rot?.[0] || 0, (q.rot?.[1] || 0) + repeat.turn * i, q.rot?.[2] || 0] } : {}) });
    }
  }
  return out;
}

export function buildCustom(parts) {
  const g = new THREE.Group();
  const geos = new Map(); // repeated parts share one geometry
  for (const p of spread(parts)) {
    const [w, h, d] = p.size || [1, 1, 1];
    const gk = `${p.shape}|${w}|${h}|${d}|${p.points ? JSON.stringify(p.points) : ''}`;
    if (!geos.has(gk)) geos.set(gk, geometry(p.shape, w, h, d, p.points));
    const m = new THREE.Mesh(geos.get(gk), mat(p));
    m.position.set(...(p.at || [0, 0, 0]));
    if (p.rot) m.rotation.set(...p.rot.map((v) => (v * Math.PI) / 180), 'YXZ');
    m.castShadow = !(p.opacity < 0.6 || p.glow > 1); m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

// Ground footprint (unrotated object), for blocking and planning: { w, d, h }
export function customSize(parts) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, h = 0;
  for (const p of spread(parts)) {
    const [w, ph, d] = p.size; const [x, y, z] = p.at; const rad = p.rot?.[1] ? Math.max(w, d) / 2 : 0;
    x0 = Math.min(x0, x - (rad || w / 2)); x1 = Math.max(x1, x + (rad || w / 2)); z0 = Math.min(z0, z - (rad || d / 2)); z1 = Math.max(z1, z + (rad || d / 2)); h = Math.max(h, y + ph);
  }
  return Number.isFinite(x0) ? { w: r2(x1 - x0), d: r2(z1 - z0), h: r2(h) } : { w: 1, d: 1, h: 1 };
}
