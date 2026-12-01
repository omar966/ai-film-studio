// Builds the 3D previz world for a scene: set, light (from the art-direction look), mannequins, props.
import * as THREE from 'three';
import { vfovDeg } from '../film/camera.js';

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

export function makeMannequin(color = '#f97362', name = '') {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 });
  const dark = new THREE.MeshStandardMaterial({ color: shade(color, 0.55), roughness: 0.7 });
  const add = (geo, m, x, y, z, sx = 1, sy = 1, sz = 1) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.castShadow = true; g.add(o); return o; };
  add(new THREE.CapsuleGeometry(0.075, 0.72, 4, 10), dark, -0.1, 0.45, 0);
  add(new THREE.CapsuleGeometry(0.075, 0.72, 4, 10), dark, 0.1, 0.45, 0);
  add(new THREE.CapsuleGeometry(0.18, 0.42, 4, 14), mat, 0, 1.17, 0, 1, 1, 0.62);
  add(new THREE.CapsuleGeometry(0.05, 0.56, 4, 8), mat, -0.27, 1.12, 0).rotation.z = 0.08;
  add(new THREE.CapsuleGeometry(0.05, 0.56, 4, 8), mat, 0.27, 1.12, 0).rotation.z = -0.08;
  add(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 10), mat, 0, 1.47, 0);
  const head = add(new THREE.SphereGeometry(0.115, 20, 16), mat, 0, 1.62, 0, 0.92, 1.08, 1);
  add(new THREE.ConeGeometry(0.03, 0.07, 8), dark, 0, 1.61, 0.115).rotation.x = Math.PI / 2; // nose shows facing
  head.name = 'head';
  // floor ring + facing arrow (director layer)
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.37, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.01; ring.layers.set(LABEL_LAYER); g.add(ring);
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.2, 3), new THREE.MeshBasicMaterial({ color }));
  arrow.rotation.x = Math.PI / 2; arrow.position.set(0, 0.02, 0.48); arrow.layers.set(LABEL_LAYER); g.add(arrow);
  if (name) { const l = textSprite(name, color); l.position.y = 2.02; g.add(l); }
  return g;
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
    default: box(0.8, 0.8, 0.8, 0, 0.4, 0);
  }
  return g;
}

function timeOfDay(time = '') {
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
  }

  // set + lighting depend on look + interior/exterior + time
  setEnvironment({ look, intExt = 'INT', time = 'DAY' }) {
    const sig = `${look.id}|${intExt}|${time}`;
    if (sig === this.sig) return;
    this.sig = sig;
    const tod = timeOfDay(time);
    const ext = intExt.startsWith('EXT');
    const night = tod === 'night';
    let [skyTop, skyBot] = look.sky;
    if (night && !['neo-noir', 'neon-80s'].includes(look.id)) { skyTop = '#05070d'; skyBot = new THREE.Color(look.fog).multiplyScalar(0.25).getStyle(); }
    if (tod === 'dusk' || tod === 'dawn') skyBot = new THREE.Color(skyBot).lerp(new THREE.Color('#ff9a5a'), 0.45).getStyle();
    this.scene.background = gradientTexture(new THREE.Color(skyTop).getStyle(), new THREE.Color(skyBot).getStyle());
    this.scene.fog = ext ? new THREE.Fog(new THREE.Color(skyBot), 18, 90) : null;

    this.hemi.color.set(look.sky[1]); this.hemi.groundColor.set(look.ground);
    this.hemi.intensity = (night ? 0.35 : 1) * (0.6 + look.ambient * 1.4);
    this.key.color.set(look.key);
    this.key.intensity = night ? 1.1 : tod === 'day' ? 2.6 : 2.0;
    const elev = tod === 'day' ? 55 : tod === 'night' ? 40 : 12;
    const az = 35;
    this.key.position.set(Math.cos(elev * DEG) * Math.sin(az * DEG) * 20, Math.sin(elev * DEG) * 20, Math.cos(elev * DEG) * Math.cos(az * DEG) * 20);
    this.fill.color.set(look.fill); this.fill.intensity = night ? 0.9 : 0.55;
    this.fill.position.set(-12, 6, -8);

    // rebuild set
    this.setGroup.clear();
    const groundMat = new THREE.MeshStandardMaterial({ color: look.ground, roughness: 0.95 });
    if (ext) {
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), groundMat);
      ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; this.setGroup.add(ground);
      const grid = new THREE.GridHelper(60, 60, new THREE.Color(look.ground).multiplyScalar(1.6), new THREE.Color(look.ground).multiplyScalar(1.25));
      grid.position.y = 0.005; grid.material.transparent = true; grid.material.opacity = 0.35; this.setGroup.add(grid);
    } else {
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), groundMat);
      floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; this.setGroup.add(floor);
      const wallMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(look.palette[3] || '#777').lerp(new THREE.Color(look.palette[4] || '#bbb'), 0.5), roughness: 0.9, side: THREE.FrontSide });
      const wall = (w, x, z, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 3.4), wallMat); m.position.set(x, 1.7, z); m.rotation.y = ry; m.receiveShadow = true; this.setGroup.add(m); };
      wall(14, 0, -7, 0); wall(14, -7, 0, Math.PI / 2); wall(14, 7, 0, -Math.PI / 2); wall(14, 0, 7, Math.PI);
      const grid = new THREE.GridHelper(14, 14, '#000000', '#000000');
      grid.position.y = 0.004; grid.material.transparent = true; grid.material.opacity = 0.12; this.setGroup.add(grid);
    }
    this.palette = look.palette;
  }

  setLayout(layout, characters) {
    const chars = layout?.characters || {};
    const wanted = new Set(Object.keys(chars));
    for (const [id, obj] of this.chars) if (!wanted.has(id)) { this.dynGroup.remove(obj); this.chars.delete(id); }
    for (const [id, pos] of Object.entries(chars)) {
      const info = characters.find((c) => c.id === id);
      const sig = `${info?.name}|${info?.color}`;
      let obj = this.chars.get(id);
      if (!obj || obj.userData.sig !== sig) {
        if (obj) this.dynGroup.remove(obj);
        obj = makeMannequin(info?.color || '#ccc', info?.name || '?');
        obj.userData = { kind: 'character', id, sig };
        this.chars.set(id, obj); this.dynGroup.add(obj);
      }
      obj.position.set(pos.x, 0, pos.z); obj.rotation.y = pos.rot || 0;
    }
    const props = layout?.props || [];
    const pw = new Set(props.map((p) => p.id));
    for (const [id, obj] of this.props) if (!pw.has(id)) { this.dynGroup.remove(obj); this.props.delete(id); }
    for (const p of props) {
      let obj = this.props.get(p.id);
      if (!obj || obj.userData.type !== p.type) {
        if (obj) this.dynGroup.remove(obj);
        obj = makeProp(p.type, this.palette);
        obj.userData = { kind: 'prop', id: p.id, type: p.type };
        this.props.set(p.id, obj); this.dynGroup.add(obj);
      }
      obj.position.set(p.x, 0, p.z); obj.rotation.y = p.rot || 0; obj.scale.setScalar(p.scale || 1);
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
