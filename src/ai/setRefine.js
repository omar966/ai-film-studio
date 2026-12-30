// Look-and-fix rounds for a location's set, the way an artist works in Blender: render the set from the photo's own
// camera, show the AI the photo and the render side by side, and let it correct the set in metres, building
// anything that isn't a standard piece out of simple shapes (a windmill = tower + cone roof + sails).
import { runAI } from './run.js';
import { useStore, update } from '../store.js';
import { requestFrame } from '../three/thumbs.js';
import { cleanParts, customSize, SHAPES } from '../three/shapes.js';
import { GROUNDS } from '../three/terrain.js';
import { PROP_TYPES } from '../film/vocab.js';
import { pieceType } from '../film/photoPlan.js';

const getProject = () => useStore.getState().project;
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r2 = (v) => Math.round(v * 100) / 100;
const deg = (rad) => Math.round(((rad || 0) * 180) / Math.PI);
const xz = (p) => (Array.isArray(p) && p.length >= 2 ? [r2(clamp(num(p[0], 0), -400, 400)), r2(clamp(num(p[1], 0), -400, 400))] : null);

// Plain daylight for the comparison render, so colours and shapes read true (the project's look may be graded)
const NEUTRAL = { id: 'compare-neutral', palette: ['#888888', '#777777', '#999999', '#666666', '#aaaaaa'], sky: ['#7fa8d6', '#dde7f0'], key: '#fff4e2', fill: '#cdd6e4', ambient: 0.55, fog: '#dde7f0', ground: '#6f705f', haze: 0, keyAz: 140, keyElev: 45, env: 'look', grade: 'none' };

export function imageAspect(dataUrl) {
  return new Promise((res) => { const im = new Image(); im.onload = () => res(im.width / im.height || 16 / 9); im.onerror = () => res(16 / 9); im.src = dataUrl; });
}

export async function renderForCompare(loc, aspect) {
  const st = loc.set || {};
  const ext = (loc.intExt || 'INT').startsWith('EXT');
  return requestFrame({
    scene: { intExt: ext ? 'EXT' : 'INT', time: 'DAY', id: `${loc.id}-compare` }, layout: { characters: {}, props: [] }, characters: [], look: NEUTRAL, aspect, key: st.photoCam, width: 960,
    set: { room: st.w ? { w: st.w, d: st.d, h: st.h || 3 } : undefined, props: st.props || [], terrain: st.terrain || null, backdrop: null, fog: 0 },
  });
}

// The set as the AI sees it: metres, degrees, cliffs with a point on their low side
function setToJson(st, ext) {
  const terrain = st.terrain ? {
    ground: st.terrain.ground, roughness: st.terrain.roughness,
    features: (st.terrain.features || []).map((f) => {
      if (f.type !== 'cliff') return f;
      const dx = f.x2 - f.x1, dz = f.z2 - f.z1, L = Math.hypot(dx, dz) || 1, s = f.side || 1;
      return { type: 'cliff', from: [f.x1, f.z1], to: [f.x2, f.z2], drop: f.drop, low_side_point: [r2((f.x1 + f.x2) / 2 + (-dz / L) * s * 10), r2((f.z1 + f.z2) / 2 + (dx / L) * s * 10)] };
    }),
  } : undefined;
  return {
    camera: st.photoCam ? { pos: st.photoCam.pos, target: st.photoCam.target, lens: st.photoCam.lens } : undefined,
    ...(ext ? {} : { room: { w: st.w, d: st.d, h: st.h } }),
    ...(terrain ? { terrain } : {}),
    objects: (st.props || []).map((p) => ({ id: p.id, type: p.type, label: p.label || undefined, x: p.x, z: p.z, facing: deg(p.rot), ...(p.scale && p.scale !== 1 ? { scale: p.scale } : {}), ...(p.type === 'custom' ? { parts: p.parts } : {}) })),
  };
}

export function cleanTerrain(t, prev) {
  if (!t || typeof t !== 'object') return prev;
  const features = [];
  for (const f of Array.isArray(t.features) ? t.features : []) {
    const ty = String(f.type || '').toLowerCase().replace('cliff_edge', 'cliff');
    if (ty === 'hill' || ty === 'dip') features.push({ type: ty, x: r2(num(f.x, 0)), z: r2(num(f.z, 0)), radius: clamp(num(f.radius, 8), 0.5, 300), height: clamp(Math.abs(num(f.height, 3)), 0.1, 400) });
    else if (ty === 'slope') features.push({ type: 'slope', angle: Math.round(num(f.angle, 180)), grade: clamp(num(f.grade, 0.08), 0, 1) });
    else if (ty === 'water') features.push({ type: 'water', level: clamp(num(f.level, -1), -500, 50) });
    else if ((ty === 'path' || ty === 'road') && Array.isArray(f.points)) { const pts = f.points.map(xz).filter(Boolean); if (pts.length > 1) features.push({ type: ty, points: pts, width: clamp(num(f.width, ty === 'road' ? 6 : 1.6), 0.3, 40) }); }
    else if (ty === 'cliff') {
      const a = xz(f.from) || [num(f.x1, -10), num(f.z1, 0)], b = xz(f.to) || [num(f.x2, 10), num(f.z2, 0)];
      const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
      const low = xz(f.low_side_point);
      let side = num(f.side, 1) < 0 ? -1 : 1;
      if (low) side = Math.sign((low[0] - (a[0] + b[0]) / 2) * (-dz / L) + (low[1] - (a[1] + b[1]) / 2) * (dx / L)) || 1;
      features.push({ type: 'cliff', x1: a[0], z1: a[1], x2: b[0], z2: b[1], drop: clamp(Math.abs(num(f.drop, 8)), 0.3, 500), side });
    }
  }
  return { ...(prev || {}), ground: t.ground in GROUNDS ? t.ground : prev?.ground || 'grass', roughness: clamp(num(t.roughness, prev?.roughness ?? 0.3), 0, 1), features };
}

// Turn the AI's corrected set into the app's set (keeping downloaded models it kept by id)
export function applyRefined(st, r, ext) {
  const types = PROP_TYPES.map((x) => x.id);
  const old = new Map((st.props || []).map((p) => [p.id, p]));
  const props = [];
  for (const o of Array.isArray(r.objects) ? r.objects.slice(0, 80) : []) {
    const base = { id: (old.has(o.id) && String(o.id)) || Math.random().toString(36).slice(2, 9), label: String(o.label || '').slice(0, 60), x: r2(clamp(num(o.x, 0), -400, 400)), z: r2(clamp(num(o.z, 0), -400, 400)), rot: +((num(o.facing, 0) * Math.PI) / 180).toFixed(4), scale: clamp(num(o.scale, 1), 0.1, 10) };
    const was = old.get(o.id);
    if (was?.type === 'model' && (o.type === 'model' || !o.type)) { props.push({ ...was, ...base, scale: was.scale }); continue; }
    if (o.type === 'custom' || Array.isArray(o.parts)) {
      const parts = cleanParts(o.parts);
      if (!parts.length) continue;
      const s = customSize(parts);
      props.push({ ...base, type: 'custom', parts, foot: [s.w, s.d, s.h] });
      continue;
    }
    const ty = pieceType(o.type, o.label, types);
    if (ty) props.push({ ...base, type: ty });
  }
  const out = { ...st, props };
  const cam = r.camera;
  if (cam && Array.isArray(cam.pos) && Array.isArray(cam.target) && cam.pos.length === 3 && cam.target.length === 3 && [...cam.pos, ...cam.target].every((v) => Number.isFinite(Number(v)))) {
    out.photoCam = { ...(st.photoCam || {}), pos: cam.pos.map((v) => r2(Number(v))), target: cam.target.map((v) => r2(Number(v))), lens: clamp(num(cam.lens, st.photoCam?.lens || 24), 8, 300), roll: 0 };
  }
  if (!ext && r.room) { out.w = clamp(num(r.room.w, st.w), 2, 80); out.d = clamp(num(r.room.d, st.d), 2, 80); out.h = clamp(num(r.room.h, st.h), 2, 30); }
  if (ext && r.terrain) out.terrain = cleanTerrain(r.terrain, st.terrain);
  return out;
}

// Apply {remove, change, add} to the current objects (a full "objects" list is accepted too)
function mergeChanges(objects, r) {
  if (Array.isArray(r.objects) && !r.change && !r.add && !r.remove) return r.objects;
  const gone = new Set((Array.isArray(r.remove) ? r.remove : []).map(String));
  const byId = new Map((Array.isArray(r.change) ? r.change : []).filter((c) => c && c.id != null).map((c) => [String(c.id), c]));
  const out = objects.filter((o) => !gone.has(String(o.id))).map((o) => {
    const c = byId.get(String(o.id)); if (!c) return o;
    const m = { ...o, ...c };
    if (c.parts && !c.type) m.type = 'custom';
    if (m.type !== 'custom') delete m.parts;
    return m;
  });
  return [...out, ...(Array.isArray(r.add) ? r.add : []).map((a) => ({ ...a, id: undefined }))];
}

function cameraHint(cam) {
  if (!cam) return '';
  const dx = cam.target[0] - cam.pos[0], dz = cam.target[2] - cam.pos[2], L = Math.hypot(dx, dz) || 1;
  const fx = dx / L, fz = dz / L; // forward on the ground; image-right is (-fz, fx)
  const f = (a, b) => `(${a.toFixed(2)}, ${b.toFixed(2)})`;
  return `On the ground, the camera looks along the direction (x, z) = ${f(fx, fz)}; the RIGHT side of the image is the direction ${f(-fz, fx)}. So to move something further away, add to x and z along ${f(fx, fz)}; to move it right in the image, along ${f(-fz, fx)}.`;
}

// One look-and-fix round. Returns the AI's note about what it changed.
export async function aiRefineSet(locationId, opts = {}) {
  const own = !useStore.getState().setBuilds?.[locationId];
  if (own) useStore.setState((s) => ({ setBuilds: { ...(s.setBuilds || {}), [locationId]: 'Matching the set to the photo, 1-3 min...' } }));
  try { return await refine(locationId, opts); } finally { if (own) useStore.setState((s) => { const b = { ...(s.setBuilds || {}) }; delete b[locationId]; return { setBuilds: b }; }); }
}
async function refine(locationId, { round = 1, of = 1 } = {}) {
  const p = getProject();
  const loc = p.bible.locations.find((l) => l.id === locationId);
  const photo = (loc?.refs || []).find((r) => r.id === loc.set?.photoRef) || loc?.refs?.[0];
  if (!loc?.set || !photo) throw new Error('This location needs a photo and a set to compare.');
  const ext = (loc.intExt || 'INT').startsWith('EXT');
  const aspect = await imageAspect(photo.dataUrl);
  if (!loc.set.photoCam) update((d) => { const L = d.bible.locations.find((x) => x.id === locationId); L.set.photoCam = { pos: [0, 1.6, (L.set.d || 10) / 2 + 0.3], target: [0, 1.3, -(L.set.d || 10) / 2], lens: 24, roll: 0 }; });
  const st = getProject().bible.locations.find((l) => l.id === locationId).set;
  const render = await renderForCompare({ ...loc, set: st }, aspect);
  const cur = setToJson(st, ext);
  const prompt = `You are a 3D set builder matching a 3D previs set to a reference photo, like an artist modelling with primitives in Blender.

IMAGE 1 is the REFERENCE PHOTO of "${loc.name}". IMAGE 2 is the CURRENT 3D SET rendered from the same camera (plain daylight, no haze, no people; the sky is just a gradient).
Compare them carefully and work out what to change so that the set, rendered from this camera, looks like the photo: the same things, in the same places in the frame, at the same sizes and with the same colours.

COORDINATES: metres. y is up; the ground at the acting area is y = 0 (the terrain adds hills and drops on top of that, and every object stands on the ground where it is placed). ${cameraHint(st.photoCam)}
${ext ? 'This is an EXTERIOR.' : `This is an INTERIOR room ${st.w} m wide (x from ${-st.w / 2} to ${st.w / 2}) and ${st.d} m deep (back wall at z = ${-st.d / 2}, the open side at z = ${st.d / 2}), ${st.h} m high. You may change room w/d/h.`}

CURRENT SET (JSON):
${JSON.stringify(cur)}

HOW TO FIX IT:
- Move, resize (scale), turn (facing, degrees around the vertical; 0 = the object's front faces +z), delete or add objects (refer to existing ones by their "id").
- Standard pieces have real sizes and are used to stage actors, so keep them for things people use: ${PROP_TYPES.map((x) => x.id).join(', ')}.
- Build EVERYTHING ELSE as {"type": "custom", "label": "...", "x", "z", "facing", "parts": [...]}: houses, cottages, towers, windmills, bridges, wells, stalls, boats, statues, fireplaces, kitchen units, big rocks with a particular shape, distant buildings.
  Each part: {"shape": one of ${SHAPES.join(', ')}, "size": [width x, height y, depth z], "at": [x, y, z] (centre of the part's BOTTOM, relative to the object's origin), "rot": [x, y, z] degrees (optional), "color": "#rrggbb"}.
  "roof" is a gable roof whose ridge runs along its width (x); "wedge" is a ramp, high at the back; "arch" is a block with a round-topped opening through it facing +z (bridges, gateways); "cylinder", "cone" and "sphere" fit inside their size box; "disc" is a flat round slab (a pond, a millstone).
  Example cottage: [{"shape":"box","size":[6,3,5],"at":[0,0,0],"color":"#d9c9a3"},{"shape":"roof","size":[6.6,2.2,5.6],"at":[0,3,0],"color":"#9a3b2c"},{"shape":"box","size":[0.8,1.8,1.2],"at":[2,4,0],"color":"#7a6a5a"},{"shape":"box","size":[1,2,0.1],"at":[0,0,2.55],"color":"#5a3c22"}]
  Use 2 to 15 parts per object: enough to read the silhouette, not more. Copy the real colours from the photo.
- Pay most attention to what is large in the frame and what the action uses. Fix positions first (compare where each thing sits in IMAGE 1 vs IMAGE 2), then sizes, then shapes and colours.${ext ? `
- Terrain: fix hills, dips, slopes, cliffs, water and paths so the ground matches (features in metres: hill/dip {x, z, radius, height}; slope {angle: direction it rises toward in degrees, 0 = +z, 180 = -z, grade}; cliff {from: [x, z], to: [x, z], drop, low_side_point: [x, z]}; water {level: height of the water surface}; path/road {points: [[x, z], ...], width}). Distant mountains are big hills far away.` : ''}
- Adjust the camera (pos, target, lens in mm) ONLY if the horizon height or the perspective of IMAGE 2 is clearly different from IMAGE 1. The camera stays where the photographer stood.
- At most 60 objects and about 400 parts in total. Don't try to fix the lighting or the sky.
${loc.focus ? `\nTHE DIRECTOR SAYS WHAT MATTERS HERE (top priority): ${loc.focus}\n` : ''}
Return ONLY the CHANGES as JSON (keep it short: unchanged objects are kept as they are):
{"remove": ["id", ...], "change": [{"id": "...", only the fields that change, e.g. "x", "z", "facing", "scale", "label", or "type": "custom" with its "parts"}], "add": [{"type": ..., "label": ..., "x": ..., "z": ..., "facing": ..., "parts": [...] if custom}],${ext ? ' "terrain": {the whole terrain, only if it changes},' : ' "room": {only if it changes},'} "camera": {only if it changes}, "notes": "one sentence: what you changed"}`;
  const r = await runAI(prompt, { title: `Match set to photo: ${loc.name} (${round}/${of})`, json: true, images: [{ dataUrl: photo.dataUrl, label: 'IMAGE 1: reference photo' }, { dataUrl: render, label: 'IMAGE 2: current 3D set from the same camera' }] });
  r.objects = mergeChanges(cur.objects, r);
  if (!r.objects.length && !(st.props || []).length && !r.terrain) throw new Error(`The AI's corrected set was empty${r.notes ? ` (it said: "${String(r.notes).slice(0, 200)}")` : ''}. The set is kept as it was.`);
  update((d) => {
    const L = d.bible.locations.find((x) => x.id === locationId);
    L.set = { ...applyRefined(L.set, r, ext), refined: (L.set.refined || 0) + 1, notes: r.notes || L.set.notes || '' };
    delete L.set.starter;
  });
  return r.notes || '';
}
