// Offscreen renderer for shot thumbnails and visual option galleries, plus frame analysis for prompts.
import * as THREE from 'three';
import { useEffect, useState } from 'react';
import { World, applyKey, liteJSON } from './world.js';
import { preloadProjections } from './projection.js';
import { lookById, aspectValue } from '../film/vocab.js';
import { preload, modelIdsFor } from './models.js';
import { poseById, poseLabel } from './rig.js';
import { layoutAt } from '../film/anim.js';
import { sampleCamera } from '../film/camera.js';
import { sceneLighting, locationSet, heightsOf, groundFor } from './lighting.js';
import { shotLayout } from '../film/setup.js';
import { preloadMannequins } from './mannequins.js';
import { characterModel } from './world.js';

let renderer = null, world = null, cam = null, gray = null;
function init() {
  if (renderer) return;
  renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  world = new World();
  cam = new THREE.PerspectiveCamera(40, 16 / 9, 0.05, 500);
  gray = document.createElement('canvas');
}

export function renderFrame({ scene, layout, characters, look, aspect, key, width = 384, set = null }) {

  init();
  const h = Math.max(40, Math.round(width / aspect));
  renderer.setSize(width, h, false);
  world.setEnvironment({ look, intExt: scene?.intExt || 'INT', time: scene?.time || 'DAY', set });
  world.setLayout(layout || { characters: {}, props: [] }, characters || []);
  world.setLighting(renderer, layout?.lighting, () => { cache.clear(); });
  applyKey(cam, key, aspect);
  cam.layers.set(0);
  world.prepareProjection(renderer);
  renderer.render(world.scene, cam);
  const grade = look.grade && look.grade !== 'none' ? look.grade : look.mono ? 'grayscale(1) contrast(1.15)' : null;
  if (grade) {
    gray.width = width; gray.height = h;
    const g = gray.getContext('2d');
    g.filter = grade;
    g.drawImage(renderer.domElement, 0, 0);
    return gray.toDataURL('image/jpeg', 0.82);
  }
  return renderer.domElement.toDataURL('image/jpeg', 0.82);
}

// ---- cache + queue so lists of thumbnails don't freeze the UI
const cache = new Map();
const pending = new Map();
let queue = [];
let running = false;
function pump() {
  if (running) return;
  running = true;
  const step = () => {
    const t0 = performance.now();
    while (queue.length && performance.now() - t0 < 24) {
      const { key, args } = queue.shift();
      try {
        const url = renderFrame(args);
        cache.set(key, url);
        if (cache.size > 800) cache.delete(cache.keys().next().value);
        (pending.get(key) || []).forEach((fn) => fn(url));
      } catch (e) { console.error(e); }
      pending.delete(key);
    }
    if (queue.length) setTimeout(step, 0); else running = false;
  };
  setTimeout(step, 0);
}
export function requestFrame(args) {
  const key = JSON.stringify([args.scene?.intExt, args.scene?.time, args.layout, args.characters?.map((c) => [c.id, c.name, c.color, characterModel(c)]), args.look.id + (args.look.palette || []).join(''), args.aspect, args.key, args.width, liteJSON(args.set)]);
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  const bodies = (args.characters || []).filter((c) => args.layout?.characters?.[c.id]).map((c) => characterModel(c)).filter((m) => m.kind !== 'file').map((m) => m.body);
  return Promise.all([preload(modelIdsFor(args)), preloadMannequins(bodies), preloadProjections(args.set)]).then(() => new Promise((resolve) => {
    if (!pending.has(key)) { pending.set(key, []); queue.push({ key, args }); pump(); }
    pending.get(key).push(resolve);
  }));
}

// Lookbook: the same small outdoor scene for every look, framed so the key light, palette, haze and grade read clearly
const LB_CHARS = [
  { id: 'lb-a', name: '', color: '#8a5a44', model: { kind: 'mannequin', body: 'woman' } },
  { id: 'lb-b', name: '', color: '#3d4b63', model: { kind: 'mannequin', body: 'man' } },
];
const LB_SET = { terrain: { ground: 'grass', roughness: 0.35, size: 90, seed: 4, features: [{ type: 'path', points: [[-2, 30], [0.2, 0], [5, -40]], width: 2.2 }, { type: 'hill', x: -26, z: -40, radius: 26, height: 9 }, { type: 'hill', x: 24, z: -48, radius: 30, height: 12 }] },
  props: [{ id: 'lb1', type: 'lamp', x: 2.4, z: -1.8, rot: 0 }, { id: 'lb2', type: 'tree', x: -3.4, z: -3.6, rot: 0 }, { id: 'lb3', type: 'tree', x: -7, z: -12, rot: 0 }, { id: 'lb4', type: 'car', x: 5.2, z: -7.5, rot: 0.5 }, { id: 'lb5', type: 'bench', x: -1.6, z: -2.4, rot: 0.3 }, { id: 'lb6', type: 'tree', x: 9, z: -16, rot: 0 }] };
export const lookTime = (look) => (['night-city', 'neon', 'moonlight'].includes(look?.env) ? 'NIGHT' : ['golden', 'sunset', 'blue-hour'].includes(look?.env) ? 'DUSK' : 'DAY');
export function lookbookArgs(look, { aspect = 16 / 9, width = 320, close = false } = {}) {
  const layout = {
    characters: { 'lb-a': { x: -0.45, z: 0.7, rot: 0.75, pose: 'stand' }, 'lb-b': { x: 1.05, z: -0.9, rot: -0.55, pose: 'stand' } },
    props: [],
    // at night a street lamp and a cool edge light do the work, like they would on a real night exterior
    lighting: { env: { preset: look.env || 'look', background: false, intensity: 0.55 }, lookLights: 1,
      lights: lookTime(look) === 'NIGHT' ? [{ id: 'lb-lamp', type: 'point', name: 'Street lamp', x: 2.4, y: 1.8, z: -1.8, color: look.key || '#ffc27a', intensity: 1.6, shadows: false },
        { id: 'lb-rim', type: 'spot', name: 'Edge', x: -1.8, y: 3.2, z: -4.2, tx: 0.3, ty: 1.4, tz: -0.1, color: look.fill || '#7fb0ff', intensity: 1.3, angle: 40, shadows: false }] : [] },
  };
  const key = close ? { pos: [0.12, 1.6, 2.3], target: [-0.42, 1.43, 0.7], lens: 45, roll: 0 } : { pos: [0.7, 1.5, 4.6], target: [0.2, 1.25, -0.6], lens: 32, roll: 0 };
  return { scene: { intExt: 'EXT', time: lookTime(look), id: 'lookbook' }, layout, characters: LB_CHARS, look, aspect, key, width, set: LB_SET };
}

// Lighting previews: a figure with a matte ball and a chrome ball, lit by an environment or a lighting setup
const LP_CHAR = { id: 'lp', name: '', color: '#c9c9c9', model: { kind: 'mannequin', body: 'man' } };
const LP_LOOK = { id: 'lp', palette: ['#777', '#666', '#888', '#555', '#999'], sky: ['#16181d', '#2a2e36'], key: '#ffffff', fill: '#9aa3b5', ambient: 0.35, fog: '#222', ground: '#3a3d44', prompt: '' };
const LP_GROUND = { terrain: { ground: 'rock', roughness: 0, size: 60, seed: 2, features: [] } };
export function lightingPreviewArgs({ env, setup, buildSetup, look, hdriId, width = 220 }) {
  const lights = setup && buildSetup ? buildSetup(setup, [0, 1.4, 0], [0.2, 1.55, 3]) : null;
  const preset = env || 'look';
  const layout = { characters: { lp: { x: 0, z: 0, rot: 0.25, pose: 'stand' } }, props: setup ? [] : [{ id: 'b1', type: 'ball', x: -0.75, z: 0.25, rot: 0 }, ...(preset === 'look' ? [] : [{ id: 'b2', type: 'chromeball', x: 0.75, z: 0.25, rot: 0 }])],
    lighting: { env: { preset, hdriId, background: !setup && preset !== 'look', intensity: 1 }, lookLights: lights ? lights.lookLights * 0.6 : preset !== 'look' ? 0.15 : 1, lights: lights?.lights || [] } };
  const key = setup ? { pos: [0.28, 1.64, 1.45], target: [0, 1.56, 0], lens: 50, roll: 0 } : { pos: [0, 1.25, 3.1], target: [0, 1.0, 0], lens: 32, roll: 0 };
  const lk = look && preset === 'look' && !setup ? look : LP_LOOK;
  return { scene: { intExt: setup ? 'INT' : 'EXT', time: setup ? 'NIGHT' : lk === LP_LOOK ? 'DAY' : lookTime(lk), id: 'lp' }, layout, characters: [LP_CHAR], look: lk, aspect: 4 / 3, key, width, set: setup ? { room: { w: 5, d: 5, h: 3 } } : LP_GROUND };
}

export function shotFrameArgs(project, shot, which = 'start', width = 384, override) {
  const scene = project.scenes.find((s) => s.id === shot.sceneId);
  const camState = override || shot.camera;
  const t = typeof which === 'number' ? which : which === 'end' ? 1 : 0;
  return {
    scene, layout: { ...layoutAt(shotLayout(project, shot), shot, t), lighting: sceneLighting(project, shot.sceneId) }, characters: project.bible.characters,
    look: lookById(project.direction.look), aspect: aspectValue(project.direction.aspect),
    key: typeof which === 'number' ? sampleCamera({ ...camState, handheld: 0 }, which) : camState[which] || camState.start, width,
    set: locationSet(project, shot.sceneId),
  };
}

export function useFrame(args) {
  const [url, setUrl] = useState(null);
  const sig = args ? JSON.stringify([args.layout, args.key, args.look?.id + (args.look?.palette || []).join(''), args.aspect, args.scene?.id, args.scene?.time, args.characters?.map((c) => [c.id, c.color, characterModel(c)]), args.width, liteJSON(args.set)]) : '';
  useEffect(() => {
    if (!args) return;
    let alive = true;
    requestFrame(args).then((u) => alive && setUrl(u));
    return () => { alive = false; };
  }, [sig]);
  return url;
}

// Where each character sits in the frame at the start of the shot (used to write composition into prompts)
export function analyzeFrame(project, shot, which = 'start') {
  const t = typeof which === 'number' ? which : which === 'end' ? 1 : 0;
  const layout = layoutAt(shotLayout(project, shot), shot, t);
  if (!layout) return [];
  const c = new THREE.PerspectiveCamera();
  const camKey = typeof which === 'number' ? sampleCamera({ ...shot.camera, handheld: 0 }, which) : shot.camera[which];
  which = 'k'; shot = { ...shot, camera: { ...shot.camera, k: camKey } };
  applyKey(c, camKey, aspectValue(project.direction.aspect));
  const out = [];
  for (const [id, p] of Object.entries(layout.characters || {})) {
    const ch = project.bible.characters.find((x) => x.id === id);
    if (!ch) continue;
    const pp = typeof p.pose === 'object' ? p.pose.ground : p.pose;
    const hy = pp === 'lie' ? 0.2 : ['sit', 'kneel', 'crouch'].includes(pp) ? 1.1 : pp === 'sit-floor' ? 0.8 : 1.6;
    const hk = (heightsOf(project)[id] || 1.75) / 1.75;
    const gy = groundFor(project, shot.sceneId)?.(p.x, p.z) || 0;
    const head = new THREE.Vector3(p.x, gy + hy * hk, p.z).project(c);
    const feet = new THREE.Vector3(p.x, gy + 0.05, p.z).project(c);
    const mid = new THREE.Vector3(p.x, gy + 1.1 * hk, p.z).project(c);
    const inFront = head.z < 1 && head.z > -1;
    // in frame if the head, the body or (an over-the-shoulder) the edge of a shoulder or of the head is on screen
    const rx = Math.cos(p.rot || 0), rz = -Math.sin(p.rot || 0);
    const edges = [[0.2, 1.42], [-0.2, 1.42], [0.09, hy], [-0.09, hy]].map(([w, y]) => new THREE.Vector3(p.x + rx * w * hk, gy + (y === hy ? hy : y * (hy / 1.6)) * hk, p.z + rz * w * hk).project(c));
    const on = (v) => v.z < 1 && v.z > -1 && Math.abs(v.x) < 1.02 && Math.abs(v.y) < 1.05;
    const visible = inFront && ((Math.abs(head.x) < 1.05 && Math.abs(head.y) < 1.1) || (Math.abs(mid.x) < 1.05 && Math.abs(mid.y) < 1.1) || edges.some(on));
    const dist = Math.hypot(p.x - shot.camera[which].pos[0], p.z - shot.camera[which].pos[2]);
    // which way the character faces relative to the camera
    const toCam = Math.atan2(shot.camera[which].pos[0] - p.x, shot.camera[which].pos[2] - p.z);
    let rel = ((toCam - (p.rot || 0)) * 180) / Math.PI;
    rel = ((rel % 360) + 540) % 360 - 180;
    const facing = Math.abs(rel) < 35 ? 'facing camera' : Math.abs(rel) > 145 ? 'back to camera' : 'in profile';
    const pid = typeof p.pose === 'object' ? (p.pose.custom ? 'custom' : p.pose.ground) : p.pose;
    const pz = pid === 'custom' ? poseLabel(p.pose) : pid && pid !== 'stand' && !String(pid).startsWith('clip:') ? poseById(pid).phrase : '';
    out.push({ id, name: ch.name, x: head.x, y: head.y, visible, dist, facing, pose: pz, height: Math.abs(head.y - feet.y) });
  }
  return out.sort((a, b) => a.dist - b.dist);
}
