const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
import { update } from '../store.js';
import { renumberShots, ensureLayout, normalizeShot } from './breakdown.js';
import { uid } from '../script/parse.js';
import { frameShot } from './plan.js';

// A camera the director placed, keyed or performed by hand is kept (people moving or joining doesn't re-aim it);
// force (picking a size, angle, move or lens, or Re-frame) frames it automatically again.
export const handCamera = (s) => !!(s.cameraByHand || s.performed || s.movement === 'keyframed' || (s.camera?.mid || []).length);
export function reframe(d, shot, { force = false } = {}) {
  if (!force && handCamera(shot)) return;
  frameShot(d, shot);
  delete shot.cameraByHand; delete shot.performed;
}

// Change shot fields; film-language fields re-frame the camera.
export function patchShot(id, patch, { recompute } = {}) {
  update((d) => {
    const s = d.shots.find((x) => x.id === id);
    if (!s) return;
    Object.assign(s, patch);
    const needs = recompute ?? ['size', 'angle', 'movement', 'lens', 'subjects'].some((k) => k in patch);
    if (needs) reframe(d, s, { force: true });
  });
}

export function addShot(sceneId, afterId) {
  let newId = null;
  update((d) => {
    const sc = d.scenes.find((s) => s.id === sceneId);
    ensureLayout(d, sc);
    const shot = normalizeShot({ size: 'MS', angle: 'eye', movement: 'static', lens: 35, duration: 5, subjects: [], action: '' }, d, sc);
    newId = shot.id;
    let idx = afterId ? d.shots.findIndex((s) => s.id === afterId) + 1 : -1;
    if (idx <= 0) {
      const last = d.shots.map((s) => s.sceneId).lastIndexOf(sceneId);
      idx = last >= 0 ? last + 1 : d.shots.length;
      if (last < 0) {
        const order = d.scenes.map((s) => s.id);
        const pos = order.indexOf(sceneId);
        const nxt = d.shots.findIndex((s) => order.indexOf(s.sceneId) > pos);
        idx = nxt >= 0 ? nxt : d.shots.length;
      }
    }
    d.shots.splice(idx, 0, shot);
    renumberShots(d);
  });
  return newId;
}

export function duplicateShot(id) {
  update((d) => {
    const i = d.shots.findIndex((s) => s.id === id);
    const copy = clone(d.shots[i]); copy.id = uid('sh');
    d.shots.splice(i + 1, 0, copy);
    renumberShots(d);
  });
}
export function deleteShot(id) { update((d) => { d.shots = d.shots.filter((s) => s.id !== id); renumberShots(d); }); }
export function moveShot(id, dir) {
  update((d) => {
    const i = d.shots.findIndex((s) => s.id === id); const j = i + dir;
    if (j < 0 || j >= d.shots.length || d.shots[j].sceneId !== d.shots[i].sceneId) return;
    [d.shots[i], d.shots[j]] = [d.shots[j], d.shots[i]];
    renumberShots(d);
  });
}
