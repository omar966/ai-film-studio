// Camera math: turns film language (size, angle, lens, move) into 3D camera keyframes, and back.
import { SHOT_SIZES, LENSES } from './vocab.js';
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
// Which side of a line (given by its normal n) a direction points to: 1, -1, or 0 when it is on the line
const sideOf = (n, d) => { const k = n[0] * d[0] + n[2] * d[2]; return Math.abs(k) < 1e-3 * Math.hypot(n[0], n[2]) ? 0 : Math.sign(k); };
// The 180-degree rule: the side of the action we film from is where the previous shot's camera was (layout.lineRef),
// or the audience (+z) for the first shot
const lineRefFrom = (layout, at) => (layout.lineRef ? [layout.lineRef[0] - at.x, 0, layout.lineRef[2] - at.z] : [0, 0, 1]);
const FOLLOW = ['tracking-forward', 'tracking-back', 'truck-left', 'truck-right', 'pan-left', 'pan-right'];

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
  let lens = shot.lens || 35;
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
    const k = subs.reduce((n, s) => n + (heights[String(s.id).split('@')[0]] || 1.75) * (s.scale || 1), 0) / subs.length / 1.75; // a character can be scaled in a shot
    targetY *= k; frameH *= Math.max(0.1, k) ** (['CU', 'ECU', 'MCU', 'MS', 'MWS', 'FS'].includes(size.id) ? 1 : 0.5);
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
  if (subs.length === 1 && allChars.length > 1) {
    // a single on someone in a scene with others: stay on the same side of the line between them as the shot before
    const S = subs[0];
    const o = allChars.filter((c) => c.id !== S.id).sort((p, q) => Math.hypot(p.x - S.x, p.z - S.z) - Math.hypot(q.x - S.x, q.z - S.z))[0];
    const n = [o.z - S.z, 0, -(o.x - S.x)];
    const want = sideOf(n, lineRefFrom(layout, S));
    const alt = rotY(facing, -yawOffset);
    if (want && sideOf(n, dir) !== want && sideOf(n, alt) === want) dir = alt;
  }
  let pos, roll = 0, tgt = target;
  const camEye = ['MCU', 'CU', 'ECU', 'INS'].includes(size.id) ? targetY : Math.max(targetY, Math.min(1.55, targetY * 1.4));

  switch (shot.angle) {
    case 'low': pos = add(target, add(mul(dir, dist * 0.94), v(0, Math.max(0.35, targetY - dist * 0.94 * Math.tan(28 * DEG)) - targetY, 0))); break; // near the ground, but never looking up more than ~28° (close shots)
    case 'high': { const e = 35 * DEG; pos = add(target, add(mul(dir, dist * Math.cos(e)), v(0, dist * Math.sin(e), 0))); break; }
    case 'overhead': pos = add(target, add(mul(dir, 0.02), v(0, dist, 0))); break;
    case 'aerial': { const d2 = Math.max(dist * 1.4, 14); const e = 48 * DEG; pos = add(target, add(mul(dir, d2 * Math.cos(e)), v(0, d2 * Math.sin(e), 0))); break; }
    case 'dutch': pos = add(target, mul(dir, dist)); pos[1] = camEye; roll = 14; break;
    case 'ots':
    case 'pov': {
      const A = subs[0];
      const B = subs[1] || allChars.filter((c) => !A || c.id !== A.id).sort((p, q) => Math.hypot(p.x - (A?.x || 0), p.z - (A?.z || 0)) - Math.hypot(q.x - (A?.x || 0), q.z - (A?.z || 0)))[0];
      if (A && B && size.id !== 'INS') {
        const a = v(A.x, 0, A.z), b = v(B.x, 0, B.z);
        const ab = norm(sub(b, a));
        // eye lines follow each one's height and pose (a child, someone seated)
        const lower = (c) => { const p = c.pose && typeof c.pose === 'object' ? c.pose.ground : c.pose; return ['sit', 'kneel', 'crouch'].includes(p) ? 0.7 : p === 'sit-floor' ? 0.5 : p === 'lie' ? 0.25 : 1; };
        const hA = (heights[String(A.id).split('@')[0]] || 1.75) / 1.75, hB = (heights[String(B.id).split('@')[0]] || 1.75) / 1.75;
        const kA = hA * lower(A), kB = hB * lower(B);
        if (shot.angle === 'pov') { tgt = v(A.x, 1.52 * kA, A.z); pos = add(add(b, mul(ab, -0.22)), v(0, 1.62 * kB, 0)); break; }
        // Over the shoulder: the camera stays behind B, on the same side of the line between them as the shot before
        // (or the audience's side), so cutting between the two reverse angles keeps everyone on their side of the screen.
        let side = [ab[2], 0, -ab[0]];
        const want = sideOf(side, lineRefFrom(layout, { x: (A.x + B.x) / 2, z: (A.z + B.z) / 2 }));
        if (want) side = mul(side, want);
        const fH = size.frameH * Math.max(0.3, hA) ** (['CU', 'ECU', 'MCU', 'MS', 'MWS', 'FS'].includes(size.id) ? 1 : 0.5);
        const dAB = Math.max(0.3, Math.hypot(b[0] - a[0], b[2] - a[2]));
        const behind = 0.42 * Math.max(0.6, hB);
        const distFor = (mm) => ((fH / 2) * mm) / 12; // distance at which this lens gives the size
        let D = distFor(lens);
        if (D < dAB + behind) {
          // from behind B, this size needs a longer lens (a long-lens over-the-shoulder)
          const need = (lens * (dAB + behind)) / D;
          lens = Math.max(lens, LENSES.find((l) => l >= need * 0.97) || LENSES[LENSES.length - 1]);
          D = Math.max(dAB + behind, distFor(lens));
        }
        const e = D - dAB; // how far behind B
        const camY = 1.62 * kB + 0.06; // just above B's eyes
        const yA = size.y * kA;
        // which part of B can be in frame: shoulders on looser sizes, only the back of the head on tight ones
        const bandLow = camY + e * Math.tan(Math.atan2(yA - camY, D) - vfov(lens) / 2);
        const fB = front(B.rot || 0), across = Math.abs(fB[0] * ab[0] + fB[2] * ab[2]);
        const w = (bandLow < 1.45 * kB ? 0.12 + 0.09 * across : 0.085) * hB;
        // composition: A a little off centre, B's near edge about a third in from the other side
        const H = Math.min(3, (aspect * 12) / lens); // tan of half the horizontal field
        const dA = Math.atan(0.24 * H), dB = Math.atan(0.34 * H);
        const gap = (s) => Math.atan((s - w) / e) - Math.atan(s / D); // angle between A and B's near edge
        let s = 0, best = -Infinity;
        for (let t = 0, max = Math.max(1.2, 0.6 * e); t <= max + 1e-9; t += 0.01) {
          const g = gap(t);
          if (g >= dA + dB) { s = t; best = g; break; }
          if (g > best) { best = g; s = t; }
        }
        pos = add(add(a, mul(ab, D)), add(mul(side, s), v(0, camY, 0)));
        const toA = sub(a, flat(pos));
        const off = Math.max(0, Math.min(dA, (best * dA) / (dA + dB)));
        const r1 = rotY(toA, off), r2 = rotY(toA, -off);
        const aim = r1[0] * side[0] + r1[2] * side[2] < r2[0] * side[0] + r2[2] * side[2] ? r1 : r2; // turn away from B
        tgt = [pos[0] + aim[0], yA, pos[2] + aim[2]];
        break;
      }
      pos = add(target, mul(dir, dist)); pos[1] = camEye; break;
    }
    default: pos = add(target, mul(dir, dist)); pos[1] = camEye;
  }

  let start = { pos, target: tgt, lens, roll };
  let end;
  const d = norm(flat(sub(start.target, start.pos)));
  const left = [d[2], 0, -d[0]];
  const toCam = sub(start.pos, start.target);
  ({ start, end } = cameraMoveFrom(start, shot.movement));
  // someone the shot is about walks or runs somewhere: moving cameras go with them
  const fol = layout.follow;
  if (fol && FOLLOW.includes(shot.movement) && Math.hypot(fol.x1 - fol.x0, fol.z1 - fol.z0) > 0.5) {
    const u = norm([fol.x1 - fol.x0, 0, fol.z1 - fol.z0]);
    const dH = Math.max(0.9, len(flat(toCam)));
    const yC = start.pos[1], yT = start.target[1];
    // view direction: behind them (tracking forward), in front leading them (tracking back), or beside them (truck / pan)
    const f = shot.movement === 'tracking-forward' ? u : shot.movement === 'tracking-back' ? mul(u, -1)
      : /left$/.test(shot.movement) ? [-u[2], 0, u[0]] : [u[2], 0, -u[0]];
    const at = (x, z) => ({ ...start, pos: [x - f[0] * dH, yC, z - f[2] * dH], target: [x, yT, z] });
    if (/^pan/.test(shot.movement)) {
      // the camera stays beside the middle of the path and turns with them
      const mid = at((fol.x0 + fol.x1) / 2, (fol.z0 + fol.z1) / 2);
      start = { ...mid, target: [fol.x0, yT, fol.z0] };
      end = { ...mid, target: [fol.x1, yT, fol.z1] };
    } else { start = at(fol.x0, fol.z0); end = at(fol.x1, fol.z1); }
  }
  // terrain: lift everything to the subjects' ground height, keep the camera above the ground
  const ga = layout.groundAt;
  if (ga || subs.some((s) => s.free && s.y != null)) {
    const pts = subs.length ? subs : [{ x: center[0], z: center[2] }];
    const g0 = (x, z) => (ga ? ga(x, z) : 0);
    const gy = pts.reduce((n, s) => n + (s.free && s.y != null ? s.y : g0(s.x, s.z)), 0) / pts.length; // someone floating is framed where they are
    const lift = (k) => { k.pos = [k.pos[0], k.pos[1] + gy, k.pos[2]]; k.target = [k.target[0], k.target[1] + gy, k.target[2]]; const floor = g0(k.pos[0], k.pos[2]) + 0.35; if (k.pos[1] < floor) k.pos[1] = floor; return k; };
    start = lift({ ...start }); end = lift({ ...end });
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

// A camera move from a start key: { start, end } (crane-down and drone-flyover begin higher than the given key)
export function cameraMoveFrom(start, movement) {
  let end = { ...start };
  const d = norm(flat(sub(start.target, start.pos)));
  const left = [d[2], 0, -d[0]];
  const toCam = sub(start.pos, start.target);
  const lens = start.lens;
  switch (movement) {
    case 'push-in': end = { ...start, pos: lerp(start.pos, start.target, 0.35) }; break;
    case 'pull-out': end = { ...start, pos: add(start.target, mul(toCam, 1.6)) }; break;
    case 'pan-left': case 'pan-right': case 'whip-pan': {
      const ang = (movement === 'whip-pan' ? 80 : 35) * DEG * (movement === 'pan-right' || movement === 'whip-pan' ? -1 : 1);
      end = { ...start, target: add(start.pos, rotY(sub(start.target, start.pos), ang)) }; break;
    }
    case 'tilt-up': end = { ...start, target: add(start.target, v(0, Math.max(1.2, len(toCam) * 0.5), 0)) }; break;
    case 'tilt-down': end = { ...start, target: add(start.target, v(0, -Math.max(0.8, len(toCam) * 0.4), 0)) }; break;
    case 'truck-left': end = { ...start, pos: add(start.pos, mul(left, 1.8)), target: add(start.target, mul(left, 1.8)) }; break;
    case 'truck-right': end = { ...start, pos: add(start.pos, mul(left, -1.8)), target: add(start.target, mul(left, -1.8)) }; break;
    case 'tracking-forward': {
      // never drive through the people we are looking at
      const step = Math.max(0, Math.min(2, len(flat(toCam)) - 0.9));
      end = { ...start, pos: add(start.pos, mul(d, step)), target: add(start.target, mul(d, step)) }; break;
    }
    case 'tracking-back': end = { ...start, pos: add(start.pos, mul(d, -2)), target: add(start.target, mul(d, -2)) }; break;
    case 'orbit-left': case 'orbit-right':
      end = { ...start, pos: add(start.target, rotY(toCam, (movement === 'orbit-left' ? -50 : 50) * DEG)) }; break;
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
  return { start, end };
}
