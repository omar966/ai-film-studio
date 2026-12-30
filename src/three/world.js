// Builds the 3D previz world for a scene: set, light (from the art-direction look), mannequins, props.
import * as THREE from 'three';
import { buildCustom } from './shapes.js';
import { vfovDeg } from '../film/camera.js';
import { syncHeld, placeHeld } from './handProps.js';
import { buildMannequin, findRig, applyPose, bodyType, dirsOf, characterModel } from './rig.js';
import { getLoaded, loadModel, instantiate } from './models.js';
import { instantiateMannequin, loadMannequin, mannequinReady, mannequinFailed } from './mannequins.js';
import { environmentFor, makeLight, placeLight } from './lighting.js';
import { buildTerrain, terrainHeight } from './terrain.js';
import { Projection } from './projection.js';
import { skyTexture } from './sky.js';
import { buildScatter } from './scatter.js';

// JSON for change checks, with long strings (images, sculpt grids) shortened
export const liteJSON = (v) => JSON.stringify(v ?? null, (k, x) => (typeof x === 'string' && x.length > 200 ? `${x.length}:${x.slice(0, 48)}:${x.slice(-48)}` : k === 'live' ? undefined : x));
export const LABEL_LAYER = 1;   // only the director view sees labels and gizmos
const DEG = Math.PI / 180;

function gradientTexture(top, bottom) {
  const c = document.createElement('canvas'); c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, top); grd.addColorStop(1, bottom);
  g.fillStyle = grd; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function textSprite(text, color = '#ffffff') {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  g.font = 'bold 44px Inter, Segoe UI, sans-serif';
  const w = Math.ceil(g.measureText(text).width) + 40;
  c.width = w; c.height = 72;
  g.font = 'bold 44px Inter, Segoe UI, sans-serif';
  g.fillStyle = 'rgba(10,12,18,0.78)';
  g.beginPath(); g.roundRect(0, 0, w, 72, 20); g.fill();
  g.fillStyle = color; g.textBaseline = 'middle'; g.fillText(text, 20, 38);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(0.0042 * w, 0.0042 * 72, 1);
  s.renderOrder = 999;
  s.layers.set(LABEL_LAYER);
  return s;
}

const shade = (hex, k) => { const c = new THREE.Color(hex); c.multiplyScalar(k); return c; };

export { characterModel } from './rig.js';

// A posed character: group (placed by blocking) > body (model) + floor ring, facing arrow, label.
export function makeCharacter(info, pose = 'stand', onAsset) {
  const color = info?.color || '#cccccc';
  const model = characterModel(info);
  const g = new THREE.Group();
  let body = null, rig = null;
  if (model.kind === 'file') {
    const m = getLoaded(model.modelId);
    if (m) {
      body = instantiate(model.modelId, { height: model.height || bodyType(model.body).height, yaw: model.yaw || 0 });
      rig = findRig(body);
    } else loadModel(model.modelId).then((r) => r && !r.error && onAsset?.());
  }
  if (!body && model.kind === 'mannequin') {
    const bt = bodyType(model.body);
    body = instantiateMannequin(model.body, { color, height: model.height || bt.height, skin: info?.skin, hair: info?.hair, hunch: bt.hunch || 0 });
    if (body) rig = findRig(body);
    else if (!mannequinFailed(model.body)) loadMannequin(model.body).then((r) => r && onAsset?.());
  }
  if (!body) { body = buildMannequin(model.kind === 'mannequin' ? model.body : 'man', color, model.height); rig = findRig(body); }
  g.add(body);
  g.userData.body = body; g.userData.rig = rig;
  setPose(g, pose);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.37, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; ring.layers.set(LABEL_LAYER); g.add(ring);
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.2, 3), new THREE.MeshBasicMaterial({ color }));
  arrow.rotation.x = Math.PI / 2; arrow.position.set(0, 0.02, 0.48); arrow.layers.set(LABEL_LAYER); g.add(arrow);
  if (info?.name) { const l = textSprite(info.name, color); l.position.y = (body.userData.height || 1.75) + 0.27; g.add(l); }
  return g;
}

export function setPose(g, pose = 'stand') {
  const { body, rig } = g.userData;
  g.userData.pose = pose;
  if (String(pose).startsWith('clip:') && body.userData.animations?.length) {
    const [, name, t] = pose.split(':');
    const clip = body.userData.animations.find((a) => a.name === name) || body.userData.animations[0];
    const mixer = g.userData.mixer || (g.userData.mixer = new THREE.AnimationMixer(body.userData.inner || body));
    mixer.stopAllAction();
    mixer.clipAction(clip).play();
    mixer.setTime(Number(t || 0));
    placeHeld(g);
    return;
  }
  if (rig) applyPose(g, body, rig, pose && pose.custom ? { dirs: dirsOf(pose), ground: pose.ground || 'stand', twist: pose.twist || null } : pose);
  placeHeld(g);
}

export function makeProp(type, palette = ['#888', '#666', '#aaa']) {
  const g = new THREE.Group();
  const m1 = new THREE.MeshStandardMaterial({ color: new THREE.Color(palette[1] || '#777').lerp(new THREE.Color('#8a7a68'), 0.5), roughness: 0.8 });
  const m2 = new THREE.MeshStandardMaterial({ color: new THREE.Color(palette[2] || '#999').lerp(new THREE.Color('#5a5a5a'), 0.5), roughness: 0.7 });
  const box = (w, h, d, x, y, z, m = m1) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; g.add(o); return o; };
  const cyl = (rt, rb, h, x, y, z, m = m1, seg = 14) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
  switch (type) {
    case 'table': box(1.6, 0.06, 0.9, 0, 0.75, 0); for (const [x, z] of [[-0.72, -0.38], [0.72, -0.38], [-0.72, 0.38], [0.72, 0.38]]) box(0.06, 0.72, 0.06, x, 0.36, z, m2); break;
    case 'chair': box(0.48, 0.05, 0.48, 0, 0.46, 0); box(0.48, 0.5, 0.05, 0, 0.72, -0.22); for (const [x, z] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) box(0.04, 0.44, 0.04, x, 0.22, z, m2); break;
    case 'sofa': box(2.1, 0.45, 0.9, 0, 0.22, 0, m2); box(2.1, 0.5, 0.2, 0, 0.6, -0.35, m2); box(0.2, 0.3, 0.9, -0.95, 0.55, 0, m2); box(0.2, 0.3, 0.9, 0.95, 0.55, 0, m2); break;
    case 'bed': box(1.6, 0.45, 2.1, 0, 0.22, 0, m2); box(1.6, 0.9, 0.08, 0, 0.45, -1.05); box(1.5, 0.12, 0.45, 0, 0.5, -0.75, new THREE.MeshStandardMaterial({ color: '#ddd' })); break;
    case 'door': box(1.0, 2.1, 0.06, 0, 1.05, 0); box(1.12, 0.08, 0.1, 0, 2.12, 0, m2); break;
    case 'window': box(1.4, 1.1, 0.05, 0, 1.5, 0, new THREE.MeshStandardMaterial({ color: '#cfe8ff', emissive: '#7fa6c8', emissiveIntensity: 0.6, transparent: true, opacity: 0.85 })); box(1.5, 0.06, 0.1, 0, 0.95, 0, m2); break;
    case 'wall': box(4, 3, 0.15, 0, 1.5, 0); break;
    case 'box': box(0.8, 0.8, 0.8, 0, 0.4, 0); break;
    case 'car': {
      const paint = new THREE.MeshStandardMaterial({ color: palette[2] || '#556', metalness: 0.5, roughness: 0.35 });
      box(4.2, 0.65, 1.8, 0, 0.55, 0, paint); box(2.2, 0.6, 1.62, -0.2, 1.15, 0, new THREE.MeshStandardMaterial({ color: '#1a2230', metalness: 0.6, roughness: 0.2 }));
      for (const [x, z] of [[-1.35, -0.9], [1.35, -0.9], [-1.35, 0.9], [1.35, 0.9]]) { const w = cyl(0.34, 0.34, 0.24, x, 0.34, z, new THREE.MeshStandardMaterial({ color: '#111' }), 18); w.rotation.x = Math.PI / 2; }
      break;
    }
    case 'tree': cyl(0.12, 0.18, 2.2, 0, 1.1, 0, new THREE.MeshStandardMaterial({ color: '#5b4330' })); { const f = new THREE.Mesh(new THREE.IcosahedronGeometry(1.3, 1), new THREE.MeshStandardMaterial({ color: '#3f6b3a', flatShading: true })); f.position.y = 3; f.castShadow = true; g.add(f); } break;
    case 'lamp': cyl(0.02, 0.02, 1.5, 0, 0.75, 0, m2); cyl(0.2, 0.15, 0.05, 0, 0.02, 0, m2); { const b = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), new THREE.MeshStandardMaterial({ color: '#fff3c4', emissive: '#ffd27a', emissiveIntensity: 1.5 })); b.position.y = 1.55; g.add(b); } break;
    case 'pillar': cyl(0.3, 0.3, 3.5, 0, 1.75, 0, m2, 20); break;
    case 'counter': box(2.4, 0.9, 0.65, 0, 0.45, 0, m2); box(2.45, 0.05, 0.7, 0, 0.92, 0); break;
    case 'shelf': box(1.2, 2, 0.35, 0, 1, 0, m2); for (const y of [0.45, 0.95, 1.45]) box(1.15, 0.03, 0.33, 0, y, 0.01); break;
    case 'desk': box(1.4, 0.05, 0.7, 0, 0.74, 0); box(0.05, 0.72, 0.65, -0.65, 0.36, 0, m2); box(0.05, 0.72, 0.65, 0.65, 0.36, 0, m2); break;
    case 'bench': box(1.8, 0.06, 0.4, 0, 0.45, 0); box(0.08, 0.42, 0.35, -0.8, 0.21, 0, m2); box(0.08, 0.42, 0.35, 0.8, 0.21, 0, m2); break;
    case 'stairs': for (let i = 0; i < 8; i++) box(1.2, 0.18, 0.28, 0, 0.09 + i * 0.18, -i * 0.28, m2); break;
    case 'fence': for (let i = -2; i <= 2; i++) box(0.08, 1.1, 0.08, i * 0.75, 0.55, 0, m2); box(3.1, 0.08, 0.05, 0, 0.9, 0); box(3.1, 0.08, 0.05, 0, 0.4, 0); break;
    case 'rock': { const r = new THREE.Mesh(new THREE.DodecahedronGeometry(0.7, 0), new THREE.MeshStandardMaterial({ color: '#6d6a63', flatShading: true })); r.scale.set(1.3, 0.7, 1); r.position.y = 0.4; r.castShadow = true; g.add(r); } break;
    case 'ball': { const b = new THREE.Mesh(new THREE.SphereGeometry(0.22, 32, 24), new THREE.MeshStandardMaterial({ color: '#9a9a9a', roughness: 0.85 })); b.position.y = 1.15; b.castShadow = true; g.add(b); cyl(0.02, 0.02, 0.95, 0, 0.47, 0, m2); } break;
    case 'chromeball': { const b = new THREE.Mesh(new THREE.SphereGeometry(0.22, 32, 24), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.04, metalness: 1 })); b.position.y = 1.15; b.castShadow = true; g.add(b); cyl(0.02, 0.02, 0.95, 0, 0.47, 0, m2); } break;
    case 'tv': box(1.2, 0.7, 0.06, 0, 1.2, 0, new THREE.MeshStandardMaterial({ color: '#111', emissive: '#223', roughness: 0.2 })); break;
    case 'railing': for (let i = -3; i <= 3; i++) cyl(0.025, 0.025, 1.05, i * 0.5, 0.52, 0, m2, 8); box(3.1, 0.05, 0.06, 0, 1.05, 0, m2); break;
    default: box(0.8, 0.8, 0.8, 0, 0.4, 0);
  }
  return g;
}

function placeholderProp() {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: '#667', wireframe: true }));
  m.position.y = 0.5; g.add(m);
  return g;
}

export function timeOfDay(time = '') {
  const t = time.toUpperCase();
  if (/NIGHT|EVENING|MIDNIGHT/.test(t)) return 'night';
  if (/DAWN|SUNRISE|MORNING/.test(t)) return 'dawn';
  if (/DUSK|SUNSET|MAGIC/.test(t)) return 'dusk';
  return 'day';
}

export class World {
  constructor() {
    this.scene = new THREE.Scene();
    this.chars = new Map();
    this.props = new Map();
    this.setGroup = new THREE.Group();
    this.dynGroup = new THREE.Group();
    this.scene.add(this.setGroup, this.dynGroup);
    this.key = new THREE.DirectionalLight('#ffffff', 2);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    Object.assign(this.key.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 0.5, far: 60 });
    this.fill = new THREE.DirectionalLight('#ffffff', 0.6);
    this.hemi = new THREE.HemisphereLight('#ffffff', '#444444', 1);
    this.scene.add(this.key, this.key.target, this.fill, this.hemi);
    this.sig = '';
    this.lightGroup = new THREE.Group();
    this.scene.add(this.lightGroup);
    this.backdropTex = new Map();
    this.lights = new Map();
    this.lookLevels = { key: 1, fill: 1, hemi: 1 };
  }

  // set + lighting depend on look + interior/exterior + time
  setEnvironment({ look, intExt = 'INT', time = 'DAY', set = null }) {
    this.setLights = set?.lights || []; // the location's own lamps, drawn by setLighting
    const room = set?.room || { w: 14, d: 14, h: 3.4 };
    const setReady = set?.modelId ? !!getLoaded(set.modelId) : false;
    if (set?.modelId && !setReady) loadModel(set.modelId).then((r) => r && !r.error && this.onAsset?.());
    const propsReady = (set?.props || []).every((p) => p.type !== 'model' || getLoaded(p.modelId));
    const sig = `${look.id}|${(look.palette || []).join('')}|${intExt}|${time}|${set?.modelId || ''}|${set?.size || ''}|${setReady}|${JSON.stringify(room)}|${JSON.stringify(set?.props || [])}|${propsReady}|${liteJSON(set?.terrain || null)}|${JSON.stringify((set?.projectors || []).map((q) => [q.id, q.cam, q.on, q.dataUrl?.length]))}|${set?.yaw || 0}|${JSON.stringify(set?.offset || null)}|${set?.hideRoom ? 1 : 0}|${set?.fog ?? 1}|${JSON.stringify([set?.atmo || 0, set?.scatter || 0, set?.surfaces || 0])}|${set?.backdrop ? `${set.backdrop.keep3d ? 'k' : ''}${JSON.stringify(set.backdrop.cam || '')}${set.backdrop.mode}:${set.backdrop.dataUrl?.length}:${set.backdrop.dist || 0}:${set.backdrop.scale || 1}:${this.backdropTex.has(set.backdrop.dataUrl)}` : ''}`;
    if (sig === this.sig) return;
    this.sig = sig;
    const tod = timeOfDay(time);
    const ext = intExt.startsWith('EXT');
    const night = tod === 'night';
    let [skyTop, skyBot] = look.sky;
    if (night && !['neo-noir', 'neon-80s'].includes(look.id)) { skyTop = '#05070d'; skyBot = new THREE.Color(look.fog).multiplyScalar(0.25).getStyle(); }
    if (tod === 'dusk' || tod === 'dawn') skyBot = new THREE.Color(skyBot).lerp(new THREE.Color('#ff9a5a'), 0.45).getStyle();
    this.scene.background = gradientTexture(new THREE.Color(skyTop).getStyle(), new THREE.Color(skyBot).getStyle());
    // outdoor haze: light by default (a village 60 m across stays readable); the location's Haze slider scales it, 0 = none
    const fogK = set?.fog ?? 1, hz = 1 + (look.haze || 0);
    this.scene.fog = !fogK ? null : ext ? new THREE.Fog(new THREE.Color(skyBot), 60 / hz / fogK, 320 / hz / fogK) : look.haze ? new THREE.Fog(new THREE.Color(skyBot), 4 / fogK, 30 / look.haze / fogK) : null;

    this.hemi.color.set(look.sky[1]); this.hemi.groundColor.set(look.ground);
    this.hemi.intensity = (night ? 0.35 : 1) * (0.6 + look.ambient * 1.4);
    this.key.color.set(look.key);
    this.key.intensity = night ? 1.1 : tod === 'day' ? 2.6 : 2.0;
    const elev = look.keyElev != null ? (tod === 'day' ? look.keyElev : tod === 'night' ? Math.min(look.keyElev, 40) : Math.min(look.keyElev, 14)) : tod === 'day' ? 55 : tod === 'night' ? 40 : 12;
    const az = look.keyAz ?? 35;
    this.key.position.set(Math.cos(elev * DEG) * Math.sin(az * DEG) * 20, Math.sin(elev * DEG) * 20, Math.cos(elev * DEG) * Math.cos(az * DEG) * 20);
    this.fill.color.set(look.fill); this.fill.intensity = night ? 0.9 : 0.55;
    this.fill.position.set(-12, 6, -8);
    const atmo = set?.atmo;
    if (atmo) { // the location's own sky and light instead of the look's
      const sun = atmo.sun || {}, a2 = (sun.dir ?? 35) * DEG, e2 = Math.max(1, sun.height ?? 45) * DEG;
      if (ext) {
        this.scene.background = skyTexture(atmo);
        const hz2 = atmo.haze ?? 1; this.scene.fog = hz2 > 0 ? new THREE.Fog(new THREE.Color(atmo.hazeColor || atmo.horizon), 60 / hz2, 320 / hz2) : null;
      } else if (atmo.haze) this.scene.fog = new THREE.Fog(new THREE.Color(atmo.hazeColor || atmo.horizon), 6 / atmo.haze, 60 / atmo.haze);
      this.hemi.color.set(atmo.top).lerp(new THREE.Color(atmo.horizon), 0.6); this.hemi.intensity = (atmo.ambient ?? 0.8) * 1.5;
      this.key.color.set(sun.color || '#ffffff'); this.key.intensity = (sun.power ?? 1) * 2.4;
      const D = ext ? 70 : 20;
      this.key.position.set(Math.cos(e2) * Math.sin(a2) * D, Math.sin(e2) * D, Math.cos(e2) * Math.cos(a2) * D);
      this.fill.color.set(atmo.fill || '#cdd6e6'); this.fill.intensity = 0.55 * Math.min(1.5, atmo.ambient ?? 0.8);
      this.fill.position.set(-this.key.position.x, 7, -this.key.position.z);
    }
    { // a location with its own sun gets shadows over the whole acting area, not just the middle
      const wide = !!atmo && ext, r = wide ? 34 : 12, sc = this.key.shadow;
      if (sc.camera.right !== r) {
        Object.assign(sc.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.5, far: wide ? 170 : 60 }); sc.camera.updateProjectionMatrix();
        sc.mapSize.set(wide ? 2048 : 1024, wide ? 2048 : 1024); sc.normalBias = wide ? 0.06 : 0; sc.map?.dispose(); sc.map = null;
      }
    }
    this.lookLevels = { key: this.key.intensity, fill: this.fill.intensity, hemi: this.hemi.intensity };
    this.bgLook = this.scene.background;
    this.litSig = '';

    // rebuild set
    this.setGroup.clear();
    const groundMat = new THREE.MeshStandardMaterial({ color: look.ground, roughness: 0.95 });
    this.terrain = ext && set?.terrain ? set.terrain : null;
    if (this.terrain) {
      this.setGroup.add(buildTerrain(this.terrain, look));
    } else if (ext) {
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), groundMat);
      ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; this.setGroup.add(ground);
      const grid = new THREE.GridHelper(60, 60, new THREE.Color(look.ground).multiplyScalar(1.6), new THREE.Color(look.ground).multiplyScalar(1.25));
      grid.position.y = 0.005; grid.material.transparent = true; grid.material.opacity = 0.35; this.setGroup.add(grid);
    } else if (setReady && set.hideRoom !== false) {
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), groundMat);
      floor.rotation.x = -Math.PI / 2; floor.position.y = -0.01; floor.receiveShadow = true; this.setGroup.add(floor);
    } else {
      const { w: RW, d: RD, h: RH } = room;
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(RW, RD), groundMat);
      floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; this.setGroup.add(floor);
      const wallMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(look.palette[3] || '#777').lerp(new THREE.Color(look.palette[4] || '#bbb'), 0.5), roughness: 0.9, side: THREE.FrontSide });
      const sf = set?.surfaces || {};
      if (sf.floor) floor.material = new THREE.MeshStandardMaterial({ color: sf.floor, roughness: 0.9 });
      if (sf.wall) wallMat.color.set(sf.wall);
      if (sf.ceiling) { const c = new THREE.Mesh(new THREE.PlaneGeometry(RW, RD), new THREE.MeshStandardMaterial({ color: sf.ceiling, roughness: 0.95 })); c.rotation.x = Math.PI / 2; c.position.y = RH; this.setGroup.add(c); } // seen from inside only
      const wall = (w, x, z, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, RH), wallMat); m.position.set(x, RH / 2, z); m.rotation.y = ry; m.receiveShadow = true; this.setGroup.add(m); };
      wall(RW, 0, -RD / 2, 0); wall(RD, -RW / 2, 0, Math.PI / 2); wall(RD, RW / 2, 0, -Math.PI / 2); wall(RW, 0, RD / 2, Math.PI);
      const grid = new THREE.GridHelper(Math.max(RW, RD), Math.round(Math.max(RW, RD)), '#000000', '#000000');
      grid.position.y = 0.004; grid.material.transparent = true; grid.material.opacity = 0.12; this.setGroup.add(grid);
    }
    // backdrop: a photo or generated image behind the set (wall card, full-screen background, 360 surround, or a plate matched to the photo's camera)
    const bd = set?.backdrop; let plate = false;
    const nGround = this.setGroup.children.length;
    if (bd?.dataUrl) {
      const tex = this.backdropTex.get(bd.dataUrl);
      if (!tex) {
        new THREE.TextureLoader().load(bd.dataUrl, (t2) => { t2.colorSpace = THREE.SRGBColorSpace; this.backdropTex.set(bd.dataUrl, t2); this.sig = ''; this.onAsset?.(); });
      } else if (bd.mode === 'screen') {
        this.scene.background = tex; this.bgLook = tex;
      } else if (bd.mode === 'matched' && bd.cam) {
        // the location photo as a plate, lined up with the camera it was taken from: everything 3D draws over it
        const img = tex.image; const asp = img && img.width ? img.width / img.height : 16 / 9;
        const P = new THREE.Vector3(...bd.cam.pos), T = new THREE.Vector3(...bd.cam.target);
        const dir = T.clone().sub(P).normalize(); const dist = 240;
        const h = 2 * dist * Math.tan(((vfovDeg(bd.cam.lens || 28) * Math.PI) / 180) / 2) * (bd.scale || 1);
        const card = new THREE.Mesh(new THREE.PlaneGeometry(h * asp, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, fog: false, depthTest: false, depthWrite: false }));
        card.position.copy(P).addScaledVector(dir, dist); card.lookAt(P); card.renderOrder = -1000; card.frustumCulled = false;
        card.userData.plate = true;
        this.setGroup.add(card); plate = true;
      } else if (bd.mode === '360') {
        tex.mapping = THREE.EquirectangularReflectionMapping; this.scene.background = tex; this.bgLook = tex;
      } else {
        const img = tex.image; const asp = img && img.width ? img.width / img.height : 16 / 9;
        const dist = bd.dist || (ext ? 60 : (room.d / 2) - 0.02);
        const hgt = (bd.scale || 1) * (ext ? dist * 0.7 : room.h);
        const card = new THREE.Mesh(new THREE.PlaneGeometry(hgt * asp, hgt), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, fog: false }));
        card.position.set(0, ext ? hgt / 2 - (bd.sink ?? hgt * 0.12) : hgt / 2, -dist);
        this.setGroup.add(card);
      }
    }
    // the location's own set dressing (built from its photos or in the set editor)
    for (const p of set?.props || []) {
      let o = p.type === 'model' ? instantiate(p.modelId, { size: p.size || 1.5 }) : p.type === 'custom' ? buildCustom(p.parts) : makeProp(p.type, look.palette);
      if (p.type === 'model' && !o) { loadModel(p.modelId).then((r) => r && !r.error && this.onAsset?.()); continue; }
      o.position.set(p.x, this.groundAt(p.x, p.z) + (p.y || 0), p.z); o.rotation.y = p.rot || 0; if (p.type !== 'model') o.scale.setScalar(p.scale || 1);
      o.userData.setPieceId = p.id;
      this.setGroup.add(o);
    }
    for (const q of set?.scatter || []) {
      const o = buildScatter(q, { terrain: this.terrain, pieces: set.props || [], make: (t) => makeProp(t, look.palette) });
      o.userData.setPieceId = q.id; this.setGroup.add(o);
    }
    if (setReady) {
      const m = instantiate(set.modelId, { size: set.size || 14 });
      if (m) { m.rotation.y = ((set.yaw || 0) * Math.PI) / 180; if (set.offset) m.position.set(set.offset.x || 0, set.offset.y || 0, set.offset.z || 0); this.setGroup.add(m); }
    }
    // with a matched photo plate the photo IS the set: the ground only catches shadows, the built set pieces hide (unless kept)
    if (plate) {
      const shadow = new THREE.ShadowMaterial({ opacity: 0.32 });
      this.setGroup.children.forEach((o, i) => {
        if (o.userData.plate) return;
        if (i < nGround) o.traverse((m) => { if (m.isMesh) m.material = shadow; else if (m.isLineSegments) m.visible = false; });
        else if (!bd.keep3d) o.visible = false;
      });
      this.scene.fog = null;
    }
    // camera projection: photos / painted images thrown onto the set's surfaces from their cameras
    this.proj = this.proj || new Projection();
    if (!plate && this.proj.apply(this.setGroup, set?.projectors, () => this.onAsset?.())) this.scene.fog = null;
    this.palette = look.palette;
  }

  // draw the projectors' depth maps (before rendering a frame)
  prepareProjection(renderer) { this.proj?.prepare(renderer, this.scene); }

  // Scene lighting: environment (HDRI), how much of the look's default light to keep, and custom lights.
  setLighting(renderer, lighting = {}, onReady) {
    const env = lighting.env || { preset: 'look' };
    // the location's lamps stand on its ground and have no handles in the shot views
    const lamps = (this.setLights || []).map((l) => { const g = this.groundAt(l.x, l.z); return { type: 'point', ...l, id: `set:${l.id}`, y: g + (l.y ?? 2), tx: l.tx ?? l.x, ty: l.ty ?? g, tz: l.tz ?? l.z, lamp: true }; });
    const lights = [...(lighting.lights || []), ...lamps];
    const k = lighting.lookLights ?? 1;
    this.key.intensity = this.lookLevels.key * k;
    this.fill.intensity = this.lookLevels.fill * k;
    const e = renderer ? environmentFor(renderer, env, onReady) : null;
    this.scene.environment = e ? e.env : null;
    this.scene.environmentIntensity = env.intensity ?? 1;
    this.scene.environmentRotation = new THREE.Euler(0, ((env.rotation || 0) * Math.PI) / 180, 0);
    this.hemi.intensity = this.lookLevels.hemi * (e ? Math.min(k, 0.3) : k);
    this.scene.background = e && env.background ? e.bg : this.bgLook;
    this.scene.backgroundRotation = new THREE.Euler(0, ((env.rotation || 0) * Math.PI) / 180, 0);
    if (renderer) renderer.toneMappingExposure = env.exposure ?? 1;
    const wanted = new Set(lights.map((l) => l.id));
    for (const [id, o] of this.lights) if (!wanted.has(id)) { this.lightGroup.remove(o); if (o.userData.light.target) o.userData.light.target.removeFromParent(); this.lights.delete(id); }
    for (const L of lights) {
      const sig = `${L.type}|${L.color}|${L.intensity}|${L.angle}|${L.softness}|${L.width}|${L.height}|${L.shadows}`;
      let o = this.lights.get(L.id);
      if (!o || o.userData.sig !== sig) {
        if (o) { this.lightGroup.remove(o); o.userData.light.target?.removeFromParent(); }
        o = makeLight(L); o.userData.sig = sig; if (L.lamp) { o.userData.kind = 'setlamp'; o.userData.gizmo.visible = false; }
        this.lights.set(L.id, o); this.lightGroup.add(o);
      }
      placeLight(o, L);
    }
  }

  groundAt(x, z) { return this.terrain ? terrainHeight(this.terrain, x, z) : 0; }
  // where a character stands: on the ground, or at its own height when not held to the ground (free)
  charY(pos) { return pos.free && pos.y != null ? pos.y : this.groundAt(pos.x, pos.z); }

  setLayout(layout, characters) {
    const chars = layout?.characters || {};
    const wanted = new Set(Object.keys(chars));
    for (const [id, obj] of this.chars) if (!wanted.has(id)) { this.dynGroup.remove(obj); this.chars.delete(id); }
    for (const [id, pos] of Object.entries(chars)) {
      const info = characters.find((c) => c.id === id);
      const model = characterModel(info);
      const ready = model.kind === 'file' ? !!getLoaded(model.modelId) : mannequinReady(model.body);
      const sig = `${info?.name}|${info?.color}|${JSON.stringify(model)}|${ready}`;
      let obj = this.chars.get(id);
      if (!obj || obj.userData.sig !== sig) {
        if (obj) this.dynGroup.remove(obj);
        obj = makeCharacter(info, pos.pose || 'stand', () => this.onAsset?.());
        Object.assign(obj.userData, { kind: 'character', id, sig });
        this.chars.set(id, obj); this.dynGroup.add(obj);
      }
      obj.position.set(pos.x, this.charY(pos), pos.z); obj.rotation.y = pos.rot || 0; obj.scale.setScalar(pos.scale || 1);
      if (obj.userData.pose !== (pos.pose || 'stand') || obj.userData.posedRot !== obj.rotation.y) { setPose(obj, pos.pose || 'stand'); obj.userData.posedRot = obj.rotation.y; }
      const hs = pos.hold ? JSON.stringify(pos.hold) + Object.values(pos.hold).map((h) => (h?.model ? !!getLoaded(h.model) : '')).join() : '';
      if (obj.userData.holdSig !== hs) { obj.userData.holdSig = hs; syncHeld(obj, pos.hold, () => this.onAsset?.()); }
    }
    const props = layout?.props || [];
    const pw = new Set(props.map((p) => p.id));
    for (const [id, obj] of this.props) if (!pw.has(id)) { this.dynGroup.remove(obj); this.props.delete(id); }
    for (const p of props) {
      let obj = this.props.get(p.id);
      const psig = `${p.type}|${p.modelId || ''}|${p.size || ''}|${p.type === 'model' ? !!getLoaded(p.modelId) : ''}|${p.parts ? JSON.stringify(p.parts) : ''}`;
      if (!obj || obj.userData.psig !== psig) {
        if (obj) this.dynGroup.remove(obj);
        obj = p.type === 'model' ? (instantiate(p.modelId, { size: p.size || 1.5 }) || placeholderProp()) : p.type === 'custom' ? buildCustom(p.parts) : makeProp(p.type, this.palette);
        if (p.type === 'model' && !getLoaded(p.modelId)) loadModel(p.modelId).then((r) => r && !r.error && this.onAsset?.());
        obj.userData = { ...obj.userData, kind: 'prop', id: p.id, type: p.type, psig };
        this.props.set(p.id, obj); this.dynGroup.add(obj);
      }
      obj.position.set(p.x, this.groundAt(p.x, p.z) + (p.y || 0), p.z); obj.rotation.y = p.rot || 0; if (p.type !== 'model') obj.scale.setScalar(p.scale || 1);
    }
  }
}

export function applyKey(cam, key, aspect) {
  cam.position.set(...key.pos);
  cam.up.set(0, 1, 0);
  cam.lookAt(new THREE.Vector3(...key.target));
  if (key.roll) cam.rotateZ(-key.roll * DEG);
  cam.fov = vfovDeg(key.lens);
  cam.aspect = aspect;
  cam.near = 0.05; cam.far = 500;
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
}
