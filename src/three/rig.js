// Rigs and poses.
// - Built-in mannequins: a jointed figure with body-type variations.
// - A rig-agnostic poser: poses are limb DIRECTIONS in character space (x = character's left, y = up, z = forward),
//   so the same pose works on the mannequin, Mixamo rigs, Tripo rigs, or any humanoid skeleton we can recognise.
import * as THREE from 'three';

export const BODY_TYPES = [
  { id: 'man', label: 'Man', height: 1.78, shoulder: 0.42, hip: 0.2, girth: 1, head: 0.115 },
  { id: 'woman', label: 'Woman', height: 1.66, shoulder: 0.36, hip: 0.22, girth: 0.9, head: 0.11, hair: 'long' },
  { id: 'tall', label: 'Tall', height: 1.95, shoulder: 0.44, hip: 0.2, girth: 0.95, head: 0.115 },
  { id: 'heavy', label: 'Heavy', height: 1.76, shoulder: 0.46, hip: 0.26, girth: 1.45, head: 0.12 },
  { id: 'athletic', label: 'Athletic', height: 1.82, shoulder: 0.5, hip: 0.2, girth: 1.1, head: 0.113 },
  { id: 'elderly', label: 'Elderly man', height: 1.7, shoulder: 0.38, hip: 0.21, girth: 1.05, head: 0.112, hunch: 0.18 },
  { id: 'elderly-woman', label: 'Elderly woman', height: 1.6, shoulder: 0.35, hip: 0.22, girth: 1.0, head: 0.11, hunch: 0.18, hair: 'bun' },
  { id: 'teen', label: 'Teen', height: 1.6, shoulder: 0.35, hip: 0.19, girth: 0.85, head: 0.112 },
  { id: 'child', label: 'Child', height: 1.2, shoulder: 0.27, hip: 0.15, girth: 0.85, head: 0.105 },
  { id: 'girl', label: 'Girl', height: 1.25, shoulder: 0.27, hip: 0.15, girth: 0.85, head: 0.105, hair: 'long' },
  { id: 'boy', label: 'Boy', height: 1.3, shoulder: 0.28, hip: 0.15, girth: 0.85, head: 0.105 },
];
export const bodyType = (id) => BODY_TYPES.find((b) => b.id === id) || BODY_TYPES[0];

// Default body for a character: from its model setting, or guessed from gender, age and description.
const DECADES = { twenties: 20, thirties: 30, forties: 40, fifties: 50, sixties: 60, seventies: 70, eighties: 80, nineties: 90 };
export function guessYears(age, desc = '') {
  const a = String(age || '').toLowerCase(), d = String(desc || '').toLowerCase();
  const num = (s) => { const m = s.match(/\b(\d{1,2})\s*s?\b/); return m ? Number(m[1]) : NaN; };
  const dec = (s) => { const m = s.match(/\b(twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties)\b/); return m ? DECADES[m[1]] : NaN; };
  // what the description says wins (you may have edited it), then the age field, then words like "teen" or "elderly"
  const n = [num((d.match(/\b\d{1,2}\s*-?\s*(?:years?\s*-?\s*old|yo)\b/) || [''])[0]), num((d.match(/\(\s*\d{1,2}s?\s*\)/) || [''])[0]),
    num((d.match(/\bin (?:his|her|their) (?:early |mid |mid-|late )?\d0s\b/) || [''])[0].replace(/^\D+/, '')), dec(d), num(a), dec(a)].find((x) => !isNaN(x));
  if (n != null) return n;
  const t = `${a} ${d}`;
  if (/\b(teen|teens|teenage|teenager|adolescent)\b/.test(t)) return 15;
  if (/\b(baby|toddler|child|kid|little (?:boy|girl)|boy|girl|schoolgirl|schoolboy)\b/.test(t) && !/\b(girlfriend|boyfriend)\b/.test(t)) return 9;
  if (/\b(elderly|old (?:man|woman|lady|fisherman|sailor|farmer|timer)|grandmother|grandfather|grandma|grandpa|granny|aged \d)/.test(t)) return 72;
  return NaN;
}
const FEMALE = /\b(woman|women|girl|mother|lady|daughter|sister|wife|grandmother|grandma|granny|aunt|queen|actress|niece|female|widow|nun|princess|mom|mum)\b/;
const MALE = /\b(man|men|boy|father|son|brother|husband|grandfather|grandpa|uncle|king|nephew|male|gentleman|widower|monk|priest|prince|dad)\b/;
export function guessGender(c) {
  const d = String(c?.description || '').toLowerCase();
  const f = FEMALE.test(d), m = MALE.test(d);
  if (f !== m) return f ? 'female' : 'male'; // the description says it (it wins: you may have edited it)
  if (c?.gender === 'female' || c?.gender === 'male') return c.gender;
  const sf = /\b(she|her|herself)\b/.test(d), sm = /\b(he|his|him|himself)\b/.test(d);
  return sf !== sm ? (sf ? 'female' : 'male') : '';
}
export function characterModel(c) {
  if (c?.model) return c.model;
  const g = guessGender(c);
  const y = guessYears(c?.age, c?.description);
  const body = y < 13 ? (g === 'female' ? 'girl' : g === 'male' ? 'boy' : 'child')
    : y < 18 ? 'teen'
    : y >= 60 ? (g === 'female' ? 'elderly-woman' : 'elderly')
    : g === 'female' ? 'woman' : 'man';
  return { kind: 'mannequin', body };
}


const v = (x, y, z) => new THREE.Vector3(x, y, z).normalize();
const m = (o) => Object.fromEntries(Object.entries(o).map(([k, d]) => [k, v(...d)]));
// L-side directions; R side is mirrored automatically unless given.
const P = (o) => {
  const out = { ...o };
  for (const seg of ['upperArm', 'lowerArm', 'upperLeg', 'lowerLeg']) {
    if (o[seg + 'L'] && !o[seg + 'R']) out[seg + 'R'] = [-o[seg + 'L'][0], o[seg + 'L'][1], o[seg + 'L'][2]];
  }
  return m(out);
};
export const POSES = [
  { id: 'stand', label: 'Stand', dirs: P({ spine: [0, 1, 0], head: [0, 1, 0.02], upperArmL: [0.16, -1, 0], lowerArmL: [0.08, -1, 0.06], upperLegL: [0.05, -1, 0], lowerLegL: [0, -1, 0] }), phrase: 'standing' },
  { id: 'walk', label: 'Walk', dirs: P({ spine: [0, 1, 0.04], head: [0, 1, 0.05], upperArmL: [0.1, -1, -0.38], lowerArmL: [0.08, -1, 0.1], upperArmR: [-0.1, -1, 0.38], lowerArmR: [-0.08, -0.85, 0.6], upperLegL: [0.05, -1, 0.38], lowerLegL: [0, -1, 0.05], upperLegR: [-0.05, -1, -0.3], lowerLegR: [0, -1, -0.55] }), phrase: 'walking' },
  { id: 'run', label: 'Run', dirs: P({ spine: [0, 1, 0.28], head: [0, 1, 0.2], upperArmL: [0.12, -0.7, -0.7], lowerArmL: [0.05, -0.7, 0.7], upperArmR: [-0.12, -0.85, 0.5], lowerArmR: [-0.1, 0.5, 0.86], upperLegL: [0.05, -0.6, 0.85], lowerLegL: [0, -1, -0.1], upperLegR: [-0.05, -1, -0.45], lowerLegR: [0, -0.3, -1] }), phrase: 'running' },
  { id: 'sit', label: 'Sit (chair)', dirs: P({ spine: [0, 1, -0.06], head: [0, 1, 0.05], upperArmL: [0.18, -1, 0.35], lowerArmL: [0.02, -0.25, 1], upperLegL: [0.12, -0.05, 1], lowerLegL: [0.03, -1, 0.08] }), phrase: 'seated' },
  { id: 'sit-floor', label: 'Sit (floor)', dirs: P({ spine: [0, 1, -0.15], head: [0, 1, 0.1], upperArmL: [0.3, -1, -0.4], lowerArmL: [0.1, -1, -0.15], upperLegL: [0.18, 0.62, 0.76], lowerLegL: [0.02, -0.72, 0.7] }), phrase: 'sitting on the ground' },
  { id: 'kneel', label: 'Kneel', dirs: P({ spine: [0, 1, 0.08], head: [0, 1, 0.15], upperArmL: [0.15, -1, 0.2], lowerArmL: [0.05, -0.6, 1], upperArmR: [-0.15, -1, 0.1], lowerArmR: [-0.05, -1, 0.1], upperLegL: [0.1, -0.05, 1], lowerLegL: [0, -1, 0], upperLegR: [-0.08, -1, 0], lowerLegR: [0, -0.08, -1] }), phrase: 'kneeling' },
  { id: 'crouch', label: 'Crouch', dirs: P({ spine: [0, 1, 0.45], head: [0, 0.8, 0.6], upperArmL: [0.2, -1, 0.5], lowerArmL: [0, -0.5, 1], upperLegL: [0.2, -0.15, 1], lowerLegL: [0, -1, -0.25] }), phrase: 'crouching' },
  { id: 'lie', label: 'Lie down', dirs: P({ spine: [0, 0.05, -1], head: [0, 0.1, -1], upperArmL: [0.35, -0.05, 1], lowerArmL: [0.2, 0, 1], upperLegL: [0.06, 0, 1], lowerLegL: [0, 0, 1] }), phrase: 'lying down' },
  { id: 'arms-crossed', label: 'Arms crossed', dirs: P({ spine: [0, 1, -0.02], head: [0, 1, 0], upperArmL: [0.3, -1, 0.42], lowerArmL: [-1, 0.18, 0.25], upperArmR: [-0.3, -1, 0.38], lowerArmR: [1, 0.25, 0.2], upperLegL: [0.07, -1, 0], lowerLegL: [0, -1, 0] }), phrase: 'arms crossed' },
  { id: 'point', label: 'Point', dirs: P({ spine: [0, 1, 0], head: [0, 1, 0.05], upperArmL: [0.16, -1, 0], lowerArmL: [0.08, -1, 0.06], upperArmR: [-0.2, 0.12, 1], lowerArmR: [-0.08, 0.12, 1], upperLegL: [0.05, -1, 0], lowerLegL: [0, -1, 0] }), phrase: 'pointing' },
  { id: 'hands-up', label: 'Hands up', dirs: P({ spine: [0, 1, -0.03], head: [0, 1, 0], upperArmL: [0.75, 0.6, 0.05], lowerArmL: [0.1, 1, 0], upperLegL: [0.05, -1, 0], lowerLegL: [0, -1, 0] }), phrase: 'hands raised' },
  { id: 'phone', label: 'On the phone', dirs: P({ spine: [0, 1, 0], head: [-0.1, 1, 0.05], upperArmL: [0.16, -1, 0], lowerArmL: [0.08, -1, 0.06], upperArmR: [-0.35, -0.55, 0.55], lowerArmR: [0.15, 1, -0.15], upperLegL: [0.05, -1, 0], lowerLegL: [0, -1, 0] }), phrase: 'holding a phone to the ear' },
  { id: 'hands-hips', label: 'Hands on hips', dirs: P({ spine: [0, 1, -0.02], head: [0, 1, 0.02], upperArmL: [0.75, -0.55, -0.1], lowerArmL: [-0.6, -0.65, 0.15], upperLegL: [0.1, -1, 0], lowerLegL: [0, -1, 0] }), phrase: 'hands on hips' },
  { id: 'reach', label: 'Reach forward', dirs: P({ spine: [0, 1, 0.3], head: [0, 0.9, 0.4], upperArmL: [0.16, -1, 0], lowerArmL: [0.08, -1, 0.06], upperArmR: [-0.12, -0.35, 1], lowerArmR: [-0.04, -0.3, 1], upperLegL: [0.05, -1, 0.1], lowerLegL: [0, -1, 0] }), phrase: 'reaching forward' },
  { id: 'look-down', label: 'Head down', dirs: P({ spine: [0, 1, 0.12], head: [0, 0.45, 0.9], upperArmL: [0.14, -1, 0.05], lowerArmL: [0.06, -1, 0.15], upperLegL: [0.05, -1, 0], lowerLegL: [0, -1, 0] }), phrase: 'head bowed' },
];
export const poseById = (id) => POSES.find((p) => p.id === id) || POSES[0];

// ---- pose blending (for animation)
const SEGS = ['spine', 'head', 'upperArmL', 'lowerArmL', 'upperArmR', 'lowerArmR', 'upperLegL', 'lowerLegL', 'upperLegR', 'lowerLegR'];
const swapLR = (k) => (k.endsWith('L') ? k.slice(0, -1) + 'R' : k.endsWith('R') ? k.slice(0, -1) + 'L' : k);
export function mirrorDirs(dirs) {
  const out = {};
  for (const k of Object.keys(dirs)) { const d = dirs[k]; out[swapLR(k)] = new THREE.Vector3(-d.x, d.y, d.z); }
  return out;
}
// A pose is a preset id ('sit'), a runtime blend ({ dirs }), or a saved custom pose ({ custom: { segment: [x,y,z] }, ground, label })
export const dirsOf = (pose) => {
  if (pose && pose.dirs) return pose.dirs;
  if (pose && pose.custom) {
    const base = poseById(pose.base || pose.ground || 'stand').dirs;
    const out = {};
    for (const k of SEGS) { const a = pose.custom[k]; out[k] = a ? new THREE.Vector3(a[0], a[1], a[2]).normalize() : base[k]?.clone(); }
    return out;
  }
  return poseById(pose).dirs;
};
export const SEGMENTS = ['spine', 'head', 'upperArmL', 'lowerArmL', 'upperArmR', 'lowerArmR', 'upperLegL', 'lowerLegL', 'upperLegR', 'lowerLegR'];
// twist: optional turn of a segment around its own length, in degrees (head: + = turn to their own left, - = right)
export const toCustom = (dirs, ground = 'stand', label = 'custom pose', twist = null) => {
  const out = { custom: Object.fromEntries(SEGS.filter((k) => dirs[k]).map((k) => [k, [+dirs[k].x.toFixed(3), +dirs[k].y.toFixed(3), +dirs[k].z.toFixed(3)]])), ground, label };
  const tw = cleanTwist(twist); if (tw) out.twist = tw;
  return out;
};
export function cleanTwist(twist) {
  if (!twist || typeof twist !== 'object') return null;
  const out = {};
  for (const k of SEGS) { let v = Number(twist[k]); if (!Number.isFinite(v)) continue; v = ((((v + 180) % 360) + 360) % 360) - 180; if (Math.abs(v) >= 0.5) out[k] = Math.round(v); }
  return Object.keys(out).length ? out : null;
}
export const twistOf = (pose) => (pose && typeof pose === 'object' && pose.twist) || null;
export function blendTwist(a, b, f) {
  if (!a && !b) return null;
  const out = {};
  for (const k of SEGS) { const x = a?.[k] || 0, y = b?.[k] || 0; if (x || y) out[k] = x + (y - x) * f; }
  return out;
}
// the joint that turns each segment, and the joint at its far end
export const SEG_JOINTS = { spine: ['spine', 'neck'], head: ['neck', 'headTop'], upperArmL: ['upperArmL', 'lowerArmL'], lowerArmL: ['lowerArmL', 'handL'], upperArmR: ['upperArmR', 'lowerArmR'], lowerArmR: ['lowerArmR', 'handR'], upperLegL: ['upperLegL', 'lowerLegL'], lowerLegL: ['lowerLegL', 'footL'], upperLegR: ['upperLegR', 'lowerLegR'], lowerLegR: ['lowerLegR', 'footR'] };
// segments that move along when a segment is turned (forward kinematics)
export const SEG_CHILDREN = { spine: ['head', 'upperArmL', 'lowerArmL', 'upperArmR', 'lowerArmR'], upperArmL: ['lowerArmL'], upperArmR: ['lowerArmR'], upperLegL: ['lowerLegL'], upperLegR: ['lowerLegR'] };
export const poseLabel = (pose) => (pose && typeof pose === 'object' ? pose.label || (pose.ground ? poseById(pose.ground).phrase : 'posed') : poseById(pose).phrase);
export const mirrorPose = (pose) => toCustom(mirrorDirs(dirsOf(pose)), pose?.ground || (typeof pose === 'string' ? pose : 'stand'), `${poseLabel(pose)} (mirrored)`, twistOf(pose) && Object.fromEntries(Object.entries(twistOf(pose)).map(([k, v]) => [swapLR(k), -v])));

// Two-bone IK: shoulder/hip S, target T, bone lengths a, b, pole hint -> elbow/knee position
export function twoBone(S, T, a, b, pole) {
  const d = Math.min(T.clone().sub(S).length(), (a + b) * 0.999);
  const u = T.clone().sub(S).normalize();
  const cosA = Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d || 1)));
  const sinA = Math.sqrt(1 - cosA * cosA);
  const p = pole.clone().sub(u.clone().multiplyScalar(pole.dot(u))).normalize();
  return S.clone().add(u.multiplyScalar(a * cosA)).add(p.multiplyScalar(a * sinA));
}
export function blendDirs(a, b, f) {
  const out = {};
  for (const k of SEGS) {
    const da = a[k], db = b[k];
    if (da && db) out[k] = da.clone().lerp(db, f).normalize();
    else out[k] = (da || db)?.clone();
  }
  return out;
}
// Gait: blend between the walk/run pose and its mirror as the character covers ground.
export function gaitDirs(kind, phase) {
  const base = poseById(kind).dirs;
  const f = 0.5 + 0.5 * Math.sin(phase);
  return blendDirs(base, mirrorDirs(base), f);
}

// ---------- built-in mannequin (FK joints named like our rig slots)
export function buildMannequin(typeId, color = '#f97362', height) {
  const b = bodyType(typeId);
  const H = height || b.height, s = H / 1.78;
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05 });
  const dark = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.55), roughness: 0.7 });
  const root = new THREE.Group();
  const joint = (name, parent, x, y, z) => { const j = new THREE.Object3D(); j.name = name; j.position.set(x, y, z); parent.add(j); return j; };
  const seg = (j, len, r, m2, dir = -1, rz = 1) => {
    const mesh = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(0.01, len - 2 * r), 4, 10), m2);
    mesh.position.y = (dir * len) / 2; mesh.scale.z = rz; mesh.castShadow = true; j.add(mesh); return mesh;
  };
  const legLen = 0.9 * s, thigh = 0.45 * s, shin = 0.43 * s, torso = 0.52 * s, neckL = 0.09 * s, upperArm = 0.3 * s, foreArm = 0.27 * s;
  const g = b.girth;
  const hips = joint('hips', root, 0, legLen, 0);
  const spine = joint('spine', hips, 0, 0, 0);
  const torsoMesh = seg(spine, torso, 0.16 * s * g, mat, 1, 0.62);
  torsoMesh.scale.x = (b.shoulder / 0.42) * 1.0;
  const pelvis = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), dark);
  pelvis.scale.set(b.hip * 0.95 * g, 0.12 * s, 0.11 * s * g); pelvis.position.y = 0.02 * s; hips.add(pelvis);
  const neck = joint('neck', spine, 0, torso, 0);
  seg(neck, neckL, 0.045 * s, mat, 1);
  const head = joint('head', neck, 0, neckL, 0);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(b.head * s * (typeId === 'child' ? 1.25 : 1), 20, 16), mat);
  skull.scale.set(0.92, 1.08, 1); skull.position.y = b.head * s; skull.castShadow = true; head.add(skull);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.028 * s, 0.065 * s, 8), dark);
  nose.rotation.x = Math.PI / 2; nose.position.set(0, b.head * s * 0.95, b.head * s * 0.98); head.add(nose);
  if (b.hair === 'long') { const h = new THREE.Mesh(new THREE.CapsuleGeometry(b.head * s * 0.9, 0.14 * s, 4, 10), dark); h.position.set(0, b.head * s * 0.6, -0.04 * s); h.scale.z = 0.7; head.add(h); }
  if (b.hair === 'bun') { const h = new THREE.Mesh(new THREE.SphereGeometry(0.05 * s, 12, 10), dark); h.position.set(0, b.head * s * 1.7, -0.07 * s); head.add(h); }
  joint('headTop', head, 0, b.head * s * 2.1, 0);
  for (const [side, sx] of [['L', 1], ['R', -1]]) {
    const sh = joint('upperArm' + side, spine, sx * b.shoulder / 2 * 1.05, torso * 0.92, 0);
    seg(sh, upperArm, 0.05 * s * Math.sqrt(g), mat);
    const el = joint('lowerArm' + side, sh, 0, -upperArm, 0);
    seg(el, foreArm, 0.045 * s * Math.sqrt(g), mat);
    const wr = joint('hand' + side, el, 0, -foreArm, 0);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.045 * s, 10, 8), dark); hand.position.y = -0.04 * s; hand.scale.set(0.8, 1.2, 0.6); wr.add(hand);
    const hp = joint('upperLeg' + side, hips, sx * b.hip / 2 * 1.05, -0.02 * s, 0);
    seg(hp, thigh, 0.075 * s * g ** 0.7, dark);
    const kn = joint('lowerLeg' + side, hp, 0, -thigh, 0);
    seg(kn, shin, 0.06 * s * g ** 0.5, dark);
    const an = joint('foot' + side, kn, 0, -shin, 0);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.09 * s, 0.06 * s, 0.24 * s), dark); foot.position.set(0, -0.02 * s, 0.06 * s); foot.castShadow = true; an.add(foot);
  }
  root.userData.hunch = b.hunch || 0;
  root.userData.height = H;
  return root;
}

// ---------- recognise a humanoid skeleton in any model
const SLOTS = ['hips', 'spine', 'neck', 'head', 'headTop', 'upperArmL', 'lowerArmL', 'handL', 'upperArmR', 'lowerArmR', 'handR', 'upperLegL', 'lowerLegL', 'footL', 'upperLegR', 'lowerLegR', 'footR'];
export function classify(rawName) {
  const n = rawName.toLowerCase().replace(/mixamorig\d*[:_]?/, '').replace(/^(bip0?1|def|cc_base|rig)[_\s.:-]+/, '');
  let side = null;
  if (/left|(^|[_\s.:-])l([_\s.:-]|$)|^l(?=[a-z_])|_l$|\.l$/.test(n)) side = 'L';
  if (/right|(^|[_\s.:-])r([_\s.:-]|$)|^r(?=[a-z_])|_r$|\.r$/.test(n)) side = side ? null : 'R';
  const core = n.replace(/left|right/g, '').replace(/(^|[_\s.:-])[lr]([_\s.:-]|$)/g, '$1$2');
  if (/head.?(top|end)|top.?end/.test(core)) return 'headTop';
  if (/end$|_end|twist|roll|toe|finger|thumb|index|middle|(^|[^a-z])ring|pinky|(^|[^a-z])eye|jaw|tongue|(^|[^a-z])ear(?!m)|breast|hair|ik|pole|target/.test(core)) return null;
  if (/hips|pelvis/.test(core)) return 'hips';
  if (/neck/.test(core)) return 'neck';
  if (/head/.test(core)) return 'head';
  if (/spine|chest|torso/.test(core)) return 'spine';
  if (!side) return null;
  if (/fore.?arm|lower.?arm|elbow/.test(core)) return 'lowerArm' + side;
  if (/hand|wrist/.test(core)) return 'hand' + side;
  if (/clavicle|shoulder/.test(core) && !/upper/.test(core)) return null;
  if (/up.?leg|thigh|upper.?leg/.test(core)) return 'upperLeg' + side;
  if (/foot|ankle/.test(core)) return 'foot' + side;
  if (/calf|shin|lower.?leg|knee|(^|[^a-z])leg/.test(core)) return 'lowerLeg' + side;
  if (/upper.?arm|(^|[^a-z])arm/.test(core)) return 'upperArm' + side;
  return null;
}
export function findRig(root) {
  const rig = {};
  root.traverse((o) => {
    if (!o.name) return;
    const slot = SLOTS.includes(o.name) ? o.name : classify(o.name);
    if (slot && !rig[slot]) rig[slot] = o;
  });
  if (!rig.headTop && rig.head) rig.headTop = rig.head.children.find((c) => c.isBone || c.name) || null;
  const ok = ['spine', 'upperArmL', 'lowerArmL', 'upperArmR', 'lowerArmR', 'upperLegL', 'lowerLegL', 'upperLegR', 'lowerLegR'].every((k) => rig[k]);
  return ok ? rig : null;
}

const CHAIN = [
  ['spine', 'spine', 'neck'], ['head', 'neck', 'headTop'],
  ['upperArmL', 'upperArmL', 'lowerArmL'], ['lowerArmL', 'lowerArmL', 'handL'],
  ['upperArmR', 'upperArmR', 'lowerArmR'], ['lowerArmR', 'lowerArmR', 'handR'],
  ['upperLegL', 'upperLegL', 'lowerLegL'], ['lowerLegL', 'lowerLegL', 'footL'],
  ['upperLegR', 'upperLegR', 'lowerLegR'], ['lowerLegR', 'lowerLegR', 'footR'],
];
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _pq = new THREE.Quaternion(), _rq = new THREE.Quaternion(), _wq = new THREE.Quaternion();

// Pose a model in place. `charRoot` defines character space (faces +Z). Grounds the figure afterwards.
export function applyPose(charRoot, body, rig, poseId) {
  const pose = poseId && typeof poseId === 'object' ? { dirs: poseId.dirs || poseId, twist: poseId.dirs ? poseId.twist : null } : poseById(poseId);
  if (typeof poseId === 'object') poseId = poseId.ground || 'stand';
  rig._rest = rig._rest || Object.fromEntries(Object.entries(rig).filter(([k, o]) => o && o.isObject3D).map(([k, o]) => [k, o.quaternion.clone()]));
  for (const [k, q] of Object.entries(rig._rest)) rig[k].quaternion.copy(q);
  body.position.y = 0;
  charRoot.updateMatrixWorld(true);
  charRoot.getWorldQuaternion(_rq);
  const hunch = body.userData.hunch || 0;
  for (const [seg, j, c] of CHAIN) {
    const J = rig[j], C = rig[c];
    if (!J || !C) continue;
    let dir = pose.dirs[seg];
    if (!dir) continue;
    if (hunch && (seg === 'spine' || seg === 'head') && dir.y > 0.5) dir = dir.clone().add(new THREE.Vector3(0, 0, hunch * (seg === 'head' ? 1.6 : 1))).normalize();
    const target = dir.clone().applyQuaternion(_rq);
    J.getWorldPosition(_a); C.getWorldPosition(_b);
    const cur = _b.sub(_a);
    if (cur.lengthSq() < 1e-8) continue;
    _q.setFromUnitVectors(cur.normalize(), target);
    J.getWorldQuaternion(_wq);
    _wq.premultiply(_q);
    J.parent.getWorldQuaternion(_pq);
    const tw = pose.twist?.[seg];
    if (tw) _wq.premultiply(_q.setFromAxisAngle(target, (tw * Math.PI) / 180));
    J.quaternion.copy(_pq.invert().multiply(_wq));
    J.updateMatrixWorld(true);
  }
  charRoot.updateMatrixWorld(true);
  // ground: rigged mannequins put their lowest skinned point on the floor, other rigs use the lowest joint + padding
  const ct = body.userData.contacts;
  if (ct?.mesh && ct.idx?.length) {
    let low = Infinity;
    for (const i of ct.idx) { ct.mesh.getVertexPosition(i, _a); _a.applyMatrix4(ct.mesh.matrixWorld); if (_a.y < low) low = _a.y; }
    charRoot.getWorldPosition(_b);
    if (isFinite(low)) {
      body.position.y += _b.y - low;
      // children on a normal chair: their legs are too short to reach the floor, so they sit up on the seat with feet dangling
      const thigh = rig.upperLegL || rig.upperLegR;
      if (poseId === 'sit' && thigh) {
        charRoot.updateMatrixWorld(true);
        thigh.getWorldPosition(_a);
        const under = _a.y - _b.y - 0.08 * (body.userData.height || 1.75) / 1.75;
        if (under < 0.4) body.position.y += 0.44 - under;
      }
      return;
    }
  }
  let minY = Infinity;
  for (const k of ['footL', 'footR', 'lowerLegL', 'lowerLegR', 'handL', 'handR', 'hips', 'head', 'headTop', 'neck', 'upperLegL', 'upperLegR']) {
    if (!rig[k]) continue;
    rig[k].getWorldPosition(_a);
    minY = Math.min(minY, _a.y);
  }
  const H = body.userData.height || 1.75;
  const pad = poseId === 'lie' ? 0.11 * H / 1.75 : 0.075 * H / 1.75;
  charRoot.getWorldPosition(_b);
  if (isFinite(minY)) body.position.y += (_b.y + pad) - minY;
}
