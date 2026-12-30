// Directing a shot by talking: camera, people and how they move, light, and the place itself, on the shot being built.
import { useStore, update } from '../store.js';
import { seatFor } from '../film/plan.js';
import { shotLayout, freeSpot } from '../film/setup.js';
import { layoutAt, cameraKeys } from '../film/anim.js';
import { describeMove } from '../film/camera.js';
import { SHOT_SIZES, ANGLES, MOVEMENTS, LENSES, PROP_TYPES } from '../film/vocab.js';
import { newCharacter } from '../film/breakdown.js';
import { POSES, poseLabel } from '../three/rig.js';
import { HAND_PROPS } from '../three/handProps.js';
import { LIGHT_SETUPS, LIGHT_TYPES, buildSetup, heightsOf, locationSet } from '../three/lighting.js';
import { terrainHeight } from '../three/terrain.js';
import { cleanParts, customSize } from '../three/shapes.js';
import * as THREE from 'three';
import { renderFrame, shotFrameArgs } from '../three/thumbs.js';
import { POSE_RULES, poseFrom, holdFrom } from '../ai/tasks.js';
import { canSee } from '../ai/run.js';
import { uid } from '../script/parse.js';
import { titleCase } from '../export/promptBuilder.js';
import { LOCATION_DOCS, locationAction, locationState } from './locationTalk.js';

const r2 = (v) => Math.round(v * 100) / 100;
const num = (v, d) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const deg = (r) => Math.round(((r || 0) * 180) / Math.PI);
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const SET_ACTIONS = new Set(['add', 'change', 'paint', 'remove', 'clear', 'scatter', 'line', 'ground', 'terrain', 'sky', 'lamp', 'room', 'describe']);
const poseWord = (p) => (typeof p === 'object' ? p.label || p.ground || 'custom' : poseLabel(p || 'stand'));

const DOCS = () => `THE SPACE: metres, y up. x left-right, z front-back; cameras usually stand on the +z side looking toward -z. facing: degrees, 0 = toward +z, 90 = toward +x, 180 = toward -z, or the NAME of a person, or "camera". Heights are above the ground there. "at" is seconds from the start of the shot.

ACTIONS FOR THE SHOT
- {"do":"shot","size":"MS","angle":"eye","movement":"static","lens":35,"duration":6,"subjects":["NAME"],"action":"what happens, one sentence"}  film language; send only what changes. The app then frames it by itself, and frames it well. Sizes: ${SHOT_SIZES.map((s) => `${s.id} (${s.label})`).join(', ')}. Angles: ${ANGLES.map((a) => a.id).join(', ')}. Movements: ${MOVEMENTS.filter((m) => m.id !== 'keyframed').map((m) => m.id).join(', ')}. Lenses: ${LENSES.join(', ')}.
- {"do":"camera","keys":[{"at":0,"pos":[x,y,z],"target":[x,y,z],"lens":35},{"at":4,...}]}  you operate it yourself: one key = locked off, two or more = a designed move. Use it when the shot needs something the ready-made framings don't give (through a doorway, starting on a detail and finding a face, a move timed to an actor). The target decides what is in the middle of the frame; a standing face is at about 1.6 m (heights count from the floor people stand on there: the planks of a jetty, not the bottom of the water). {"do":"camera","auto":true} goes back to automatic framing.
- {"do":"setup","mode":"same"|"continue"|"new"}  same = the same moment from another angle; continue = picks up where the previous shot ended; new = a fresh arrangement of people. Placing people switches from "same" to "new" by itself.
- {"do":"person","name":"NAME","x":0,"z":0,"facing":0,"pose":P,"hold":{"R":"phone"},"scale":1}  how they are when the shot STARTS (only what changes; brings them into the shot when they are not in it). "in": false takes them out. "new": true invents a new character with that name. They stand on the ground, and by themselves on a jetty, bridge, deck, floor or step that is there; "on":"<object id>" puts them on top of a particular object (a table, a wall, a boat), "y" holds them that many metres above the ground (flying, falling). hold: R/L hand, one of ${HAND_PROPS.map((h) => h.id).join(', ')}, or "none" (a lantern or candle in the hand gives real light that moves with them: no extra lamp needed; a lantern always hangs straight down by itself).
- {"do":"animate","name":"NAME","keys":[{"at":2,"x":1,"z":0,"facing":"OTHER","pose":P,"gait":"walk"},{"at":4,...}]}  what they do during the shot: where and how they are at each moment. Replaces all their movement in this shot. They walk (or run, if there is little time) by themselves between different places: a walk is about 1.3 m per second, a run 3.6, so give them the time. Leave x and z out to stay in place. "on" and "y" work here too. "facing" where they end up looking (left out: the way they walk). "gait":"run" forces it, "none" = no steps (falls, is dragged, slides); "back": true walks backwards. [] = they stay as they start.
  ACT, don't just place: a glance before the turn, a hand that starts and stops, weight shifting, a hesitation (two keys a second apart, nearly the same). Use 3 to 8 keys for a performance with custom poses for what matters.
- {"do":"prop","type":T or "parts":[...],"label":"...","x","z","y","facing","scale"} something in this shot · with "id" it changes that prop · {"do":"prop","id":"...","remove":true}
- {"do":"light","setup":"${LIGHT_SETUPS.map((s) => s.id).join('|')}"} a ready-made setup for this scene, then or instead: {"do":"light","name":"Window","type":"${LIGHT_TYPES.map((t) => t.id).join('|')}","color":"#","power":0..4,"x","y","z","aim":"NAME" or [x,y,z]} (same name changes it, "remove":true takes it away) · {"do":"light","base":0..1.5} how much of the film's general light stays (0.3 = dark scene lit mainly by your lights)
- {"do":"play"}  plays the shot for the director: ALWAYS the last action after you changed any movement. · {"do":"time","at":2}  goes to that moment
- {"do":"keep","then":"next"|"stay"}  adds the shot to the film, and goes to the next moment of the script or stays for another angle: only when they say they like it ("good", "next", "keep that"). · {"do":"moment","n":3}  goes to moment 3 · {"do":"restart"}  starts this shot again
- {"do":"look","at":[0,2,4]}  shows you frames through the shot's camera at those seconds (plus "top": true for a view from above). Use it after designing a camera move or a performance.

A POSE (P above) is a preset name: ${POSES.map((p) => p.id).join(', ')}; or, much more expressive, your own: {"label":"3-6 words","ground":"stand","dirs":{...},"twist":{"head":30}}.
${POSE_RULES()}
Make poses natural: weight on one leg, relaxed elbows, asymmetry, the head leading the body.

DIRECT LIKE A DIRECTOR: every shot has one idea: who has the power, what we discover, what is hidden. Keep screen direction with the shot before, change size or angle clearly at every cut, and let movement of the camera have a reason.`;

// ref.current: what the directing page gives us, fresh at every render (see DirectorView)
export function directTalk(ref) {
  const R = () => ref.current, P0 = () => useStore.getState().project;
  const turns = []; let turn = null;
  const people = () => P0().bible.characters;
  const byName = (n) => { const k = String(n || '').trim().toUpperCase(); return people().find((c) => c.name.toUpperCase() === k || c.id === n) || people().find((c) => (c.aliases || []).some((a) => a.toUpperCase() === k)) || people().find((c) => k && c.name.toUpperCase().split(' ').includes(k)); };
  const must = (n) => { const c = byName(n); if (!c) throw new Error(`there is no ${n}`); return c; };
  const locId = () => R().scene?.locationId;
  // the shot as it is with the latest changes, even before the page has drawn them
  const now = () => { const { P, shot } = R().build(R().draft()); return { P, shot, L: shotLayout(P, shot) }; };
  const edit = (fn) => { R().setDraft((dr) => fn(dr)); };
  const own = (fn) => edit((dr) => { const d = R().toOwn(dr); d.anim = { ...(d.anim || {}) }; fn(d); return d; });
  const groundY = (x, z) => { const t = locationSet(P0(), R().scene.id)?.terrain; return t ? terrainHeight(t, x, z) : 0; };
  const poseOf = (p, fb) => { if (p == null) return undefined; if (typeof p === 'object') { const q = poseFrom(p, fb || 'stand', 'custom pose'); if (!q) throw new Error('that pose has no "dirs"'); return q; } const id = String(p).toLowerCase(); if (!POSES.some((x) => x.id === id)) throw new Error(`there is no pose ${p}`); return id; };
  const facing = (f, at, where, cam) => {
    if (f == null || f === '') return undefined;
    if (Number.isFinite(Number(f))) return +((Number(f) * Math.PI) / 180).toFixed(4);
    const o = /^camera$/i.test(f) ? cam && { x: cam[0], z: cam[2] } : where(byName(f)?.id); if (!o || !at) return undefined;
    return Math.hypot(o.x - at.x, o.z - at.z) > 0.05 ? +Math.atan2(o.x - at.x, o.z - at.z).toFixed(4) : undefined;
  };
  // what someone stands on: the ground, or a jetty, bridge, deck, floor or step of the location. null = the ground
  const down = new THREE.Raycaster(), boxes = new WeakMap();
  const deck = (x, z, pose, on) => { // both feet, not one line: boards have gaps
    let best = null; for (const [i, k] of [[0, 0], [0.16, 0], [-0.16, 0], [0, 0.16], [0, -0.16], [0.13, 0.13], [-0.13, -0.13]]) { const y = deckAt(x + i, z + k, pose, on); if (y != null && (best == null || y > best)) best = y; } return best;
  };
  const deckAt = (x, z, pose, on) => {
    const w = R().stage?.()?.world; if (!w || (!on && ['sit', 'lie', 'sit-floor'].includes(typeof pose === 'object' ? pose?.ground : pose))) return null;
    const set = locationSet(P0(), R().scene.id), g = groundY(x, z), k = String(on || '').toLowerCase();
    const pieces = new Map((set?.props || []).map((p) => [p.id, p])); const want = on && [...pieces.values()].find((p) => String(p.id).toLowerCase() === k || String(p.label || '').toLowerCase() === k);
    if (on && !want) throw new Error(`there is no ${on} to stand on`);
    // only the solid things over this spot: grass, stones and far houses are never looked at (sets are rebuilt when they change, so a box stays true)
    const near = w.setGroup.children.filter((o) => {
      if (!o.userData?.setPieceId || !pieces.has(o.userData.setPieceId)) return false;
      let b = boxes.get(o); if (!b) { o.updateMatrixWorld(true); boxes.set(o, (b = new THREE.Box3().setFromObject(o))); }
      return x > b.min.x && x < b.max.x && z > b.min.z && z < b.max.z;
    });
    if (!near.length) return null;
    down.set(new THREE.Vector3(x, g + 60, z), new THREE.Vector3(0, -1, 0)); down.far = 80;
    const hits = near.flatMap((o) => down.intersectObject(o, true).map((h) => ({ y: h.point.y, p: pieces.get(o.userData.setPieceId), up: (h.face?.normal.clone().transformDirection(h.object.matrixWorld).y ?? 0) > 0.6 }))).sort((m, n) => m.y - n.y);
    if (want) { const tops = hits.filter((h) => h.p === want && h.up); return tops.length ? +tops[tops.length - 1].y.toFixed(3) : null; }
    const water = Math.max(-1e9, ...(set?.terrain?.features || []).filter((f) => f.type === 'water').map((f) => f.level ?? -1)), wet = water - g > 0.15;
    const free = (y) => !hits.some((h) => h.y > y + 0.06 && h.y < y + 1.5);
    if (!wet && free(g)) return null;
    const t = hits.find((h) => h.up && h.y > g && h.p.type === 'custom' && Math.max(h.p.foot?.[0] || 0, h.p.foot?.[1] || 0) >= 1.2 && free(h.y) && (wet ? h.y < water + 3 : h.y < g + 1.5)); // a step up or a deck, not a wall or a roof
    return t ? +t.y.toFixed(3) : null;
  };
  const feet = (c) => (c.free && c.y != null ? c.y : groundY(c.x, c.z));
  // heights for the camera: from the floor people stand on there. Over water that is the jetty or the boat they are on, never the bottom of the sea
  const floorY = (x, z) => {
    const g = groundY(x, z), water = Math.max(-1e9, ...(locationSet(P0(), R().scene.id)?.terrain?.features || []).filter((f) => f.type === 'water').map((f) => f.level ?? -1));
    if (water - g <= 0.15) return deck(x, z) ?? g;
    const near = Object.values(now().L.characters).map((c) => ({ d: Math.hypot(c.x - x, c.z - z), y: feet(c) })).filter((c) => c.d < 25).sort((a, b) => a.d - b.d)[0];
    return Math.max(water, near ? near.y : deck(x, z) ?? water);
  };
  const settle = async (ms = 140) => { await new Promise((r) => setTimeout(r, ms)); };

  const acts = {
    async shot(a) {
      const p = {};
      if (a.size) { const s = SHOT_SIZES.find((x) => x.id === String(a.size).toUpperCase()); if (!s) throw new Error(`no size ${a.size}`); p.size = s.id; }
      if (a.angle) { const s = ANGLES.find((x) => x.id === String(a.angle).toLowerCase()); if (!s) throw new Error(`no angle ${a.angle}`); p.angle = s.id; }
      if (a.movement) { const s = MOVEMENTS.find((x) => x.id === String(a.movement).toLowerCase()); if (!s) throw new Error(`no movement ${a.movement}`); p.movement = s.id; }
      if (num(a.lens)) p.lens = LENSES.reduce((m, l) => (Math.abs(l - a.lens) < Math.abs(m - a.lens) ? l : m), 35);
      if (num(a.duration)) p.duration = Math.round(clamp(num(a.duration), R().lim.min, R().lim.max));
      if (Array.isArray(a.subjects)) p.subjects = a.subjects.map((n) => must(n).id);
      if (a.action) p.action = String(a.action).slice(0, 600);
      edit((dr) => {
        const d = { ...dr, ...p };
        if (p.duration && p.duration !== dr.duration) { // what people do keeps its pace in seconds
          const k = (dr.duration || 5) / p.duration, re = (o) => Object.fromEntries(Object.entries(o || {}).map(([id, ks]) => [id, ks.map((x) => ({ ...x, t: Math.min(1, +(x.t * k).toFixed(4)) }))]));
          if (dr.anim) d.anim = re(dr.anim); if (dr.keys) d.keys = re(dr.keys); if (dr.xkeys) d.xkeys = re(dr.xkeys);
        }
        if (p.size || p.angle || p.subjects || (p.lens && dr.cam?.start?.lens)) d.cam = undefined; else if (p.movement && d.cam) d.cam = { start: d.cam.start };
        return d;
      });
      return Object.keys(p).filter((k) => k !== 'action' && k !== 'subjects').map((k) => (k === 'duration' ? `${p[k]}s` : k === 'lens' ? `${p[k]}mm` : k === 'size' ? SHOT_SIZES.find((x) => x.id === p[k]).label : k === 'angle' ? ANGLES.find((x) => x.id === p[k]).label : MOVEMENTS.find((x) => x.id === p[k]).label)).join(', ').toLowerCase() || (p.subjects ? 'new focus' : 'noted the action');
    },
    async camera(a) {
      if (a.auto) { edit((dr) => ({ ...dr, cam: undefined, movement: dr.movement === 'keyframed' ? 'static' : dr.movement })); return 'automatic camera'; }
      const dur = R().draft().duration || 5;
      const ks = (a.keys || []).filter((k) => Array.isArray(k.pos) && k.pos.length === 3 && Array.isArray(k.target) && k.target.length === 3 && [...k.pos, ...k.target].every((v) => Number.isFinite(Number(v)))).map((k) => {
        const lift = (p) => [r2(Number(p[0])), r2(Number(p[1]) + floorY(Number(p[0]), Number(p[2]))), r2(Number(p[2]))]; const pos = lift(k.pos); pos[1] = Math.max(pos[1], groundY(pos[0], pos[2]) + 0.08);
        return { t: clamp(num(k.at, 0) / dur, 0, 1), pos, target: lift(k.target), ...(num(k.lens) ? { lens: clamp(num(k.lens), 10, 300) } : {}) };
      }).sort((x, y) => x.t - y.t);
      if (!ks.length) throw new Error('a camera needs keys with pos and target');
      const first = ks[0], last = ks[ks.length - 1], strip = ({ t, ...k }) => k; let end = strip(last);
      const mid = ks.slice(1).filter((k) => k.t > 0.02 && k.t < 0.98); if (ks.length > 1 && last.t < 0.98) end = strip(last); // stays there until the cut
      edit((dr) => {
        const L0 = first.lens || R().draft().lens || 35, mv = ks.length > 1 ? describeMove({ start: { lens: L0, roll: 0, ...strip(first) }, end: { lens: L0, roll: 0, ...end } }) : 'static';
        return { ...dr, movement: ks.length > 1 ? (MOVEMENTS.some((m) => m.id === mv) && mv !== 'static' ? mv : 'push-in') : 'static', cam: { start: strip(first), end, ...(mid.length ? { mid } : {}) } };
      });
      return ks.length > 1 ? `camera move in ${ks.length} keys` : 'placed the camera';
    },
    async setup(a) { const m = ['same', 'continue', 'new'].includes(a.mode) ? a.mode : 'new'; if (m === 'continue' && !R().prev) throw new Error('there is no shot before this one to continue'); R().setSetup(m); return { same: 'same moment, new angle', continue: 'continues the action', new: 'new arrangement' }[m]; },
    async person(a) {
      let c = byName(a.name), made = false;
      if (!c && a.new) { let id; update((d) => { id = newCharacter(d, a.name); }, { history: turn ? !turn.proj : true }); if (turn) turn.proj = true; c = people().find((x) => x.id === id); made = true; }
      if (!c) throw new Error(`there is no ${a.name}`);
      const { L, shot } = now(); const had = L.characters[c.id];
      if (a.in === false) { own((d) => { d.blocking = { ...d.blocking }; delete d.blocking[c.id]; for (const k of ['moves', 'keys', 'xkeys', 'anim']) if (d[k]?.[c.id]) { d[k] = { ...d[k] }; delete d[k][c.id]; } d.subjects = (d.subjects || []).filter((x) => x !== c.id); }); return `${titleCase(c.name)} leaves the shot`; }
      const at = { x: r2(clamp(num(a.x, had?.x ?? 0), -300, 300)), z: r2(clamp(num(a.z, had?.z ?? 0), -300, 300)) };
      if (!had && a.x == null && a.z == null) Object.assign(at, freeSpot(L, locationSet(P0(), R().scene.id), { x: 0, z: 0 }));
      const moved = had && Math.hypot(at.x - had.x, at.z - had.z) > 0.02;
      const rot = facing(a.facing, at, (id) => L.characters[id], shot.camera.start.pos), pose = poseOf(a.pose, had?.pose);
      const hold = a.hold && typeof a.hold === 'object' ? { ...(had?.hold || {}), ...holdFrom(a.hold) } : undefined;
      if (hold) for (const s of ['R', 'L']) if (/^(none|empty|nothing)?$/i.test(String(a.hold[s] ?? 'x'))) delete hold[s];
      const y = a.y != null && num(a.y) != null ? (num(a.y) > 0.02 ? r2(groundY(at.x, at.z) + num(a.y)) : null) : a.on || !had || moved || pose ? deck(at.x, at.z, pose || had?.pose, a.on) : had?.free ? had.y : null;
      own((d) => {
        d.blocking[c.id] = { rot: 0, pose: 'stand', ...(d.blocking[c.id] || had || {}), ...at, ...(rot != null ? { rot } : {}), ...(pose ? { pose } : {}), ...(hold ? { hold: Object.keys(hold).length ? hold : undefined } : {}), ...(num(a.scale) ? { scale: clamp(num(a.scale), 0.2, 5) } : {}) };
        lift(d, c.id, y);
        if (!had && (d.subjects || []).length < 3) d.subjects = [...(d.subjects || []), c.id];
        seat(d, d.blocking[c.id], L);
      });
      if (R().draft().anim?.[c.id]) tread(c.id);
      return `${titleCase(c.name)}${made ? ' (new)' : ''}${!had ? ' comes in' : ''}${pose ? `: ${poseWord(pose)}` : had && (a.x != null || a.z != null) ? ' moves' : had && rot != null ? ' turns' : ''}`;
    },
    async animate(a) {
      const c = must(a.name); const { L, shot } = now(); const st = L.characters[c.id]; if (!st) throw new Error(`${titleCase(c.name)} is not in the shot: use person first`);
      const dur = shot.duration || 5, inFrame = (id, t) => layoutAt(L, shot, t).characters[id]; let last = { x: st.x, z: st.z }, lastPose = st.pose || 'stand'; const keys = [], ys = [];
      for (const k of (Array.isArray(a.keys) ? a.keys : []).slice().sort((x, y) => num(x.at, 0) - num(y.at, 0)).slice(0, 40)) {
        const t = clamp(num(k.at, 0) / dur, 0, 1), at = { x: r2(clamp(num(k.x, last.x), -300, 300)), z: r2(clamp(num(k.z, last.z), -300, 300)) };
        const rot = facing(k.facing, at, (id) => inFrame(id, t), shot.camera.end.pos), pose = poseOf(k.pose, lastPose);
        const gait = ['walk', 'run', 'none'].includes(k.gait) ? { gait: k.gait } : {}, moved = Math.hypot(at.x - last.x, at.z - last.z) > 0.15;
        const back = k.back && moved ? { keepFacing: true, ...(rot == null ? { rot: +Math.atan2(last.x - at.x, last.z - at.z).toFixed(4) } : {}) } : {};
        if (t <= 0.01) { if (pose || rot != null) own((d) => { d.blocking[c.id] = { ...d.blocking[c.id], ...(rot != null ? { rot } : {}), ...(pose ? { pose } : {}) }; }); } // a key at 0 is how they start
        else keys.push({ t: +t.toFixed(4), ...(k.x != null || k.z != null ? at : {}), ...(rot != null ? { rot } : {}), ...(pose ? { pose } : {}), ...gait, ...back });
        last = at; if (pose) lastPose = pose;
        if (t > 0.01) ys.push({ t: +t.toFixed(4), y: num(k.y) != null ? (num(k.y) > 0.02 ? r2(groundY(at.x, at.z) + num(k.y)) : null) : deck(at.x, at.z, lastPose, k.on), g: groundY(at.x, at.z) });
      }
      own((d) => { for (const k of ['moves', 'keys']) if (d[k]?.[c.id]) { d[k] = { ...d[k] }; delete d[k][c.id]; } if (keys.length) d.anim[c.id] = keys; else delete d.anim[c.id]; for (const k of keys) if (k.x != null) seat(d, k, L);
        lift(d, c.id, st.free ? st.y : null, ys); });
      if (keys.length && !(a.keys || []).some((k) => k.y != null || k.on)) tread(c.id);
      if (turn) turn.moved = true;
      return keys.length ? `${titleCase(c.name)} acts (${keys.length} key${keys.length > 1 ? 's' : ''})` : `${titleCase(c.name)} holds still`;
    },
    async prop(a) {
      const { L } = now(), k = String(a.id || '').toLowerCase(), had = a.id && (L.props || []).find((p) => String(p.id).toLowerCase() === k || String(p.label || '').toLowerCase() === k);
      if (a.id && !had && !(a.type || a.parts)) throw new Error(`there is no prop ${a.id}`);
      if (a.remove) { own((d) => { d.props = clone(d.props || L.props || []).filter((p) => p.id !== had.id); }); return `removed ${had.label || had.type}`; }
      const b = Array.isArray(a.parts) && a.parts.length ? (() => { const parts = cleanParts(a.parts), s = customSize(parts); return { type: 'custom', parts, foot: [s.w, s.d, s.h] }; })() : a.type ? { type: String(a.type) } : {};
      if (b.type && b.type !== 'custom' && !PROP_TYPES.some((x) => x.id === b.type)) throw new Error(`"${a.type}" is not a standard piece: model it with parts`);
      const patch = { ...b, ...(a.label ? { label: String(a.label).slice(0, 60) } : {}), ...(num(a.x) != null ? { x: r2(num(a.x)) } : {}), ...(num(a.z) != null ? { z: r2(num(a.z)) } : {}), ...(num(a.y) != null ? { y: r2(num(a.y)) } : {}), ...(num(a.facing) != null ? { rot: +((num(a.facing) * Math.PI) / 180).toFixed(4) } : {}), ...(num(a.scale) ? { scale: clamp(num(a.scale), 0.05, 20) } : {}) };
      own((d) => { const ps = clone(d.props || L.props || []); const q = had && ps.find((p) => p.id === had.id); if (q) Object.assign(q, patch); else ps.push({ id: a.id || uid('pr'), x: 0, z: 0, rot: 0, scale: 1, ...patch }); d.props = ps; });
      return `${had ? 'changed' : 'added'} ${a.label || had?.label || patch.type || had?.type}`;
    },
    async light(a) {
      const { L, shot } = now(); const first = L.characters[shot.subjects[0]] || Object.values(L.characters)[0] || { x: 0, z: 0 }; let said = '';
      const fresh = turn ? !turn.proj : true; if (turn) turn.proj = true;
      update((d) => {
        const S = d.layouts[R().scene.id] || (d.layouts[R().scene.id] = { characters: {}, props: [] }); const l = S.lighting = S.lighting || { env: { preset: d.direction.envPreset || 'look' }, lookLights: 1, lights: [] };
        if (a.setup) { if (!LIGHT_SETUPS.some((x) => x.id === a.setup)) throw new Error(`no light setup ${a.setup}`); const b = buildSetup(a.setup, [first.x, 1.4 + feet(first), first.z], shot.camera.start.pos); l.lights = b.lights; l.lookLights = b.lookLights; said = `${LIGHT_SETUPS.find((x) => x.id === a.setup).label.toLowerCase()} light`; }
        if (num(a.base) != null) { l.lookLights = clamp(num(a.base), 0, 1.5); said = said || 'general light'; }
        if (a.name) {
          let q = l.lights.find((x) => String(x.name).toLowerCase() === String(a.name).toLowerCase());
          if (a.remove) { l.lights = l.lights.filter((x) => x !== q); said = `removed light ${a.name}`; return; }
          if (!q) { q = { id: uid('l'), name: a.name, type: 'spot', color: '#ffffff', intensity: 1, x: first.x + 2, y: 2.6, z: first.z + 2, tx: first.x, ty: 1.4, tz: first.z }; l.lights.push(q); }
          if (LIGHT_TYPES.some((x) => x.id === a.type)) q.type = a.type; if (/^#[0-9a-f]{6}$/i.test(a.color || '')) q.color = a.color; if (num(a.power) != null) q.intensity = clamp(num(a.power), 0, 8);
          for (const k of ['x', 'y', 'z']) if (num(a[k]) != null) q[k] = num(a[k]);
          const o = typeof a.aim === 'string' ? L.characters[byName(a.aim)?.id] : null, v = o ? [o.x, 1.4 + feet(o), o.z] : Array.isArray(a.aim) ? a.aim.map(Number) : null; if (v?.every(Number.isFinite)) Object.assign(q, { tx: v[0], ty: v[1], tz: v[2] });
          said = `light: ${a.name}`;
        }
      }, { history: fresh });
      return said || 'light';
    },
    async play() { await settle(); R().play(); return ''; },
    async time(a) { await settle(60); R().seek(clamp(num(a.at, 0) / (R().draft().duration || 5), 0, 1)); return ''; },
    async keep(a) { await settle(); if (turn) turn.kept = true; const n = R().commit(a.then === 'next' ? 'next' : 'stay'); await settle(250); return `added shot ${n || ''} to the film`; },
    async moment(a) { const bs = R().beats, b = bs[Math.round(num(a.n, 1)) - 1]; if (!b) throw new Error(`there is no moment ${a.n}`); R().go(R().scene.id, b.i); await settle(250); return `moment ${a.n}`; },
    async restart() { R().reset(); await settle(250); return 'started the shot again'; },
  };
  // heights: someone on a jetty or a step is held there instead of on the ground, and goes up or down with their keys
  function lift(d, id, y, ys = null) {
    const c = d.blocking[id], any = y != null || ys?.some((k) => k.y != null); const xk = (d.xkeys?.[id] || []).filter((k) => k.scale != null).map(({ y: _y, ...k }) => k);
    if (any) { const g = groundY(c.x, c.z); d.blocking[id] = { ...c, free: true, y: y ?? g }; if (ys) for (const k of ys) { const v = k.y ?? k.g; const e = xk.find((q) => Math.abs(q.t - k.t) < 0.01); if (e) e.y = v; else xk.push({ t: k.t, y: v }); } else if (d.xkeys?.[id]?.some((k) => k.y != null)) return; }
    else { const { free, y: _y, ...rest } = c; d.blocking[id] = rest; }
    if (ys || !any) { d.xkeys = { ...(d.xkeys || {}) }; if (xk.length) d.xkeys[id] = xk.sort((a, b) => a.t - b.t); else delete d.xkeys[id]; }
  }
  // the whole way they go, step by step: up onto the jetty, along it, down the steps
  function tread(id) {
    const { L, shot } = now(); if (!shot.anim?.[id]) return; const n = Math.min(90, Math.max(12, Math.round(shot.duration * 6))), pts = []; let any = false;
    for (let i = 0; i <= n; i++) { const t = i / n, c = layoutAt(L, shot, t).characters[id], y = deck(c.x, c.z, c.pose); if (y != null) any = true; pts.push({ t: +t.toFixed(4), y: y ?? +groundY(c.x, c.z).toFixed(3) }); }
    own((d) => {
      const { free, y: _y, ...rest } = d.blocking[id], keep = (d.xkeys?.[id] || []).filter((k) => k.scale != null).map(({ y, ...k }) => k); d.xkeys = { ...(d.xkeys || {}) };
      if (!any) { d.blocking[id] = rest; if (keep.length) d.xkeys[id] = keep; else delete d.xkeys[id]; return; }
      const out = [pts[0]]; for (let i = 1; i < pts.length; i++) { const a = out[out.length - 1]; if (i === pts.length - 1 || pts.slice(pts.indexOf(a) + 1, i + 1).some((q) => Math.abs(q.y - (a.y + (pts[i + 1].y - a.y) * ((q.t - a.t) / (pts[i + 1].t - a.t)))) > 0.03)) out.push(pts[i]); }
      d.blocking[id] = { ...rest, free: true, y: pts[0].y }; d.xkeys[id] = [...keep, ...out].sort((a, b) => a.t - b.t);
    });
  }
  // whoever sits gets something to sit on
  function seat(d, at, L) { const p = at.pose, g = typeof p === 'object' ? p?.ground : p; if (g !== 'sit') return; const props = d.props || L.props || [], ch = seatFor(at, at.rot || 0, [...props, ...(locationSet(P0(), R().scene.id)?.props || [])]); if (ch) d.props = [...clone(props), ch]; }

  const mutateSet = (fn) => { // changes to the location from here: part of the same undo step
    const fresh = turn ? !turn.proj : true; if (turn) turn.proj = true;
    update((d) => { const l = d.bible.locations.find((x) => x.id === locId()); const ext = (l.intExt || 'INT').startsWith('EXT'); l.set = l.set || { w: ext ? 0 : 10, d: ext ? 0 : 8, h: 3, props: [] }; l.set.props = l.set.props || []; fn(l.set); }, { history: fresh });
  };
  const frames = (times, width = 512) => { const { P, shot } = now(); return times.map((s) => { const t = clamp(s / shot.duration, 0, 1); return { dataUrl: renderFrame(shotFrameArgs(P, shot, t, width)), label: `Through the shot camera at ${r2(t * shot.duration)}s` }; }).filter((x) => x.dataUrl); };
  const top = () => {
    const { P, shot, L } = now(), pts = [...Object.values(L.characters), { x: shot.camera.start.pos[0], z: shot.camera.start.pos[2] }]; for (const id of Object.keys(shot.anim || {})) for (const k of shot.anim[id]) pts.push(k);
    const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x)), z0 = Math.min(...pts.map((p) => p.z)), z1 = Math.max(...pts.map((p) => p.z)), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, h = Math.max(6, (x1 - x0) * 1.1, (z1 - z0) * 1.6) * 1.5;
    const a = shotFrameArgs(P, shot, 0, 512); return { dataUrl: renderFrame({ ...a, key: { pos: [cx, h + groundY(cx, cz), cz + 0.05], target: [cx, groundY(cx, cz), cz], lens: 28, roll: 0 } }), label: 'From above (up in the picture is -z, right is +x)' };
  };

  return {
    key: 'direct', title: 'Direct it by talking', hints: ['She walks in slowly, stops, and looks back at the door', 'Closer. And lower, he should feel small', 'Start on her hands, then drift up to her face', 'Give me three ways to shoot this moment', 'Good, keep it. Next moment.'],
    get greeting() { const b = R()?.beat; return b ? 'I\'ve read the moment. How do you see it?' : 'Pick a moment and tell me how you see it.'; },
    view: () => { const s = R()?.stage?.(); return s ? { el: s.container, pick: (x, y) => s.pickAt(x, y), snapshot: (w) => s.snapshot(w), sig: () => s.viewSig() } : null; },
    nameOf: (h) => { if (h.kind === 'character') return titleCase(people().find((c) => c.id === h.id)?.name || 'someone'); const { L } = now(); const loc = P0().bible.locations.find((l) => l.id === locId()); const p = [...(L.props || []), ...(loc?.set?.props || []), ...(loc?.set?.scatter || [])].find((x) => x.id === h.id); return p ? `${p.label || p.type} (id ${p.id})` : ''; },
    system: () => {
      const p = P0(), sc = R().scene;
      return `YOU ARE NOW DIRECTING together, shot by shot. You place and animate the actors (3D mannequins), operate the camera and set the light on one shot at a time; the result guides the real film.
THE SCENE: ${sc.number}. ${sc.heading}\n${sc.text.slice(0, 4000)}
THE FILM: ${[p.direction.genres?.join(', '), p.direction.era, p.direction.notes].filter(Boolean).join('; ') || 'no notes yet'}
THE CAST: ${people().map((c) => `${titleCase(c.name)}${c.description ? ` (${c.description.slice(0, 160)})` : ''}`).join('; ') || 'nobody yet'}

${DOCS()}

THE PLACE can be changed from here too (it changes for every scene that plays there, so only when they ask about the place itself):
${LOCATION_DOCS}`;
    },
    context: async () => {
      await settle(60); const { P, shot, L } = now(), r = R(), H = heightsOf(P0()), dur = shot.duration, sc = r.scene, loc = P0().bible.locations.find((l) => l.id === locId());
      const at = (id) => (shot.anim?.[id] || []).filter((k) => k.t > 0.01).map((k) => ({ at: r2(k.t * dur), x: r2(k.x), z: r2(k.z), facing: deg(k.rot), pose: poseWord(k.pose) }));
      const moving = !!shot.anim || JSON.stringify(shot.camera.start) !== JSON.stringify(shot.camera.end), above = (q) => [r2(q[0]), r2(q[1] - floorY(q[0], q[2])), r2(q[2])];
      const near = P0().shots.filter((s) => s.sceneId === sc.id), i = near.indexOf(r.prev), S = loc ? locationState(loc, P0()) : null;
      const st = {
        moment: { n: r.beats.findIndex((b) => b.i === r.beat.i) + 1, of: r.beats.length, text: `${r.beat.speaker ? `${r.beat.speaker}: ` : ''}${r.beat.text}` }, next_moment: r.beats[r.beats.findIndex((b) => b.i === r.beat.i) + 1]?.text?.slice(0, 200),
        scene_number: `${sc.number}. ${sc.heading}`,
        shots_before: near.slice(Math.max(0, i - 2), i + 1).map((s) => ({ shot: s.number, size: s.size, angle: s.angle, movement: s.movement, lens: s.lens, action: s.action, camera_at: above(s.camera.start.pos) })), already_shot_for_this_moment: r.here.map((s) => `${s.number}: ${s.size} ${s.angle} ${s.movement}`),
        shot: { setup: r.draft().setup, size: shot.size, angle: shot.angle, movement: shot.movement, lens: shot.lens, duration: dur, subjects: shot.subjects.map((id) => people().find((c) => c.id === id)?.name), action: shot.action, camera: { placed_by: r.draft().cam ? 'hand' : 'automatic framing', keys: cameraKeys(shot.camera).slice(0, 8).map((k) => ({ at: r2(k.t * dur), pos: above(k.pos), target: above(k.target), lens: Math.round(k.lens) })) } },
        people: Object.entries(L.characters).map(([id, c]) => ({ name: people().find((x) => x.id === id)?.name, height: r2((H[id] || 1.75) * (c.scale || 1)), x: r2(c.x), z: r2(c.z), facing: deg(c.rot), pose: poseWord(c.pose), ...(c.free ? { stands_above_ground: r2(c.y - groundY(c.x, c.z)) } : {}), ...(c.hold ? { holds: Object.fromEntries(Object.entries(c.hold).map(([k, v]) => [k, v.item || v.label])) } : {}), ...(at(id).length ? { then: at(id) } : {}) })),
        not_in_shot: people().filter((c) => !L.characters[c.id]).map((c) => c.name), props: (L.props || []).map((p) => ({ id: p.id, what: p.label || p.type, x: r2(p.x), z: r2(p.z), facing: deg(p.rot) })),
        light: (P0().layouts[sc.id]?.lighting?.lights || []).map((l) => ({ name: l.name, type: l.type, color: l.color, power: l.intensity, x: r2(l.x), y: r2(l.y), z: r2(l.z) })), place: S && { place: S.place, kind: S.kind, room: S.room, ground: typeof S.ground === 'object' ? { ground: S.ground.ground, features: S.ground.features } : S.ground, objects: S.objects.map(({ colors, ...o }) => o), scattered: S.scattered, lamps: S.lamps, sky: S.sky },
      };
      const sel = r.sel && people().find((c) => c.id === r.sel); if (sel) st.director_has_selected = sel.name;
      const s = r.stage?.(), images = canSee() ? [...frames(moving ? [0, dur] : [0]), ...(s?.main === 'director' ? [{ dataUrl: s.snapshot(), label: 'The director is looking around the set: this is their own view now' }] : [])] : [];
      return { state: `CURRENT STATE: ${JSON.stringify(st)}`, images };
    },
    banner: () => { const r = R(), i = r.beats.findIndex((b) => b.i === r.beat?.i); return r.beat ? { head: `Scene ${r.scene.number} · moment ${i + 1} of ${r.beats.length}`, text: `${r.beat.speaker ? `${r.beat.speaker}: ` : ''}${r.beat.text}` } : null; },
    buttons: [{ label: 'Keep it, next moment', icon: 'check', run: () => R().commit('next') }, { label: 'Keep, another angle', icon: 'plus', run: () => R().commit('stay') }],
    onOpen: () => R().room(true), onClose: () => R().room(false),
    begin: () => { turn = { draft: R().draft(), beat: R().beat, scene: R().scene?.id, project: P0(), proj: false }; R().hold(true); },
    end: () => { if (turn && (turn.proj || turn.kept || R().draft() !== turn.draft)) { turns.push(turn); if (turns.length > 40) turns.shift(); } turn = null; R().hold(false); },
    undo: async () => {
      const t = turn && (turn.proj || R().draft() !== turn.draft) ? turn : turns.pop(); if (!t) throw new Error('nothing to take back');
      const same = (a, b) => a.shots === b.shots && a.layouts === b.layouts && a.bible === b.bible;
      for (let i = 0; i < 12 && (t.proj || t.kept) && !same(P0(), t.project) && useStore.getState().past.length; i++) useStore.getState().undo();
      if (R().beat?.i !== t.beat?.i || R().scene?.id !== t.scene || t.kept) { R().go(t.scene, t.beat.i); await settle(250); }
      R().setDraft(() => t.draft); if (t === turn) { turn.proj = false; turn.kept = false; }
    },
    act: async (a) => {
      if (acts[a.do]) return acts[a.do](a);
      if (SET_ACTIONS.has(a.do)) { if (!locId()) throw new Error('this scene has no location'); return locationAction(a, { locationId: locId(), mutate: mutateSet, ed: () => null }); }
      throw new Error('unknown action');
    },
    look: async (a) => {
      await settle(); const { shot } = now(); const ts = (Array.isArray(a.at) ? a.at : [0, shot.duration]).map(Number).filter(Number.isFinite).slice(0, 5);
      return { text: 'This is how the shot looks now.', images: canSee() ? [...frames(ts), ...(a.top ? [top()] : [])] : [] };
    },
  };
}
