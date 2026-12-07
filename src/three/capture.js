import * as THREE from 'three';
import { PoseLandmarker } from '@mediapipe/tasks-vision';
import { api } from '../api.js';
import { toCustom } from './rig.js';

// Act it yourself: body tracking (MediaPipe pose, runs on this computer) from the webcam or a video file,
// turned into poses for a character: one pose every quarter second, with the head and chest turn.

let landmarker = null;
async function bytes(rel) {
  if (api.readAsset) { try { const b = await api.readAsset(rel); if (b) return b; } catch (_) { /* fetch below */ } }
  const r = await fetch(`./${rel}`); if (!r.ok) throw new Error(`Missing ${rel}`); return new Uint8Array(await r.arrayBuffer());
}
async function getLandmarker() {
  if (landmarker) return landmarker;
  // the tracker files ship with the app; blob URLs work the same in the browser and the desktop app
  const [js, wasm, model] = await Promise.all([bytes('mediapipe/vision_wasm_internal.js'), bytes('mediapipe/vision_wasm_internal.wasm'), bytes('mediapipe/pose_landmarker_lite.task')]);
  const fileset = { wasmLoaderPath: URL.createObjectURL(new Blob([js], { type: 'text/javascript' })), wasmBinaryPath: URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })) };
  landmarker = await PoseLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetBuffer: model, delegate: 'CPU' }, runningMode: 'VIDEO', numPoses: 1 });
  return landmarker;
}
// for warming up early (the first load takes a few seconds)
export const prepareTracker = () => getLandmarker().then(() => true);

const V = (l) => new THREE.Vector3(l.x, -l.y, -l.z); // camera space: x = image right (the person's left when facing us), y up, z towards the camera
const mid = (a, b) => a.clone().add(b).multiplyScalar(0.5);
const D = 180 / Math.PI;

// world landmarks of one frame -> { dirs, twist } in the character's own body space (x = own left, y = up, z = forward)
export function poseFromLandmarks(w, vis) {
  const P = w.map(V);
  const left = P[23].clone().sub(P[24]); left.y = 0; if (left.lengthSq() < 1e-6) return null; left.normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const fwd = new THREE.Vector3().crossVectors(left, up).normalize();
  const body = (v) => new THREE.Vector3(v.dot(left), v.dot(up), v.dot(fwd)).normalize();
  const seg = (a, b) => body(P[b].clone().sub(P[a]));
  const hip = mid(P[23], P[24]), sh = mid(P[11], P[12]), ear = mid(P[7], P[8]);
  const dirs = {
    spine: body(sh.clone().sub(hip)), head: body(ear.clone().sub(sh).add(new THREE.Vector3(0, 0.05, 0))),
    upperArmL: seg(11, 13), lowerArmL: seg(13, 15), upperArmR: seg(12, 14), lowerArmR: seg(14, 16),
  };
  const legsSeen = !vis || [25, 26, 27, 28].every((i) => (vis[i] ?? 1) > 0.45);
  if (legsSeen) Object.assign(dirs, { upperLegL: seg(23, 25), lowerLegL: seg(25, 27), upperLegR: seg(24, 26), lowerLegR: seg(26, 28) });
  const face = (() => { const f = P[0].clone().sub(ear); return new THREE.Vector3(f.dot(left), 0, f.dot(fwd)); })();
  const shL = P[11].clone().sub(P[12]); const sl = new THREE.Vector3(shL.dot(left), 0, shL.dot(fwd));
  const chest = Math.atan2(-sl.z, sl.x) * D;
  const headYaw = Math.atan2(face.x, face.z) * D - chest;
  return { dirs, twist: { spine: Math.max(-45, Math.min(45, chest)), head: Math.max(-80, Math.min(80, headYaw)) } };
}

// smooth a list of frames (moving average over neighbours) and turn them into saved poses
function finish(frames) {
  const keys = ['spine', 'head', 'upperArmL', 'lowerArmL', 'upperArmR', 'lowerArmR', 'upperLegL', 'lowerLegL', 'upperLegR', 'lowerLegR'];
  const smoothed = frames.map((f, i) => {
    const near = frames.slice(Math.max(0, i - 1), i + 2);
    const dirs = {};
    for (const k of keys) { const vs = near.map((n) => n.dirs[k]).filter(Boolean); if (vs.length) dirs[k] = vs.reduce((a, v) => a.add(v), new THREE.Vector3()).normalize(); }
    const tw = { spine: near.reduce((a, n) => a + n.twist.spine, 0) / near.length, head: near.reduce((a, n) => a + n.twist.head, 0) / near.length };
    // sitting on a chair: thighs level, shins down
    const sit = !!(dirs.upperLegL && dirs.upperLegR && dirs.upperLegL.y > -0.5 && dirs.upperLegR.y > -0.5 && dirs.lowerLegL.y < -0.5 && dirs.lowerLegR.y < -0.5);
    return { time: f.time, dirs, tw, sit };
  });
  // sitting or standing only changes when it holds for a few poses (no one-frame jumps)
  return smoothed.map((f, i) => {
    const near = smoothed.slice(Math.max(0, i - 2), i + 3);
    const sit = near.filter((n) => n.sit).length * 2 > near.length;
    return { time: f.time, pose: toCustom(f.dirs, sit ? 'sit' : 'stand', 'acted', f.tw) };
  });
}

// a video file (or blob): poses every `step` seconds, up to maxSeconds
export async function captureVideo(file, { step = 0.25, maxSeconds = 30, onProgress } = {}) {
  const lm = await getLandmarker();
  const url = URL.createObjectURL(file);
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.src = url;
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('This video could not be opened (try an MP4).')); });
  const dur = Math.min(v.duration || 0, maxSeconds);
  const frames = []; let ts = 1;
  for (let t = 0; t <= dur + 1e-3; t += step) {
    v.currentTime = Math.min(t, Math.max(0, (v.duration || dur) - 0.01));
    await new Promise((res) => { v.onseeked = res; });
    const r = lm.detectForVideo(v, (ts += 40));
    const w = r.worldLandmarks?.[0];
    if (w) { const p = poseFromLandmarks(w, r.landmarks?.[0]?.map((l) => l.visibility)); if (p) frames.push({ time: t, ...p }); }
    onProgress?.(Math.min(1, t / Math.max(0.01, dur)));
  }
  URL.revokeObjectURL(url);
  if (!frames.length) throw new Error('No person found in the video. Film the whole body (or at least down to the hips), well lit.');
  const t0 = frames[0].time;
  return finish(frames.map((f) => ({ ...f, time: f.time - t0 })));
}

// the webcam: a countdown, then `seconds` of acting; returns poses every `step` seconds
export async function captureWebcam({ seconds = 5, step = 0.25, onCount, onProgress, onStream } = {}) {
  const lm = await getLandmarker();
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false });
  try {
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.srcObject = stream; await v.play();
    onStream?.(stream);
    for (let n = 3; n > 0; n--) { onCount?.(n); await new Promise((r) => setTimeout(r, 1000)); }
    onCount?.(0);
    const frames = []; const t0 = performance.now(); let next = 0;
    while (performance.now() - t0 < seconds * 1000) {
      await new Promise((r) => requestAnimationFrame(r));
      const t = (performance.now() - t0) / 1000;
      if (t < next) continue; next += step;
      const r = lm.detectForVideo(v, performance.now());
      const w = r.worldLandmarks?.[0];
      if (w) { const p = poseFromLandmarks(w, r.landmarks?.[0]?.map((l) => l.visibility)); if (p) frames.push({ time: t, ...p }); }
      onProgress?.(t / seconds);
    }
    if (!frames.length) throw new Error('The camera did not see a person. Step back so your whole body (or at least down to the hips) is in view.');
    const s0 = frames[0].time;
    return finish(frames.map((f) => ({ ...f, time: f.time - s0 })));
  } finally { stream.getTracks().forEach((t) => t.stop()); onStream?.(null); }
}
