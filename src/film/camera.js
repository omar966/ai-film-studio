// Camera math: turns film language (size, angle, lens, move) into 3D camera keyframes, and back.
import { SHOT_SIZES } from './vocab.js';
import { sampleCameraKeys } from './anim.js';

const DEG = Math.PI / 180;
export const vfov = (mm) => 2 * Math.atan(12 / mm); // full-frame 36x24 sensor
export const vfovDeg = (mm) => vfov(mm) / DEG;

const v = (x = 0, y = 0, z = 0) => [x, y, z];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return mul(a, 1 / l); };
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rotY = (a, ang) => { const c = Math.cos(ang), s = Math.sin(ang); return [a[0] * c + a[2] * s, a[1], -a[0] * s + a[2] * c]; };
const flat = (a) => [a[0], 0, a[2]];
export const round3 = (a) => a.map((n) => Math.round(n * 1000) / 1000);

export const front = (rot) => [Math.sin(rot), 0, Math.cos(rot)];

// Default blocking for a scene: characters placed so they relate to each other.
export function autoBlocking(ids) {
  const out = {};
  const n = ids.length;
  if (n === 1) out[ids[0]] = { x: 0, z: 0, rot: 0 };
  else if (n === 2) {
    out[ids[0]] = { x: -0.75, z: 0, rot: 90 * DEG };
    out[ids[1]] = { x: 0.75, z: 0, rot: -90 * DEG };
  } else if (n > 2) {
    const r = 0.55 + 0.28 * n;
    ids.forEach((id, i) => {
      const a = -Math.PI / 2 + (i / (n - 1)) * Math.PI * 1.1 - 0.05; // fan open toward +z
      const x = Math.sin(a) * r, z = -Math.cos(a) * r * 0.6;
      out[id] = { x, z, rot: Math.atan2(-x, 1.2 - z) };
    });
  }
  return out;
}

function subjectsOf(shot, layout) {
  const chars = layout.characters || {};
  let ids = (shot.subjects || []).filter((id) => chars[id]);
  if (!ids.length) ids = Object.keys(chars);
  return ids.map((id) => ({ id, ...chars[id] }));
}

// Compute camera start/end from the shot's film language.
export function computeCamera(shot, layout, aspect = 16 / 9, heights = {}) {
  const size = SHOT_SIZES.find((s) => s.id === shot.size) || SHOT_SIZES[4];
  const lens = shot.lens || 35;
  const subs = subjectsOf(shot, layout);
  const allChars = Object.entries(layout.characters || {}).map(([id, c]) => ({ id, ...c }));
  let center = v(0, 0, 0), facing = v(0, 0, 1);
  let frameH = size.frameH, targetY = size.y;

  if (subs.length) {
    center = mul(subs.reduce((acc, s) => add(acc, v(s.x, 0, s.z)), v()), 1 / subs.length);
    const sum = subs.reduce((acc, s) => add(acc, front(s.rot || 0)), v());
    if (len(sum) > 0.4) facing = norm(sum);
    else if (subs.length >= 2) {
      const d = sub(v(subs[1].x, 0, subs[1].z), v(subs[0].x, 0, subs[0].z));
      facing = norm([d[2], 0, -d[0]]);
      if (facing[2] < 0) facing = mul(facing, -1);
    }
    if (subs.length > 1) {
      let spread = 0;
      for (const a of subs) for (const b of subs) spread = Math.max(spread, Math.hypot(a.x - b.x, a.z - b.z));
      frameH = Math.max(frameH, (spread + 0.9) / aspect);
      targetY = Math.min(Math.max(targetY, 1.0), 1.35);
    }
  }
  if (subs.length && size.id !== 'INS') {
    // scale eye-line framing to the characters' real heights (a child's close-up sits lower)
    const k = subs.reduce((n, s) => n + (heights[String(s.id).split('@')[0]] || 1.75), 0) / subs.length / 1.75;
    targetY *= k; frameH *= Math.max(0.6, Math.min(1.25, k)) ** (['CU', 'ECU', 'MCU', 'MS'].includes(size.id) ? 1 : 0.5);
    const pose = subs[0].pose && typeof subs[0].pose === 'object' ? subs[0].pose.ground : subs[0].pose;
    if (['sit', 'kneel', 'crouch'].includes(pose)) targetY *= 0.7;
    else if (pose === 'sit-floor') targetY *= 0.5;
    else if (pose === 'lie') targetY = 0.35;
  }
  if (size.id === 'INS') { targetY = 0.8; }

  const target = v(center[0], targetY, center[2]);
  const dist = (frameH / 2) / Math.tan(vfov(lens) / 2);
  const yawOffset = subs.length === 1 && allChars.length > 1 ? 20 * DEG : subs.length === 1 ? 12 * DEG : 0;
  let dir = rotY(facing, yawOffset);
  let pos, roll = 0, tgt = target;
  const camEye = ['MCU', 'CU', 'ECU', 'INS'].includes(size.id) ? targetY : Math.max(targetY, 1.55 * Math.min(1, targetY / 1.0));

  switch (shot.angle) {
    case 'low': pos = add(target, add(mul(dir, dist * 0.94), v(0, 0.35 - targetY, 0))); break;
    case 'high': { const e = 35 * DEG; pos = add(target, add(mul(dir, dist * Math.cos(e)), v(0, dist * Math.sin(e), 0))); break; }
    case 'overhead': pos = add(target, add(mul(dir, 0.02), v(0, dist, 0))); break;
    case 'aerial': { const d2 = Math.max(dist * 1.4, 14); const e = 48 * DEG; pos = add(target, add(mul(dir, d2 * Math.cos(e)), v(0, d2 * Math.sin(e), 0))); break; }
    case 'dutch': pos = add(target, mul(dir, dist)); pos[1] = camEye; roll = 14; break;
    case 'ots':
    case 'pov': {
      const A = subs[0];
      const B = subs[1] || allChars.filter((c) => !A || c.id !== A.id).sort((p, q) => Math.hypot(p.x - (A?.x || 0), p.z - (A?.z || 0)) - Math.hypot(q.x - (A?.x || 0), q.z - (A?.z || 0)))[0];
      if (A && B) {
        const a = v(A.x, 0, A.z), b = v(B.x, 0, B.z);
        const ab = norm(sub(b, a));
        const side = [ab[2], 0, -ab[0]];
        tgt = v(A.x, 1.52, A.z);
        pos = shot.angle === 'pov' ? add(add(b, mul(ab, -0.22)), v(0, 1.62, 0)) : add(add(b, mul(ab, 0.95)), add(mul(side, 0.55), v(0, 1.7, 0)));
        break;
      }
      pos = add(target, mul(dir, dist)); pos[1] = camEye; break;
    }
    default: pos = add(target, mul(dir, dist)); pos[1] = camEye;
  }

  let start = { pos, target: tgt, lens, roll };
  let end = { ...start };
  const d = norm(flat(sub(start.target, start.pos)));
  const left = [d[2], 0, -d[0]];
  const toCam = sub(start.pos, start.target);
  switch (shot.movement) {
    case 'push-in': end = { ...start, pos: lerp(start.pos, start.target, 0.35) }; break;
    case 'pull-out': end = { ...start, pos: add(start.target, mul(toCam, 1.6)) }; break;
    case 'pan-left': case 'pan-right': case 'whip-pan': {
      const ang = (shot.movement === 'whip-pan' ? 80 : 35) * DEG * (shot.movement === 'pan-right' || shot.movement === 'whip-pan' ? -1 : 1);
      end = { ...start, target: add(start.pos, rotY(sub(start.target, start.pos), ang)) }; break;
    }
    case 'tilt-up': end = { ...start, target: add(start.target, v(0, Math.max(1.2, len(toCam) * 0.5), 0)) }; break;
    case 'tilt-down': end = { ...start, target: add(start.target, v(0, -Math.max(0.8, len(toCam) * 0.4), 0)) }; break;
    case 'truck-left': end = { ...start, pos: add(start.pos, mul(left, 1.8)), target: add(start.target, mul(left, 1.8)) }; break;
    case 'truck-right': end = { ...start, pos: add(start.pos, mul(left, -1.8)), target: add(start.target, mul(left, -1.8)) }; break;
    case 'tracking-forward': end = { ...start, pos: add(start.pos, mul(d, 2)), target: add(start.target, mul(d, 2)) }; break;
    case 'tracking-back': end = { ...start, pos: add(start.pos, mul(d, -2)), target: add(start.target, mul(d, -2)) }; break;
    case 'orbit-left': case 'orbit-right':
      end = { ...start, pos: add(start.target, rotY(toCam, (shot.movement === 'orbit-left' ? -50 : 50) * DEG)) }; break;
    case 'crane-up': end = { ...start, pos: add(start.pos, v(0, 2.5, 0)), target: add(start.target, v(0, 0.5, 0)) }; break;
    case 'crane-down': start = { ...start, pos: add(start.pos, v(0, 2.5, 0)), target: add(start.target, v(0, 0.5, 0)) }; end = { ...end }; break;
    case 'zoom-in': end = { ...start, lens: Math.min(300, Math.round(lens * 1.8)) }; break;
    case 'zoom-out': end = { ...start, lens: Math.max(12, Math.round(lens / 1.8)) }; break;
    case 'dolly-zoom': end = { ...start, pos: add(start.target, mul(toCam, 0.55)), lens: Math.max(12, Math.round(lens * 0.55)) }; break;
    case 'drone-flyover': {
      const base = { ...start };
      start = { ...base, pos: add(add(base.pos, mul(d, -8)), v(0, 7, 0)) };
      end = { ...base, pos: add(base.pos, v(0, 2, 0)) }; break;
    }
    default: break;
  }
  const fix = (k) => ({ pos: round3(k.pos), target: round3(k.target), lens: k.lens, roll: k.roll || 0 });
  return { start: fix(start), end: fix(end), handheld: shot.movement === 'handheld' ? 1 : 0, easing: shot.movement === 'whip-pan' ? 'snap' : 'smooth' };
}


// Camera state at normalised time t (0..1), through all keys, plus handheld shake
export function sampleCamera(cam, t) {
  const k = sampleCameraKeys(cam, t);
  if (cam.handheld) {
    const h = cam.handheld, s = t * 40;
    k.pos = add(k.pos, mul([Math.sin(s * 1.3) + Math.sin(s * 2.7) * 0.5, Math.sin(s * 1.9) * 0.7, Math.cos(s * 1.1) * 0.5], 0.012 * h));
    k.target = add(k.target, mul([Math.sin(s * 0.9 + 1), Math.cos(s * 1.4) * 0.6, 0], 0.02 * h));
    k.roll += Math.sin(s * 0.8) * 0.8 * h;
  }
  return k;
}

// Translate a camera keyframe pair back into words (used when the user drags the camera freely).
export function describeMove(cam) {
  const { start: a, end: b } = cam;
  const dp = sub(b.pos, a.pos), moved = len(dp);
  const da = norm(sub(a.target, a.pos)), db = norm(sub(b.target, b.pos));
  const turn = Math.acos(Math.max(-1, Math.min(1, da[0] * db[0] + da[1] * db[1] + da[2] * db[2]))) / DEG;
  const zoom = b.lens / a.lens;
  if (cam.handheld && moved < 0.2 && turn < 5) return 'handheld';
  if (moved < 0.1 && turn < 3 && Math.abs(zoom - 1) < 0.05) return 'static';
  if (moved < 0.1 && zoom > 1.1) return 'zoom-in';
  if (moved < 0.1 && zoom < 0.9) return 'zoom-out';
  if (moved < 0.15) {
    const cross = da[2] * db[0] - da[0] * db[2];
    if (Math.abs(db[1] - da[1]) > 0.15 && turn < 40 && Math.abs(cross) < 0.2) return db[1] > da[1] ? 'tilt-up' : 'tilt-down';
    return turn > 60 ? 'whip-pan' : cross > 0 ? 'pan-right' : 'pan-left';
  }
  const fwd = dp[0] * da[0] + dp[2] * da[2];
  if (Math.abs(dp[1]) > moved * 0.7) return dp[1] > 0 ? 'crane-up' : 'crane-down';
  const distA = len(sub(a.target, a.pos)), distB = len(sub(b.target, b.pos));
  if (Math.abs(distA - distB) < 0.25 && turn > 15) {
    const c = (a.pos[0] - a.target[0]) * (b.pos[2] - b.target[2]) - (a.pos[2] - a.target[2]) * (b.pos[0] - b.target[0]);
    return c > 0 ? 'orbit-right' : 'orbit-left';
  }
  if (zoom < 0.8 && fwd > 0) return 'dolly-zoom';
  if (Math.abs(fwd) > moved * 0.6) return fwd > 0 ? 'push-in' : 'pull-out';
  const leftV = [da[2], 0, -da[0]];
  return dp[0] * leftV[0] + dp[2] * leftV[2] > 0 ? 'truck-left' : 'truck-right';
}
