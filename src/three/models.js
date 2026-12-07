// Loads 3D models from the local library (GLB / glTF / FBX) once, and hands out clones.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { api } from '../api.js';
import { unzipSync, strFromU8 } from 'fflate';

const loaded = new Map();   // id -> { scene, animations, meta } | { error }
const pending = new Map();  // id -> Promise
let library = null;

export async function refreshLibrary() { library = (await api.listModels?.()) || []; return library; }
export const libraryMeta = (id) => (library || []).find((m) => m.id === id);

export function loadModel(id) {
  if (!id) return Promise.resolve(null);
  if (loaded.has(id)) return Promise.resolve(loaded.get(id));
  if (pending.has(id)) return pending.get(id);
  const p = (async () => {
    try {
      if (!library) await refreshLibrary();
      let meta = libraryMeta(id);
      if (!meta) { await refreshLibrary(); meta = libraryMeta(id); }
      const bytes = await api.readModel?.(id);
      if (!bytes || !meta) throw new Error('Model file not found in the library');
      const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      let scene, animations = [];
      if (meta.ext === 'obj') { scene = new OBJLoader().parse(new TextDecoder().decode(bytes)); scene.traverse((o) => { if (o.isMesh && (!o.material || o.material.type === 'MeshPhongMaterial')) o.material = new THREE.MeshStandardMaterial({ color: o.material?.color || '#9a9a9a', roughness: 0.8 }); }); }
      else if (meta.ext === 'fbx') { scene = new FBXLoader().parse(buf, ''); animations = scene.animations || []; }
      else if (meta.ext === 'zip') {
        // a glTF archive (Sketchfab): resolve scene.gltf's external files from the zip
        const files = unzipSync(new Uint8Array(buf));
        const gltfPath = Object.keys(files).find((f) => f.toLowerCase().endsWith('.gltf'));
        const glbPath = Object.keys(files).find((f) => f.toLowerCase().endsWith('.glb'));
        if (glbPath) { const b2 = files[glbPath]; const g = await new GLTFLoader().parseAsync(b2.buffer.slice(b2.byteOffset, b2.byteOffset + b2.byteLength), ''); scene = g.scene; animations = g.animations || []; }
        else {
          if (!gltfPath) throw new Error('No glTF file in this archive');
          const root = gltfPath.includes('/') ? gltfPath.slice(0, gltfPath.lastIndexOf('/') + 1) : '';
          const urls = {};
          for (const [f, data] of Object.entries(files)) urls[f.slice(root.length)] = URL.createObjectURL(new Blob([data]));
          const manager = new THREE.LoadingManager();
          manager.setURLModifier((u) => { const k = decodeURIComponent(u.replace(/^(\.\/)+/, '')); return urls[k] || urls[k.split('/').pop()] || u; });
          const g = await new GLTFLoader(manager).parseAsync(strFromU8(files[gltfPath]), '');
          scene = g.scene; animations = g.animations || [];
        }
      }
      else { const g = await new GLTFLoader().parseAsync(buf, ''); scene = g.scene; animations = g.animations || []; }
      scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; if (o.material) o.material.side = THREE.FrontSide; o.frustumCulled = false; } });
      const out = { scene, animations, meta };
      loaded.set(id, out);
      return out;
    } catch (e) {
      console.warn('Model load failed', id, e);
      const out = { error: String(e.message || e) };
      loaded.set(id, out);
      return out;
    } finally { pending.delete(id); }
  })();
  pending.set(id, p);
  return p;
}
export const getLoaded = (id) => { const m = loaded.get(id); return m && !m.error ? m : null; };
export const forget = (id) => loaded.delete(id);
export const preload = (ids) => Promise.all([...new Set(ids.filter(Boolean))].map(loadModel));

// A clone normalised to a size: feet (min y) at 0, centred on x/z, facing +Z (yaw in degrees fixes models that face elsewhere).
export function instantiate(id, { height, size, yaw = 0 } = {}) {
  const m = getLoaded(id);
  if (!m) return null;
  const inner = SkeletonUtils.clone(m.scene);
  inner.rotation.y = (yaw * Math.PI) / 180;
  const wrap = new THREE.Group();
  wrap.add(inner);
  wrap.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(inner);
  const dims = box.getSize(new THREE.Vector3());
  let k = 1;
  if (height) k = height / Math.max(0.01, dims.y);
  else if (size) k = size / Math.max(0.01, dims.x, dims.y, dims.z);
  inner.scale.multiplyScalar(k);
  wrap.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(inner);
  const c = b2.getCenter(new THREE.Vector3());
  inner.position.x -= c.x; inner.position.z -= c.z; inner.position.y -= b2.min.y;
  wrap.userData.height = height || dims.y * k;
  wrap.userData.animations = m.animations;
  wrap.userData.inner = inner;
  return wrap;
}

export const modelIdsFor = ({ characters = [], layout, set }) => [
  ...characters.map((c) => c.model?.kind === 'file' && c.model.modelId),
  ...((layout?.props || []).map((p) => p.type === 'model' && p.modelId)),
  ...Object.values(layout?.characters || {}).flatMap((c) => Object.values(c?.hold || {}).map((h) => h?.model)),
  set?.modelId,
  ...((set?.props || []).map((p) => p.type === 'model' && p.modelId)),
].filter(Boolean);
