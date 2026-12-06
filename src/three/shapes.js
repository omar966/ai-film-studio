import * as THREE from 'three';

// Objects the AI builds out of simple shapes (like modelling in Blender with primitives): a windmill is a tower,
// a cone roof and four sails; a cottage is a box with a gable roof. Each part:
//   { shape, size: [w, h, d] metres, at: [x, y, z] centre of the part's BASE relative to the object, rot: [x, y, z] degrees, color }
export const SHAPES = ['box', 'cylinder', 'cone', 'sphere', 'roof', 'wedge', 'arch', 'disc'];

const mats = new Map();
const mat = (c) => {
  const key = String(c || '#999');
  if (!mats.has(key)) { let col; try { col = new THREE.Color(key); } catch (_) { col = new THREE.Color('#999'); } mats.set(key, new THREE.MeshStandardMaterial({ color: col, roughness: 0.85, flatShading: false })); }
  return mats.get(key);
};

function prism(points, depth) { // a 2D profile in the x/y plane, extruded along z and centred
  const s = new THREE.Shape(); points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }); g.translate(0, 0, -depth / 2); return g;
}

function geometry(shape, w, h, d) {
  switch (shape) {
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
    if (p.color && /^#?[0-9a-f]{3,8}$/i.test(String(p.color))) out.color = String(p.color).startsWith('#') ? String(p.color) : `#${p.color}`;
    else if (p.color && typeof p.color === 'string') { try { out.color = `#${new THREE.Color(p.color.toLowerCase()).getHexString()}`; } catch (_) { /* unknown name */ } }
    return out;
  });
}
const r2 = (v) => Math.round(v * 100) / 100;

export function buildCustom(parts) {
  const g = new THREE.Group();
  for (const p of parts || []) {
    const [w, h, d] = p.size || [1, 1, 1];
    const m = new THREE.Mesh(geometry(p.shape, w, h, d), mat(p.color));
    m.position.set(...(p.at || [0, 0, 0]));
    if (p.rot) m.rotation.set(...p.rot.map((v) => (v * Math.PI) / 180), 'YXZ');
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  }
  return g;
}

// Ground footprint (unrotated object), for blocking and planning: { w, d, h }
export function customSize(parts) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, h = 0;
  for (const p of parts || []) {
    const [w, ph, d] = p.size; const [x, y, z] = p.at; const rad = p.rot?.[1] ? Math.max(w, d) / 2 : 0;
    x0 = Math.min(x0, x - (rad || w / 2)); x1 = Math.max(x1, x + (rad || w / 2)); z0 = Math.min(z0, z - (rad || d / 2)); z1 = Math.max(z1, z + (rad || d / 2)); h = Math.max(h, y + ph);
  }
  return Number.isFinite(x0) ? { w: r2(x1 - x0), d: r2(z1 - z0), h: r2(h) } : { w: 1, d: 1, h: 1 };
}
