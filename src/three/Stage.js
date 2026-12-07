// Interactive 3D stage for the shot editor: director view + camera (lens) view, draggable camera keyframes,
// characters and props, playback of the camera move.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { World, applyKey, textSprite, LABEL_LAYER } from './world.js';
import { sampleCamera, vfov } from '../film/camera.js';
import { layoutAt, hasAnim } from '../film/anim.js';
import { placeLight } from './lighting.js';
import { dirsOf, twoBone, toCustom } from './rig.js';
import { setPose } from './world.js';

const COLORS = { start: '#4ade80', end: '#f87171', other: '#8b93a7', mid: '#fbbf24', cur: '#f5b544' };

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
    this.keys = new Set(); this.hover = false; this.loop = false;
    this._onKeyDown = (e) => {
      if (!this.hover || this.main !== 'camera' || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
      const k = e.key.toLowerCase(); if (!'wasdqe'.includes(k) || k.length !== 1) return;
      e.preventDefault(); this.keys.add(k); if (e.shiftKey) this.keys.add('shift');
    };
    this._onKeyUp = (e) => {
      const k = e.key.toLowerCase(); if (k === 'shift') this.keys.delete('shift');
      if (this.keys.delete(k) && ![...this.keys].some((x) => 'wasdqe'.includes(x))) { this.keys.clear(); this._commitCamera(this.autoKey ? 'cur' : this.editKey); }
    };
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
    this._lastT = this.t;
    if (this.poseEdit && !this.dragging) this._placeHandles();
    this.canvas.style.filter = look.grade && look.grade !== 'none' ? look.grade : look.mono ? 'grayscale(1) contrast(1.15)' : '';
    this._buildOthers(otherShots);
    this._updateGizmos();
    if (this.selection) this._reattach();
    if (first) this.frameDirector();
  }

  displayLayout() { return hasAnim(this.data.shot) ? layoutAt(this.data.layout, this.data.shot, this.t) : this.data.layout; }
  setAutoKey(on) { this.autoKey = on; this.scrub = on ? this.t : null; this._curKey = null; if (this.data) this._updateGizmos(); if (this.selection?.kind === 'cam') this.select(null); }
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
    this.poseEdit = { id, dirs, ground };
    const h = g.userData.body?.userData.height || 1.75;
    const mk = (which, color) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.055 * Math.max(0.6, h / 1.75), 16, 12), new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 })); m.renderOrder = 998; m.userData = { kind: 'phandle', which }; this.poseGroup.add(m); return m; };
    this.poseHandles = { handL: mk('handL', '#22d3ee'), handR: mk('handR', '#f472b6'), footL: mk('footL', '#22d3ee'), footR: mk('footR', '#f472b6'), head: mk('head', '#facc15'), chest: mk('chest', '#a3e635') };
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
    for (const [which, m] of Object.entries(this.poseHandles)) {
      const c = m.position.clone().project(this.dirCam);
      if (c.z > 1) continue;
      const sx = ((c.x + 1) / 2) * this.w, sy = ((1 - c.y) / 2) * this.h;
      // the handle's radius on screen
      const rad = m.geometry.parameters.radius;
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
    this.canvas.style.cursor = over ? 'grab' : '';
  }
  _handleDown(e) {
    if (e.button !== 0) return;
    const which = this._handleAt(e);
    if (!which) return;
    e.stopPropagation(); e.preventDefault();
    this._down = null; // not a click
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
      const pe = this.poseEdit; if (pe) this.cb.onPoseChange?.(pe.id, toCustom(pe.dirs, pe.ground, 'custom pose'));
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  }
  stopPoseEdit() {
    if (this.selection?.kind === 'phandle') this.select(null);
    if (this.poseEdit && this._viewBeforePose) { this.dirCam.position.copy(this._viewBeforePose.pos); this.orbit.target.copy(this._viewBeforePose.target); this.orbit.update(); }
    this._viewBeforePose = null;
    this.poseGroup.clear(); this.poseHandles = null; this.poseEdit = null;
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
    setPose(g, { dirs: pe.dirs, ground: pe.ground });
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
    (cam.mid || []).forEach((k, i) => {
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
      if (!dragCur) this._curKey = sampleCamera({ ...cam, handheld: 0 }, this.t);
      const tmp = new THREE.PerspectiveCamera(); applyKey(tmp, this._curKey, this.data.aspect);
      if (!dragCur) cg.position.copy(tmp.position);
      cg.quaternion.copy(tmp.quaternion);
    }
    if (this.pathLine) { this.gizmos.remove(this.pathLine); this.pathLine.geometry.dispose(); }
    const pts = [];
    for (let i = 0; i <= 30; i++) { const s = sampleCamera({ ...cam, handheld: 0 }, i / 30); pts.push(new THREE.Vector3(...s.pos)); }
    this.pathLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: '#fbbf24', dashSize: 0.15, gapSize: 0.08 }));
    this.pathLine.computeLineDistances();
    this.pathLine.visible = moving;
    this.gizmos.add(this.pathLine);
  }

  // ----- modes
  setMain(m) {
    this.main = m;
    this.lensOrbit.enabled = m === 'camera';
    this.orbit.enabled = m === 'director';
    this.tc.enabled = m === 'director';
    if (m === 'camera') { this.pause(); this.scrub = null; this._syncLensOrbit(); }
  }
  setEditKey(k) { this.editKey = k; this.scrub = null; if (this.main === 'camera') this._syncLensOrbit(); }
  setTool(t) { this.tool = t; if (this.selection) this._reattach(); }
  play() { this.playing = true; if (this.t >= 0.999) this.t = 0; this.scrub = null; }
  pause() { this.playing = false; }
  setTime(t) { this.t = t; this.scrub = t; this.playing = false; this._curKey = null; if (this.data) { this._updateGizmos(); if (this.main === 'camera') this._syncLensOrbit(); } }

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
    key.pos = this.shotCam.position.toArray().map((n) => +n.toFixed(3));
    key.target = this.lensOrbit.target.toArray().map((n) => +n.toFixed(3));
    this._updateGizmos();
  }

  _fly(dt) {
    const speed = (this.keys.has('shift') ? 6 : 2) * Math.min(dt, 0.1);
    const fwd = new THREE.Vector3(); this.shotCam.getWorldDirection(fwd); fwd.y = 0; if (fwd.lengthSq() < 1e-6) return; fwd.normalize();
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    const mv = new THREE.Vector3();
    if (this.keys.has('w')) mv.add(fwd); if (this.keys.has('s')) mv.sub(fwd);
    if (this.keys.has('d')) mv.add(right); if (this.keys.has('a')) mv.sub(right);
    if (this.keys.has('e')) mv.y += 1; if (this.keys.has('q')) mv.y -= 1;
    if (!mv.lengthSq()) return;
    mv.normalize().multiplyScalar(speed);
    this._syncLensOrbit();
    this.shotCam.position.add(mv); this.lensOrbit.target.add(mv); this.lensOrbit.update();
    this._lensDragged();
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
    if (sel.kind === 'tgt') return this.tgtGizmo[sel.which];
    if (sel.kind === 'character') return this.world.chars.get(sel.id);
    if (sel.kind === 'prop') return this.world.props.get(sel.id);
    return null;
  }
  _reattach() {
    const obj = this._objFor(this.selection);
    if (!obj) { this.tc.detach(); return; }
    this.tc.attach(obj);
    const rot = this.tool === 'rotate' && (this.selection.kind === 'character' || this.selection.kind === 'prop');
    this.tc.setMode(rot ? 'rotate' : 'translate');
    const flatKinds = ['character', 'prop'].includes(this.selection.kind);
    this.tc.showX = rot ? false : true;
    this.tc.showZ = rot ? false : true;
    this.tc.showY = rot ? true : !flatKinds;
  }
  _click(e) {
    if (!this._down || Math.hypot(e.clientX - this._down.x, e.clientY - this._down.y) > 4) return;
    if (this.dragging) return;
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    // click on inset swaps views
    const ins = this._insetRect();
    if (x > ins.x && x < ins.x + ins.w && (this.h - y) > ins.y && (this.h - y) < ins.y + ins.h) { this.cb.onSwap?.(); return; }
    if (this.main !== 'director') return;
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
    } else if (s.kind === 'character') {
      obj.position.y = 0;
      this.data.layout.characters[s.id] = { ...this.data.layout.characters[s.id], x: +obj.position.x.toFixed(3), z: +obj.position.z.toFixed(3), rot: +obj.rotation.y.toFixed(4) };
    } else if (s.kind === 'prop') {
      obj.position.y = 0;
      const p = this.data.layout.props.find((p) => p.id === s.id);
      if (p) Object.assign(p, { x: +obj.position.x.toFixed(3), z: +obj.position.z.toFixed(3), rot: +obj.rotation.y.toFixed(4) });
    }
  }
  _commitSelection() {
    const s = this.selection; if (!s) return;
    if (s.kind === 'phandle') { const pe = this.poseEdit; if (pe) this.cb.onPoseChange?.(pe.id, toCustom(pe.dirs, pe.ground, 'custom pose')); return; }
    if (s.kind === 'cam' || s.kind === 'tgt') this._commitCamera(s.which);
    else if (s.kind === 'light') this.cb.onLightsChange?.(structuredClone(this.data.layout.lighting.lights));
    else if (s.kind === 'character' && (this.autoKey || this.data.shot.anim?.[s.id]?.length)) {
      const o = this.world.chars.get(s.id);
      this.cb.onCharKey?.(s.id, this.t, { x: +o.position.x.toFixed(3), z: +o.position.z.toFixed(3), rot: +o.rotation.y.toFixed(4) });
    } else this.cb.onLayoutChange?.(structuredClone(this.data.layout));
  }
  _commitCamera(which) { const k = this._key(which); if (k) this.cb.onCameraChange?.(which, structuredClone(k), this.t); }

  // ----- rendering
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
    const dt = this.clock.getDelta();
    const cam = this.data.cam;
    const dur = Math.max(1, this.data.shot.duration || 5);
    if (this.playing) {
      this.t += dt / dur;
      if (this.t >= 1) { if (this.loop) this.t = 0; else { this.t = 1; this.playing = false; this.cb.onEnded?.(); } }
      this.cb.onTime?.(this.t);
    }
    if (this.keys.size && this.main === 'camera' && !this.playing) this._fly(dt);
    let key;
    if (this.autoKey && !this.playing) key = this._key('cur');
    else if (this.playing || this.scrub !== null) key = sampleCamera(cam, this.t);
    else key = this._key(this.editKey) || cam.start;
    applyKey(this.shotCam, key, this.data.aspect);
    if (this._lastT !== this.t && hasAnim(this.data.shot) && !this.dragging) {
      this._lastT = this.t;
      this.world.setLayout(this.displayLayout(), this.data.characters);
    }
    if (this.orbit.enabled) this.orbit.update();

    const full = { x: 0, y: 0, w: this.w, h: this.h };
    const ins = this._insetRect();
    this.renderer.setScissorTest(false);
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
