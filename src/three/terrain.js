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

// ---- hand sculpting and ground painting (the location editor)
// Each layer is a square grid of n x n points over the middle `span` metres of the terrain:
// sculpt = { n, span, h: base64 of Int16 centimetres added to the height }, paint = { n, span, m: base64 of Uint8 ground index (0 = the terrain's own ground) }.
// While a brush stroke is running, the editor puts the working array in `live` instead.
export const GROUND_IDS = Object.keys(GROUNDS);
export const LAYER_N = 161, LAYER_SPAN = 80;
const _dec = new Map();
function decodeB64(b64, Type) {
  const k = Type.name + b64.length + b64.slice(0, 64) + b64.slice(-64);
  let hit = _dec.get(k);
  if (hit && hit.src === b64) return hit.arr;
  const bin = atob(b64); const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const arr = new Type(u8.buffer);
  if (_dec.size > 12) _dec.clear();
  _dec.set(k, { src: b64, arr });
  return arr;
}
export function encodeGrid(arr) {
  const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
  let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
// the sculpt layer in metres (Float32Array, n*n) or null
export function sculptOf(t) {
  const S = t?.sculpt; if (!S) return null;
  if (S.live) return S.live;
  if (!S.h) return null;
  const cm = decodeB64(S.h, Int16Array);
  if (cm._m && cm._m.length === cm.length) return cm._m;
  const m = new Float32Array(cm.length); for (let i = 0; i < cm.length; i++) m[i] = cm[i] / 100;
  cm._m = m; return m;
}
export function paintOf(t) {
  const P = t?.paint; if (!P) return null;
  return P.live || (P.m ? decodeB64(P.m, Uint8Array) : null);
}
export const sculptToStore = (arr) => { const cm = new Int16Array(arr.length); for (let i = 0; i < arr.length; i++) cm[i] = Math.max(-32000, Math.min(32000, Math.round(arr[i] * 100))); return encodeGrid(cm); };
// bilinear sample of a layer grid at world x, z (0 outside)
function sampleGrid(arr, n, span, x, z) {
  const gx = (x / span + 0.5) * (n - 1), gz = (z / span + 0.5) * (n - 1);
  if (gx < 0 || gz < 0 || gx > n - 1 || gz > n - 1) return 0;
  const i = Math.min(n - 2, Math.floor(gx)), j = Math.min(n - 2, Math.floor(gz)), fx = gx - i, fz = gz - j;
  const a = arr[j * n + i], b = arr[j * n + i + 1], c = arr[(j + 1) * n + i], d = arr[(j + 1) * n + i + 1];
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}
// the painted ground around x, z as [[groundId, weight], ...] (null if nothing is painted there)
export function paintAt(t, x, z) {
  const arr = paintOf(t); if (!arr) return null;
  const { n = LAYER_N, span = LAYER_SPAN } = t.paint;
  const gx = (x / span + 0.5) * (n - 1), gz = (z / span + 0.5) * (n - 1);
  if (gx < 0 || gz < 0 || gx > n - 1 || gz > n - 1) return null;
  const i = Math.min(n - 2, Math.floor(gx)), j = Math.min(n - 2, Math.floor(gz)), fx = gx - i, fz = gz - j;
  const cells = [[arr[j * n + i], (1 - fx) * (1 - fz)], [arr[j * n + i + 1], fx * (1 - fz)], [arr[(j + 1) * n + i], (1 - fx) * fz], [arr[(j + 1) * n + i + 1], fx * fz]];
  if (cells.every(([v]) => !v)) return null;
  return cells.map(([v, w]) => [v ? GROUND_IDS[v - 1] || t.ground : t.ground, w]);
}

export function terrainHeight(t, x, z) {
  if (!t) return 0;
  return baseHeight(t, x, z) + sculptAt(t, x, z);
}
export function sculptAt(t, x, z) {
  const arr = sculptOf(t); if (!arr) return 0;
  return sampleGrid(arr, t.sculpt.n || LAYER_N, t.sculpt.span || LAYER_SPAN, x, z);
}
// the height from the terrain's features and roughness only (without hand sculpting)
export function baseHeight(t, x, z) {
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
  const size = Math.max(60, t.size || 160), seg = Math.min(t.sculpt || t.paint ? 280 : 220, Math.round(size * (t.sculpt || t.paint ? 1.75 : 1.2)));
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const wl = waterLevel(t);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) pos.setY(i, terrainHeight(t, pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const colorAt = terrainVertexColor(t);
  const nrm = geo.attributes.normal, c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    colorAt(c, pos.getX(i), pos.getY(i), pos.getZ(i), 1 - nrm.getY(i));
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
  mesh.receiveShadow = true; mesh.castShadow = true;
  mesh.userData.terrain = { size, seg };
  g.add(mesh);
  if (wl != null) {
    const water = new THREE.Mesh(new THREE.PlaneGeometry(size * 1.5, size * 1.5), new THREE.MeshStandardMaterial({ color: '#24546e', roughness: 0.12, metalness: 0.2, transparent: true, opacity: 0.88 }));
    water.rotation.x = -Math.PI / 2; water.position.y = wl; water.receiveShadow = true; water.userData.noProject = true; water.userData.water = true;
    g.add(water);
  }
  return g;
}

// the full colour of a terrain vertex: ground type (painted or base), steep rock, wet sand by water, paths and roads
export function terrainVertexColor(t) {
  const cPath = new THREE.Color(t.ground === 'asphalt' ? '#6d6f73' : '#9b8667'), cRoad = new THREE.Color('#34363a'), cSand = new THREE.Color('#cdb88f');
  const wl = waterLevel(t);
  const geoColors = terrainColorer(t);
  return (c, x, y, z, steep) => {
    geoColors(c, x, z, steep);
    if (wl != null && y < wl + 0.6) c.lerp(cSand, smooth(wl + 0.6, wl, y) * 0.8);
    const p = onPath(t, x, z);
    if (p) c.lerp(p === 'road' ? cRoad : cPath, 0.85);
    return c;
  };
}

// Re-shape part of a terrain mesh made by buildTerrain (while a brush stroke runs): heights, normals and colours in x0..x1, z0..z1
export function refreshTerrainMesh(mesh, t, { x0, x1, z0, z1 }) {
  const { size, seg } = mesh.userData.terrain || {}; if (!size) return;
  const geo = mesh.geometry, pos = geo.attributes.position, nrm = geo.attributes.normal, col = geo.attributes.color;
  const step = size / seg, N = seg + 1;
  const I = (v) => Math.max(0, Math.min(seg, v));
  const i0 = I(Math.floor((x0 + size / 2) / step) - 1), i1 = I(Math.ceil((x1 + size / 2) / step) + 1);
  const j0 = I(Math.floor((z0 + size / 2) / step) - 1), j1 = I(Math.ceil((z1 + size / 2) / step) + 1);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * N + i; pos.setY(k, terrainHeight(t, pos.getX(k), pos.getZ(k))); }
  const Y = (i, j) => pos.getY(I(j) * N + I(i));
  const colorAt = terrainVertexColor(t), c = new THREE.Color(), v = new THREE.Vector3();
  for (let j = Math.max(0, j0 - 1); j <= Math.min(seg, j1 + 1); j++) for (let i = Math.max(0, i0 - 1); i <= Math.min(seg, i1 + 1); i++) {
    const k = j * N + i;
    v.set(Y(i - 1, j) - Y(i + 1, j), 2 * step, Y(i, j - 1) - Y(i, j + 1)).normalize();
    nrm.setXYZ(k, v.x, v.y, v.z);
    if (col) { colorAt(c, pos.getX(k), pos.getY(k), pos.getZ(k), 1 - v.y); col.setXYZ(k, c.r, c.g, c.b); }
  }
  pos.needsUpdate = true; nrm.needsUpdate = true; if (col) col.needsUpdate = true;
  geo.boundingSphere = null; geo.boundingBox = null;
}

// colour of the ground at x, z (base/alt variation, steep rock, painted ground types)
const _ca = new THREE.Color(), _cb = new THREE.Color();
const groundCol = (out, gid, x, z, steep) => {
  const G = GROUNDS[gid] || GROUNDS.grass;
  out.set(G.base).lerp(_cb.set(G.alt), 0.5 + 0.5 * vnoise(x * 0.15, z * 0.15, 9));
  return out.lerp(_cb.set(G.steep), smooth(0.12, 0.45, steep));
};
export function terrainColorer(t) {
  const base = GROUNDS[t.ground] ? t.ground : 'grass';
  return (out, x, z, steep) => {
    const pw = paintAt(t, x, z);
    if (!pw) return groundCol(out, base, x, z, steep);
    out.setRGB(0, 0, 0);
    for (const [gid, w] of pw) if (w > 0) { groundCol(_ca, gid, x, z, steep); out.r += _ca.r * w; out.g += _ca.g * w; out.b += _ca.b * w; }
    return out;
  };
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
  if (sculptOf(t)) parts.push('parts of the ground are shaped by hand (mounds, banks, hollows)');
  const pa = paintOf(t);
  if (pa) { const used = new Set(); for (const v of pa) if (v) used.add(GROUND_IDS[v - 1]); if (used.size) parts.push(`patches of ${[...used].map((g) => (GROUNDS[g]?.label || g).toLowerCase()).join(', ')}`); }
  return parts.join('; ');
}
