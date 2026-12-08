// Keyframe animation for shots.
// Camera: shot.camera.start / .end are the first and last keys; shot.camera.mid = [{ t: 0..1, pos, target, lens, roll }].
// Characters: shot.anim[charId] = [{ t: 0..1, x, z, rot, pose }]. Without keys a character holds its scene blocking.
import { gaitDirs, blendDirs, dirsOf, poseById, poseLabel, twistOf, blendTwist } from '../three/rig.js';

const lerp = (a, b, f) => a + (b - a) * f;
const lerp3 = (a, b, f) => [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)];
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const angLerp = (a, b, f) => { let d = ((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; return a + d * f; };

export function cameraKeys(cam) {
  return [{ t: 0, ...cam.start }, ...(cam.mid || []).slice().sort((a, b) => a.t - b.t), { t: 1, ...cam.end }];
}

// Camera at normalised time t, through all keys
export function sampleCameraKeys(cam, t) {
  const keys = cameraKeys(cam);
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1].t) i++;
  const a = keys[i], b = keys[i + 1];
  const span = Math.max(1e-6, b.t - a.t);
  const raw = Math.min(1, Math.max(0, (t - a.t) / span));
  const e = cam.easing === 'linear' ? raw : cam.easing === 'snap' ? (raw < 0.35 ? 0 : raw > 0.6 ? 1 : ease((raw - 0.35) / 0.25)) : keys.length > 2 ? smoothThrough(raw) : ease(raw);
  return { pos: lerp3(a.pos, b.pos, e), target: lerp3(a.target, b.target, e), lens: lerp(a.lens, b.lens, e), roll: lerp(a.roll || 0, b.roll || 0, e) };
}
// gentler ease for multi-key moves so the camera doesn't stop at every key
const smoothThrough = (t) => 0.5 * t + 0.5 * ease(t);

export const hasAnim = (shot) => Object.values(shot?.anim || {}).some((k) => k && k.length) || Object.values(shot?.xkeys || {}).some((k) => k && k.length);

// Size and height keys of a character in a shot: shot.xkeys[charId] = [{ t, scale?, y? }] (y = height in metres
// for someone not held to the ground). Each value eases from key to key and holds before the first and after the last.
export function sampleChannel(keys, t, field, base) {
  const ks = (keys || []).filter((k) => k[field] != null).sort((a, b) => a.t - b.t);
  if (!ks.length) return base;
  if (t <= ks[0].t) return ks[0].t <= 0.02 || base == null ? ks[0][field] : lerp(base, ks[0][field], ease(t / ks[0].t));
  if (t >= ks[ks.length - 1].t) return ks[ks.length - 1][field];
  let i = 0; while (i < ks.length - 2 && t > ks[i + 1].t) i++;
  const a = ks[i], b = ks[i + 1];
  return lerp(a[field], b[field], ease((t - a.t) / Math.max(1e-6, b.t - a.t)));
}
const withChannels = (st, keys, t, base) => {
  if (!keys?.length) return st;
  const out = { ...st };
  const sc = sampleChannel(keys, t, 'scale', base.scale ?? 1); if (sc != null) out.scale = sc;
  if (base.free) { const y = sampleChannel(keys, t, 'y', base.y); if (y != null) out.y = y; }
  return out;
};

// Character state at time t (normalised). Returns { x, z, rot, pose } where pose may be a blended { dirs }.
export function sampleCharacter(base, keys, t, duration = 5) {
  if (!keys || !keys.length) return base;
  const ks = keys.slice().sort((a, b) => a.t - b.t);
  const tSec = t * duration;
  if (t <= ks[0].t || ks.length === 1) return withPose({ ...base, ...ks[0] }, ks[0], ks[0], 0, 0, duration, false, tSec);
  if (t >= ks[ks.length - 1].t) return withPose({ ...base, ...ks[ks.length - 1] }, ks[ks.length - 1], ks[ks.length - 1], 0, distanceTo(ks, ks.length - 1), duration, false, tSec);
  let i = 0;
  while (i < ks.length - 2 && t > ks[i + 1].t) i++;
  const a = ks[i], b = ks[i + 1];
  const f = (t - a.t) / Math.max(1e-6, b.t - a.t);
  const moving = Math.hypot(b.x - a.x, b.z - a.z) > 0.15;
  const fm = moving ? f : ease(f); // walking covers ground at a steady pace
  const x = lerp(a.x, b.x, fm), z = lerp(a.z, b.z, fm);
  // face the direction of travel while walking, unless told otherwise
  let rot;
  if (moving && (a.pose === 'walk' || a.pose === 'run') && !a.keepFacing) {
    const travel = Math.atan2(b.x - a.x, b.z - a.z);
    rot = f < 0.85 ? travel : angLerp(travel, b.rot ?? travel, ease((f - 0.85) / 0.15));
  } else rot = angLerp(a.rot ?? 0, b.rot ?? 0, ease(f));
  const dist = distanceTo(ks, i) + Math.hypot(x - a.x, z - a.z);
  return withPose({ ...base, x, z, rot }, a, b, f, dist, duration, moving, tSec);
}

function distanceTo(ks, i) {
  let d = 0;
  for (let k = 1; k <= i; k++) d += Math.hypot(ks[k].x - ks[k - 1].x, ks[k].z - ks[k - 1].z);
  return d;
}

function withPose(state, a, b, f, dist, duration, moving, tSec = 0) {
  const pa = a.pose || 'stand', pb = b.pose || pa;
  if (String(pa).startsWith('clip:')) return { ...state, pose: `clip:${pa.split(':')[1]}:${tSec.toFixed(3)}` };
  const gait = (p) => (p === 'walk' || p === 'run') && moving;
  if (pa && typeof pa === 'object' && pa.custom && pa === pb) return { ...state, pose: pa };
  const stride = (p) => (p === 'run' ? 1.6 : 0.75);
  let dirsA = gait(pa) ? gaitDirs(pa, (dist / stride(pa)) * Math.PI) : dirsOf(pa);
  if (pa === pb) return { ...state, pose: gait(pa) ? { dirs: dirsA, ground: pa } : pa };
  // hold the first pose, then blend into the next during the last 35% of the segment
  const bf = b.smooth === 'linear' ? f : b.smooth ? ease(f) : f < 0.65 ? 0 : ease((f - 0.65) / 0.35); // keyed poses ease all the way; planned ones hold, then change
  if (bf <= 0) return { ...state, pose: gait(pa) ? { dirs: dirsA, ground: pa } : pa };
  if (bf >= 1) return { ...state, pose: pb };
  return { ...state, pose: { dirs: blendDirs(dirsA, dirsOf(pb), bf), ground: bf > 0.5 ? (pb?.ground || pb) : (pa?.ground || pa), twist: blendTwist(twistOf(pa), twistOf(pb), bf) } };
}

// Layout (scene blocking) as it is at time t of a shot
export function layoutAt(layout, shot, t = 0) {
  if (!layout) return layout;
  if (!hasAnim(shot)) return layout;
  const chars = {};
  for (const [id, base] of Object.entries(layout.characters || {})) chars[id] = withChannels(sampleCharacter(base, shot.anim?.[id], t, shot.duration), shot.xkeys?.[id], t, base);
  return { ...layout, characters: chars };
}

// Words for the prompt: "Noor walks toward the camera, then sits"
export function motionPhrases(project, shot, analyzeAt) {
  const out = [];
  for (const [id, keys] of Object.entries(shot.anim || {})) {
    if (!keys?.length) continue;
    const ch = project.bible.characters.find((c) => c.id === id);
    if (!ch) continue;
    const ks = keys.slice().sort((a, b) => a.t - b.t);
    const poses = [];
    for (const k of ks) { const p = k.pose && typeof k.pose === 'object' ? poseLabel(k.pose) : poseById(k.pose || 'stand').phrase; if (poses[poses.length - 1] !== p) poses.push(p); }
    const a = ks[0], b = ks[ks.length - 1];
    let move = '';
    if (Math.hypot(b.x - a.x, b.z - a.z) > 0.5 && analyzeAt) {
      const s0 = analyzeAt(0).find((x) => x.id === id), s1 = analyzeAt(1).find((x) => x.id === id);
      if (s0 && s1) {
        const dx = s1.x - s0.x, dd = s1.dist - s0.dist;
        move = Math.abs(dd) > 0.8 ? (dd < 0 ? 'moves toward the camera' : 'moves away from the camera') : Math.abs(dx) > 0.25 ? (dx > 0 ? 'crosses to frame right' : 'crosses to frame left') : 'moves';
      }
    }
    const name = ch.name.charAt(0) + ch.name.slice(1).toLowerCase();
    const seq = poses.length > 1 ? poses.join(', then ') : poses[0];
    if (move || poses.length > 1) out.push(`${name} ${move ? move + ' ' : ''}${move ? '(' + seq + ')' : seq}`);
  }
  return out.join('; ');
}

// Blocking used to frame a shot: a character who moves is framed where it ends up (where the action lands).
export function framingLayout(layout, shot) {
  if (!layout || !hasAnim(shot)) return { layout, shot };
  const a = layoutAt(layout, shot, 0), b = layoutAt(layout, shot, 1);
  const chars = { ...a.characters };
  const subjects = [];
  let follow = null; // the first subject who travels: tracking, trucking and panning cameras go with them
  const subs = shot.subjects?.length ? shot.subjects : Object.keys(a.characters || {});
  for (const id of subs) {
    const p0 = a.characters[id], p1 = b.characters[id];
    if (!p0) continue;
    if (p1 && Math.hypot(p1.x - p0.x, p1.z - p0.z) > 0.5) {
      chars[id] = { ...p1 }; // frame where the action lands
      if (!follow) follow = { id, x0: p0.x, z0: p0.z, x1: p1.x, z1: p1.z };
    }
    subjects.push(id);
  }
  return { layout: { ...a, characters: chars, follow }, shot: { ...shot, subjects } };
}
