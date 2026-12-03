// Shot setups.
// A shot either SHARES its scene's blocking ("same moment, new camera angle", the classic coverage of one take)
// or has its OWN blocking ("new action": people are somewhere else, doing something else). An own-blocking shot can
// start from the scene's blocking or CONTINUE from where the previous shot ended, so action flows shot to shot.
// Everything that needs "who is where in this shot" must go through shotLayout(); edits go through blockingOf().
import { layoutAt } from './anim.js';

const EMPTY = { characters: {}, props: [] };
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));

export const isOwn = (shot) => shot?.setup === 'own' && !!shot.blocking;

// The blocking a shot sees (characters + props), with the scene's lighting and notes.
export function shotLayout(project, shot) {
  const scene = project.layouts?.[shot?.sceneId] || EMPTY;
  if (!isOwn(shot)) return scene;
  return { ...scene, characters: shot.blocking.characters || {}, props: shot.blocking.props ?? scene.props ?? [] };
}

// The object to edit for this shot's characters/props (inside an immer draft).
export function blockingOf(d, shot) {
  if (isOwn(shot)) { shot.blocking.characters = shot.blocking.characters || {}; shot.blocking.props = shot.blocking.props || []; return shot.blocking; }
  const L = d.layouts[shot.sceneId] || (d.layouts[shot.sceneId] = { characters: {}, props: [] });
  L.characters = L.characters || {}; L.props = L.props || [];
  return L;
}

export const previousShot = (project, shot) => {
  const i = project.shots.findIndex((s) => s.id === shot.id);
  return project.shots.slice(0, i).reverse().find((s) => s.sceneId === shot.sceneId) || null;
};

// Where everyone is at the END of a shot, as plain blocking (blended poses settle to their target pose)
export function endState(project, shot) {
  const L = layoutAt(shotLayout(project, shot), shot, 1);
  const characters = {};
  for (const [id, c] of Object.entries(L.characters || {})) {
    characters[id] = { x: +(+c.x).toFixed(3), z: +(+c.z).toFixed(3), rot: +(+(c.rot || 0)).toFixed(4), pose: typeof c.pose === 'object' ? c.pose.ground || 'stand' : c.pose || 'stand' };
  }
  return { characters, props: clone(L.props || []) };
}

// Give a shot its own blocking. from: 'scene' (copy the scene's blocking) or 'prev' (continue from the previous shot's end).
export function makeOwn(d, shot, from = 'scene') {
  let src = null;
  if (from === 'prev') { const prev = previousShot(d, shot); if (prev) src = endState(d, prev); }
  if (!src) { const L = d.layouts[shot.sceneId] || EMPTY; src = { characters: clone(L.characters || {}), props: clone(L.props || []) }; from = 'scene'; }
  shot.blocking = { characters: src.characters, props: src.props, from };
  shot.setup = 'own';
  if (shot.anim) delete shot.anim; // old keys were made for the old blocking
}
export function makeShared(d, shot) { shot.setup = 'shared'; delete shot.blocking; delete shot.anim; }

// A free spot to bring someone in: near the action, not on top of people or furniture
export function freeSpot(layout, set, near = { x: 0, z: 0 }) {
  const taken = [
    ...Object.values(layout.characters || {}).map((c) => ({ x: c.x, z: c.z, r: 0.6 })),
    ...(layout.props || []).map((p) => ({ x: p.x, z: p.z, r: 0.9 })),
    ...((set?.props || []).map((p) => ({ x: p.x, z: p.z, r: 0.9 }))),
  ];
  const halfW = set?.room?.w ? set.room.w / 2 - 0.5 : 6, halfD = set?.room?.d ? set.room.d / 2 - 0.5 : 6;
  for (let ring = 0; ring < 12; ring++) {
    const r = 0.9 + ring * 0.45, n = 6 + ring * 3;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + ring * 0.37;
      const x = near.x + Math.sin(a) * r, z = near.z + Math.cos(a) * r * 0.8;
      if (Math.abs(x) > halfW || Math.abs(z) > halfD) continue;
      if (taken.every((t) => Math.hypot(t.x - x, t.z - z) > t.r)) return { x: +x.toFixed(2), z: +z.toFixed(2) };
    }
  }
  return { x: near.x + 1, z: near.z + 1 };
}

// Cast: bring someone into this shot (own blocking) or the scene (shared), or take them out
export function addToCast(d, shot, charId, set) {
  const B = blockingOf(d, shot);
  if (B.characters[charId]) return;
  const others = Object.values(B.characters);
  const near = others.length ? { x: others.reduce((n, c) => n + c.x, 0) / others.length, z: others.reduce((n, c) => n + c.z, 0) / others.length } : { x: 0, z: 0 };
  const p = freeSpot(B, set, near);
  B.characters[charId] = { ...p, rot: others.length ? +Math.atan2(near.x - p.x, near.z - p.z).toFixed(4) : 0, pose: 'stand' };
  if (!shot.subjects.includes(charId) && shot.subjects.length < 3) shot.subjects.push(charId);
}
export function removeFromCast(d, shot, charId) {
  const B = blockingOf(d, shot);
  delete B.characters[charId];
  const affected = isOwn(shot) ? [shot] : d.shots.filter((s) => s.sceneId === shot.sceneId && !isOwn(s));
  for (const s of affected) {
    s.subjects = (s.subjects || []).filter((x) => x !== charId);
    if (s.anim) delete s.anim[charId];
  }
}
