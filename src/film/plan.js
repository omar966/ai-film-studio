// Planned shots: film language + blocking ("who starts where, who moves where, in which pose") turned into a real shot.
// Used by the shot-by-shot director (you build the plan) and by the AI planners (they describe it in JSON).
//
// plan = { size, angle, movement, lens, duration, subjects (ids or names), action, dialogue, sound, notes, beat,
//          setup: 'same' (same moment, new camera) | 'continue' (starts where the previous shot ended) | 'new' (its own blocking),
//          blocking: { charId: { x, z, rot, pose } }   start positions (new / continue; null = from the scene or previous shot)
//          props: [...]                              (new / continue; null = same props)
//          anim: { charId: [{ t, x, z, rot, pose, gait?, keepFacing? }] } full keyframes (t > 0) instead of a move; the start is the blocking
//          moves: { charId: { x, z, rot, pose, gait } } where someone goes during the shot and the pose they end in }
import { normalizeShot, renumberShots, findCharacter } from './breakdown.js';
import { computeCamera, cameraMoveFrom } from './camera.js';
import { aspectValue } from './vocab.js';
import { framingLayout, sampleCharacter } from './anim.js';
import { shotLayout, endState, previousShot } from './setup.js';
import { heightsOf, withGround, locationSet } from '../three/lighting.js';
import { POSES } from '../three/rig.js';

const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const r2 = (v) => +(+v).toFixed(2);
const r4 = (v) => +(+v).toFixed(4);
const SPEED = { walk: 1.3, run: 3.6 }; // metres per second
const POSE_IDS = new Set(POSES.map((p) => p.id));
export const poseOk = (p, fallback = 'stand') => (p && typeof p === 'object' && p.custom ? p : POSE_IDS.has(p) ? p : fallback);
export const SEATS = ['chair', 'sofa', 'bench', 'bed', 'stool'];
const poseOf = (c) => (typeof c?.pose === 'string' ? c.pose : c?.pose?.ground || 'stand');

// Someone sits where there is nothing to sit on: a chair under them, facing the way they face (null when a seat is close)
export function seatFor(spot, rot, props) {
  if (props.some((p) => SEATS.includes(p.type) && Math.hypot(p.x - spot.x, p.z - spot.z) < 0.7)) return null;
  return { id: `chair_${Math.random().toString(36).slice(2, 7)}`, type: 'chair', x: r2(spot.x - Math.sin(rot) * 0.12), z: r2(spot.z - Math.cos(rot) * 0.12), rot: r4(rot), scale: 1 };
}

// The project as a plan for a "same" shot would leave the scene (its scene blocking and props), for previews
export function withPlanScene(project, scene, plan) {
  if (!plan || !scene || (!plan.sceneBlocking && !plan.sceneProps)) return project;
  const L = project.layouts?.[scene.id] || { characters: {}, props: [] };
  return { ...project, layouts: { ...project.layouts, [scene.id]: { ...L, ...(plan.sceneBlocking ? { characters: plan.sceneBlocking } : {}), ...(plan.sceneProps ? { props: plan.sceneProps } : {}) } } };
}

// The blocking a plan starts from: the end of the previous shot (continue) or the scene's blocking
export function startBlocking(project, scene, setup, prev) {
  if (setup === 'continue' && prev) return endState(project, prev);
  const L = project.layouts?.[scene.id] || { characters: {}, props: [] };
  return { characters: clone(L.characters || {}), props: clone(L.props || []) };
}

// Keys for someone who changes place or pose during the shot: get up if needed, walk / run there, settle into the end pose
export function moveKeys(start, move, duration = 5) {
  const dist = Math.hypot(move.x - start.x, move.z - start.z);
  const startPose = typeof start.pose === 'string' ? start.pose : start.pose?.ground || 'stand';
  const endPose = poseOk(move.pose, 'stand');
  const travelDir = Math.atan2(move.x - start.x, move.z - start.z);
  const endRot = move.rot ?? (dist > 0.15 ? travelDir : start.rot || 0);
  const keys = [];
  if (dist <= 0.15) {
    // a change of pose in place (sits down, kneels, turns)
    keys.push({ t: 0, x: start.x, z: start.z, rot: start.rot || 0, pose: start.pose && typeof start.pose === 'object' && start.pose.custom ? start.pose : startPose }); // a posed start stays posed
    keys.push({ t: 0.55, x: start.x, z: start.z, rot: endRot, pose: endPose });
    keys.push({ t: 1, x: start.x, z: start.z, rot: endRot, pose: endPose });
  } else {
    const gait = move.gait === 'run' ? 'run' : 'walk';
    let t0 = 0;
    if (!['stand', 'walk', 'run'].includes(startPose)) { keys.push({ t: 0, x: start.x, z: start.z, rot: start.rot || 0, pose: startPose }); t0 = 0.18; }
    const travel = dist / SPEED[gait] / Math.max(1, duration);
    const tA = Math.min(0.9, Math.max(t0 + 0.3, t0 + travel));
    keys.push({ t: t0, x: start.x, z: start.z, rot: start.rot || 0, pose: gait });
    keys.push({ t: tA, x: move.x, z: move.z, rot: endRot, pose: endPose });
    keys.push({ t: 1, x: move.x, z: move.z, rot: endRot, pose: endPose });
  }
  return keys.map((k) => ({ ...k, t: r4(k.t), x: r2(k.x), z: r2(k.z), rot: r4(k.rot) }));
}

// Full keyframes from "where and how they are at each moment": the walking between them is added (which way they face
// on the way, getting up before setting off, walk or run from the distance and the time there is).
export function actKeys(start, ks, duration = 5) {
  const list = [{ t: 0, x: start.x, z: start.z, rot: start.rot || 0, pose: start.pose || 'stand' }, ...ks.filter((k) => k.t > 0.005).map((k) => ({ ...k })).sort((a, b) => a.t - b.t)];
  const out = [], still = (p) => (typeof p === 'string' ? p : 'custom');
  for (let i = 0; i < list.length; i++) {
    const a = list[i], b = list[i + 1];
    a.x = a.x ?? list[i - 1].x; a.z = a.z ?? list[i - 1].z; a.pose = a.pose || (i ? (['walk', 'run'].includes(still(list[i - 1].pose)) ? 'stand' : list[i - 1].pose) : 'stand');
    if (a.rot == null) a.rot = i && Math.hypot(a.x - list[i - 1].x, a.z - list[i - 1].z) > 0.15 && !a.keepFacing ? Math.atan2(a.x - list[i - 1].x, a.z - list[i - 1].z) : list[i - 1]?.rot || 0;
    const came = i > 0 && Math.hypot(a.x - list[i - 1].x, a.z - list[i - 1].z) > 0.15;
    const key = { t: a.t, x: a.x, z: a.z, rot: a.rot, pose: a.pose, ...(i && !came ? { smooth: true } : {}) };
    const bx = b?.x ?? a.x, bz = b?.z ?? a.z, dist = Math.hypot(bx - a.x, bz - a.z);
    if (b && dist > 0.15) { // sets off from here
      const gait = b.gait || (['walk', 'run'].includes(still(a.pose)) ? a.pose : dist / Math.max(0.2, (b.t - a.t) * duration) > 2.3 ? 'run' : 'walk');
      const keep = b.keepFacing ? { keepFacing: true } : {};
      if (gait === 'none') { out.push({ ...key, ...keep }); continue; } // slides, falls, is carried
      if (['stand', 'walk', 'run'].includes(still(a.pose))) out.push({ ...key, pose: gait, ...keep });
      else { out.push(key); const w = Math.min(0.35 * (b.t - a.t), 0.6 / duration); out.push({ ...key, t: a.t + w, pose: gait, smooth: true, ...keep }); } // out of the pose first, then off
    } else out.push(['walk', 'run'].includes(still(key.pose)) ? { ...key, pose: 'stand' } : key);
  }
  const last = out[out.length - 1]; if (last.t < 0.995) out.push({ ...last, t: 1 });
  return out.map((k) => ({ ...k, t: r4(Math.min(1, k.t)), x: r2(k.x), z: r2(k.z), rot: r4(k.rot) }));
}

// The camera for a shot as it is now (moving characters are framed where the action lands). It films the action from
// the same side as the shot before it (`prev`, or the shot before it in the project) so cuts keep screen direction.
export function frameShot(project, shot, prev) {
  const f = framingLayout(withGround(project, shot.sceneId, shotLayout(project, shot)), shot);
  const before = prev !== undefined ? prev : project.shots.some((s) => s.id === shot.id) ? previousShot(project, shot) : null;
  const ref = before && before.sceneId === shot.sceneId ? before.camera?.start?.pos : null;
  shot.camera = computeCamera(f.shot, ref ? { ...f.layout, lineRef: ref } : f.layout, aspectValue(project.direction.aspect), heightsOf(project));
  shot.lens = shot.camera.start.lens; // an over-the-shoulder may need a longer lens to stay behind the shoulder
  return shot;
}

// A full shot from a plan (not yet in the project: use insertShot to add it)
export function buildShot(project, scene, plan, prev = null) {
  const shot = normalizeShot({ ...plan, subjects: plan.subjects || [] }, project, scene);
  if (plan.id) shot.id = plan.id;
  if (plan.beat != null) shot.beat = plan.beat;
  const setup = plan.setup === 'continue' && !prev ? 'new' : plan.setup || 'same';
  if (setup !== 'same') {
    const base = startBlocking(project, scene, setup, prev);
    shot.setup = 'own';
    shot.blocking = { characters: plan.blocking ? clone(plan.blocking) : base.characters, props: plan.props ? clone(plan.props) : base.props, from: setup === 'continue' ? 'prev' : 'scene' };
  }
  const L = shotLayout(project, shot);
  const anim = {};
  for (const [id, mv] of Object.entries(plan.moves || {})) {
    const st = L.characters?.[id];
    if (st && mv && isFinite(mv.x) && isFinite(mv.z)) anim[id] = moveKeys(st, mv, shot.duration);
  }
  for (const [id, ks] of Object.entries(plan.anim || {})) { const st = L.characters?.[id]; if (st && ks?.length) anim[id] = actKeys(st, ks, shot.duration); }
  // pose keys set by the director at moments of the shot (pose at the playhead): layered on the walk, if any
  for (const [id, ks] of Object.entries(plan.keys || {})) {
    const st = L.characters?.[id]; if (!st || !ks?.length) continue;
    const base = anim[id] || [{ t: 0, x: st.x, z: st.z, rot: st.rot || 0, pose: st.pose || 'stand' }, { t: 1, x: st.x, z: st.z, rot: st.rot || 0, pose: st.pose || 'stand' }];
    let out = base.map((k) => ({ ...k }));
    for (const k of ks) {
      const at = sampleCharacter(st, base, k.t, shot.duration);
      out = out.filter((o) => o.key || Math.abs(o.t - k.t) > 0.02); // replaces a planned key at about the same moment, never another pose key
      out.push({ t: k.t, x: at.x, z: at.z, rot: at.rot, pose: k.pose, smooth: k.linear ? 'linear' : true, key: true }); // acted (captured) keys move evenly
    }
    out.sort((a, b) => a.t - b.t);
    const last = ks.reduce((m, k) => (k.t > m.t ? k : m), ks[0]);
    if (!anim[id]) for (const o of out) if (o.t > last.t + 0.02) o.pose = last.pose; // standing still: hold the last keyed pose to the end
    for (const o of out) { if (o.t > 0.02 && !o.smooth) o.smooth = true; delete o.key; }
    anim[id] = out;
  }
  if (Object.keys(anim).length) shot.anim = anim;
  // size and height keys (shot.xkeys): kept as set, for people in the shot
  const xk = {};
  for (const [id, ks] of Object.entries(plan.xkeys || {})) if (ks?.length && L.characters?.[id]) xk[id] = ks.map((k) => ({ ...k })).sort((a, b) => a.t - b.t);
  if (Object.keys(xk).length) shot.xkeys = xk; else delete shot.xkeys;
  // subjects must be in the shot
  shot.subjects = shot.subjects.filter((id) => L.characters?.[id]);
  const out = frameShot(project, shot, prev);
  return plan.cam ? placeCamera(out, plan.cam) : out;
}

// The director placed the camera by hand on the plan: { start: {pos, target}, end?: {pos, target} }. The lens stays the shot's.
// Without a hand-placed end, a still shot keeps the camera where it starts and a moving one keeps its automatic end.
function placeCamera(shot, cam) {
  const c = shot.camera;
  if (cam.performed?.length > 1) { // operated live: every recorded key, played evenly (the operator's own timing)
    const ks = cam.performed.map(({ t, ...k }) => ({ t, ...k, roll: k.roll || 0 }));
    const strip = ({ t, ...k }) => k;
    c.start = strip(ks[0]); c.end = strip(ks[ks.length - 1]);
    c.mid = ks.slice(1, -1);
    c.easing = 'linear'; c.handheld = 0;
    shot.lens = [14, 18, 24, 35, 50, 85, 135, 200].reduce((m, l) => (Math.abs(l - ks[0].lens) < Math.abs(m - ks[0].lens) ? l : m), 35); // for the shot's words; the keys keep the exact lens
    shot.cameraByHand = true; shot.performed = true;
    return shot;
  }
  const key = (k, base) => ({ ...base, pos: k.pos.map(Number), target: k.target.map(Number), ...(k.lens ? { lens: k.lens } : {}) });
  const moving = JSON.stringify(c.start) !== JSON.stringify(c.end);
  if (cam.start) c.start = key(cam.start, c.start);
  if (cam.end) c.end = key(cam.end, c.end);
  else if (!moving || shot.movement === 'static') c.end = clone(c.start);
  else { // the chosen move (push-in, crane, orbit...) played from where the camera was placed
    const m = cameraMoveFrom(clone(c.start), shot.movement);
    const dp = c.start.pos.map((v, i) => v - m.start.pos[i]), dt = c.start.target.map((v, i) => v - m.start.target[i]);
    c.end = { ...m.end, pos: m.end.pos.map((v, i) => +(v + dp[i]).toFixed(3)), target: m.end.target.map((v, i) => +(v + dt[i]).toFixed(3)) };
  }
  // camera keys set by hand in the middle of the shot ({ t, pos, target }): the lens eases between the shot's start and end
  c.mid = (cam.mid || []).filter((m) => m.t > 0.02 && m.t < 0.98).map((m) => ({ t: m.t, pos: m.pos.map(Number), target: m.target.map(Number), lens: m.lens || +(c.start.lens + (c.end.lens - c.start.lens) * m.t).toFixed(1), roll: 0 }));
  if (cam.start?.lens) shot.lens = [14, 18, 24, 35, 50, 85, 135, 200].reduce((m, l) => (Math.abs(l - cam.start.lens) < Math.abs(m - cam.start.lens) ? l : m), 35);
  if (c.mid.length) { shot.movement = 'keyframed'; c.easing = 'smooth'; }
  shot.cameraByHand = true;
  return shot;
}

// Put a shot into the project (inside update): after `afterId`, or first in its scene when afterId is null
export function insertShot(d, shot, afterId = null) {
  let idx = afterId ? d.shots.findIndex((s) => s.id === afterId) + 1 : 0;
  if (!afterId || idx <= 0) {
    const first = d.shots.findIndex((s) => s.sceneId === shot.sceneId);
    if (first >= 0) idx = first;
    else {
      const order = d.scenes.map((s) => s.id);
      const pos = order.indexOf(shot.sceneId);
      const next = d.shots.findIndex((s) => order.indexOf(s.sceneId) > pos);
      idx = next >= 0 ? next : d.shots.length;
    }
  }
  d.shots.splice(idx, 0, shot);
  renumberShots(d);
  return shot;
}

// Facing from the AI: degrees (0 = toward +z / the audience, 90 = toward +x) or the NAME of someone to look at
export function facingOf(f, at, others = {}) {
  if (f == null || f === '') return null;
  if (typeof f === 'number' || /^\s*-?\d+(\.\d+)?\s*$/.test(String(f))) return (Number(f) * Math.PI) / 180;
  const o = others[String(f).trim().toUpperCase()];
  if (o && at && Math.hypot(o.x - at.x, o.z - at.z) > 0.05) return Math.atan2(o.x - at.x, o.z - at.z);
  return null;
}

// A plan from AI JSON ({ setup, size, ..., blocking: [{name, x, z, facing, pose}], moves: [{name, x, z, facing, pose, gait}] })
export function planFromAI(project, scene, raw, prev = null) {
  const setup = raw.setup === 'continue' && prev ? 'continue' : ['new', 'own', 'continue'].includes(raw.setup) ? 'new' : 'same';
  const idOf = (n) => (project.bible.characters.find((c) => c.id === n) || findCharacter(project, String(n || '')))?.id;
  const nameOf = (id) => project.bible.characters.find((c) => c.id === id)?.name?.toUpperCase();
  const base = startBlocking(project, scene, setup === 'continue' ? 'continue' : 'new', prev);
  const list = (Array.isArray(raw.blocking) ? raw.blocking : []).filter((b) => idOf(b?.name));
  let chars = clone(base.characters);
  if (list.length && setup === 'new') chars = {}; // a new setup: the list is who is there
  for (const b of list) {
    const id = idOf(b.name);
    const c = chars[id] || { x: 0, z: 0, rot: 0, pose: 'stand' };
    if (isFinite(parseFloat(b.x))) c.x = r2(b.x);
    if (isFinite(parseFloat(b.z))) c.z = r2(b.z);
    c.pose = poseOk(b.pose, typeof c.pose === 'string' ? c.pose : 'stand');
    chars[id] = c;
  }
  const at = Object.fromEntries(Object.entries(chars).map(([id, c]) => [nameOf(id), c]));
  for (const b of list) { const id = idOf(b.name); const rot = facingOf(b.facing, chars[id], at); if (rot != null) chars[id].rot = r4(rot); }
  const plan = {
    ...['size', 'angle', 'movement', 'lens', 'duration', 'action', 'sound', 'notes'].reduce((o, k) => (raw[k] != null ? { ...o, [k]: raw[k] } : o), {}),
    subjects: (raw.subjects || []).map(idOf).filter(Boolean),
    dialogue: raw.dialogue || [],
    setup,
    blocking: setup === 'same' ? null : chars,
    moves: {},
  };
  if (raw.beat != null && Number.isFinite(Number(raw.beat))) plan.beat = Number(raw.beat);
  // the first shot of a scene may place everyone for the whole scene
  if (setup === 'same' && list.length && !prev) plan.sceneBlocking = chars;
  const startOf = (id) => (setup === 'same' ? (plan.sceneBlocking || project.layouts?.[scene.id]?.characters || {}) : chars)[id];
  const ends = {};
  for (const m of Array.isArray(raw.moves) ? raw.moves : []) {
    const id = idOf(m?.name); const st = id && startOf(id);
    if (!st) continue;
    const x = isFinite(parseFloat(m.x)) ? r2(m.x) : isFinite(parseFloat(m.to?.x)) ? r2(m.to.x) : st.x;
    const z = isFinite(parseFloat(m.z)) ? r2(m.z) : isFinite(parseFloat(m.to?.z)) ? r2(m.to.z) : st.z;
    plan.moves[id] = { x, z, pose: poseOk(m.pose, 'stand'), gait: m.gait === 'run' ? 'run' : 'walk', facing: m.facing };
    ends[nameOf(id)] = { x, z };
  }
  // end facing: toward a name means where that person is at the end
  const endAt = { ...at, ...ends };
  for (const [id, mv] of Object.entries(plan.moves)) {
    const rot = facingOf(mv.facing, mv, endAt);
    delete mv.facing;
    if (rot != null) mv.rot = r4(rot);
  }
  // whoever sits gets something to sit on
  const own = setup !== 'same';
  const props = clone(own ? base.props || [] : project.layouts?.[scene.id]?.props || []);
  const setProps = locationSet(project, scene.id)?.props || [];
  let added = false;
  const sitAt = (spot, rot) => { const ch = seatFor(spot, rot || 0, [...props, ...setProps]); if (ch) { props.push(ch); added = true; } };
  for (const c of Object.values(own ? chars : plan.sceneBlocking || {})) if (poseOf(c) === 'sit') sitAt(c, c.rot);
  for (const [id, mv] of Object.entries(plan.moves)) {
    if (mv.pose !== 'sit') continue;
    const st = startOf(id);
    sitAt(mv, mv.rot ?? (Math.hypot(mv.x - st.x, mv.z - st.z) > 0.15 ? Math.atan2(mv.x - st.x, mv.z - st.z) : st.rot));
  }
  if (added) { if (own) plan.props = props; else plan.sceneProps = props; }
  return plan;
}

// Apply a plan to the project (inside update): scene blocking for a first "same" shot, then build and insert
export function addPlannedShot(d, scene, plan, afterId = null) {
  const prev = afterId ? d.shots.find((s) => s.id === afterId) : null;
  if (plan.sceneBlocking || plan.sceneProps) {
    const L = d.layouts[scene.id] || (d.layouts[scene.id] = { characters: {}, props: [] });
    if (plan.sceneBlocking) L.characters = { ...(L.characters || {}), ...clone(plan.sceneBlocking) };
    if (plan.sceneProps) {
      // keep the scene's props as they are now, add the seats the plan needs
      const have = new Set((L.props || []).map((p) => p.id));
      L.props = [...(L.props || []), ...clone(plan.sceneProps.filter((p) => !have.has(p.id) && /^chair_/.test(p.id)))];
    }
  }
  const { sceneBlocking, sceneProps, ...rest } = plan;
  return insertShot(d, buildShot(d, scene, rest, prev && prev.sceneId === scene.id ? prev : null), afterId);
}
