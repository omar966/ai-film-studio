// The 3D location editor (like a level editor): fly around the set, pick and move pieces with a gizmo, drop new
// pieces on the ground or on top of other pieces, sculpt and paint the ground with brushes, and line the view up
// with a photo to project it onto the set.
// Mouse: left-drag orbits, middle-drag pans, wheel zooms, right-drag looks around (hold it and use W A S D Q E to fly).
// Keys (not flying): W move, E rotate, R scale, F frame, Delete, Ctrl+D duplicate, Esc, [ and ] brush size.
import { pickScene } from './pick.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { World, makeProp } from './world.js';
import { instantiate, getLoaded, loadModel } from './models.js';
import { terrainHeight, refreshTerrainMesh } from './terrain.js';
import { dab } from './sculpt.js';
import { vfovDeg } from '../film/camera.js';

const LIGHTING = { env: { preset: 'look' }, lookLights: 1, lights: [] };
const RING = 72;

export class LocEditor {
  constructor(container, cb = {}) {
    this.cb = cb;
    this.container = container;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false }));
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.autoClear = false;
    this.canvas = r.domElement; this.canvas.style.display = 'block';
    container.appendChild(this.canvas);

    this.world = new World();
    this.scene = this.world.scene;
    this.world.onAsset = () => { this.world.sig = ''; this._applyData(); };
    this.lens = 24;
    this.cam = new THREE.PerspectiveCamera(vfovDeg(this.lens), 16 / 9, 0.05, 900);
    this.cam.position.set(6, 5, 9);
    this.orbit = new OrbitControls(this.cam, this.canvas);
    this.orbit.target.set(0, 0.8, 0);
    this.orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: null };
    this.orbit.enableDamping = true; this.orbit.dampingFactor = 0.12;
    this.orbit.update();

    this.tc = new TransformControls(this.cam, this.canvas);
    this.tc.setSize(0.85);
    this.scene.add(this.tc.getHelper());
    this.tc.addEventListener('dragging-changed', (e) => { this.orbit.enabled = !e.value; this.tcDragging = e.value; if (!e.value) this._commitPiece(); else { this._tcDragged = true; this._s0 = this.tc.object?.scale.x; this._y0 = this.tc.object?.position.y; } });
    this.tc.addEventListener('objectChange', () => this._pieceMoved());

    // brush cursor: a ring lying on the ground
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RING * 3), 3));
    this.ring = new THREE.LineLoop(rg, new THREE.LineBasicMaterial({ color: '#f5b544', depthTest: false, transparent: true }));
    this.ring.renderOrder = 999; this.ring.frustumCulled = false; this.ring.visible = false;
    this.dot = new THREE.Mesh(new THREE.SphereGeometry(0.08, 12, 8), new THREE.MeshBasicMaterial({ color: '#f5b544', depthTest: false }));
    this.dot.renderOrder = 999; this.dot.visible = false;
    this.scene.add(this.ring, this.dot);

    this.tool = 'select'; // select | sculpt | paint | place
    this.brush = { brush: 'raise', radius: 4, strength: 0.5, ground: 'dirt' };
    this.placing = null; this.ghost = null;
    this.sel = null; this.frameAspect = null;
    this.keys = new Set(); this.flying = false; this.stroke = null; this.hoverPt = null;
    this.data = null;
    this.clock = new THREE.Clock();
    this.ray = new THREE.Raycaster();

    this._ev = [];
    const on = (el, ev, fn, opt) => { el.addEventListener(ev, fn, opt); this._ev.push([el, ev, fn, opt]); };
    on(container, 'pointerdown', (e) => this._down(e), true); // before the orbit / gizmo controls
    on(this.canvas, 'pointermove', (e) => this._move(e));
    on(window, 'pointerup', (e) => this._up(e));
    on(this.canvas, 'contextmenu', (e) => e.preventDefault());
    on(this.canvas, 'pointerleave', () => { this.hoverPt = null; this._cursor(); });
    on(window, 'keydown', (e) => this._key(e, true), true); // capture: Esc here must not close the dialog underneath
    on(window, 'keyup', (e) => this._key(e, false));
    on(window, 'blur', () => this.keys.clear());
    this.ro = new ResizeObserver(() => this._resize()); this.ro.observe(container);
    this._resize();
    this._loop = this._loop.bind(this);
    this.raf = requestAnimationFrame(this._loop);
  }

  dispose() {
    cancelAnimationFrame(this.raf); this.ro.disconnect();
    for (const [el, ev, fn, opt] of this._ev) el.removeEventListener(ev, fn, opt);
    this.tc.detach(); this.tc.dispose(); this.orbit.dispose();
    this.world.proj?.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss?.();
    this.canvas.remove();
  }

  // { set, look, intExt } (set as World.setEnvironment takes it)
  setData(d) { this.data = d; this._applyData(); }
  _applyData() {
    const d = this.data; if (!d) return;
    this.world.setEnvironment({ look: d.look, intExt: d.intExt, time: 'DAY', set: d.set });
    this.world.setLighting(this.renderer, LIGHTING, () => this.world.onAsset());
    this._reattach();
    if (this.placing && !this.ghost) this._makeGhost();
  }

  // ---- tools
  setTool(tool) {
    this.tool = tool;
    if (tool !== 'place') { this.placing = null; this._dropGhost(); }
    if (tool !== 'select') this.select(null);
    this._cursor();
  }
  setBrush(patch) { Object.assign(this.brush, patch); this._cursor(); }
  // spec: { type } or { type: 'model', modelId, size, label }
  startPlacing(spec) { this.setTool('place'); this.placing = spec; this._dropGhost(); this._makeGhost(); }
  setGizmo(mode) { this.tc.setMode(mode); this.tc.showX = this.tc.showZ = mode !== 'rotate'; this.tc.showY = true; this.cb.onGizmo?.(mode); }
  select(id) {
    this.sel = id || null;
    this._reattach();
    this.cb.onSelect?.(this.sel);
  }
  _pieceObj(id) { let f = null; if (id) this.world.setGroup.children.forEach((o) => { if (o.userData.setPieceId === id) f = o; }); return f; }
  _reattach() {
    const o = this._pieceObj(this.sel);
    if (o?.userData.scatter) { this.tc.detach(); return; } // many copies: picked as one, changed in the panel
    if (o) { if (this.tc.object !== o) this.tc.attach(o); } else { this.tc.detach(); if (this.sel && this.data && ![...(this.data.set?.props || []), ...(this.data.set?.scatter || [])].some((p) => p.id === this.sel)) { this.sel = null; this.cb.onSelect?.(null); } }
  }

  // ---- the camera
  setLens(mm) { this.lens = mm; this._resize(); }
  // the frame (letterbox) used to line the view up with an image; null = the whole window
  setFrameAspect(a) { this.frameAspect = a || null; this._resize(); }
  frameRect() {
    const w = this.w, h = this.h; if (!this.frameAspect) return { x: 0, y: 0, w, h };
    const pad = 14; let fw = w - pad * 2, fh = fw / this.frameAspect;
    if (fh > h - pad * 2) { fh = h - pad * 2; fw = fh * this.frameAspect; }
    return { x: (w - fw) / 2, y: (h - fh) / 2, w: fw, h: fh };
  }
  viewCam() {
    const dir = new THREE.Vector3(); this.cam.getWorldDirection(dir);
    const dist = Math.max(2, this.cam.position.distanceTo(this.orbit.target));
    const t = this.cam.position.clone().addScaledVector(dir, dist);
    const r = (v) => v.toArray().map((x) => +x.toFixed(3));
    return { pos: r(this.cam.position), target: r(t), lens: this.lens };
  }
  goTo(cam, lens) {
    this.cam.position.set(...cam.pos); this.orbit.target.set(...cam.target);
    if (lens || cam.lens) this.setLens(lens || cam.lens);
    this.cam.lookAt(this.orbit.target); this.orbit.update();
  }
  // glide to a view (the conversation shows what it changed); any input from the director stops it
  flyTo(cam, sec = 1.1) {
    if (cam.lens) this.setLens(cam.lens);
    this.fly = { t: 0, sec, p0: this.cam.position.clone(), q0: this.orbit.target.clone(), p1: new THREE.Vector3(...cam.pos), q1: new THREE.Vector3(...cam.target) };
  }
  // a view that shows a piece (or the whole set) from roughly the side we look from now
  viewOf(id) {
    const o = this._pieceObj(id); const box = new THREE.Box3();
    if (o && !o.userData.scatter) box.setFromObject(o); else return null;
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(1.2, box.getSize(new THREE.Vector3()).length() / 2);
    const dir = this.cam.position.clone().sub(this.orbit.target).setY(0).normalize(); dir.y = 0.28; dir.normalize();
    const p = c.clone().addScaledVector(dir, (r / Math.sin((this.cam.fov * Math.PI) / 360)) * 1.15);
    p.y = Math.max(p.y, this.world.groundAt(p.x, p.z) + 1);
    return { pos: p.toArray(), target: c.toArray() };
  }
  viewSig() { return [...this.cam.position.toArray(), ...this.cam.quaternion.toArray()].map((v) => v.toFixed(2)).join(); }
  pickAt(x, y) { const f = this.frameRect(); return pickScene(this.world, this.cam, ((x - f.x) / f.w) * 2 - 1, -((y - f.y) / f.h) * 2 + 1); }
  // what the director sees right now, as a small picture for the AI
  snapshot(width = 768) {
    const c = document.createElement('canvas'), k = Math.min(1, width / this.canvas.width); c.width = Math.round(this.canvas.width * k); c.height = Math.round(this.canvas.height * k);
    const help = this.tc.getHelper(), v = help.visible; help.visible = false; this._draw(); help.visible = v;
    c.getContext('2d').drawImage(this.canvas, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  }
  frame() {
    const o = this._pieceObj(this.sel);
    const box = new THREE.Box3();
    if (o) box.setFromObject(o);
    else { const s = this.data?.set; const w = s?.room?.w || 14, dd = s?.room?.d || 14; box.set(new THREE.Vector3(-w / 2, 0, -dd / 2), new THREE.Vector3(w / 2, s?.room?.h || 2, dd / 2)); }
    const c = box.getCenter(new THREE.Vector3()), r = Math.max(0.6, box.getSize(new THREE.Vector3()).length() / 2);
    const dir = this.cam.position.clone().sub(this.orbit.target).normalize();
    const dist = r / Math.sin((this.cam.fov * Math.PI) / 360) * 1.1;
    this.orbit.target.copy(c); this.cam.position.copy(c).addScaledVector(dir, dist); this.orbit.update();
  }

  _resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight; if (!w || !h) return;
    this.w = w; this.h = h;
    this.renderer.setSize(w, h);
    const f = this.frameRect();
    this.cam.aspect = f.w / f.h; this.cam.fov = vfovDeg(this.lens); this.cam.updateProjectionMatrix();
    this.cb.onFrame?.(f);
  }

  // ---- picking
  _ndc(e) {
    const r = this.canvas.getBoundingClientRect(), f = this.frameRect();
    return new THREE.Vector2(((e.clientX - r.left - f.x) / f.w) * 2 - 1, -((e.clientY - r.top - f.y) / f.h) * 2 + 1);
  }
  _rayFrom(e) { this.ray.setFromCamera(this._ndc(e), this.cam); return this.ray.ray; }
  // where a ray meets the ground (terrain or flat floor)
  _groundHit(ray) {
    const t = this.world.terrain;
    if (!t) { if (Math.abs(ray.direction.y) < 1e-4) return null; const d = -ray.origin.y / ray.direction.y; return d > 0 ? ray.at(d, new THREE.Vector3()) : null; }
    const p = new THREE.Vector3(); let prev = 0, d = 0.05;
    const above = (dist) => { ray.at(dist, p); return p.y - terrainHeight(t, p.x, p.z); };
    if (above(0) < 0) return null;
    while (d < 600) {
      if (above(d) < 0) { let a = prev, b = d; for (let k = 0; k < 18; k++) { const m = (a + b) / 2; if (above(m) < 0) b = m; else a = m; } ray.at(b, p); p.y = terrainHeight(t, p.x, p.z); return p.clone(); }
      prev = d; d += 0.1 + d * 0.012;
    }
    return null;
  }
  // set pieces under the pointer (their top-level object), nearest first
  _pieceHits() {
    const objs = this.world.setGroup.children.filter((o) => o.userData.setPieceId && o.visible);
    return this.ray.intersectObjects(objs, true);
  }
  _topPiece(obj) { while (obj && !obj.userData.setPieceId) obj = obj.parent; return obj; }
  // a spot to stand a new piece on: the top of another piece or the ground
  _placeHit(e) {
    const ray = this._rayFrom(e);
    const g = this._groundHit(ray);
    const nm = new THREE.Matrix3();
    for (const h of this._pieceHits()) {
      if (this.ghost && this._isIn(h.object, this.ghost)) continue;
      if (!h.face) continue;
      nm.getNormalMatrix(h.object.matrixWorld); const n = h.face.normal.clone().applyMatrix3(nm).normalize();
      if (g && g.distanceTo(ray.origin) < h.distance) break;
      if (n.y > 0.7) return { p: h.point, on: this._topPiece(h.object)?.userData.setPieceId };
      break;
    }
    return g ? { p: g } : null;
  }
  _isIn(o, root) { while (o) { if (o === root) return true; o = o.parent; } return false; }

  // ---- placing a new piece
  _makeGhost() {
    const s = this.placing; if (!s) return;
    let o = null;
    if (s.type === 'model') { if (!getLoaded(s.modelId)) { loadModel(s.modelId).then(() => { if (this.placing === s && !this.ghost) this._makeGhost(); }); return; } o = instantiate(s.modelId, { size: s.size || 1.5 }); }
    else o = makeProp(s.type, this.data?.look?.palette);
    if (!o) return;
    o.traverse((m) => { if (m.isMesh) { m.material = (Array.isArray(m.material) ? m.material[0] : m.material).clone(); m.material.transparent = true; m.material.opacity = 0.5; m.material.depthWrite = false; m.castShadow = false; } });
    o.visible = false; this.ghost = o; this.scene.add(o);
  }
  _dropGhost() { if (this.ghost) { this.scene.remove(this.ghost); this.ghost = null; } }

  // ---- pointer
  _down(e) {
    if (e.target !== this.canvas) return;
    this.fly = null;
    this._press = { x: e.clientX, y: e.clientY, b: e.button };
    this._tcDragged = false;
    if (e.button === 2) { // look around (and fly with the keys while held)
      this.flying = true; this.orbit.enabled = false; this.canvas.setPointerCapture?.(e.pointerId);
      const eu = new THREE.Euler().setFromQuaternion(this.cam.quaternion, 'YXZ'); this.look = { yaw: eu.y, pitch: eu.x };
      this.flyDist = Math.max(1.5, Math.min(40, this.cam.position.distanceTo(this.orbit.target)));
      e.preventDefault(); e.stopPropagation(); return;
    }
    if (e.button !== 0 || e.altKey) return;
    if ((this.tool === 'sculpt' || this.tool === 'paint') && this.world.terrain) {
      const hit = this._groundHit(this._rayFrom(e)); if (!hit) return;
      e.stopPropagation(); e.preventDefault(); // no orbit while painting the ground
      this.canvas.setPointerCapture?.(e.pointerId);
      const work = JSON.parse(JSON.stringify(this.world.terrain, (k, v) => (k === 'live' ? undefined : v)));
      this.stroke = { work, flatH: terrainHeight(this.world.terrain, hit.x, hit.z), invert: e.shiftKey, seed: Math.random() * 100, pt: hit, any: false };
      this._mesh = this.world.setGroup.children[0]?.children?.find((m) => m.userData.terrain);
    }
  }
  _move(e) {
    this._last = e;
    if (this.flying && this.look) {
      this.look.yaw -= (e.movementX || 0) * 0.0035; this.look.pitch = Math.max(-1.5, Math.min(1.5, this.look.pitch - (e.movementY || 0) * 0.0035));
      this.cam.quaternion.setFromEuler(new THREE.Euler(this.look.pitch, this.look.yaw, 0, 'YXZ'));
      return;
    }
    if (this.stroke) { const h = this._groundHit(this._rayFrom(e)); if (h) this.stroke.pt = h; if (e.shiftKey !== this.stroke.invert) this.stroke.invert = e.shiftKey; }
    if (this.tool === 'sculpt' || this.tool === 'paint') { this.hoverPt = this.world.terrain ? this._groundHit(this._rayFrom(e)) : null; this._cursor(); }
    if (this.tool === 'place' && this.ghost) {
      const h = this._placeHit(e);
      this.ghost.visible = !!h; if (h) { this.ghost.position.copy(h.p); this._ghostOn = h; }
    }
  }
  _up(e) {
    if (e.button === 2 && this.flying) {
      this.flying = false; this.keys.clear();
      const dir = new THREE.Vector3(); this.cam.getWorldDirection(dir);
      this.orbit.target.copy(this.cam.position).addScaledVector(dir, this.flyDist || 6);
      this.orbit.enabled = true; this.orbit.update();
      return;
    }
    if (e.button !== 0) return;
    if (this.stroke) { this._endStroke(); return; }
    const p = this._press; this._press = null;
    if (!p || e.target !== this.canvas || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 5 || this._tcDragged) return;
    if (this.tool === 'place' && this.ghost && this._ghostOn) {
      const pt = this._ghostOn.p, gy = this.world.groundAt(pt.x, pt.z);
      const y = pt.y - gy;
      const piece = { ...this.placing, x: +pt.x.toFixed(2), z: +pt.z.toFixed(2), rot: +(this.ghost.rotation.y || 0).toFixed(4), scale: 1 };
      if (y > 0.02) piece.y = +y.toFixed(3);
      this.cb.onPlace?.(piece, e.shiftKey);
      if (!e.shiftKey) this.setTool('select');
      return;
    }
    if (this.tool === 'select') {
      this._rayFrom(e);
      const h = this._pieceHits()[0];
      this.select(h ? this._topPiece(h.object)?.userData.setPieceId : null);
    }
  }

  // ---- keys
  _key(e, down) {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if (typing) return;
    const k = e.key.toLowerCase();
    if (!down) { this.keys.delete(k); return; }
    if (this.flying) { if ('wasdqe'.includes(k) || k === 'shift') { this.keys.add(k); e.preventDefault(); } return; }
    if (e.ctrlKey || e.metaKey) { if (k === 'd' && this.sel) { e.preventDefault(); this.cb.onDuplicate?.(this.sel); } return; }
    if (e.altKey) return;
    if (k === 'w') this.setGizmo('translate');
    else if (k === 'e') this.setGizmo('rotate');
    else if (k === 'r') this.setGizmo('scale');
    else if (k === 'f') this.frame();
    else if ((k === 'delete' || k === 'backspace') && this.sel) { e.preventDefault(); this.cb.onDelete?.(this.sel); }
    else if (k === 'escape') { e.stopPropagation(); if (this.tool !== 'select') { this.setTool('select'); this.cb.onTool?.('select'); } else this.select(null); }
    else if (k === '[' || k === ']') { this.brush.radius = Math.max(0.5, Math.min(30, this.brush.radius * (k === ']' ? 1.2 : 1 / 1.2))); this.cb.onBrush?.({ ...this.brush }); this._cursor(); }
    else if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) { this.keys.add(k); e.preventDefault(); }
  }

  // ---- gizmo edits
  _pieceMoved() {
    const o = this.tc.object; if (!o) return;
    if (this.tc.mode === 'scale') { const s = this._s0 ?? o.scale.x; const v = [o.scale.x, o.scale.y, o.scale.z].reduce((a, b) => (Math.abs(b - s) > Math.abs(a - s) ? b : a), s); o.scale.setScalar(Math.max(0.05, v)); }
    if (this.tc.mode === 'translate') { const gy = this.world.groundAt(o.position.x, o.position.z); if (o.position.y < gy - 0.5) o.position.y = gy - 0.5; }
  }
  _commitPiece() {
    const o = this.tc.object; if (!o) return;
    const id = o.userData.setPieceId; const p = (this.data?.set?.props || []).find((q) => q.id === id); if (!p) return;
    const gy = this.world.groundAt(o.position.x, o.position.z);
    // a piece standing on the ground stays on it when slid across a slope (unless it was lifted with the up arrow)
    const lifted = Math.abs(o.position.y - (this._y0 ?? o.position.y)) > 0.03;
    const y = !p.y && !lifted ? 0 : o.position.y - gy;
    const base = p.type === 'model' ? 1 : p.scale || 1;
    this.cb.onPiece?.(id, { x: +o.position.x.toFixed(3), z: +o.position.z.toFixed(3), y: Math.abs(y) < 0.02 ? 0 : +y.toFixed(3), rot: +o.rotation.y.toFixed(4), scaleFactor: p.type === 'model' ? o.scale.x : o.scale.x / base });
    this._s0 = null;
  }

  // ---- brushes
  _cursor() {
    const on = (this.tool === 'sculpt' || this.tool === 'paint') && this.hoverPt && !this.flying;
    this.ring.visible = !!on; this.dot.visible = !!on;
    if (!on) return;
    const t = this.stroke?.work || this.world.terrain, c = this.hoverPt, r = this.brush.radius;
    const a = this.ring.geometry.attributes.position;
    for (let i = 0; i < RING; i++) { const ang = (i / RING) * Math.PI * 2, x = c.x + Math.cos(ang) * r, z = c.z + Math.sin(ang) * r; a.setXYZ(i, x, terrainHeight(t, x, z) + 0.06, z); }
    a.needsUpdate = true;
    this.dot.position.set(c.x, terrainHeight(t, c.x, c.z) + 0.06, c.z);
    const col = this.tool === 'paint' ? '#7dd3fc' : (this.brush.brush === 'lower') !== !!(this.stroke?.invert || this._last?.shiftKey) ? '#f87171' : '#f5b544';
    this.ring.material.color.set(col); this.dot.material.color.set(col);
  }
  _strokeStep(dt) {
    const s = this.stroke; if (!s?.pt) return;
    const b = this.tool === 'paint' ? { brush: 'paint', ground: this.brush.ground } : { brush: this.brush.brush };
    const rect = dab(s.work, s.pt.x, s.pt.z, { ...b, radius: this.brush.radius, strength: this.brush.strength, invert: s.invert, flatH: s.flatH, dt, seed: s.seed });
    if (!rect) return;
    s.any = true;
    if (this._mesh) refreshTerrainMesh(this._mesh, s.work, rect);
    this.hoverPt = s.pt; this._cursor();
  }
  _endStroke() {
    const s = this.stroke; this.stroke = null;
    if (s?.any) this.cb.onTerrain?.(s.work);
  }

  // ---- frame loop
  _loop() {
    this.raf = requestAnimationFrame(this._loop);
    if (!this.w) return;
    const dt = Math.min(0.1, this.clock.getDelta());
    // fly (right mouse held: W A S D, Q E down / up, Shift faster) or nudge with the arrow keys
    if (this.keys.size) {
      const sp = (this.keys.has('shift') ? 14 : 4.5) * dt;
      const f = new THREE.Vector3(); this.cam.getWorldDirection(f);
      const rt = new THREE.Vector3().crossVectors(f, this.cam.up).normalize();
      const mv = new THREE.Vector3();
      if (this.keys.has('w') || this.keys.has('arrowup')) mv.add(f);
      if (this.keys.has('s') || this.keys.has('arrowdown')) mv.sub(f);
      if (this.keys.has('d') || this.keys.has('arrowright')) mv.add(rt);
      if (this.keys.has('a') || this.keys.has('arrowleft')) mv.sub(rt);
      if (this.keys.has('e')) mv.y += 1;
      if (this.keys.has('q')) mv.y -= 1;
      if (mv.lengthSq()) { mv.normalize().multiplyScalar(sp); this.cam.position.add(mv); if (!this.flying) this.orbit.target.add(mv); }
    }
    if (this.stroke) this._strokeStep(dt);
    if (this.fly) {
      const f = this.fly; f.t = Math.min(1, f.t + dt / f.sec); const e = f.t * f.t * (3 - 2 * f.t);
      this.cam.position.lerpVectors(f.p0, f.p1, e); this.orbit.target.lerpVectors(f.q0, f.q1, e);
      if (f.t >= 1) this.fly = null;
    }
    if (!this.flying && !this.stroke) this.orbit.update();
    this._draw();
  }
  _draw() {
    const r = this.renderer;
    r.setScissorTest(false);
    this.world.prepareProjection(r);
    r.setRenderTarget(null);
    r.setViewport(0, 0, this.w, this.h);
    r.setClearColor('#05060a'); r.clear();
    const f = this.frameRect();
    r.setViewport(f.x, this.h - f.y - f.h, f.w, f.h); r.setScissor(f.x, this.h - f.y - f.h, f.w, f.h); r.setScissorTest(true);
    r.render(this.scene, this.cam);
    r.setScissorTest(false);
  }
}
