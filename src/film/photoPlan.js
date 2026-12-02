// Turn a photo-relative description of a place ("the counter is on the left wall, the table is in the middle,
// halfway back") into a floor plan, using the photo's own perspective. The AI only says what it SEES;
// this code does the geometry, so things on the left of the photo end up on the left of the set.
const HFOV = { wide: 84, normal: 62, tele: 36 };
const HALF_DEPTH = { counter: 0.33, shelf: 0.18, sofa: 0.45, bed: 1.05, desk: 0.35, tv: 0.05, door: 0.06, window: 0.05, wall: 0.08, table: 0.45, bench: 0.2, fence: 0.05, railing: 0.04, stairs: 1.1, car: 0.9, box: 0.4, pillar: 0.3, lamp: 0.2, chair: 0.25, tree: 0.8, rock: 0.6 };
const ROT = { front: 0, back: Math.PI, left: -Math.PI / 2, right: Math.PI / 2 };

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
  for (const it of r.items || []) {
    if (!types.includes(it.type)) continue;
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
  const props = items.map((it) => { const [x, z] = rotP(it.x, it.z); return { id: Math.random().toString(36).slice(2, 9), type: it.type, label: it.label, x: r2(x), z: r2(z), rot: +(it.rot + a).toFixed(4), scale: 1 }; });
  const [cx, cz] = rotP(0, camZ); const [tx, tz] = rotP(0, -Dp / 2);
  const lens = Math.round(18 / Math.tan(hfov / 2));
  return { w: r2(W), d: r2(D), h: r2(H), props, photoCam: { pos: [r2(cx), camH, r2(cz)], target: [r2(tx), r2(camH * 0.85), r2(tz)], lens, roll: 0 }, view };
}
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
