import * as THREE from 'three';
import { buildCustom } from './shapes.js';
import { getLoaded, loadModel, instantiate } from './models.js';

// Things a character can hold. Each is built from simple shapes in a "grip" frame:
// origin = the palm, +Y = straight out of the fist (forward when the arm hangs down), +Z = towards the elbow
// (up when the arm hangs down), so most items carry a default rot that stands them the right way.
// A hold on a character: { item, rot: [x, y, z] degrees, at: [x, y, z] metres, scale } in layout.characters[id].hold.R / .L
export const HAND_PROPS = [
  { id: 'phone', label: 'Phone', rot: [0, 0, 0], parts: [{ shape: 'box', size: [0.075, 0.15, 0.012], at: [0, -0.04, 0], color: '#1f2937' }] },
  { id: 'cup', label: 'Cup', rot: [90, 0, 0], parts: [{ shape: 'cylinder', size: [0.085, 0.1, 0.085], at: [0, -0.05, 0.01], color: '#e5e7eb' }] },
  { id: 'bottle', label: 'Bottle', rot: [90, 0, 0], parts: [{ shape: 'cylinder', size: [0.075, 0.2, 0.075], at: [0, -0.1, 0], color: '#3f6212' }, { shape: 'cylinder', size: [0.03, 0.08, 0.03], at: [0, 0.1, 0], color: '#3f6212' }] },
  { id: 'glass', label: 'Wine glass', rot: [90, 0, 0], parts: [{ shape: 'disc', size: [0.07, 0.01, 0.07], at: [0, -0.06, 0], color: '#cbd5e1' }, { shape: 'cylinder', size: [0.01, 0.09, 0.01], at: [0, -0.05, 0], color: '#cbd5e1' }, { shape: 'sphere', size: [0.08, 0.09, 0.08], at: [0, 0.04, 0], color: '#7f1d1d' }] },
  { id: 'pistol', label: 'Pistol', rot: [0, 0, 0], parts: [{ shape: 'box', size: [0.032, 0.11, 0.03], at: [0, -0.05, 0], color: '#27272a' }, { shape: 'box', size: [0.034, 0.19, 0.04], at: [0, 0.0, -0.035], color: '#18181b' }] },
  { id: 'knife', label: 'Knife', rot: [0, 0, 0], parts: [{ shape: 'box', size: [0.025, 0.1, 0.025], at: [0, -0.05, 0], color: '#3f2a1e' }, { shape: 'box', size: [0.004, 0.15, 0.028], at: [0, 0.05, 0], color: '#d4d4d8' }] },
  { id: 'sword', label: 'Sword', rot: [0, 0, 0], parts: [{ shape: 'cylinder', size: [0.035, 0.17, 0.035], at: [0, -0.08, 0], color: '#3f2a1e' }, { shape: 'box', size: [0.2, 0.03, 0.04], at: [0, 0.09, 0], color: '#a8a29e' }, { shape: 'box', size: [0.05, 0.82, 0.008], at: [0, 0.12, 0], color: '#e7e5e4' }] },
  { id: 'lantern', label: 'Lantern', hang: true, rot: [90, 0, 0], light: { color: '#ffb25e', power: 1.7, at: [0, -0.24, 0] }, parts: [{ shape: 'ring', size: [0.13, 0.13, 0.012], at: [0, -0.12, 0], color: '#2b2622' }, { shape: 'cone', size: [0.13, 0.06, 0.13], at: [0, -0.17, 0], color: '#2b2622' }, { shape: 'cylinder', size: [0.095, 0.13, 0.095], at: [0, -0.3, 0], color: '#ffd9a0', opacity: 0.45 }, { shape: 'capsule', size: [0.035, 0.08, 0.035], at: [0, -0.285, 0], color: '#ffb648', glow: 4 }, { shape: 'cylinder', size: [0.13, 0.03, 0.13], at: [0, -0.33, 0], color: '#2b2622' }, ...[0, 90, 180, 270].map((a) => ({ shape: 'cylinder', size: [0.008, 0.14, 0.008], at: [0.055 * Math.cos((a * Math.PI) / 180), -0.305, 0.055 * Math.sin((a * Math.PI) / 180)], color: '#2b2622' }))] },
  { id: 'candle', label: 'Candle', rot: [90, 0, 0], light: { color: '#ffb25e', power: 0.9, at: [0, 0.17, 0] }, parts: [{ shape: 'cylinder', size: [0.03, 0.18, 0.03], at: [0, -0.06, 0], color: '#f3ead2' }, { shape: 'capsule', size: [0.014, 0.035, 0.014], at: [0, 0.125, 0], color: '#ffc061', glow: 4 }] },
  { id: 'torch', label: 'Flashlight', rot: [0, 0, 0], parts: [{ shape: 'cylinder', size: [0.04, 0.2, 0.04], at: [0, -0.07, 0], color: '#111827' }, { shape: 'cylinder', size: [0.06, 0.05, 0.06], at: [0, 0.13, 0], color: '#facc15' }] },
  { id: 'book', label: 'Book', rot: [90, 0, 0], parts: [{ shape: 'box', size: [0.035, 0.23, 0.16], at: [0, -0.115, -0.03], color: '#7c2d12' }] },
  { id: 'paper', label: 'Letter', rot: [0, 0, 0], parts: [{ shape: 'box', size: [0.21, 0.28, 0.003], at: [0, -0.04, 0], color: '#f5f5f4' }] },
  { id: 'bag', label: 'Bag', rot: [-90, 0, 0], parts: [{ shape: 'box', size: [0.12, 0.06, 0.02], at: [0, 0, 0], color: '#44403c' }, { shape: 'box', size: [0.42, 0.3, 0.12], at: [0, 0.05, 0], color: '#57534e' }] },
  { id: 'staff', label: 'Staff', rot: [90, 0, 0], parts: [{ shape: 'cylinder', size: [0.04, 1.7, 0.04], at: [0, -0.75, 0], color: '#6b4f2e' }] },
  { id: 'umbrella', label: 'Umbrella', rot: [90, 0, 0], parts: [{ shape: 'cylinder', size: [0.022, 0.85, 0.022], at: [0, -0.1, 0], color: '#27272a' }, { shape: 'cone', size: [1.0, 0.28, 1.0], at: [0, 0.6, 0], color: '#1e3a8a' }] },
  { id: 'flowers', label: 'Flowers', rot: [90, 0, 0], parts: [{ shape: 'cylinder', size: [0.04, 0.25, 0.04], at: [0, -0.1, 0], color: '#3f6212' }, { shape: 'sphere', size: [0.2, 0.16, 0.2], at: [0, 0.13, 0], color: '#db2777' }] },
];
export const handProp = (id) => HAND_PROPS.find((p) => p.id === id) || null;
export const holdLabel = (h) => (h?.parts || h?.model ? h.label || 'object' : handProp(h?.item)?.label || '');

const _e = new THREE.Vector3(), _w = new THREE.Vector3(), _a = new THREE.Vector3(), _f = new THREE.Vector3(), _s = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _r = new THREE.Quaternion(), _eu = new THREE.Euler();
const sigOf = (h) => (h ? `${h.item}|${h.model || ''}|${h.model ? !!getLoaded(h.model) : ''}|${h.parts ? JSON.stringify(h.parts) : ''}` : '');
// one of your own 3D models in the hand: about 30 cm across at Size 1, centred on the palm
function heldModel(id) {
  const m = instantiate(id, { size: 0.3 }); if (!m) return null;
  const g = new THREE.Group(); g.add(m);
  const c = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3()); m.position.sub(c);
  return g;
}

// Make the meshes for what each hand holds (character group g, hold = { R, L })
export function syncHeld(g, hold, onAsset) {
  const objs = g.userData.held || (g.userData.held = {});
  for (const side of ['R', 'L']) {
    const h = hold?.[side];
    if (h?.model && !getLoaded(h.model)) loadModel(h.model).then((r) => r && !r.error && onAsset?.());
    const want = h && (h.parts || handProp(h.item) || (h.model && getLoaded(h.model))) ? sigOf(h) : '';
    if (objs[side] && objs[side].userData.sig !== want) { g.remove(objs[side]); delete objs[side]; }
    if (want && !objs[side]) {
      const o = h.model ? heldModel(h.model) || new THREE.Group() : buildCustom(h.parts || handProp(h.item).parts);
      const lit = !h.model && !h.parts && handProp(h.item)?.light; // lanterns and candles really light what is around them
      if (lit) { const pl = new THREE.PointLight(lit.color, lit.power, 9, 1.35); pl.position.set(...lit.at); o.add(pl); }
      o.userData = { sig: want, heldBy: side };
      objs[side] = o; g.add(o);
    }
    if (objs[side]) objs[side].userData.hold = h;
  }
  placeHeld(g);
}

// Put held things in the hands for the current pose
export function placeHeld(g) {
  const objs = g.userData.held; const rig = g.userData.rig;
  if (!objs) return;
  g.updateMatrixWorld(true);
  const H = (g.userData.body?.userData.height || 1.75) / 1.75;
  for (const side of ['R', 'L']) {
    const o = objs[side]; if (!o) continue;
    const hand = rig?.['hand' + side], elbow = rig?.['lowerArm' + side];
    if (!hand || !elbow) { o.visible = false; continue; }
    o.visible = true;
    g.worldToLocal(hand.getWorldPosition(_w)); g.worldToLocal(elbow.getWorldPosition(_e));
    _a.subVectors(_w, _e); if (_a.lengthSq() < 1e-8) continue; _a.normalize(); // along the fingers
    _f.set(0, 0, 1).addScaledVector(_a, -_a.z); // forward, square to the arm
    if (_f.lengthSq() < 0.06) _f.set(0, 1, 0).addScaledVector(_a, -_a.y);
    _f.normalize();
    _s.crossVectors(_a, _f);
    _m.makeBasis(_s, _f, _a.clone().negate());
    _q.setFromRotationMatrix(_m);
    const h = o.userData.hold || {};
    const base = h.parts ? [0, 0, 0] : h.model ? [90, 0, 0] : handProp(h.item)?.rot || [0, 0, 0];
    const rot = h.rot || [0, 0, 0];
    const D = Math.PI / 180;
    _r.setFromEuler(_eu.set(rot[0] * D, rot[1] * D, rot[2] * D, 'YXZ')).multiply(_q2.setFromEuler(_eu.set(base[0] * D, base[1] * D, base[2] * D, 'YXZ')));
    const at = h.at || [0, 0, 0];
    o.position.copy(_w).addScaledVector(_a, 0.075 * H).add(new THREE.Vector3(at[0], at[1], at[2]).applyQuaternion(_q));
    if (!h.parts && !h.model && handProp(h.item)?.hang) { // swings free: straight down whatever the arm does, only turning with the person
      const yaw = Math.atan2(_f.x, _f.z); o.position.copy(_w).addScaledVector(_a, 0.075 * H);
      _r.setFromEuler(_eu.set(0, yaw + rot[1] * D, 0, 'YXZ')); g.getWorldQuaternion(_q2); _eu.setFromQuaternion(_q2, 'YXZ'); _q.setFromEuler(_eu.set(0, _eu.y, 0, 'YXZ'));
      o.quaternion.copy(_q2.invert()).multiply(_q).multiply(_r);
    } else o.quaternion.copy(_q).multiply(_r);
    o.scale.setScalar((h.scale || 1) * H);
  }
}
