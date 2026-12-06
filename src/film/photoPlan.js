// Turn a photo-relative description of a place ("the counter is on the left wall, the table is in the middle,
// halfway back") into a floor plan, using the photo's own perspective. The AI only says what it SEES;
// this code does the geometry, so things on the left of the photo end up on the left of the set.
const HFOV = { wide: 84, normal: 62, tele: 36 };
const HALF_DEPTH = { counter: 0.33, shelf: 0.18, sofa: 0.45, bed: 1.05, desk: 0.35, tv: 0.05, door: 0.06, window: 0.05, wall: 0.08, table: 0.45, bench: 0.2, fence: 0.05, railing: 0.04, stairs: 1.1, car: 0.9, box: 0.4, pillar: 0.3, lamp: 0.2, chair: 0.25, tree: 0.8, rock: 0.6 };
const ROT = { front: 0, back: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 };

// The AI sometimes names things we have no piece for ("stove", "fridge", "armchair"): map them to the closest piece
const SYNONYMS = [
  [/stove|oven|fridge|refrigerator|sink|cabinet|cupboard|dresser|sideboard|island|worktop|kitchenette|bar\b/, 'counter'],
  [/couch|settee|loveseat/, 'sofa'], [/armchair|stool|seat\b|recliner/, 'chair'], [/bookcase|bookshelf|shelves|rack|wardrobe|closet/, 'shelf'],
  [/nightstand|crate|chest|trunk|barrel|bathtub|tub\b|toilet|washing|appliance|cabinet/, 'box'], [/monitor|television|screen|computer|whiteboard|blackboard|painting|mirror/, 'tv'],
  [/doorway|gate|entrance/, 'door'], [/column|post|beam/, 'pillar'], [/bush|plant|palm/, 'tree'], [/boulder|stone/, 'rock'], [/staircase|steps|ladder/, 'stairs'],
  [/light|lantern|candle/, 'lamp'], [/workbench|dining|coffee table/, 'table'], [/sofa/, 'sofa'], [/railing|balustrade|banister/, 'railing'],
];
export function pieceType(type, label, types) {
  const t = String(type || '').toLowerCase().trim();
  if (types.includes(t)) return t;
  const words = `${t} ${String(label || '').toLowerCase()}`;
  for (const [re, to] of SYNONYMS) if (re.test(words) && types.includes(to)) return to;
  return null;
}

export function photoToPlan(r, types) {
  const view = ['front', 'back', 'left', 'right'].includes(r.photo?.from) ? r.photo.from : 'front';
  // room size as seen in the photo: width across the image, depth into it
  const Wp = clamp(Number(r.room?.width_across) || Number(r.width) || 8, 2, 80);
  const Dp = clamp(Number(r.room?.depth_into) || Number(r.depth) || 6, 2, 80);
  const H = clamp(Number(r.room?.height) || Number(r.height) || 3, 2, 30);
  const hfov = ((HFOV[r.photo?.lens] || 70) * Math.PI) / 180;
  const camH = clamp(Number(r.photo?.camera_height) || 1.6, 0.3, 30);
  const camZ = Dp / 2 + 0.3;
  const items = [];
  for (let it of r.items || []) {
    it = { ...it, type: pieceType(it.type, it.label, types) };
    if (!it.type) continue;
    const ix = clamp(num(it.image_x, 0.5), 0, 1), dep = clamp(num(it.depth, 0.5), 0, 1);
    const dz = 0.6 + dep * (Dp - 0.3);
    let x = (ix - 0.5) * 2 * dz * Math.tan(hfov / 2);
    let z = camZ - dz;
    const hd = HALF_DEPTH[it.type] ?? 0.3;
    let rot = { camera: 0, away: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 }[it.facing] ?? 0;
    if (it.wall === 'back') { z = -Dp / 2 + hd; rot = 0; }
    else if (it.wall === 'left') { x = -Wp / 2 + hd; rot = Math.PI / 2; }
    else if (it.wall === 'right') { x = Wp / 2 - hd; rot = -Math.PI / 2; }
    else if (it.wall === 'front') { z = Dp / 2 - hd; rot = Math.PI; }
    x = clamp(x, -Wp / 2 + 0.1, Wp / 2 - 0.1); z = clamp(z, -Dp / 2 + 0.05, Dp / 2 - 0.05);
    items.push({ type: it.type, label: String(it.label || '').slice(0, 40), x, z, rot });
  }
  // rotate the photo's frame into the room's frame (the room's open side, +z, is where the main camera usually sits)
  const a = ROT[view];
  const rotP = (x, z) => [x * Math.cos(a) + z * Math.sin(a), -x * Math.sin(a) + z * Math.cos(a)];
  const side = view === 'left' || view === 'right';
  const W = side ? Dp : Wp, D = side ? Wp : Dp;
  const r2 = (n) => Math.round(n * 100) / 100;
  // terrain (exteriors): same photo-relative reading, same perspective
  let terrain = null;
  if (r.terrain) {
    const toPlan = (ix, dep) => { const dz = 0.6 + clamp(num(dep, 0.5), 0, 1.6) * (Dp - 0.3); const x = (clamp(num(ix, 0.5), -0.5, 1.5) - 0.5) * 2 * dz * Math.tan(hfov / 2); return rotP(x, camZ - dz).map((n) => Math.round(n * 10) / 10); };
    const dirAngle = { camera: 0, away: 180, right: 90, left: -90 };
    const features = [];
    for (const f of r.terrain.features || []) {
      const ty = String(f.type || '').replace('cliff_edge', 'cliff');
      if (ty === 'hill' || ty === 'dip') { const [x, z] = toPlan(f.image_x, f.depth); features.push({ type: ty, x, z, radius: clamp(num(f.size, 16) / 2, 1, 200), height: clamp(Math.abs(num(f.height, 3)), 0.2, 300) }); }
      else if (ty === 'slope') features.push({ type: 'slope', angle: Math.round((dirAngle[f.rises_toward] ?? 180) + (a * 180) / Math.PI), grade: clamp(num(f.grade, 0.08), 0, 1) });
      else if (ty === 'cliff') {
        const [x1, z1] = toPlan(f.image_x, f.depth), [x2, z2] = toPlan(f.image_x2 ?? (num(f.image_x, 0.5) > 0.5 ? 0 : 1), f.depth2 ?? f.depth);
        const dd = { camera: [0, 1], away: [0, -1], right: [1, 0], left: [-1, 0] }[f.drops_toward] || [0, -1];
        const [ddx, ddz] = rotP(dd[0], dd[1]);
        const dx = x2 - x1, dz2 = z2 - z1, L = Math.hypot(dx, dz2) || 1;
        const side = Math.sign((-dz2 / L) * ddx + (dx / L) * ddz) || 1;
        // extend the edge so it doesn't end abruptly inside the frame
        const ex = (dx / L) * 60, ez = (dz2 / L) * 60;
        features.push({ type: 'cliff', x1: Math.round(x1 - ex), z1: Math.round(z1 - ez), x2: Math.round(x2 + ex), z2: Math.round(z2 + ez), drop: clamp(Math.abs(num(f.drop, 8)), 0.5, 500), side });
      } else if (ty === 'water') features.push({ type: 'water', level: -clamp(Math.abs(num(f.level_below, 1)), 0, 500) });
      else if ((ty === 'path' || ty === 'road') && Array.isArray(f.points) && f.points.length > 1) features.push({ type: ty, points: f.points.map((q) => toPlan(q.image_x, q.depth)), width: clamp(num(f.width, ty === 'road' ? 6 : 1.6), 0.5, 40) });
    }
    terrain = { ground: r.terrain.ground in GROUND_IDS ? r.terrain.ground : 'grass', roughness: clamp(num(r.terrain.roughness, 0.3), 0, 1), size: Math.max(120, Math.round(Math.max(Wp, Dp) * 4)), seed: Math.floor(Math.random() * 1000), features };
  }
  const props = items.map((it) => { const [x, z] = rotP(it.x, it.z); return { id: Math.random().toString(36).slice(2, 9), type: it.type, label: it.label, x: r2(x), z: r2(z), rot: +(it.rot + a).toFixed(4), scale: 1 }; });
  const [cx, cz] = rotP(0, camZ); const [tx, tz] = rotP(0, -Dp / 2);
  const lens = Math.round(18 / Math.tan(hfov / 2));
  return { w: r2(W), d: r2(D), h: r2(H), props, terrain, photoCam: { pos: [r2(cx), camH, r2(cz)], target: [r2(tx), r2(camH * 0.85), r2(tz)], lens, roll: 0 }, view };
}
const GROUND_IDS = { grass: 1, dirt: 1, sand: 1, rock: 1, snow: 1, mud: 1, asphalt: 1, moss: 1 };
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
