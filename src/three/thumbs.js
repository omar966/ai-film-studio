// Offscreen renderer for shot thumbnails and visual option galleries, plus frame analysis for prompts.
import * as THREE from 'three';
import { useEffect, useState } from 'react';
import { World, applyKey } from './world.js';
import { lookById, aspectValue } from '../film/vocab.js';
import { preload, modelIdsFor } from './models.js';
import { poseById } from './rig.js';
import { layoutAt } from '../film/anim.js';
import { sampleCamera } from '../film/camera.js';
import { sceneLighting, locationSet, heightsOf } from './lighting.js';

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
  renderer.render(world.scene, cam);
  if (look.mono) {
    gray.width = width; gray.height = h;
    const g = gray.getContext('2d');
    g.filter = 'grayscale(1) contrast(1.15)';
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
  const key = JSON.stringify([args.scene?.intExt, args.scene?.time, args.layout, args.characters?.map((c) => [c.id, c.name, c.color, c.model, c.description?.length]), args.look.id + (args.look.palette || []).join(''), args.aspect, args.key, args.width, args.set]);
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  return preload(modelIdsFor(args)).then(() => new Promise((resolve) => {
    if (!pending.has(key)) { pending.set(key, []); queue.push({ key, args }); pump(); }
    pending.get(key).push(resolve);
  }));
}

export function shotFrameArgs(project, shot, which = 'start', width = 384, override) {
  const scene = project.scenes.find((s) => s.id === shot.sceneId);
  const camState = override || shot.camera;
  const t = typeof which === 'number' ? which : which === 'end' ? 1 : 0;
  return {
    scene, layout: project.layouts[shot.sceneId] && { ...layoutAt(project.layouts[shot.sceneId], shot, t), lighting: sceneLighting(project, shot.sceneId) }, characters: project.bible.characters,
    look: lookById(project.direction.look), aspect: aspectValue(project.direction.aspect),
    key: typeof which === 'number' ? sampleCamera({ ...camState, handheld: 0 }, which) : camState[which] || camState.start, width,
    set: locationSet(project, shot.sceneId),
  };
}

export function useFrame(args) {
  const [url, setUrl] = useState(null);
  const sig = args ? JSON.stringify([args.layout, args.key, args.look?.id + (args.look?.palette || []).join(''), args.aspect, args.scene?.id, args.scene?.time, args.characters?.map((c) => [c.id, c.color, c.model, c.description?.length]), args.width, args.set]) : '';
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
  const layout = layoutAt(project.layouts[shot.sceneId], shot, t);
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
    const head = new THREE.Vector3(p.x, hy * hk, p.z).project(c);
    const feet = new THREE.Vector3(p.x, 0.05, p.z).project(c);
    const mid = new THREE.Vector3(p.x, 1.1, p.z).project(c);
    const inFront = head.z < 1 && head.z > -1;
    const visible = inFront && ((Math.abs(head.x) < 1.05 && Math.abs(head.y) < 1.1) || (Math.abs(mid.x) < 1.05 && Math.abs(mid.y) < 1.1));
    const dist = Math.hypot(p.x - shot.camera[which].pos[0], p.z - shot.camera[which].pos[2]);
    // which way the character faces relative to the camera
    const toCam = Math.atan2(shot.camera[which].pos[0] - p.x, shot.camera[which].pos[2] - p.z);
    let rel = ((toCam - (p.rot || 0)) * 180) / Math.PI;
    rel = ((rel % 360) + 540) % 360 - 180;
    const facing = Math.abs(rel) < 35 ? 'facing camera' : Math.abs(rel) > 145 ? 'back to camera' : 'in profile';
    const pid = typeof p.pose === 'object' ? p.pose.ground : p.pose;
    const pz = pid && pid !== 'stand' && !String(pid).startsWith('clip:') ? poseById(pid).phrase : '';
    out.push({ id, name: ch.name, x: head.x, y: head.y, visible, dist, facing, pose: pz, height: Math.abs(head.y - feet.y) });
  }
  return out.sort((a, b) => a.dist - b.dist);
}
