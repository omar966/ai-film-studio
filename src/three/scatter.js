// Many copies of one thing as a single set element: a forest, a field of stones, a row of lamp posts along a road.
// { id, label, type | parts, count, at: [x, z], radius | size: [w, d], line: [[x, z], ...] + spacing + side, scale: [min, max], seed, clear: [[x, z, r], ...], facing }
// Drawn with instancing, so hundreds of trees stay fast. Copies keep off paths, roads, water and the cleared circles.
import * as THREE from 'three';
import { buildCustom } from './shapes.js';
import { onPath, terrainHeight } from './terrain.js';

const rng = (seed) => { let a = (seed * 2654435761) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

// where every copy stands: [[x, z, turn, scale], ...]
export function scatterSpots(s, terrain = null, pieces = []) {
  const R = rng(s.seed || 1), out = [];
  const [lo, hi] = s.scale || [0.85, 1.2];
  const water = (terrain?.features || []).filter((f) => f.type === 'water').map((f) => f.level ?? -1);
  const sink = water.length ? Math.max(...water) : null;
  if (s.line?.length > 1) {
    const gap = Math.max(0.3, s.spacing || 4), side = s.side || 0; let carry = 0;
    for (let i = 0; i < s.line.length - 1; i++) {
      const [ax, az] = s.line[i], [bx, bz] = s.line[i + 1], dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz); if (L < 0.01) continue;
      const ux = dx / L, uz = dz / L; // each copy's front (+z) faces the line, its width runs along it
      for (let d = carry; d <= L + 1e-6 && out.length < 400; d += gap) {
        const x = ax + ux * d - uz * side, z = az + uz * d + ux * side;
        const face = s.facing != null ? (s.facing * Math.PI) / 180 : Math.atan2(uz * Math.sign(side || 1), -ux * Math.sign(side || 1));
        out.push([x, z, face, lo + R() * (hi - lo)]);
      }
      carry = (gap - ((L - carry) % gap)) % gap;
    }
    return out;
  }
  const [cx, cz] = s.at || [0, 0], N = Math.min(800, s.count || 30);
  const keepOff = [...(s.clear || []), ...pieces.map((p) => [p.x, p.z, Math.max(1, Math.hypot(p.foot?.[0] || 1, p.foot?.[1] || 1) / 2 * (p.scale || 1) + 0.6)])];
  const min2 = ((s.size ? s.size[0] * s.size[1] : Math.PI * (s.radius || 20) ** 2) / N) * 0.18; // loose spacing, no clumps on one spot
  for (let k = 0; k < N * 12 && out.length < N; k++) {
    let x, z;
    if (s.size) { x = cx + (R() - 0.5) * s.size[0]; z = cz + (R() - 0.5) * s.size[1]; } else { const a = R() * Math.PI * 2, r = Math.sqrt(R()) * (s.radius || 20); x = cx + Math.cos(a) * r; z = cz + Math.sin(a) * r; }
    const turn = R() * Math.PI * 2, sc = lo + R() * (hi - lo);
    if (keepOff.some(([a, b, r]) => (x - a) ** 2 + (z - b) ** 2 < r * r)) continue;
    if (terrain && onPath(terrain, x, z)) continue;
    if (sink != null && terrainHeight(terrain, x, z) < sink + 0.15) continue;
    if (k < N * 6 && out.some(([a, b]) => (x - a) ** 2 + (z - b) ** 2 < min2)) continue;
    out.push([x, z, s.facing != null ? (s.facing * Math.PI) / 180 : turn, sc]);
  }
  return out;
}

export function buildScatter(s, { terrain = null, pieces = [], make }) {
  const g = new THREE.Group(); g.userData.scatter = true;
  const one = s.parts?.length ? buildCustom(s.parts) : make(s.type || 'tree');
  if (!one) return g;
  one.updateMatrixWorld(true);
  const spots = scatterSpots(s, terrain, pieces);
  const base = spots.map(([x, z, r, k]) => new THREE.Matrix4().compose(new THREE.Vector3(x, terrainHeight(terrain, x, z), z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r), new THREE.Vector3(k, k, k)));
  const M = new THREE.Matrix4();
  one.traverse((o) => {
    if (!o.isMesh) return;
    const im = new THREE.InstancedMesh(o.geometry, o.material, Math.max(1, base.length)); im.count = base.length;
    base.forEach((b, i) => im.setMatrixAt(i, M.multiplyMatrices(b, o.matrixWorld)));
    im.instanceMatrix.needsUpdate = true; im.castShadow = o.castShadow; im.receiveShadow = true; im.frustumCulled = false;
    g.add(im);
  });
  return g;
}
export const scatterWords = (s) => `${s.label || s.type || 'pieces'} (${s.line ? `a row every ${s.spacing || 4} m` : `about ${s.count} of them`}${s.line ? ` from (${s.line[0].join(', ')}) to (${s.line[s.line.length - 1].join(', ')})` : ` around x=${s.at?.[0] || 0}, z=${s.at?.[1] || 0}`})`;
