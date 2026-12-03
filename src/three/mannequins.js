// Default mannequins: rigged human bodies (man, woman, child, ...) built from MakeHuman's CC0 base mesh
// by tools/build_mannequins.py, shipped in public/mannequins. Each character gets its own colours:
// top = the character's colour, trousers a dark shade of it, skin / hair / shoes neutral or from the character.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { api } from '../api.js';

export const MANNEQUIN_BODIES = ['man', 'woman', 'tall', 'heavy', 'athletic', 'elderly', 'elderly-woman', 'teen', 'child', 'girl', 'boy'];
const fileFor = (body) => (MANNEQUIN_BODIES.includes(body) ? body : 'man');

const loaded = new Map(); // file -> { scene, height } | null (failed)
const pending = new Map();

async function readBytes(rel) {
  if (api.readAsset) {
    try { const b = await api.readAsset(rel); if (b) return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } catch (_) { /* fall back to fetch */ }
  }
  const r = await fetch(`./${rel}`);
  if (!r.ok) throw new Error(`${rel}: ${r.status}`);
  return r.arrayBuffer();
}

export function loadMannequin(body) {
  const f = fileFor(body);
  if (loaded.has(f)) return Promise.resolve(loaded.get(f));
  if (pending.has(f)) return pending.get(f);
  const p = (async () => {
    try {
      const g = await new GLTFLoader().parseAsync(await readBytes(`mannequins/${f}.glb`), '');
      let mesh = null;
      g.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; if (!mesh && o.isSkinnedMesh) mesh = o; } });
      const out = { scene: g.scene, height: g.parser.json.extras?.height || 1.75, contacts: contactIndices(mesh) };
      loaded.set(f, out);
      return out;
    } catch (e) {
      console.warn('Mannequin failed to load', f, e);
      loaded.set(f, null);
      return null;
    } finally { pending.delete(f); }
  })();
  pending.set(f, p);
  return p;
}
export const mannequinReady = (body) => !!loaded.get(fileFor(body));
export const mannequinFailed = (body) => loaded.has(fileFor(body)) && !loaded.get(fileFor(body));
export const preloadMannequins = (bodies) => Promise.all([...new Set(bodies.filter(Boolean).map(fileFor))].map(loadMannequin));

// A spread of vertices (every Nth + the soles) used to put the posed body exactly on the ground
function contactIndices(mesh) {
  if (!mesh) return [];
  const pos = mesh.geometry.attributes.position;
  const out = [];
  for (let i = 0; i < pos.count; i += 37) out.push(i);
  const low = [];
  for (let i = 0; i < pos.count; i++) if (pos.getY(i) < 0.03) low.push(i);
  for (let k = 0; k < low.length; k += 3) out.push(low[k]);
  return out;
}

const shade = (hex, toward, k) => new THREE.Color(hex).lerp(new THREE.Color(toward), k);

// A posable clone, scaled to the character's height, feet on the ground, facing +Z
export function instantiateMannequin(body, { color = '#8a8f98', height, skin, hair, hunch = 0 } = {}) {
  const m = loaded.get(fileFor(body));
  if (!m) return null;
  const inner = SkeletonUtils.clone(m.scene);
  const old = /elderly/.test(body);
  const colors = {
    skin: skin || '#c9a68c',
    top: color,
    bottom: shade(color, '#262a33', 0.74),
    shoes: '#25262b',
    hair: hair || (old ? '#b9b4ac' : '#3b2b21'),
  };
  let contactMesh = null;
  inner.traverse((o) => {
    if (!o.isMesh) return;
    o.material = o.material.clone();
    const c = colors[o.material.name];
    if (c) o.material.color.set(c);
    o.material.roughness = o.material.name === 'hair' ? 0.85 : o.material.name === 'top' || o.material.name === 'bottom' ? 0.78 : 0.6;
    if (!contactMesh && o.isSkinnedMesh) contactMesh = o;
  });
  const k = (height || m.height) / m.height;
  inner.scale.setScalar(k);
  const wrap = new THREE.Group();
  wrap.add(inner);
  wrap.userData.height = height || m.height;
  wrap.userData.inner = inner;
  wrap.userData.hunch = hunch;
  wrap.userData.contacts = contactMesh ? { mesh: contactMesh, idx: m.contacts } : null;
  wrap.userData.mannequin = fileFor(body);
  return wrap;
}
