// Brushes for the location editor: sculpt the ground (raise / lower, smooth, flatten, roughen) and paint ground types.
// They work on the terrain's sculpt / paint grids (see terrain.js) in place, so a stroke is fast; the editor saves at the end of the stroke.
import { LAYER_N, LAYER_SPAN, GROUND_IDS, sculptOf, paintOf, terrainHeight } from './terrain.js';

export const BRUSHES = [
  { id: 'raise', label: 'Raise', hint: 'Build the ground up (hold Shift to dig down)' },
  { id: 'lower', label: 'Lower', hint: 'Dig the ground down (hold Shift to build up)' },
  { id: 'smooth', label: 'Smooth', hint: 'Soften bumps and edges' },
  { id: 'flatten', label: 'Flatten', hint: 'Level the ground to the height where the stroke starts' },
  { id: 'noise', label: 'Roughen', hint: 'Add natural lumps' },
  { id: 'paint', label: 'Paint ground', hint: 'Paint a ground type: grass, dirt, sand, rock, snow, mud, asphalt, forest floor' },
];

// make sure the terrain has working arrays for a stroke (returns { sculpt, paint } Float32Array / Uint8Array)
export function liveLayers(t) {
  if (!t.sculpt) t.sculpt = { n: LAYER_N, span: LAYER_SPAN };
  if (!t.sculpt.live) t.sculpt.live = Float32Array.from(sculptOf({ sculpt: { ...t.sculpt, live: null } }) || new Float32Array(LAYER_N * LAYER_N));
  if (!t.paint) t.paint = { n: LAYER_N, span: LAYER_SPAN };
  if (!t.paint.live) t.paint.live = Uint8Array.from(paintOf({ paint: { ...t.paint, live: null } }) || new Uint8Array(LAYER_N * LAYER_N));
  return { sculpt: t.sculpt.live, paint: t.paint.live };
}

const hash = (i, j, s) => { const n = Math.sin(i * 127.1 + j * 311.7 + s * 74.7) * 43758.5453; return n - Math.floor(n); };

// One dab of the brush at x, z. opts: { brush, radius (m), strength (0..1), invert, ground (id for paint), flatH, dt (s) }
// Returns the area touched { x0, x1, z0, z1 } in metres, or null.
export function dab(t, x, z, { brush, radius = 4, strength = 0.5, invert = false, ground = 'dirt', flatH = 0, dt = 1 / 30, seed = 1 }) {
  const { sculpt, paint } = liveLayers(t);
  const n = t.sculpt.n, span = t.sculpt.span, cell = span / (n - 1);
  const ci = Math.round((x / span + 0.5) * (n - 1)), cj = Math.round((z / span + 0.5) * (n - 1));
  const rc = Math.ceil(radius / cell) + 1;
  const k = strength * Math.min(0.1, dt); // per second
  const touched = [];
  for (let j = Math.max(0, cj - rc); j <= Math.min(n - 1, cj + rc); j++) {
    for (let i = Math.max(0, ci - rc); i <= Math.min(n - 1, ci + rc); i++) {
      const px = (i / (n - 1) - 0.5) * span, pz = (j / (n - 1) - 0.5) * span;
      const d = Math.hypot(px - x, pz - z); if (d > radius) continue;
      const f = 0.5 + 0.5 * Math.cos((Math.PI * d) / radius); // soft falloff
      const id = j * n + i;
      if (brush === 'paint') { if (f > 0.35) paint[id] = invert ? 0 : GROUND_IDS.indexOf(ground) + 1; continue; }
      touched.push([i, j, id, px, pz, f]);
    }
  }
  if (brush === 'paint') return { x0: x - radius, x1: x + radius, z0: z - radius, z1: z + radius };
  if (!touched.length) return null;
  const up = (brush === 'lower') !== invert ? -1 : 1;
  if (brush === 'raise' || brush === 'lower') {
    const rate = 0.4 + radius * 0.25; // metres per second at full strength
    for (const [, , id, , , f] of touched) sculpt[id] += up * rate * k * f;
  } else if (brush === 'flatten') {
    for (const [, , id, px, pz, f] of touched) { const h = terrainHeight(t, px, pz); sculpt[id] += (flatH - h) * Math.min(1, k * 12) * f; }
  } else if (brush === 'smooth') {
    const H = (i, j) => { i = Math.max(0, Math.min(n - 1, i)); j = Math.max(0, Math.min(n - 1, j)); return terrainHeight(t, (i / (n - 1) - 0.5) * span, (j / (n - 1) - 0.5) * span); };
    const next = touched.map(([i, j, , px, pz, f]) => { const avg = (H(i - 1, j) + H(i + 1, j) + H(i, j - 1) + H(i, j + 1) + H(i - 1, j - 1) + H(i + 1, j + 1) + H(i - 1, j + 1) + H(i + 1, j - 1)) / 8; return (avg - terrainHeight(t, px, pz)) * Math.min(1, k * 12) * f; });
    touched.forEach(([, , id], q) => { sculpt[id] += next[q]; });
  } else if (brush === 'noise') {
    for (const [i, j, id, , , f] of touched) sculpt[id] += (hash(i, j, seed) - 0.5) * 0.6 * k * f * (1 + radius * 0.1);
  }
  return { x0: x - radius, x1: x + radius, z0: z - radius, z1: z + radius };
}
