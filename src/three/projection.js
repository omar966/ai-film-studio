// Camera projection: a photo (or a painted image) is thrown onto the set's simple geometry from the camera it was
// taken from, like a slide projector. From that camera the set looks exactly like the image; moving away shows real
// parallax because the image sits on 3D shapes. Surfaces hidden from the projector (behind a wall, under a table) are
// left to the next projector or to the plain set colour. The image shows as it is (not relit), with the characters'
// shadows from the key light laid over it.
// A projector: { id, dataUrl, cam: { pos: [x,y,z], target: [x,y,z], lens }, aspect?, on?: true }
import * as THREE from 'three';
import { vfovDeg } from '../film/camera.js';

export const MAX_PROJECTORS = 4;
export const PROJ_LAYER = 6; // only the set's surfaces are seen by the projectors' depth pass
const DEPTH_SIZE = 1024;

// the projector's camera (same lens maths as the shot cameras)
export function projectorCamera(pj, aspect) {
  const cam = new THREE.PerspectiveCamera(vfovDeg(pj.cam.lens || 28), aspect || pj.aspect || 16 / 9, 0.1, 600);
  cam.position.set(...pj.cam.pos);
  cam.up.set(0, 1, 0);
  cam.lookAt(new THREE.Vector3(...pj.cam.target));
  cam.updateProjectionMatrix(); cam.updateMatrixWorld(true);
  return cam;
}

function makeUniforms() {
  const u = {};
  for (let i = 0; i < MAX_PROJECTORS; i++) {
    u[`pjMap${i}`] = { value: null }; u[`pjDepth${i}`] = { value: null }; u[`pjVP${i}`] = { value: new THREE.Matrix4() };
    u[`pjPos${i}`] = { value: new THREE.Vector3() }; u[`pjNF${i}`] = { value: new THREE.Vector2(0.1, 600) }; u[`pjOn${i}`] = { value: 0 };
  }
  u.pjShadow = { value: 0.55 };
  return u;
}

const VERT_DECL = 'varying vec3 vPjWorld;\nvarying vec3 vPjNormal;\n';
const VERT_BODY = '\nvPjWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvPjNormal = normalize(mat3(modelMatrix) * objectNormal);\n';
function fragDecl() {
  let s = 'varying vec3 vPjWorld;\nvarying vec3 vPjNormal;\nuniform float pjShadow;\n';
  for (let i = 0; i < MAX_PROJECTORS; i++) s += `uniform sampler2D pjMap${i};\nuniform sampler2D pjDepth${i};\nuniform mat4 pjVP${i};\nuniform vec3 pjPos${i};\nuniform vec2 pjNF${i};\nuniform float pjOn${i};\n`;
  s += `
vec4 pjSample(sampler2D map, sampler2D dep, mat4 vp, vec3 pos, vec2 nf, vec3 nrm) {
  vec4 c = vp * vec4(vPjWorld, 1.0);
  if (c.w <= 0.01) return vec4(0.0);
  vec3 n = c.xyz / c.w;
  vec2 uv = n.xy * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0);
  float sceneZ = -perspectiveDepthToViewZ(texture2D(dep, uv).r, nf.x, nf.y);
  if (c.w > sceneZ + 0.06 + 0.012 * c.w) return vec4(0.0);
  float facing = dot(nrm, normalize(pos - vPjWorld));
  if (facing <= 0.02) return vec4(0.0);
  vec2 e = min(uv, 1.0 - uv);
  float w = smoothstep(0.02, 0.3, facing) * smoothstep(0.0, 0.015, min(e.x, e.y));
  return vec4(texture2D(map, uv).rgb, w);
}
vec4 pjAll() {
  vec3 nrm = normalize(vPjNormal);
  if (!gl_FrontFacing) nrm = -nrm;
  vec3 acc = vec3(0.0); float wsum = 0.0, best = 0.0; vec4 r;
`;
  for (let i = 0; i < MAX_PROJECTORS; i++) s += `  if (pjOn${i} > 0.5) { r = pjSample(pjMap${i}, pjDepth${i}, pjVP${i}, pjPos${i}, pjNF${i}, nrm); float q = r.a * r.a; acc += r.rgb * q; wsum += q; best = max(best, r.a); }\n`;
  s += `  return wsum > 0.0 ? vec4(acc / wsum, best) : vec4(0.0);
}
float pjShadowAt() {
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  DirectionalLightShadow s0 = directionalLightShadows[ 0 ];
  return getShadow( directionalShadowMap[ 0 ], s0.shadowMapSize, s0.shadowIntensity, s0.shadowBias, s0.shadowRadius, vDirectionalShadowCoord[ 0 ] );
#else
  return 1.0;
#endif
}
`;
  return s;
}

// patch one material so it shows the projectors (a clone per original material)
function patched(mat, uniforms, cache) {
  if (!mat || !mat.isMeshStandardMaterial) return mat;
  let m = cache.get(mat);
  if (m) return m;
  m = mat.clone();
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = VERT_DECL + sh.vertexShader.replace('#include <fog_vertex>', '#include <fog_vertex>' + VERT_BODY);
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', fragDecl() + '\nvoid main() {')
      .replace('#include <opaque_fragment>', 'vec4 pjC = pjAll();\nvec3 pjOut = pjC.rgb * mix(1.0, pjShadowAt(), pjShadow);\n#include <opaque_fragment>')
      .replace('#include <tonemapping_fragment>', '#include <tonemapping_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, pjOut, pjC.a);');
  };
  m.customProgramCacheKey = () => 'afs-projection';
  m.userData.pjOriginal = mat;
  cache.set(mat, m);
  return m;
}

// textures are shared by every world (live views and thumbnails)
const TEX = new Map(); // dataUrl -> texture | Promise
function loadTex(url) {
  const t = TEX.get(url);
  if (t) return t instanceof Promise ? t : Promise.resolve(t);
  const pr = new Promise((res) => new THREE.TextureLoader().load(url, (tx) => { tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4; TEX.set(url, tx); res(tx); }, undefined, () => { TEX.delete(url); res(null); }));
  TEX.set(url, pr);
  if (TEX.size > 40) { const k = TEX.keys().next().value; if (k !== url) TEX.delete(k); }
  return pr;
}
const readyTex = (url) => { const t = TEX.get(url); return t && !(t instanceof Promise) ? t : null; };
// wait for a set's projector images (thumbnails call this before drawing)
export const preloadProjections = (set) => Promise.all((set?.projectors || []).filter((p) => p?.dataUrl).map((p) => loadTex(p.dataUrl)));

// Projection state for one World
export class Projection {
  constructor() {
    this.uniforms = makeUniforms();
    this.cache = new WeakMap();
    this.targets = [];
    this.list = [];
    this.dirty = true;
  }

  // set the projectors and patch the meshes under `root` (the set). Returns true if any projector is on.
  apply(root, projectors, onReady) {
    this.list = (projectors || []).filter((p) => p && p.dataUrl && p.cam && p.on !== false).slice(0, MAX_PROJECTORS);
    this.dirty = true;
    if (!this.list.length) return false;
    for (const p of this.list) if (!readyTex(p.dataUrl)) loadTex(p.dataUrl).then(() => { this.dirty = true; onReady?.(); });
    root.traverse((o) => {
      if (!o.isMesh || o.userData.plate || o.userData.noProject) return;
      if (Array.isArray(o.material)) o.material = o.material.map((m) => patched(m, this.uniforms, this.cache));
      else o.material = patched(o.material, this.uniforms, this.cache);
      o.layers.enable(PROJ_LAYER);
      o.castShadow = false; // the image already has the set's own shadows; only characters and props cast onto it
    });
    return true;
  }

  // render the projectors' depth maps (call before drawing a frame; cheap when nothing changed)
  prepare(renderer, scene) {
    if (!this.dirty) return;
    this.dirty = false;
    for (let i = 0; i < MAX_PROJECTORS; i++) this.uniforms[`pjOn${i}`].value = 0;
    if (!this.list.length || !renderer) return;
    const prevOverride = scene.overrideMaterial, prevBg = scene.background, prevTarget = renderer.getRenderTarget();
    scene.overrideMaterial = this.depthMat || (this.depthMat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.FrontSide }) /* like the camera sees: a wall seen from behind doesn't block */);
    scene.background = null;
    this.list.forEach((p, i) => {
      const tex = readyTex(p.dataUrl); if (!tex) return;
      const asp = tex.image?.width ? tex.image.width / tex.image.height : p.aspect || 16 / 9;
      const cam = projectorCamera(p, asp); cam.layers.set(PROJ_LAYER);
      let rt = this.targets[i];
      if (!rt) {
        rt = new THREE.WebGLRenderTarget(DEPTH_SIZE, DEPTH_SIZE);
        rt.depthTexture = new THREE.DepthTexture(DEPTH_SIZE, DEPTH_SIZE); rt.depthTexture.type = THREE.UnsignedIntType;
        this.targets[i] = rt;
      }
      renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam);
      const U = this.uniforms;
      U[`pjMap${i}`].value = tex; U[`pjDepth${i}`].value = rt.depthTexture;
      U[`pjVP${i}`].value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      U[`pjPos${i}`].value.copy(cam.position); U[`pjNF${i}`].value.set(cam.near, cam.far); U[`pjOn${i}`].value = 1;
    });
    renderer.setRenderTarget(prevTarget);
    scene.overrideMaterial = prevOverride; scene.background = prevBg;
  }

  dispose() { this.targets.forEach((t) => t.dispose()); this.targets = []; }
}
