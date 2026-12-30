// Interactive 3D stage for the shot editor: director view + camera (lens) view, draggable camera keyframes,
// characters and props, playback of the camera move.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { pickScene } from './pick.js';
import { World, applyKey, textSprite, LABEL_LAYER } from './world.js';
import { sampleCamera, vfov } from '../film/camera.js';
import { layoutAt, hasAnim } from '../film/anim.js';
import { placeLight } from './lighting.js';
import { dirsOf, twoBone, toCustom, twistOf, SEG_JOINTS, SEG_CHILDREN } from './rig.js';
import { setPose } from './world.js';

const COLORS = { start: '#4ade80', end: '#f87171', other: '#8b93a7', mid: '#fbbf24', cur: '#f5b544' };

// a recorded take (one sample per frame) -> n+1 evenly spaced camera keys
function resampleTake(samples, n) {
  const L = (a, b, f) => a + (b - a) * f;
  const out = [];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    while (j < samples.length - 2 && samples[j + 1].t < t) j++;
    const a = samples[j], b = samples[Math.min(samples.length - 1, j + 1)];
    const f = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
    const r = (v) => +v.toFixed(3);
    out.push({ t: +t.toFixed(4), pos: a.pos.map((v, k) => r(L(v, b.pos[k], f))), target: a.target.map((v, k) => r(L(v, b.target[k], f))), lens: +L(a.lens, b.lens, f).toFixed(1), roll: +L(a.roll || 0, b.roll || 0, f).toFixed(2) });
  }
  return out;
}

function camModel(color, scale = 1) {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.3, emissive: color, emissiveIntensity: 0.25 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.2, 0.34), m);
  body.position.z = 0.1;
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.16, 16), m);
  lens.rotation.x = Math.PI / 2; lens.position.z = -0.14;
  const mag = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 20), m);
  mag.rotation.z = Math.PI / 2; mag.position.set(0, 0.17, 0.08);
  g.add(body, lens, mag);
  g.scale.setScalar(scale);
  return g;
}

export class Stage {
  constructor(container, cb = {}) {
    this.cb = cb;
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = false;
    container.appendChild(this.renderer.domElement);
    this.canvas = this.renderer.domElement;
    this.canvas.style.display = 'block';

    this.world = new World();
    this.scene = this.world.scene;
    this.world.onAsset = () => { if (this.data) { this.world.sig = ''; this.world.setEnvironment({ look: this.data.look, intExt: this.data.scene.intExt, time: this.data.scene.time, set: this.data.set }); this.world.setLayout(this.displayLayout(), this.data.characters); this.world.setLighting(this.renderer, this.data.layout.lighting, () => this.world.onAsset()); if (this.selection) this._reattach(); } };
    this.dirCam = new THREE.PerspectiveCamera(45, 1, 0.05, 800);
    this.dirCam.position.set(7, 6, 9);
    this.dirCam.layers.enable(LABEL_LAYER);
    this.shotCam = new THREE.PerspectiveCamera(40, 16 / 9, 0.05, 500);

    this.orbit = new OrbitControls(this.dirCam, this.canvas);
    this.orbit.target.set(0, 1, 0);
    this.orbit.enableDamping = true;
    this.lensOrbit = new OrbitControls(this.shotCam, this.canvas);
    this.lensOrbit.enabled = false;
    this.lensOrbit.rotateSpeed = 0.5;
    this.lensOrbit.addEventListener('change', () => this._lensDragged());
    this.lensOrbit.addEventListener('end', () => this._commitCamera(this.autoKey ? 'cur' : this.editKey));

    this.tc = new TransformControls(this.dirCam, this.canvas);
    this.tc.setSize(0.8);
    this.tcHelper = this.tc.getHelper();
    this.scene.add(this.tcHelper);
    this.tc.addEventListener('dragging-changed', (e) => { this.orbit.enabled = !e.value; this.dragging = e.value; });
    this.tc.addEventListener('objectChange', () => this._objectMoved());
    this.tc.addEventListener('mouseUp', () => this._commitSelection());
    this.tc.addEventListener('mouseDown', () => this._fkStart());
    // turning one joint (forward kinematics): the rotate gizmo sits on this stand-in, lined up with the bone
    this.fkProxy = new THREE.Object3D();
    this.scene.add(this.fkProxy);

    this.gizmos = new THREE.Group();
    this.scene.add(this.gizmos);
    this.camGizmo = { start: camModel(COLORS.start), end: camModel(COLORS.end) };
    this.tgtGizmo = {
      start: new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), new THREE.MeshBasicMaterial({ color: COLORS.start })),
      end: new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), new THREE.MeshBasicMaterial({ color: COLORS.end })),
    };
    this.camGizmo.cur = camModel(COLORS.cur, 1.15);
    this.gizmos.add(this.camGizmo.cur);
    this.camGizmo.cur.userData = { kind: 'cam', which: 'cur' };
    this.midGroup = new THREE.Group();
    this.gizmos.add(this.midGroup);
    this.autoKey = false;
    this.poseGroup = new THREE.Group();
    this.gizmos.add(this.poseGroup);
    this.poseEdit = null;
    for (const k of ['start', 'end']) {
      this.camGizmo[k].userData = { kind: 'cam', which: k };
      this.tgtGizmo[k].userData = { kind: 'tgt', which: k };
      this.gizmos.add(this.camGizmo[k], this.tgtGizmo[k]);
    }
    this.frustum = { start: null, end: null };
    this.pathLine = null;
    this.others = new THREE.Group();
    this.gizmos.add(this.others);

    this.main = 'director';
    this.editKey = 'start';
    this.tool = 'move';
    this.t = 0; this.playing = false; this.scrub = null;
    this.selection = null;
    this.data = null;

    this._down = null;
    // pose handles are grabbed directly: press on a coloured circle and drag it (runs before the orbit and gizmo controls)
    this._onHandleDown = (e) => this._handleDown(e);
    this._onHandleHover = (e) => this._handleHover(e);
    container.addEventListener('pointerdown', this._onHandleDown, true);
    container.addEventListener('pointermove', this._onHandleHover);
    this.canvas.addEventListener('pointerdown', (e) => { this._down = { x: e.clientX, y: e.clientY }; });
    this.canvas.addEventListener('pointerup', (e) => this._click(e));
    // fly the shot camera with the keyboard while looking through it (W/S forward and back, A/D sideways, Q/E down and up, Shift = faster)
    // F frames what is selected. Lock (like Blender's "lock camera to view"): on = moving around in the camera view
    // moves the shot camera; off = the camera stays put and any move there takes you to the free view.
    this.keys = new Set(); this.hover = false; this.loop = false; this.lockCam = true; this.focusId = null; this._tween = null;
    this._onKeyDown = (e) => {
      if (!this.hover || document.body.classList.contains('loced-open') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'f') { e.preventDefault(); if (!e.repeat) this.frameSelected(); return; }
      // Blender-like keys: G move, R rotate, Space play, Delete removes the selected prop, Esc lets go
      if (k === 'g' || k === 'r' || (k === 't' && !e.ctrlKey && !e.metaKey)) { if (this.selection && ['character', 'prop'].includes(this.selection.kind)) { e.preventDefault(); this.setTool(k === 'g' ? 'move' : k === 'r' ? 'rotate' : 'scale'); this.cb.onTool?.(this.tool); } return; }
      if (k === ' ') { e.preventDefault(); if (!e.repeat) this.cb.onSpace?.(); return; }
      if ((k === 'delete' || k === 'backspace') && this.selection?.kind === 'prop') { e.preventDefault(); this.cb.onDeleteProp?.(this.selection.id); this.select(null); return; }
      if (k === 'escape' && this.selection) { this.select(null); return; }
      if (k.length !== 1 || !'wasdqe'.includes(k)) return;
      e.preventDefault();
      if (this.main === 'camera' && !this.lockCam) this._toFreeView();
      this.keys.add(k); if (e.shiftKey) this.keys.add('shift');
    };
    this._onKeyUp = (e) => {
      const k = e.key.toLowerCase(); if (k === 'shift') this.keys.delete('shift');
      if (this.keys.delete(k) && ![...this.keys].some((x) => 'wasdqe'.includes(x))) { this.keys.clear(); if (this._flewShot) { this._flewShot = false; this._commitCamera(this.autoKey ? 'cur' : this.editKey); } }
    };
    this._onWheelCap = (e) => { if (this.main === 'camera' && !this.lockCam && !this._inInset(e)) this._toFreeView(); };
    container.addEventListener('wheel', this._onWheelCap, { capture: true, passive: true });
    window.addEventListener('keydown', this._onKeyDown); window.addEventListener('keyup', this._onKeyUp);
    this.canvas.addEventListener('pointerenter', () => { this.hover = true; });
    this.canvas.addEventListener('pointerleave', () => { this.hover = false; });
    this.ro = new ResizeObserver(() => this._resize());
    this.ro.observe(container);
    this._resize();
    this.clock = new THREE.Clock();
    this._loop = this._loop.bind(this);
    this.raf = requestAnimationFrame(this._loop);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.container.removeEventListener('pointerdown', this._onHandleDown, true);
    this.container.removeEventListener('pointermove', this._onHandleHover);
    this.container.removeEventListener('wheel', this._onWheelCap, { capture: true });
    this.ro.disconnect();
    window.removeEventListener('keydown', this._onKeyDown); window.removeEventListener('keyup', this._onKeyUp);
    this.tc.detach(); this.tc.dispose(); this.orbit.dispose(); this.lensOrbit.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }

  _resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.w = w; this.h = h;
  }

  // ----- data
  setData({ scene, layout, characters, look, aspect, shot, otherShots = [], set = null }) {
    const first = !this.data || this.data.shot.id !== shot.id;
    this.data = { scene, layout: structuredClone(layout || { characters: {}, props: [] }), characters, look, aspect, shot, set, cam: structuredClone(shot.camera) };
    this.world.setEnvironment({ look, intExt: scene.intExt, time: scene.time, set });
    this.world.setLayout(this.displayLayout(), characters);
    this.world.setLighting(this.renderer, this.data.layout.lighting, () => this.world.onAsset());
    this._lastT = this.t; this._curHeld = false;
    if (this.poseEdit && !this.dragging) this._placeHandles();
    this.canvas.style.filter = look.grade && look.grade !== 'none' ? look.grade : look.mono ? 'grayscale(1) contrast(1.15)' : '';
    this._buildOthers(otherShots);
    this._updateGizmos();
    if (this.selection) this._reattach();
    if (first) this.frameDirector();
  }

  displayLayout() { return hasAnim(this.data.shot) ? layoutAt(this.data.layout, this.data.shot, this.t) : this.data.layout; }
  setAutoKey(on) { this.autoKey = on; this.scrub = on ? this.t : null; this._curKey = null; this._curHeld = false; if (this.data) this._updateGizmos(); if (this.selection?.kind === 'cam') this.select(null); }
  _key(which) {
    if (which === 'start' || which === 'end') return this.data.cam[which];
    if (String(which).startsWith('k:')) return this.data.cam.mid?.[Number(which.slice(2))];
    if (which === 'cur') return this._curKey || (this._curKey = sampleCamera({ ...this.data.cam, handheld: 0 }, this.t));
    return null;
  }

  // ---- pose by hand: handles on hands, feet, head and chest; two-bone IK for arms and legs
  startPoseEdit(id) {
    this.stopPoseEdit();
    const g = this.world.chars.get(id);
    if (!g?.userData.rig) return false;
    const cur = this.displayLayout().characters[id]?.pose || 'stand';
    const ground = typeof cur === 'string' ? (cur.startsWith('clip:') ? 'stand' : cur) : (cur.ground && typeof cur.ground === 'string' ? cur.ground : 'stand');
    const dirs = {};
    for (const [k, v] of Object.entries(dirsOf(typeof cur === 'string' && cur.startsWith('clip:') ? 'stand' : cur))) if (v) dirs[k] = v.clone();
    this.poseEdit = { id, dirs, ground, twist: { ...(twistOf(cur) || {}) } };
    const h = g.userData.body?.userData.height || 1.75;
    const mk = (which, color) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.055 * Math.max(0.6, h / 1.75), 16, 12), new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 })); m.renderOrder = 998; m.userData = { kind: 'phandle', which }; this.poseGroup.add(m); return m; };
    this.poseHandles = { handL: mk('handL', '#22d3ee'), handR: mk('handR', '#f472b6'), footL: mk('footL', '#22d3ee'), footR: mk('footR', '#f472b6'), head: mk('head', '#facc15'), chest: mk('chest', '#a3e635') };
    // white rings on the joints: click one to turn that joint with a rotate gizmo (turn the head, twist the chest, swing a leg)
    const sc = Math.max(0.6, h / 1.75);
    this.fkHandles = {};
    for (const seg of Object.keys(SEG_JOINTS)) {
      const m = new THREE.Mesh(new THREE.TorusGeometry(0.042 * sc, 0.008 * sc, 8, 28), new THREE.MeshBasicMaterial({ color: '#f8fafc', depthTest: false, transparent: true, opacity: 0.85 }));
      m.renderOrder = 999; m.userData = { kind: 'fk', seg }; this.poseGroup.add(m); this.fkHandles[seg] = m;
    }
    this._placeHandles();
    // zoom the view in on the character so the handles are big enough to grab
    if (!this._viewBeforePose) this._viewBeforePose = { pos: this.dirCam.position.clone(), target: this.orbit.target.clone() };
    g.updateMatrixWorld(true);
    const at = g.getWorldPosition(new THREE.Vector3());
    const face = new THREE.Vector3(Math.sin(g.rotation.y), 0, Math.cos(g.rotation.y));
    const side = new THREE.Vector3(face.z, 0, -face.x);
    const tgt = at.clone().add(new THREE.Vector3(0, h * 0.55, 0));
    this.orbit.target.copy(tgt);
    this.dirCam.position.copy(tgt).add(face.multiplyScalar(h * 1.35)).add(side.multiplyScalar(h * 0.75)).add(new THREE.Vector3(0, h * 0.25, 0));
    this.orbit.update();
    return true;
  }
  // the pose handle under the pointer (screen distance, so small handles are easy to hit), or null
  _handleAt(e) {
    if (!this.poseHandles || this.main !== 'director' || !this.w) return null;
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const ins = this._insetRect();
    if (x > ins.x && x < ins.x + ins.w && (this.h - y) > ins.y && (this.h - y) < ins.y + ins.h) return null;
    this.dirCam.aspect = this.w / this.h; this.dirCam.updateProjectionMatrix(); this.dirCam.updateMatrixWorld();
    let best = null, bestD = Infinity;
    const all = [...Object.entries(this.poseHandles), ...Object.entries(this.fkHandles || {}).map(([k, m]) => ['fk:' + k, m])];
    for (const [which, m] of all) {
      const c = m.position.clone().project(this.dirCam);
      if (c.z > 1) continue;
      const sx = ((c.x + 1) / 2) * this.w, sy = ((1 - c.y) / 2) * this.h;
      // the handle's radius on screen
      const rad = m.geometry.parameters.radius + (m.geometry.parameters.tube || 0);
      const edge = m.position.clone().add(new THREE.Vector3(0, rad, 0).applyQuaternion(this.dirCam.quaternion)).project(this.dirCam);
      const pr = Math.hypot(((edge.x + 1) / 2) * this.w - sx, ((1 - edge.y) / 2) * this.h - sy);
      const d = Math.hypot(x - sx, y - sy);
      if (d <= Math.max(14, pr * 1.4) && d < bestD) { best = which; bestD = d; }
    }
    return best;
  }
  _handleHover(e) {
    if (this._handleDrag) return;
    const over = e.buttons === 0 && this._handleAt(e);
    this.canvas.style.cursor = over ? (over.startsWith('fk:') ? 'pointer' : 'grab') : '';
  }
  _handleDown(e) {
    // camera not locked to the view: moving around in the camera view leaves it for the free view (the shot stays as it is)
    if (this.main === 'camera' && !this.lockCam && !this._inInset(e)) { this._toFreeView(); return; }
    if (e.button !== 0) return;
    if (this.main === 'camera' && e.altKey && !this.perf && !this.playing && !this._inInset(e)) { this._lookDrag(e); return; }
    const which = this._handleAt(e);
    if (!which) return;
    e.stopPropagation(); e.preventDefault();
    this._down = null; // not a click
    if (which.startsWith('fk:')) { this.select({ kind: 'fk', seg: which.slice(3) }); return; }
    if (this.selection) this.select(null);
    const m = this.poseHandles[which];
    const normal = new THREE.Vector3(); this.dirCam.getWorldDirection(normal);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, m.position.clone());
    const orbitWas = this.orbit.enabled;
    this.orbit.enabled = false; this.dragging = true; this._handleDrag = which;
    this.canvas.style.cursor = 'grabbing';
    const ray = new THREE.Raycaster(); const hit = new THREE.Vector3();
    const move = (ev) => {
      const r = this.canvas.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / this.w) * 2 - 1, -((ev.clientY - r.top) / this.h) * 2 + 1), this.dirCam);
      if (!ray.ray.intersectPlane(plane, hit)) return;
      m.position.copy(hit);
      this._poseDrag(which);
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      this.orbit.enabled = orbitWas; this.dragging = false; this._handleDrag = null;
      this.canvas.style.cursor = '';
      this._placeHandles();
      const pe = this.poseEdit; if (pe) this.cb.onPoseChange?.(pe.id, toCustom(pe.dirs, pe.ground, 'custom pose', pe.twist));
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  }
  // turn the shot camera in place: the point it looks at swings around the camera (pan left/right, tilt up/down)
  _lookDrag(e) {
    const which = this.autoKey ? 'cur' : this.editKey; const key = this._key(which); if (!key) return;
    e.stopPropagation(); e.preventDefault();
    this._down = null;
    if (which === 'cur') this._curHeld = true;
    const pos = new THREE.Vector3(...key.pos);
    const sph = new THREE.Spherical().setFromVector3(new THREE.Vector3(...key.target).sub(pos));
    const dist = Math.max(1, sph.radius), th0 = sph.theta, ph0 = sph.phi, x0 = e.clientX, y0 = e.clientY;
    const perPx = vfov(key.lens) / Math.max(1, this.h); // dragging one screen height turns one field of view
    const wasOrbit = this.lensOrbit.enabled; this.lensOrbit.enabled = false;
    this.dragging = true; this.canvas.style.cursor = 'move';
    const move = (ev) => {
      sph.theta = th0 - (ev.clientX - x0) * perPx;
      sph.phi = Math.min(Math.PI - 0.03, Math.max(0.03, ph0 + (ev.clientY - y0) * perPx));
      sph.radius = dist;
      key.target = pos.clone().add(new THREE.Vector3().setFromSpherical(sph)).toArray().map((n) => +n.toFixed(3));
      this._updateGizmos(); this._syncLensOrbit();
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      this.lensOrbit.enabled = wasOrbit; this.dragging = false; this.canvas.style.cursor = '';
      this._commitCamera(which);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  }
  stopPoseEdit() {
    if (this.selection?.kind === 'phandle' || this.selection?.kind === 'fk') this.select(null);
    if (this.poseEdit && this._viewBeforePose) { this.dirCam.position.copy(this._viewBeforePose.pos); this.orbit.target.copy(this._viewBeforePose.target); this.orbit.update(); }
    this._viewBeforePose = null;
    this.poseGroup.clear(); this.poseHandles = null; this.fkHandles = null; this.poseEdit = null;
  }
  _joint(which) {
    const rig = this.world.chars.get(this.poseEdit?.id)?.userData.rig; if (!rig) return null;
    const o = { handL: rig.handL, handR: rig.handR, footL: rig.footL, footR: rig.footR, head: rig.headTop || rig.head, chest: rig.neck }[which];
    return o ? o.getWorldPosition(new THREE.Vector3()) : null;
  }
  _placeHandles(except) {
    if (!this.poseHandles) return;
    this.world.chars.get(this.poseEdit.id)?.updateMatrixWorld(true);
    for (const [k, m] of Object.entries(this.poseHandles)) { if (k === except) continue; const p = this._joint(k); if (p) m.position.copy(p); }
    const rig = this.world.chars.get(this.poseEdit.id)?.userData.rig;
    for (const [seg, m] of Object.entries(this.fkHandles || {})) {
      const [j, c] = SEG_JOINTS[seg]; if (!rig?.[j]) { m.visible = false; continue; }
      const a = rig[j].getWorldPosition(new THREE.Vector3());
      const b = rig[c] ? rig[c].getWorldPosition(new THREE.Vector3()) : a;
      m.position.copy(a).lerp(b, seg === 'head' ? 0.5 : seg === 'spine' ? 0.45 : 0);
    }
  }
  // ---- forward kinematics: line the gizmo up with the bone (Y along the bone, Z to the front), then turn it
  _fkFrame(seg) {
    const g = this.world.chars.get(this.poseEdit?.id); const rig = g?.userData.rig; if (!rig) return null;
    const [j, c] = SEG_JOINTS[seg]; if (!rig[j] || !rig[c]) return null;
    g.updateMatrixWorld(true);
    const a = rig[j].getWorldPosition(new THREE.Vector3()), b = rig[c].getWorldPosition(new THREE.Vector3());
    const y = b.clone().sub(a).normalize();
    const rq = g.getWorldQuaternion(new THREE.Quaternion());
    let z = new THREE.Vector3(0, 0, 1).applyQuaternion(rq); z.addScaledVector(y, -z.dot(y));
    if (z.lengthSq() < 0.05) { z = new THREE.Vector3(0, 1, 0).applyQuaternion(rq); z.addScaledVector(y, -z.dot(y)); }
    z.normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    return { at: this.fkHandles?.[seg]?.position.clone() || a, q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)), J: rig[j], C: rig[c], g, rq };
  }
  _placeFkProxy() {
    const s = this.selection; if (s?.kind !== 'fk') return;
    const f = this._fkFrame(s.seg); if (!f) return;
    this.fkProxy.position.copy(f.at); this.fkProxy.quaternion.copy(f.q); this.fkProxy.updateMatrixWorld(true);
  }
  _fkStart() {
    const s = this.selection, pe = this.poseEdit; if (s?.kind !== 'fk' || !pe) { this._fk0 = null; return; }
    const f = this._fkFrame(s.seg); if (!f) return;
    this._fk0 = { seg: s.seg, q0: this.fkProxy.quaternion.clone(), Jq0: f.J.getWorldQuaternion(new THREE.Quaternion()), dirs: Object.fromEntries(Object.entries(pe.dirs).map(([k, v]) => [k, v.clone()])), twist: { ...pe.twist } };
  }
  _fkDrag() {
    const pe = this.poseEdit, st = this._fk0; if (!pe || !st) return;
    const g = this.world.chars.get(pe.id); const rig = g?.userData.rig; if (!rig) return;
    const seg = st.seg;
    const dq = this.fkProxy.quaternion.clone().multiply(st.q0.clone().invert()); // turn so far, in world space
    const rq = g.getWorldQuaternion(new THREE.Quaternion());
    const dqc = rq.clone().invert().multiply(dq).multiply(rq); // the same turn in the character's own space
    for (const k of [seg, ...(SEG_CHILDREN[seg] || [])]) if (st.dirs[k]) pe.dirs[k] = st.dirs[k].clone().applyQuaternion(dqc);
    // the bone's direction can't say how far it turned around itself (a head turning left); measure that and keep it as twist
    const tw = { ...st.twist, [seg]: 0 };
    setPose(g, { dirs: pe.dirs, ground: pe.ground, twist: tw });
    const [j, c] = SEG_JOINTS[seg];
    const q0 = rig[j].getWorldQuaternion(new THREE.Quaternion());
    const delta = dq.clone().multiply(st.Jq0).multiply(q0.invert());
    const axis = rig[c].getWorldPosition(new THREE.Vector3()).sub(rig[j].getWorldPosition(new THREE.Vector3())).normalize();
    let ang = 2 * Math.atan2(delta.x * axis.x + delta.y * axis.y + delta.z * axis.z, delta.w);
    if (ang > Math.PI) ang -= 2 * Math.PI; if (ang < -Math.PI) ang += 2 * Math.PI;
    tw[seg] = +((ang * 180) / Math.PI).toFixed(1);
    pe.twist = tw;
    setPose(g, { dirs: pe.dirs, ground: pe.ground, twist: tw });
    this._placeHandles();
  }
  _poseDrag(which) {
    const pe = this.poseEdit; if (!pe) return;
    const g = this.world.chars.get(pe.id); const rig = g?.userData.rig; if (!rig) return;
    g.updateMatrixWorld(true);
    const L = (o) => g.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
    const T = g.worldToLocal(this.poseHandles[which].position.clone());
    const side = which.endsWith('L') ? 'L' : 'R';
    if (which.startsWith('hand') || which.startsWith('foot')) {
      const arm = which.startsWith('hand');
      const S = L(rig[(arm ? 'upperArm' : 'upperLeg') + side]), E0 = L(rig[(arm ? 'lowerArm' : 'lowerLeg') + side]), W0 = L(rig[(arm ? 'hand' : 'foot') + side]);
      const a = E0.distanceTo(S), b = W0.distanceTo(E0);
      const pole = arm ? new THREE.Vector3(side === 'L' ? 0.35 : -0.35, -0.45, -1) : new THREE.Vector3(side === 'L' ? 0.1 : -0.1, 0, 1);
      const E = twoBone(S, T, a, b, pole);
      pe.dirs[(arm ? 'upperArm' : 'upperLeg') + side] = E.clone().sub(S).normalize();
      pe.dirs[(arm ? 'lowerArm' : 'lowerLeg') + side] = T.clone().sub(E).normalize();
    } else if (which === 'head') pe.dirs.head = T.clone().sub(L(rig.neck)).normalize();
    else if (which === 'chest') pe.dirs.spine = T.clone().sub(L(rig.spine)).normalize();
    setPose(g, { dirs: pe.dirs, ground: pe.ground, twist: pe.twist });
    this._placeHandles(which);
  }

  frameDirector() {
    const c = this.data.cam.start;
    const t = new THREE.Vector3(...c.target);
    const p = new THREE.Vector3(...c.pos);
    const dir = p.clone().sub(t).setY(0).normalize();
    if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
    const side = new THREE.Vector3(dir.z, 0, -dir.x);
    const span = Math.max(4, p.distanceTo(t) * 1.4);
    this.orbit.target.copy(t.clone().lerp(p, 0.4)).setY(0.8);
    this.dirCam.position.copy(this.orbit.target).add(dir.multiplyScalar(span * 0.9)).add(side.multiplyScalar(span * 0.9)).add(new THREE.Vector3(0, span * 0.8, 0));
    this.orbit.update();
  }

  _buildOthers(otherShots) {
    this.others.clear();
    for (const s of otherShots) {
      const g = camModel(COLORS.other, 0.8);
      const tmp = new THREE.PerspectiveCamera();
      applyKey(tmp, s.camera.start, 1);
      g.position.copy(tmp.position); g.quaternion.copy(tmp.quaternion);
      g.userData = { kind: 'othershot', id: s.id };
      g.traverse((o) => (o.userData = o.userData.kind ? o.userData : { kind: 'othershot', id: s.id }));
      const label = textSprite(s.number || '', '#cbd5e1');
      label.position.set(0, 0.32, 0); label.scale.multiplyScalar(0.7);
      g.add(label);
      this.others.add(g);
    }
  }

  _frustumLines(key, color) {
    const d = Math.max(0.3, new THREE.Vector3(...key.pos).distanceTo(new THREE.Vector3(...key.target)));
    const hh = d * Math.tan(vfov(key.lens) / 2), hw = hh * this.data.aspect;
    const c = [[-hw, -hh, -d], [hw, -hh, -d], [hw, hh, -d], [-hw, hh, -d]];
    const pts = [];
    for (const p of c) pts.push(0, 0, 0, ...p);
    for (let i = 0; i < 4; i++) pts.push(...c[i], ...c[(i + 1) % 4]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const l = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.75 }));
    return l;
  }

  _updateGizmos() {
    const cam = this.data.cam;
    const moving = JSON.stringify(cam.start) !== JSON.stringify(cam.end) || (cam.mid || []).length > 0;
    for (const k of ['start', 'end']) {
      const key = cam[k];
      const g = this.camGizmo[k];
      const tmp = new THREE.PerspectiveCamera();
      applyKey(tmp, key, this.data.aspect);
      if (!(this.dragging && this.selection?.kind === 'cam' && this.selection.which === k)) g.position.copy(tmp.position);
      g.quaternion.copy(tmp.quaternion);
      if (this.frustum[k]) { this.gizmos.remove(this.frustum[k]); this.frustum[k].geometry.dispose(); }
      this.frustum[k] = this._frustumLines(key, COLORS[k]);
      this.frustum[k].position.copy(tmp.position); this.frustum[k].quaternion.copy(tmp.quaternion);
      this.gizmos.add(this.frustum[k]);
      if (!(this.dragging && this.selection?.kind === 'tgt' && this.selection.which === k)) this.tgtGizmo[k].position.set(...key.target);
      const vis = k === 'start' || moving;
      g.visible = this.tgtGizmo[k].visible = this.frustum[k].visible = vis;
    }
    this.midGroup.clear();
    if ((cam.mid || []).length <= 8) (cam.mid || []).forEach((k, i) => {
      const g = camModel(COLORS.mid, 0.75);
      const tmp = new THREE.PerspectiveCamera(); applyKey(tmp, k, this.data.aspect);
      g.position.copy(tmp.position); g.quaternion.copy(tmp.quaternion);
      g.userData = { kind: 'cam', which: 'k:' + i };
      g.traverse((o) => { if (!o.userData.kind) o.userData = { kind: 'cam', which: 'k:' + i }; });
      this.camGizmo['k:' + i] = g;
      this.midGroup.add(g);
    });
    const cg = this.camGizmo.cur;
    cg.visible = this.autoKey;
    if (this.autoKey) {
      const dragCur = this.dragging && this.selection?.which === 'cur';
      if (!dragCur && !(this._curHeld && this._curKey)) this._curKey = sampleCamera({ ...cam, handheld: 0 }, this.t);
      const tmp = new THREE.PerspectiveCamera(); applyKey(tmp, this._curKey, this.data.aspect);
      if (!dragCur) cg.position.copy(tmp.position);
      cg.quaternion.copy(tmp.quaternion);
    }
    if (this.pathLine) { this.gizmos.remove(this.pathLine); this.pathLine.geometry.dispose(); }
    const pts = [];
    const nPath = Math.max(30, (cam.mid || []).length * 2);
    for (let i = 0; i <= nPath; i++) { const s = sampleCamera({ ...cam, handheld: 0 }, i / nPath); pts.push(new THREE.Vector3(...s.pos)); }
    this.pathLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: '#fbbf24', dashSize: 0.15, gapSize: 0.08 }));
    this.pathLine.computeLineDistances();
    this.pathLine.visible = moving;
    this.gizmos.add(this.pathLine);
  }

  // ----- modes
  // ----- perform the camera: the shot plays in real time while the director operates the camera live
  // (W A S D move, Q E down / up, drag the mouse to look, wheel to zoom, Shift faster; a gamepad works too).
  // cb: { onState({ phase: 'count'|'rec', count, progress }), onDone(keys), onCancel() }
  startPerform(cb = {}) {
    if (!this.data || this.perf) return;
    const k0 = sampleCamera({ ...this.data.cam, handheld: 0 }, 0);
    const tmp = new THREE.PerspectiveCamera(); applyKey(tmp, k0, this.data.aspect);
    const eu = new THREE.Euler().setFromQuaternion(tmp.quaternion, 'YXZ');
    const dist = Math.max(1, Math.hypot(...k0.target.map((v, i) => v - k0.pos[i])));
    this.perf = {
      cb, phase: 'count', until: performance.now() + 3000, lastCount: 0, samples: [],
      pos: new THREE.Vector3(...k0.pos), vel: new THREE.Vector3(), yaw: eu.y, pitch: eu.x, goalYaw: eu.y, goalPitch: eu.x, lens: k0.lens, goalLens: k0.lens, roll: k0.roll || 0, dist,
      keys: new Set(), drag: null, prev: { main: this.main, loop: this.loop, orbit: this.orbit.enabled, lens: this.lensOrbit.enabled, tc: this.tc.enabled },
    };
    this.perf.key = { ...k0 };
    this.main = 'camera'; this.orbit.enabled = false; this.lensOrbit.enabled = false; this.tc.enabled = false;
    this.loop = false; this.playing = false; this.t = 0; this.scrub = null; this._lastT = -1;
    const P = this.perf;
    const mine = (k) => 'wasdqe'.includes(k) || k === 'shift' || k === 'escape' || k === ' ' || k.startsWith('arrow');
    P.onKey = (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
      const k = e.key.toLowerCase(); if (!mine(k)) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.type === 'keyup') { P.keys.delete(k); return; }
      if (k === 'escape') { this.stopPerform(false); return; }
      P.keys.add(k);
    };
    P.onDown = (e) => { if (e.target !== this.canvas) return; e.preventDefault(); e.stopPropagation(); P.drag = { x: e.clientX, y: e.clientY }; this.canvas.setPointerCapture?.(e.pointerId); };
    P.onMove = (e) => {
      if (!P.drag) return;
      const k = 0.0032 * Math.min(1, 35 / P.lens + 0.25); // finer at long lenses
      P.goalYaw -= (e.clientX - P.drag.x) * k; P.goalPitch = Math.max(-1.45, Math.min(1.45, P.goalPitch - (e.clientY - P.drag.y) * k));
      P.drag = { x: e.clientX, y: e.clientY };
    };
    P.onUp = () => { P.drag = null; };
    P.onWheel = (e) => { e.preventDefault(); e.stopPropagation(); P.goalLens = Math.max(12, Math.min(135, P.goalLens * (e.deltaY < 0 ? 1.08 : 1 / 1.08))); };
    window.addEventListener('keydown', P.onKey, true); window.addEventListener('keyup', P.onKey, true);
    this.container.addEventListener('pointerdown', P.onDown, true);
    window.addEventListener('pointermove', P.onMove); window.addEventListener('pointerup', P.onUp);
    this.container.addEventListener('wheel', P.onWheel, { capture: true, passive: false });
    cb.onState?.({ phase: 'count', count: 3 });
  }
  stopPerform(done) {
    const P = this.perf; if (!P) return;
    window.removeEventListener('keydown', P.onKey, true); window.removeEventListener('keyup', P.onKey, true);
    this.container.removeEventListener('pointerdown', P.onDown, true);
    window.removeEventListener('pointermove', P.onMove); window.removeEventListener('pointerup', P.onUp);
    this.container.removeEventListener('wheel', P.onWheel, { capture: true });
    this.perf = null;
    this.playing = false; this.loop = P.prev.loop;
    this.main = P.prev.main; this.orbit.enabled = P.prev.orbit; this.lensOrbit.enabled = P.prev.lens; this.tc.enabled = P.prev.tc;
    if (done && P.samples.length > 1) {
      const keys = resampleTake(P.samples, Math.round(Math.max(6, Math.min(90, (this.data?.shot?.duration || 5) * 6))));
      P.cb.onDone?.(keys);
    } else P.cb.onCancel?.();
    this.t = 0; this._lastT = -1;
  }
  _performStep(dt) {
    const P = this.perf; dt = Math.min(dt, 0.1);
    // input: keys and the first gamepad
    const gp = navigator.getGamepads?.()?.find((g) => g);
    const dz = (v) => (Math.abs(v) < 0.15 ? 0 : v);
    const fwd = new THREE.Vector3(Math.sin(P.yaw) * -1, 0, Math.cos(P.yaw) * -1); // the camera looks down -z at yaw 0
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const want = new THREE.Vector3();
    const has = (k) => P.keys.has(k);
    if (has('w') || has('arrowup')) want.add(fwd); if (has('s') || has('arrowdown')) want.sub(fwd);
    if (has('d') || has('arrowright')) want.add(right); if (has('a') || has('arrowleft')) want.sub(right);
    if (has('e')) want.y += 1; if (has('q')) want.y -= 1;
    if (gp) {
      want.addScaledVector(right, dz(gp.axes[0] || 0)).addScaledVector(fwd, -dz(gp.axes[1] || 0));
      want.y += (gp.buttons[7]?.value || 0) - (gp.buttons[6]?.value || 0);
      P.goalYaw -= dz(gp.axes[2] || 0) * 1.6 * dt; P.goalPitch = Math.max(-1.45, Math.min(1.45, P.goalPitch - dz(gp.axes[3] || 0) * 1.2 * dt));
      if (gp.buttons[5]?.pressed) P.goalLens = Math.min(135, P.goalLens * (1 + dt)); if (gp.buttons[4]?.pressed) P.goalLens = Math.max(12, P.goalLens / (1 + dt));
    }
    if (want.lengthSq() > 1) want.normalize();
    want.multiplyScalar(has('shift') || gp?.buttons[0]?.pressed ? 4 : 1.4);
    // weight: the camera speeds up and settles smoothly (like a dolly and a fluid head)
    P.vel.lerp(want, 1 - Math.exp(-dt * 5));
    P.pos.addScaledVector(P.vel, dt);
    const ground = this.world.groundAt(P.pos.x, P.pos.z) + 0.15; if (P.pos.y < ground) P.pos.y = ground;
    const s = 1 - Math.exp(-dt * 10);
    P.yaw += (P.goalYaw - P.yaw) * s; P.pitch += (P.goalPitch - P.pitch) * s; P.lens += (P.goalLens - P.lens) * (1 - Math.exp(-dt * 6));
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(P.pitch, P.yaw, 0, 'YXZ'));
    const tgt = P.pos.clone().addScaledVector(dir, P.dist);
    const r = (v) => +v.toFixed(3);
    P.key = { pos: P.pos.toArray().map(r), target: tgt.toArray().map(r), lens: +P.lens.toFixed(1), roll: P.roll };
    const now = performance.now();
    if (P.phase === 'count') {
      const n = Math.ceil((P.until - now) / 1000);
      if (n !== P.lastCount) { P.lastCount = n; P.cb.onState?.({ phase: 'count', count: Math.max(0, n) }); }
      if (now >= P.until) { P.phase = 'rec'; this.t = 0; this.playing = true; P.samples = [{ t: 0, ...P.key }]; P.cb.onState?.({ phase: 'rec', progress: 0 }); }
      return;
    }
    P.samples.push({ t: Math.min(1, this.t), ...P.key });
    if ((P._n = (P._n || 0) + 1) % 6 === 0) P.cb.onState?.({ phase: 'rec', progress: this.t });
    if (!this.playing || this.t >= 1) this.stopPerform(true);
  }

  setMain(m) {
    this.main = m;
    this.lensOrbit.enabled = m === 'camera' && this.lockCam;
    this.orbit.enabled = m === 'director';
    this.tc.enabled = m === 'director';
    if (m === 'camera') { this.pause(); this.scrub = null; this._syncLensOrbit(); }
  }
  setLock(on) { this.lockCam = !!on; this.lensOrbit.enabled = this.main === 'camera' && this.lockCam; }
  setFocus(id) { this.focusId = id || null; }
  _inInset(e) {
    const r = this.canvas.getBoundingClientRect(); const x = e.clientX - r.left, y = e.clientY - r.top; const ins = this._insetRect();
    return x > ins.x && x < ins.x + ins.w && (this.h - y) > ins.y && (this.h - y) < ins.y + ins.h;
  }
  // leave the camera view for the free view, starting exactly where the camera is
  _toFreeView() {
    if (this.main !== 'camera') return;
    const fwd = new THREE.Vector3(); this.shotCam.getWorldDirection(fwd);
    const key = this.autoKey ? this._key('cur') : this._key(this.editKey);
    const dist = key ? Math.max(1, new THREE.Vector3(...key.pos).distanceTo(new THREE.Vector3(...key.target))) : 4;
    this.dirCam.position.copy(this.shotCam.position);
    this.orbit.target.copy(this.shotCam.position).addScaledVector(fwd, dist);
    this.dirCam.lookAt(this.orbit.target);
    this._keepView = true;
    this.setMain('director');
    this.orbit.update();
    this.cb.onMain?.('director');
  }
  // put the shot camera where you are looking from in the free view (Blender: camera to view)
  cameraToView() {
    const which = this.autoKey ? 'cur' : this.editKey; const key = this._key(which); if (!key) return;
    if (which === 'cur') this._curHeld = true;
    key.pos = this.dirCam.position.toArray().map((n) => +n.toFixed(3));
    key.target = this.orbit.target.toArray().map((n) => +n.toFixed(3));
    this._updateGizmos(); this._syncLensOrbit(); this._commitCamera(which);
  }
  // F: frame what is selected (a person, a thing, a camera), or everyone in the shot
  _focusObj() {
    const s = this.selection;
    if (s && (s.kind === 'phandle' || s.kind === 'fk')) return this.world.chars.get(this.poseEdit?.id);
    if (s) return this._objFor(s);
    if (this.poseEdit) return this.world.chars.get(this.poseEdit.id);
    if (this.focusId) return this.world.chars.get(this.focusId) || this.world.props.get(this.focusId) || null;
    return null;
  }
  frameSelected() {
    if (!this.data) return;
    const o = this._focusObj();
    const box = new THREE.Box3();
    const add = (obj) => { obj.updateMatrixWorld(true); obj.traverse((m) => { if (m.isMesh && m.visible && m.layers.test(this.shotCam.layers)) box.expandByObject(m, false); }); };
    if (o) add(o); else for (const c of this.world.chars.values()) add(c);
    if (box.isEmpty()) { if (o) box.setFromCenterAndSize(o.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(0.6, 0.6, 0.6)); else return; }
    const sph = box.getBoundingSphere(new THREE.Sphere()); const r = Math.max(0.25, sph.radius);
    const fit = (vf, aspect) => r / Math.sin(Math.min(vf, 2 * Math.atan(Math.tan(vf / 2) * aspect)) / 2);
    if (this.main === 'camera' && this.lockCam) {
      const which = this.autoKey ? 'cur' : this.editKey; const key = this._key(which); if (!key) return;
      const pos = new THREE.Vector3(...key.pos);
      const dir = sph.center.clone().sub(pos); if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1); dir.normalize();
      this._tween = { cam: 'shot', which, k: 0, p0: pos, t0: new THREE.Vector3(...key.target), p1: sph.center.clone().addScaledVector(dir, -fit(vfov(key.lens), this.data.aspect) * 0.95), t1: sph.center.clone() };
      return;
    }
    if (this.main === 'camera') this._toFreeView();
    const dir = this.dirCam.position.clone().sub(this.orbit.target); if (dir.lengthSq() < 1e-6) dir.set(1, 1, 1); dir.normalize();
    this._tween = { cam: 'dir', k: 0, p0: this.dirCam.position.clone(), t0: this.orbit.target.clone(), p1: sph.center.clone().addScaledVector(dir, fit(THREE.MathUtils.degToRad(this.dirCam.fov), this.w / Math.max(1, this.h)) * 0.95), t1: sph.center.clone() };
  }
  _stepTween(dt) {
    const tw = this._tween; if (!tw) return;
    tw.k = Math.min(1, tw.k + dt / 0.3); const e = 1 - (1 - tw.k) ** 3;
    const pos = tw.p0.clone().lerp(tw.p1, e), tgt = tw.t0.clone().lerp(tw.t1, e);
    if (tw.cam === 'dir') { this.dirCam.position.copy(pos); this.orbit.target.copy(tgt); this.dirCam.lookAt(tgt); }
    else {
      const key = this._key(tw.which); if (!key) { this._tween = null; return; }
      if (tw.which === 'cur') this._curHeld = true;
      key.pos = pos.toArray().map((n) => +n.toFixed(3)); key.target = tgt.toArray().map((n) => +n.toFixed(3));
      this._updateGizmos(); this._syncLensOrbit();
    }
    if (tw.k >= 1) { this._tween = null; if (tw.cam === 'shot') this._commitCamera(tw.which); }
  }
  setEditKey(k) { this.editKey = k; this.scrub = null; if (this.main === 'camera') this._syncLensOrbit(); }
  setTool(t) { this.tool = t; if (this.selection) this._reattach(); }
  play() { this.playing = true; if (this.t >= 0.999) this.t = 0; this.scrub = null; }
  pause() { this.playing = false; this._curKey = null; this._curHeld = false; }
  setTime(t) { this.t = t; this.scrub = t; this.playing = false; this._curKey = null; this._curHeld = false; if (this.data) { this._updateGizmos(); if (this.main === 'camera') this._syncLensOrbit(); } }

  _syncLensOrbit() {
    const key = this.autoKey ? this._key('cur') : this._key(this.editKey);
    if (!key) return;
    applyKey(this.shotCam, key, this.data.aspect);
    this.lensOrbit.target.set(...key.target);
    this.lensOrbit.update();
  }
  _lensDragged() {
    if (this.main !== 'camera' || !this.data) return;
    const key = this.autoKey ? this._key('cur') : this._key(this.editKey);
    if (!key) return;
    if (this.autoKey) this._curHeld = true;
    key.pos = this.shotCam.position.toArray().map((n) => +n.toFixed(3));
    key.target = this.lensOrbit.target.toArray().map((n) => +n.toFixed(3));
    this._updateGizmos();
  }

  _fly(dt) {
    const shot = this.main === 'camera';
    const cam = shot ? this.shotCam : this.dirCam, ctl = shot ? this.lensOrbit : this.orbit;
    const speed = (this.keys.has('shift') ? 6 : 2) * (shot ? 1 : 1.5) * Math.min(dt, 0.1);
    const fwd = new THREE.Vector3(); cam.getWorldDirection(fwd); fwd.y = 0; if (fwd.lengthSq() < 1e-6) return; fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const mv = new THREE.Vector3();
    if (this.keys.has('w')) mv.add(fwd); if (this.keys.has('s')) mv.sub(fwd);
    if (this.keys.has('d')) mv.add(right); if (this.keys.has('a')) mv.sub(right);
    if (this.keys.has('e')) mv.y += 1; if (this.keys.has('q')) mv.y -= 1;
    if (!mv.lengthSq()) return;
    mv.normalize().multiplyScalar(speed);
    if (!shot) { cam.position.add(mv); ctl.target.add(mv); return; }
    this._syncLensOrbit();
    cam.position.add(mv); ctl.target.add(mv); ctl.update();
    this._lensDragged(); this._flewShot = true;
  }

  // ----- selection & dragging
  select(sel) {
    this.selection = sel;
    this._reattach();
    this.cb.onSelect?.(sel);
  }
  _objFor(sel) {
    if (!sel) return null;
    if (sel.kind === 'cam') return this.camGizmo[sel.which];
    if (sel.kind === 'light') return this.world.lights.get(sel.id);
    if (sel.kind === 'phandle') return this.poseHandles?.[sel.which];
    if (sel.kind === 'fk') return this.fkProxy;
    if (sel.kind === 'tgt') return this.tgtGizmo[sel.which];
    if (sel.kind === 'character') return this.world.chars.get(sel.id);
    if (sel.kind === 'prop') return this.world.props.get(sel.id);
    return null;
  }
  _reattach() {
    const obj = this._objFor(this.selection);
    if (!obj) { this.tc.detach(); return; }
    if (this.selection.kind === 'fk') {
      this._placeFkProxy(); this.tc.attach(obj);
      this.tc.setMode('rotate'); this.tc.setSpace('local'); this.tc.showX = this.tc.showY = this.tc.showZ = true;
      return;
    }
    this.tc.setSpace('world');
    this.tc.attach(obj);
    const rot = this.tool === 'rotate' && (this.selection.kind === 'character' || this.selection.kind === 'prop');
    const flatKinds = ['character', 'prop'].includes(this.selection.kind);
    if (this.tool === 'scale' && flatKinds) { // T: scale, kept even on all sides (drag any handle, or the white centre)
      this.tc.setMode('scale'); this.tc.showX = this.tc.showY = this.tc.showZ = true;
      this._scale0 = obj.scale.x;
      return;
    }
    this.tc.setMode(rot ? 'rotate' : 'translate');
    this.tc.showX = rot ? false : true;
    this.tc.showZ = rot ? false : true;
    const freeChar = this.selection.kind === 'character' && this.data?.layout?.characters?.[this.selection.id]?.free;
    this.tc.showY = rot ? true : !flatKinds || !!freeChar; // someone not held to the ground can be lifted with the up arrow
  }
  _click(e) {
    if (!this._down || Math.hypot(e.clientX - this._down.x, e.clientY - this._down.y) > 4) return;
    if (this.dragging) return;
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    // click on inset swaps views
    const ins = this._insetRect();
    if (x > ins.x && x < ins.x + ins.w && (this.h - y) > ins.y && (this.h - y) < ins.y + ins.h) { this.cb.onSwap?.(); return; }
    if (this.main !== 'director') {
      // in the camera view a click picks a person or thing (so F can frame them)
      const fr = this._fit({ x: 0, y: 0, w: this.w, h: this.h }, this.data.aspect);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((x - fr.x) / fr.w) * 2 - 1, (((this.h - y) - fr.y) / fr.h) * 2 - 1), this.shotCam);
      for (const h of ray.intersectObjects([...this.world.chars.values(), ...this.world.props.values()], true)) {
        let o = h.object; while (o && !o.userData?.kind) o = o.parent;
        if (o && (o.userData.kind === 'character' || o.userData.kind === 'prop')) { this.select({ kind: o.userData.kind, id: o.userData.id }); return; }
      }
      this.select(null); return;
    }
    const ray = new THREE.Raycaster();
    ray.layers.enableAll();
    ray.setFromCamera(new THREE.Vector2((x / this.w) * 2 - 1, -(y / this.h) * 2 + 1), this.dirCam);
    const targets = [...this.world.chars.values(), ...this.world.props.values(), this.camGizmo.start, this.camGizmo.end, this.camGizmo.cur, this.midGroup, this.tgtGizmo.start, this.tgtGizmo.end, this.others, this.world.lightGroup, this.poseGroup];
    const hits = ray.intersectObjects(targets, true).filter((h) => h.object.visible && h.object.type !== 'Sprite');
    for (const h of hits) {
      let o = h.object;
      while (o && !o.userData?.kind) o = o.parent;
      if (!o || !o.visible) continue;
      const u = o.userData;
      if (u.kind === 'othershot') { this.cb.onPickShot?.(u.id); return; }
      if (u.kind === 'phandle') { this.select({ kind: 'phandle', which: u.which }); return; }
      if (u.kind === 'cam' || u.kind === 'tgt') { this.select({ kind: u.kind, which: u.which }); if (u.which !== 'cur') this.cb.onEditKey?.(u.which); return; }
      this.select({ kind: u.kind, id: u.id });
      return;
    }
    this.select(null);
  }
  _objectMoved() {
    const s = this.selection; if (!s || !this.data) return;
    const obj = this._objFor(s);
    const r3 = (v) => v.toArray().map((n) => +n.toFixed(3));
    if (s.kind === 'phandle') { this._poseDrag(s.which); return; }
    if (s.kind === 'fk') { this._fkDrag(); return; }
    if (s.kind === 'light') {
      const L = (this.data.layout.lighting?.lights || []).find((l) => l.id === s.id);
      if (L) { Object.assign(L, { x: +obj.position.x.toFixed(3), y: +obj.position.y.toFixed(3), z: +obj.position.z.toFixed(3) }); placeLight(obj, L); }
      return;
    }
    if (s.kind === 'cam') {
      const key = this._key(s.which);
      const delta = obj.position.clone().sub(new THREE.Vector3(...key.pos));
      key.pos = r3(obj.position);
      if (this.cb.moveTargetWithCamera?.()) key.target = r3(new THREE.Vector3(...key.target).add(delta));
      this._updateGizmos();
    } else if (s.kind === 'tgt') {
      this._key(s.which).target = r3(obj.position);
      this._updateGizmos();
    } else if ((s.kind === 'character' || s.kind === 'prop') && this.tc.mode === 'scale') {
      // uniform: follow whichever side was pulled the most
      const v = [obj.scale.x, obj.scale.y, obj.scale.z], s0 = this._scale0 || 1;
      const k = Math.min(20, Math.max(0.05, v.reduce((m, x) => (Math.abs(x - s0) > Math.abs(m - s0) ? x : m), s0)));
      obj.scale.setScalar(k); this._scale0 = k;
      if (s.kind === 'character' && !this.data.layout.characters[s.id]?.free) obj.position.y = this.world.groundAt(obj.position.x, obj.position.z);
      this.cb.onScaling?.(+k.toFixed(2));
    } else if (s.kind === 'character') {
      const c = this.data.layout.characters[s.id];
      const free = !!c?.free;
      if (!free) obj.position.y = this.world.groundAt(obj.position.x, obj.position.z); // stays on the ground (it used to jump to height 0)
      this.data.layout.characters[s.id] = { ...c, x: +obj.position.x.toFixed(3), z: +obj.position.z.toFixed(3), rot: +obj.rotation.y.toFixed(4), ...(free ? { y: +obj.position.y.toFixed(3) } : {}) };
    } else if (s.kind === 'prop') {
      obj.position.y = this.world.groundAt(obj.position.x, obj.position.z);
      const p = this.data.layout.props.find((p) => p.id === s.id);
      if (p) Object.assign(p, { x: +obj.position.x.toFixed(3), z: +obj.position.z.toFixed(3), rot: +obj.rotation.y.toFixed(4) });
    }
  }
  _commitSelection() {
    const s = this.selection; if (!s) return;
    if (s.kind === 'phandle' || s.kind === 'fk') { const pe = this.poseEdit; if (pe) this.cb.onPoseChange?.(pe.id, toCustom(pe.dirs, pe.ground, 'custom pose', pe.twist)); this._fk0 = null; if (s.kind === 'fk') this._placeFkProxy(); return; }
    if (s.kind === 'cam' || s.kind === 'tgt') this._commitCamera(s.which);
    else if (s.kind === 'light') this.cb.onLightsChange?.(structuredClone(this.data.layout.lighting.lights));
    else if ((s.kind === 'character' || s.kind === 'prop') && this.tc.mode === 'scale') {
      const o = this._objFor(s); const k = +o.scale.x.toFixed(3);
      if (s.kind === 'character') {
        if (this.cb.onCharScale) { this.cb.onCharScale(s.id, k, this.t, this.autoKey); return; }
        this.data.layout.characters[s.id] = { ...this.data.layout.characters[s.id], scale: k };
      } else {
        const p = this.data.layout.props.find((q) => q.id === s.id); if (!p) return;
        if (p.type === 'model') { p.size = +((p.size || 1.5) * k).toFixed(3); o.scale.setScalar(1); this._scale0 = 1; } else p.scale = k; // a 3D model's size is its largest side in metres
      }
      this.cb.onLayoutChange?.(structuredClone(this.data.layout));
    }
    else if (s.kind === 'character' && (this.autoKey || this.data.shot.anim?.[s.id]?.length)) {
      const o = this.world.chars.get(s.id);
      this.cb.onCharKey?.(s.id, this.t, { x: +o.position.x.toFixed(3), z: +o.position.z.toFixed(3), rot: +o.rotation.y.toFixed(4), ...(this.data.layout.characters[s.id]?.free ? { y: +o.position.y.toFixed(3) } : {}) });
    } else this.cb.onLayoutChange?.(structuredClone(this.data.layout));
  }
  _commitCamera(which) { const k = this._key(which); if (k) this.cb.onCameraChange?.(which, structuredClone(k), this.t); }

  // ----- rendering
  // for the conversation: what the director sees as a picture, what is under a point of the view, and whether the view moved
  snapshot(width = 768) {
    if (!this.data || !this.w) return null;
    this._draw(); const k = Math.min(1, width / this.canvas.width), c = document.createElement('canvas'); c.width = Math.round(this.canvas.width * k); c.height = Math.round(this.canvas.height * k);
    c.getContext('2d').drawImage(this.canvas, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.82);
  }
  viewSig() { const c = this.main === 'director' ? this.dirCam : this.shotCam; return this.playing ? 'playing' : [this.main, ...c.position.toArray(), ...c.quaternion.toArray()].map((v) => (typeof v === 'number' ? v.toFixed(2) : v)).join(); }
  pickAt(x, y) { // px in the canvas
    if (this.main === 'director') return pickScene(this.world, this.dirCam, (x / this.w) * 2 - 1, -(y / this.h) * 2 + 1);
    const f = this._fit({ x: 0, y: 0, w: this.w, h: this.h }, this.data.aspect);
    return pickScene(this.world, this.shotCam, ((x - f.x) / f.w) * 2 - 1, (((this.h - y) - f.y) / f.h) * 2 - 1);
  }
  _insetRect() {
    const w = Math.round(this.w * 0.3);
    const otherAspect = this.main === 'director' ? this.data?.aspect || 16 / 9 : 16 / 10;
    const h = Math.round(w / otherAspect);
    return { x: this.w - w - 12, y: 12, w, h };
  }
  _fit(rect, aspect) {
    let w = rect.w, h = w / aspect;
    if (h > rect.h) { h = rect.h; w = h * aspect; }
    return { x: rect.x + (rect.w - w) / 2, y: rect.y + (rect.h - h) / 2, w, h };
  }
  _renderView(which, rect, clearColor) {
    const r = this.renderer;
    r.setViewport(rect.x, rect.y, rect.w, rect.h);
    r.setScissor(rect.x, rect.y, rect.w, rect.h);
    r.setScissorTest(true);
    if (which === 'director') {
      this.dirCam.aspect = rect.w / rect.h; this.dirCam.updateProjectionMatrix();
      this.gizmos.visible = true; this.tcHelper.visible = this.main === 'director' && !!this.tc.object;
      r.setClearColor(clearColor); r.clear();
      // while posing by hand, show only the pose handles (cameras and look-at dots get in the way up close)
      const hidden = this.poseEdit ? this.gizmos.children.filter((o) => o !== this.poseGroup && o.visible) : [];
      for (const o of hidden) o.visible = false;
      r.render(this.scene, this.dirCam);
      for (const o of hidden) o.visible = true;
    } else {
      this.gizmos.visible = false; this.tcHelper.visible = false;
      r.setClearColor('#000000'); r.clear();
      const fr = this._fit(rect, this.data.aspect);
      r.setViewport(fr.x, fr.y, fr.w, fr.h); r.setScissor(fr.x, fr.y, fr.w, fr.h);
      r.render(this.scene, this.shotCam);
    }
  }
  _loop() {
    this.raf = requestAnimationFrame(this._loop);
    if (!this.data || !this.w) return;
    if (document.body.classList.contains('loced-open')) { this.clock.getDelta(); return; } // paused under the location editor
    const dt = this.clock.getDelta();
    const cam = this.data.cam;
    const dur = Math.max(1, this.data.shot.duration || 5);
    if (this.playing) {
      this.t += dt / dur;
      if (this.t >= 1) { if (this.loop) this.t = 0; else { this.t = 1; this.playing = false; this.cb.onEnded?.(); } }
      this.cb.onTime?.(this.t);
    }
    if (this.perf) this._performStep(dt);
    else if (this.keys.size && (this.main === 'director' || !this.playing)) this._fly(dt);
    this._stepTween(dt);
    if (this.fkHandles) for (const m of Object.values(this.fkHandles)) m.quaternion.copy(this.dirCam.quaternion);
    let key;
    if (this.perf) key = this.perf.key;
    else if (this.autoKey && !this.playing) key = this._key('cur');
    else if (this.playing || this.scrub !== null) key = sampleCamera(cam, this.t);
    else key = this._key(this.editKey) || cam.start;
    applyKey(this.shotCam, key, this.data.aspect);
    if (this._lastT !== this.t && hasAnim(this.data.shot) && !this.dragging) {
      this._lastT = this.t;
      this.world.setLayout(this.displayLayout(), this.data.characters);
    }
    if (this.orbit.enabled) this.orbit.update();

    this._draw();
  }
  _draw() {
    const full = { x: 0, y: 0, w: this.w, h: this.h };
    const ins = this._insetRect();
    this.renderer.setScissorTest(false);
    this.world.prepareProjection(this.renderer); // projector depth maps (only when the set or its images changed)
    this.renderer.setClearColor('#07080c'); this.renderer.clear();
    if (this.main === 'director') {
      this._renderView('director', full, '#0b0d12');
      this._renderView('camera', ins, '#000');
    } else {
      this._renderView('camera', full, '#000');
      this._renderView('director', ins, '#0b0d12');
    }
  }
}
