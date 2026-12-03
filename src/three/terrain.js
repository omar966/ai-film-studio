// Terrain for exterior locations: hills, dips, slopes, cliff edges, water and paths/roads on a ground type.
// terrainHeight() is a pure function, so the 3D view, thumbnails, camera framing and prompts all agree on the ground.
import * as THREE from 'three';

export const GROUNDS = {
  grass: { label: 'Grass', base: '#5e7d3a', alt: '#73914a', steep: '#6b6457' },
  dirt: { label: 'Dirt', base: '#7a6248', alt: '#8c7357', steep: '#5f564c' },
  sand: { label: 'Sand', base: '#c9b083', alt: '#d8c298', steep: '#a8946f' },
  rock: { label: 'Rock', base: '#6f6c66', alt: '#85827b', steep: '#55524d' },
  snow: { label: 'Snow', base: '#e9eef2', alt: '#f6f8fa', steep: '#9aa2a8' },
  mud: { label: 'Mud', base: '#4f4334', alt: '#5d5040', steep: '#463e33' },
  asphalt: { label: 'Asphalt / city', base: '#3c3f44', alt: '#45484e', steep: '#55585e' },
  moss: { label: 'Forest floor', base: '#3f5530', alt: '#4d6239', steep: '#5d5848' },
};
export const TERRAIN_FEATURES = [
  { id: 'hill', label: 'Hill' }, { id: 'dip', label: 'Dip / crater' }, { id: 'slope', label: 'Slope' },
  { id: 'cliff', label: 'Cliff edge' }, { id: 'water', label: 'Water (sea, lake)' }, { id: 'path', label: 'Path' }, { id: 'road', label: 'Road' },
];

// deterministic value noise
const hash = (x, z, s) => { const n = Math.sin(x * 127.1 + z * 311.7 + s * 74.7) * 43758.5453; return n - Math.floor(n); };
function vnoise(x, z, s) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi, s), b = hash(xi + 1, zi, s), c = hash(xi, zi + 1, s), d = hash(xi + 1, zi + 1, s);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}
const fbm = (x, z, s) => vnoise(x, z, s) * 0.6 + vnoise(x * 2.1, z * 2.1, s + 1) * 0.28 + vnoise(x * 4.3, z * 4.3, s + 2) * 0.12;
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function distToPolyline(pts, x, z) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
    best = Math.min(best, Math.hypot(x - (ax + t * dx), z - (az + t * dz)));
  }
  return best;
}

export function onPath(t, x, z) {
  for (const f of t?.features || []) if ((f.type === 'path' || f.type === 'road') && f.points?.length > 1) {
    const d = distToPolyline(f.points, x, z); const w = (f.width || (f.type === 'road' ? 6 : 1.6)) / 2;
    if (d < w) return f.type;
  }
  return null;
}

export function terrainHeight(t, x, z) {
  if (!t) return 0;
  let h = 0, flat = 1;
  for (const f of t.features || []) {
    if (f.type === 'hill' || f.type === 'dip') {
      const r = Math.max(0.5, f.radius || 6), d = Math.hypot(x - (f.x || 0), z - (f.z || 0));
      h += (f.type === 'dip' ? -1 : 1) * Math.abs(f.height || 3) * Math.exp(-(d * d) / (2 * (r * 0.5) ** 2));
    } else if (f.type === 'slope') {
      const a = ((f.angle || 0) * Math.PI) / 180;
      h += (f.grade ?? 0.08) * (x * Math.sin(a) + z * Math.cos(a));
    } else if (f.type === 'cliff') {
      const dx = (f.x2 ?? 10) - (f.x1 ?? -10), dz = (f.z2 ?? 0) - (f.z1 ?? 0), L = Math.hypot(dx, dz) || 1;
      const nx = -dz / L, nz = dx / L; // left normal of the edge direction
      const s = ((x - (f.x1 ?? -10)) * nx + (z - (f.z1 ?? 0)) * nz) * (f.side || 1);
      const edge = smooth(-0.4, 1.6, s);
      h -= Math.abs(f.drop || 8) * edge;
      flat *= 1 - 0.7 * Math.exp(-(s * s) / 2); // rough rock face near the edge
    } else if ((f.type === 'path' || f.type === 'road') && f.points?.length > 1) {
      const d = distToPolyline(f.points, x, z), w = (f.width || (f.type === 'road' ? 6 : 1.6)) / 2;
      flat = Math.min(flat, smooth(w * 0.8, w + 1.2, d));
    }
  }
  const rough = t.roughness ?? 0.3;
  if (rough > 0) {
    const r = Math.hypot(x, z);
    const keepActingAreaCalm = 0.35 + 0.65 * smooth(3, 12, r);
    h += rough * 1.4 * fbm(x * 0.07, z * 0.07, t.seed || 1) * keepActingAreaCalm * Math.max(0.15, flat);
  }
  return h;
}

export const waterLevel = (t) => { const w = (t?.features || []).find((f) => f.type === 'water'); return w ? Number(w.level ?? -1) : null; };

// Build the terrain mesh (+ water) for the 3D world
export function buildTerrain(t, look) {
  const g = new THREE.Group();
  const size = Math.max(60, t.size || 160), seg = Math.min(220, Math.round(size * 1.2));
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const ground = GROUNDS[t.ground] || GROUNDS.grass;
  const cBase = new THREE.Color(ground.base), cAlt = new THREE.Color(ground.alt), cSteep = new THREE.Color(ground.steep);
  const cPath = new THREE.Color(t.ground === 'asphalt' ? '#6d6f73' : '#9b8667'), cRoad = new THREE.Color('#34363a'), cSand = new THREE.Color('#cdb88f');
  const wl = waterLevel(t);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) pos.setY(i, terrainHeight(t, pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const nrm = geo.attributes.normal, c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const steep = 1 - nrm.getY(i);
    c.copy(cBase).lerp(cAlt, 0.5 + 0.5 * vnoise(x * 0.15, z * 0.15, 9));
    c.lerp(cSteep, smooth(0.12, 0.45, steep));
    if (wl != null && y < wl + 0.6) c.lerp(cSand, smooth(wl + 0.6, wl, y) * 0.8);
    const p = onPath(t, x, z);
    if (p) c.lerp(p === 'road' ? cRoad : cPath, 0.85);
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
  mesh.receiveShadow = true; mesh.castShadow = true;
  g.add(mesh);
  if (wl != null) {
    const water = new THREE.Mesh(new THREE.PlaneGeometry(size * 1.5, size * 1.5), new THREE.MeshStandardMaterial({ color: '#24546e', roughness: 0.12, metalness: 0.2, transparent: true, opacity: 0.88 }));
    water.rotation.x = -Math.PI / 2; water.position.y = wl; water.receiveShadow = true;
    g.add(water);
  }
  return g;
}

// Ready-made starting points
export const TERRAIN_PRESETS = [
  { id: 'field', label: 'Flat field', t: { ground: 'grass', roughness: 0.25, features: [] } },
  { id: 'hills', label: 'Rolling hills', t: { ground: 'grass', roughness: 0.6, features: [{ type: 'hill', x: -14, z: -18, radius: 22, height: 7 }, { type: 'hill', x: 18, z: -26, radius: 26, height: 10 }, { type: 'dip', x: 6, z: 10, radius: 14, height: 2 }] } },
  { id: 'cliff-sea', label: 'Cliff over the sea', t: { ground: 'grass', roughness: 0.4, features: [{ type: 'cliff', x1: -40, z1: -6, x2: 40, z2: -6, drop: 14, side: 1 }, { type: 'water', level: -12 }] } },
  { id: 'beach', label: 'Beach', t: { ground: 'sand', roughness: 0.15, features: [{ type: 'slope', angle: 0, grade: 0.05 }, { type: 'water', level: -1.2 }] } },
  { id: 'hilltop', label: 'Hill top', t: { ground: 'grass', roughness: 0.4, features: [{ type: 'hill', x: 0, z: 0, radius: 40, height: 10 }] } },
  { id: 'valley', label: 'Valley', t: { ground: 'grass', roughness: 0.5, features: [{ type: 'hill', x: -30, z: -10, radius: 30, height: 14 }, { type: 'hill', x: 30, z: -10, radius: 30, height: 14 }, { type: 'path', points: [[0, 20], [2, 0], [-3, -30]], width: 2 }] } },
  { id: 'desert', label: 'Desert dunes', t: { ground: 'sand', roughness: 0.9, features: [{ type: 'hill', x: -20, z: -25, radius: 25, height: 6 }, { type: 'hill', x: 22, z: -14, radius: 18, height: 4 }] } },
  { id: 'street', label: 'Street', t: { ground: 'asphalt', roughness: 0, features: [{ type: 'road', points: [[-60, -4], [60, -4]], width: 8 }] } },
  { id: 'forest', label: 'Forest clearing', t: { ground: 'moss', roughness: 0.45, features: [{ type: 'path', points: [[0, 25], [0, 2], [6, -25]], width: 1.4 }] } },
  { id: 'snow', label: 'Snowy mountain', t: { ground: 'snow', roughness: 0.7, features: [{ type: 'slope', angle: 180, grade: 0.12 }, { type: 'hill', x: 25, z: -40, radius: 30, height: 18 }] } },
];

// Words for prompts
export function describeTerrain(t) {
  if (!t) return '';
  const parts = [`${(GROUNDS[t.ground] || GROUNDS.grass).label.toLowerCase()} ground`];
  for (const f of t.features || []) {
    if (f.type === 'hill') parts.push(`a hill ${f.height || 3} m high around x=${f.x}, z=${f.z}`);
    if (f.type === 'dip') parts.push(`a dip ${f.height || 2} m deep around x=${f.x}, z=${f.z}`);
    if (f.type === 'slope') parts.push(`ground slopes up toward ${({ 0: '+z', 90: '+x', 180: '-z', '-90': '-x', 270: '-x' })[Math.round(f.angle || 0)] || `${f.angle} degrees`}`);
    if (f.type === 'cliff') parts.push(`a cliff edge from (${f.x1}, ${f.z1}) to (${f.x2}, ${f.z2}), dropping ${f.drop || 8} m`);
    if (f.type === 'water') parts.push(`water at height ${f.level ?? -1} m`);
    if ((f.type === 'path' || f.type === 'road') && f.points?.length) parts.push(`a ${f.type} through ${f.points.map((p) => `(${p[0]}, ${p[1]})`).join(' to ')}`);
  }
  return parts.join('; ');
}
