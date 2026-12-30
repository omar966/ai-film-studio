// Lighting: environment (procedural HDRI presets or your own HDRI), editable lights, and lighting setups.
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { api } from '../api.js';
import { terrainHeight } from './terrain.js';
import { bodyType, characterModel } from './rig.js';

let rectInit = false;

// Everything a scene's location contributes to the 3D world: an uploaded/generated set model, room size and set dressing.
export const locationSet = (project, sceneId) => {
  const sc = project.scenes.find((s) => s.id === sceneId);
  const loc = project.bible.locations.find((l) => l.id === sc?.locationId);
  if (!loc) return null;
  const st = loc.set || {};
  if (!loc.setModel && !st.props?.length && !st.w && !st.terrain && !st.projectors?.length && !st.atmo && !st.scatter?.length && !st.lights?.length) return null;
  return { ...(loc.setModel || {}), room: st.w ? { w: st.w, d: st.d, h: st.h || 3.2 } : undefined, props: st.props || [], terrain: st.terrain || null, backdrop: loc.backdrop || null, fog: st.fog ?? 1, projectors: st.projectors?.length ? st.projectors : undefined, ...setExtras(st, atmoFits(project, loc, sc)) };
};
export const setExtras = (st, sky = true) => ({ ...(st.atmo && sky ? { atmo: st.atmo } : {}), ...(st.scatter?.length ? { scatter: st.scatter } : {}), ...(st.lights?.length ? { lights: st.lights } : {}), ...(st.surfaces ? { surfaces: st.surfaces } : {}) });
// A location's own sky is made for one time of day. It is used in every scene there, unless the script sets scenes
// at different times: then only in the scenes at its own time (the others keep the look's light).
const bucket = (t = '') => (/NIGHT|EVENING|MIDNIGHT/i.test(t) ? 'night' : /DAWN|SUNRISE|MORNING/i.test(t) ? 'dawn' : /DUSK|SUNSET|MAGIC/i.test(t) ? 'dusk' : 'day');
function atmoFits(project, loc, scene) {
  if (!loc.set?.atmo) return false;
  const times = new Set(project.scenes.filter((s) => s.locationId === loc.id).map((s) => bucket(s.time)));
  return times.size < 2 || !times.has(loc.set.atmo.time) || bucket(scene.time) === loc.set.atmo.time;
}
// Ground height function for a scene's location (terrain), or null on flat ground
export const groundFor = (project, sceneId) => { const t = locationSet(project, sceneId)?.terrain; return t ? (x, z) => terrainHeight(t, x, z) : null; };
export const withGround = (project, sceneId, layout) => { const g = groundFor(project, sceneId); return g && layout ? { ...layout, groundAt: g } : layout; };
export const heightsOf = (project) => Object.fromEntries(project.bible.characters.map((c) => { const m = characterModel(c); return [c.id, m.height || bodyType(m.body).height]; }));
export const sceneLighting = (project, sceneId) => project.layouts[sceneId]?.lighting || { env: { preset: project.direction.envPreset || 'look' }, lookLights: 1, lights: [] };

// Procedural equirectangular environments (no downloads needed). Each draws sky, ground and light sources.
export const ENV_PRESETS = [
  { id: 'look', label: 'From the look', hint: 'Sky and light from the art direction' },
  { id: 'studio', label: 'Studio', sky: ['#2a2d33', '#3a3e46'], ground: '#1c1d20', lights: [{ u: 0.25, v: 0.3, r: 0.09, c: '#ffffff', k: 6, box: true }, { u: 0.75, v: 0.35, r: 0.07, c: '#f3f6ff', k: 3, box: true }, { u: 0.5, v: 0.08, r: 0.12, c: '#ffffff', k: 2.5, box: true }], phrase: 'soft studio lighting with large softboxes' },
  { id: 'noon', label: 'Clear noon', sky: ['#3d7fd6', '#bfe0ff'], ground: '#6d6550', lights: [{ u: 0.3, v: 0.12, r: 0.03, c: '#fffbe8', k: 40 }], phrase: 'bright midday sun, crisp shadows' },
  { id: 'golden', label: 'Golden hour', sky: ['#5a6fa8', '#ffb46b'], ground: '#5c4630', lights: [{ u: 0.2, v: 0.44, r: 0.04, c: '#ffb15c', k: 30 }], phrase: 'low golden-hour sun, long warm shadows' },
  { id: 'sunset', label: 'Sunset', sky: ['#2a2350', '#ff6a3d'], ground: '#2d1f22', lights: [{ u: 0.65, v: 0.48, r: 0.05, c: '#ff7a3d', k: 22 }], phrase: 'fiery sunset backlight, deep orange and purple sky' },
  { id: 'overcast', label: 'Overcast', sky: ['#8c949c', '#d4d8dc'], ground: '#55575a', lights: [{ u: 0.5, v: 0.1, r: 0.35, c: '#ffffff', k: 1.5 }], phrase: 'flat overcast daylight, soft shadowless light' },
  { id: 'blue-hour', label: 'Blue hour', sky: ['#0d1b3d', '#5872a8'], ground: '#1a1f2b', lights: [{ u: 0.8, v: 0.47, r: 0.08, c: '#8fa6ff', k: 4 }], phrase: 'cool blue-hour twilight' },
  { id: 'night-city', label: 'Night city', sky: ['#05060c', '#1b1630'], ground: '#0b0b10', lights: [{ u: 0.15, v: 0.46, r: 0.03, c: '#ff9f43', k: 12 }, { u: 0.4, v: 0.47, r: 0.025, c: '#3dd6ff', k: 10 }, { u: 0.62, v: 0.45, r: 0.03, c: '#ff3d9a', k: 10 }, { u: 0.85, v: 0.46, r: 0.02, c: '#ffe08a', k: 12 }], phrase: 'night city, sodium and neon practical lights' },
  { id: 'moonlight', label: 'Moonlight', sky: ['#03050c', '#18223a'], ground: '#06080c', lights: [{ u: 0.7, v: 0.18, r: 0.02, c: '#cfe0ff', k: 14 }], phrase: 'cold moonlight, deep blue shadows' },
  { id: 'interior-warm', label: 'Warm interior', sky: ['#3a2a1e', '#6e4c31'], ground: '#2a1d14', lights: [{ u: 0.3, v: 0.4, r: 0.05, c: '#ffc27a', k: 10 }, { u: 0.75, v: 0.42, r: 0.04, c: '#ffd9a0', k: 6 }], phrase: 'warm tungsten practical lamps' },
  { id: 'neon', label: 'Neon club', sky: ['#120016', '#2a0035'], ground: '#0a0010', lights: [{ u: 0.2, v: 0.35, r: 0.06, c: '#ff2bd6', k: 12 }, { u: 0.7, v: 0.35, r: 0.06, c: '#20e3ff', k: 12 }], phrase: 'saturated magenta and cyan neon' },
  { id: 'forest', label: 'Forest', sky: ['#4f7a5a', '#cfe3c0'], ground: '#2b3a23', lights: [{ u: 0.4, v: 0.2, r: 0.04, c: '#fff4d0', k: 14 }], phrase: 'dappled light through a forest canopy' },
];

function drawEnv(preset) {
  const W = 1024, H = 512;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, H / 2);
  sky.addColorStop(0, preset.sky[0]); sky.addColorStop(1, preset.sky[1]);
  g.fillStyle = sky; g.fillRect(0, 0, W, H / 2);
  const gr = g.createLinearGradient(0, H / 2, 0, H);
  gr.addColorStop(0, preset.ground); gr.addColorStop(1, '#000000');
  g.fillStyle = gr; g.fillRect(0, H / 2, W, H / 2);
  return c;
}

// Float data so light sources are much brighter than the sky (real HDR behaviour).
function envTexture(preset) {
  const c = drawEnv(preset);
  const W = c.width, H = c.height;
  const px = c.getContext('2d').getImageData(0, 0, W, H).data;
  const data = new Float32Array(W * H * 4);
  const toLin = (v) => Math.pow(v / 255, 2.2);
  for (let i = 0; i < W * H; i++) { data[i * 4] = toLin(px[i * 4]); data[i * 4 + 1] = toLin(px[i * 4 + 1]); data[i * 4 + 2] = toLin(px[i * 4 + 2]); data[i * 4 + 3] = 1; }
  for (const L of preset.lights || []) {
    const col = new THREE.Color(L.c);
    const cx = L.u * W, cy = L.v * H, rx = L.r * W, ry = L.r * H * (L.box ? 0.6 : 1);
    for (let y = Math.max(0, Math.floor(cy - ry * 2)); y < Math.min(H, cy + ry * 2); y++) {
      for (let x = Math.floor(cx - rx * 2); x < cx + rx * 2; x++) {
        const xx = ((x % W) + W) % W;
        const d = L.box ? Math.max(Math.abs(x - cx) / rx, Math.abs(y - cy) / ry) : Math.hypot((x - cx) / rx, (y - cy) / ry);
        const f = d < 1 ? 1 : Math.max(0, 1 - (d - 1) * 1.5) ** 2 * 0.25;
        if (f <= 0) continue;
        const o = (y * W + xx) * 4;
        data[o] += col.r * L.k * f; data[o + 1] += col.g * L.k * f; data[o + 2] += col.b * L.k * f;
      }
    }
  }
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  return tex;
}

const hdriCache = new Map(); // id -> Promise<texture>
export function loadHdri(id) {
  if (hdriCache.has(id)) return hdriCache.get(id);
  const p = (async () => {
    const list = await api.listModels();
    const meta = list.find((m) => m.id === id);
    const bytes = await api.readModel(id);
    if (!meta || !bytes) throw new Error('HDRI not found');
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    let tex;
    if (meta.ext === 'hdr') { const d = new HDRLoader().parse(buf); tex = new THREE.DataTexture(d.data, d.width, d.height, THREE.RGBAFormat, d.type); }
    else if (meta.ext === 'exr') { const d = new EXRLoader().parse(buf); tex = new THREE.DataTexture(d.data, d.width, d.height, d.format || THREE.RGBAFormat, d.type); }
    else {
      const url = URL.createObjectURL(new Blob([buf]));
      tex = await new THREE.TextureLoader().loadAsync(url);
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.needsUpdate = true;
    return tex;
  })();
  hdriCache.set(id, p);
  return p;
}
const hdriReady = new Map();

const pmremCache = new WeakMap(); // renderer -> Map(key -> { env, bg })
export function environmentFor(renderer, env, onReady) {
  if (!env || !env.preset || env.preset === 'look') return null;
  let m = pmremCache.get(renderer);
  if (!m) { m = new Map(); pmremCache.set(renderer, m); }
  const key = env.preset === 'hdri' ? `hdri:${env.hdriId}` : env.preset;
  if (m.has(key)) return m.get(key);
  let src;
  if (env.preset === 'hdri') {
    if (!env.hdriId) return null;
    src = hdriReady.get(env.hdriId);
    if (!src) { loadHdri(env.hdriId).then((t) => { hdriReady.set(env.hdriId, t); onReady?.(); }).catch(() => {}); return null; }
  } else {
    const preset = ENV_PRESETS.find((p) => p.id === env.preset);
    if (!preset) return null;
    src = envTexture(preset);
  }
  const gen = new THREE.PMREMGenerator(renderer);
  const out = { env: gen.fromEquirectangular(src).texture, bg: src };
  gen.dispose();
  m.set(key, out);
  return out;
}

// ---- editable lights
export const LIGHT_TYPES = [
  { id: 'spot', label: 'Spot' }, { id: 'point', label: 'Point / practical' }, { id: 'area', label: 'Soft panel' }, { id: 'sun', label: 'Sun / moon' },
];

export function makeLight(L) {
  const g = new THREE.Group();
  g.userData = { kind: 'light', id: L.id };
  const color = new THREE.Color(L.color || '#ffffff');
  const I = L.intensity ?? 1;
  let light;
  if (L.type === 'spot') {
    light = new THREE.SpotLight(color, I * 60, 0, ((L.angle || 35) * Math.PI) / 180, L.softness ?? 0.4, 2);
    light.castShadow = L.shadows !== false;
  } else if (L.type === 'point') {
    light = new THREE.PointLight(color, I * 25, 0, 2);
    light.castShadow = !!L.shadows;
  } else if (L.type === 'area') {
    if (!rectInit) { RectAreaLightUniformsLib.init(); rectInit = true; }
    light = new THREE.RectAreaLight(color, I * 6, L.width || 1.5, L.height || 1.5);
  } else {
    light = new THREE.DirectionalLight(color, I * 2.5);
    light.castShadow = L.shadows !== false;
    Object.assign(light.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 0.5, far: 80 });
  }
  if (light.shadow) { light.shadow.mapSize.set(1024, 1024); light.shadow.bias = -0.0005; }
  g.add(light);
  g.userData.light = light;
  // gizmo (director view only, layer 1)
  const gm = new THREE.MeshBasicMaterial({ color, toneMapped: false });
  const giz = L.type === 'area' ? new THREE.Mesh(new THREE.PlaneGeometry(L.width || 1.5, L.height || 1.5), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false, transparent: true, opacity: 0.8 }))
    : L.type === 'sun' ? new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), gm)
      : L.type === 'spot' ? new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.28, 16, 1, true), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, toneMapped: false }))
        : new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 12), gm);
  if (L.type === 'spot') giz.rotation.x = -Math.PI / 2;
  giz.userData = { kind: 'light', id: L.id };
  giz.layers.set(1);
  const holder = new THREE.Group(); holder.add(giz); holder.layers.set(1);
  g.add(holder);
  g.userData.gizmo = holder;
  return g;
}

export function placeLight(obj, L) {
  obj.position.set(L.x, L.y, L.z);
  const light = obj.userData.light;
  const tgt = new THREE.Vector3(L.tx ?? 0, L.ty ?? 1.2, L.tz ?? 0);
  if (light.target) { light.target.position.copy(tgt); if (!light.target.parent) obj.parent?.add(light.target); light.target.updateMatrixWorld(); }
  obj.userData.gizmo.lookAt(tgt);
  if (light.isRectAreaLight) light.lookAt(tgt);
}

// ---- lighting setups around a subject, relative to the camera
const v3 = (a) => new THREE.Vector3(...a);
export const LIGHT_SETUPS = [
  { id: 'three-point', label: 'Three-point', hint: 'Key, fill and rim: classic and clean' },
  { id: 'rembrandt', label: 'Rembrandt', hint: 'High side key, a triangle of light on the cheek' },
  { id: 'split', label: 'Split', hint: 'Half the face lit, half in shadow' },
  { id: 'silhouette', label: 'Silhouette', hint: 'Strong backlight, subject in shadow' },
  { id: 'low-key', label: 'Low key', hint: 'One hard source, deep shadows (noir)' },
  { id: 'high-key', label: 'High key', hint: 'Bright, soft and even (comedy, commercial)' },
  { id: 'practical', label: 'Practical lamp', hint: 'A warm lamp in the scene motivates the light' },
  { id: 'moonlight', label: 'Moonlight', hint: 'Cool, dim, from high behind' },
  { id: 'neon', label: 'Neon', hint: 'Coloured light from both sides' },
];

export function buildSetup(id, subject, camPos) {
  const S = v3(subject); S.y = 1.4;
  const C = v3(camPos); C.y = S.y;
  const toCam = C.clone().sub(S).setY(0).normalize();
  const left = new THREE.Vector3(toCam.z, 0, -toCam.x); // frame left as seen from the camera
  const at = (side, front, up, dist) => S.clone().add(left.clone().multiplyScalar(side * dist)).add(toCam.clone().multiplyScalar(front * dist)).add(new THREE.Vector3(0, up, 0));
  const L = (type, name, p, color, intensity, extra = {}) => ({ id: Math.random().toString(36).slice(2, 9), type, name, x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), tx: +S.x.toFixed(2), ty: 1.3, tz: +S.z.toFixed(2), color, intensity, ...extra });
  switch (id) {
    case 'three-point': return { lookLights: 0.35, lights: [L('spot', 'Key', at(0.75, 0.75, 1.2, 3), '#fff1de', 1.2), L('area', 'Fill', at(-0.9, 0.6, 0.2, 2.8), '#dfe8ff', 0.5), L('spot', 'Rim', at(-0.4, -1, 1.4, 3), '#ffffff', 1.1, { angle: 25 })] };
    case 'rembrandt': return { lookLights: 0.25, lights: [L('spot', 'Key', at(0.95, 0.45, 1.6, 2.6), '#ffe8cc', 1.4, { angle: 30 }), L('area', 'Fill', at(-1, 0.7, 0, 3), '#cfd8ff', 0.15)] };
    case 'split': return { lookLights: 0.15, lights: [L('spot', 'Key', at(1, 0, 0.3, 2.5), '#fff4e6', 1.5, { angle: 28 })] };
    case 'silhouette': return { lookLights: 0.1, lights: [L('spot', 'Backlight', at(0, -1, 1, 4), '#ffffff', 3, { angle: 40 }), L('area', 'Bounce', at(0, -1.2, 0.5, 4.5), '#c9d6ff', 1.2, { width: 3, height: 2 })] };
    case 'low-key': return { lookLights: 0.08, lights: [L('spot', 'Hard key', at(0.9, 0.3, 1.8, 2.8), '#ffe2b8', 1.8, { angle: 22, softness: 0.1 })] };
    case 'high-key': return { lookLights: 0.9, lights: [L('area', 'Key', at(0.5, 1, 0.8, 3), '#ffffff', 1.2, { width: 2.5, height: 2 }), L('area', 'Fill', at(-0.6, 1, 0.5, 3), '#ffffff', 0.9, { width: 2.5, height: 2 }), L('spot', 'Back', at(0, -1, 1.5, 3), '#ffffff', 0.8)] };
    case 'practical': return { lookLights: 0.2, lights: [L('point', 'Lamp', at(0.6, -0.2, 0.2, 1.4), '#ffb35c', 0.9, { shadows: true })] };
    case 'moonlight': return { lookLights: 0.12, lights: [L('sun', 'Moon', at(-0.6, -0.8, 5, 6), '#9fb8ff', 0.6)] };
    case 'neon': return { lookLights: 0.15, lights: [L('point', 'Magenta', at(1, 0.2, 0.4, 1.6), '#ff2bd6', 1.1), L('point', 'Cyan', at(-1, 0.2, 0.4, 1.6), '#20e3ff', 1.1)] };
    default: return { lookLights: 1, lights: [] };
  }
}

// Describe the lighting in words for prompts
export function describeLighting(env, lights, subject, camPos) {
  const parts = [];
  const preset = ENV_PRESETS.find((p) => p.id === env?.preset);
  if (preset?.phrase) parts.push(preset.phrase);
  if (lights?.length && subject && camPos) {
    const S = v3(subject); const C = v3(camPos);
    const toCam = C.clone().sub(S).setY(0).normalize();
    const left = new THREE.Vector3(toCam.z, 0, -toCam.x);
    const sorted = [...lights].sort((a, b) => (b.intensity || 0) - (a.intensity || 0));
    sorted.slice(0, 3).forEach((L, i) => {
      const d = new THREE.Vector3(L.x - S.x, 0, L.z - S.z).normalize();
      const f = d.dot(toCam), l = d.dot(left);
      const dir = f < -0.5 ? 'from behind (rim light)' : Math.abs(l) > 0.7 ? `from frame ${l > 0 ? 'left' : 'right'}` : f > 0.6 ? 'from the front' : `from ${f > 0 ? 'front' : 'back'} ${l > 0 ? 'left' : 'right'}`;
      const c = new THREE.Color(L.color || '#fff'); const hsl = {}; c.getHSL(hsl);
      const tone = hsl.s < 0.15 ? 'white' : hsl.h < 0.11 || hsl.h > 0.92 ? 'warm' : hsl.h > 0.45 && hsl.h < 0.75 ? 'cool blue' : hsl.h > 0.75 ? 'magenta' : hsl.h > 0.11 && hsl.h < 0.2 ? 'warm amber' : 'green';
      const quality = L.type === 'area' ? 'soft' : L.type === 'spot' && (L.softness ?? 0.4) < 0.2 ? 'hard' : '';
      const role = i === 0 ? 'key light' : 'light';
      parts.push(`${[quality, tone].filter(Boolean).join(' ')} ${role} ${dir}`.trim());
    });
    const y = sorted[0] ? sorted[0].y - S.y : 0;
    if (y > 1.5) parts.push('high overhead angle on the key');
  }
  return parts.join(', ');
}
