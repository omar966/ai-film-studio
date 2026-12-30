// A location's own sky and light, set in words or by hand: colours, sun or moon, clouds, stars and haze.
// atmo = { time: 'dawn' | 'day' | 'dusk' | 'night', top, horizon, sun: { dir, height, color, power, size }, fill, ambient, clouds, cloudColor, stars, haze, hazeColor, words }
// sun.dir: the direction the sun is in, degrees on the ground (0 = +z, behind the audience side; 90 = +x; 180 = -z, the back of the set).
import * as THREE from 'three';

const hash = (x, y) => { const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return n - Math.floor(n); };
function noise(x, y, wrap) { // value noise that tiles in x every `wrap` cells
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const h = (a, b) => hash(((a % wrap) + wrap) % wrap, b);
  return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
}
const cache = new Map();

// an equirectangular picture of the sky (the lower half fades to the haze colour)
export function skyTexture(a) {
  const key = JSON.stringify([a.top, a.horizon, a.sun, a.clouds, a.cloudColor, a.stars, a.hazeColor, a.haze > 2]);
  if (cache.has(key)) return cache.get(key);
  const W = 1024, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), im = g.createImageData(W, H), px = im.data;
  const top = new THREE.Color(a.top || '#4a7fc0'), hor = new THREE.Color(a.horizon || '#cfe0ee'), sunC = new THREE.Color(a.sun?.color || '#fff2d8'), cl = new THREE.Color(a.cloudColor || '#ffffff');
  for (const k of [top, hor, sunC, cl]) k.convertLinearToSRGB();
  const low = a.hazeColor ? new THREE.Color(a.hazeColor).convertLinearToSRGB() : hor;
  const sd = ((a.sun?.dir ?? 35) * Math.PI) / 180, sh = ((a.sun?.height ?? 45) * Math.PI) / 180, S = [Math.cos(sh) * Math.sin(sd), Math.sin(sh), Math.cos(sh) * Math.cos(sd)];
  const night = a.time === 'night', disc = Math.cos(((a.sun?.size ?? (night ? 1.6 : 2.2)) * Math.PI) / 180), glow = (a.sun?.power ?? 1) > 0 ? 1 : 0;
  const cover = Math.max(0, Math.min(1, a.clouds || 0));
  for (let y = 0; y < H; y++) {
    const el = (0.5 - (y + 0.5) / H) * Math.PI, up = Math.sin(el), ce = Math.cos(el), f = Math.pow(Math.max(0, up), 0.55);
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W, az = (u - 0.5) * Math.PI * 2, dx = Math.cos(az) * ce, dz = Math.sin(az) * ce; // three.js equirect: u = atan2(z, x)
      let r, gg, b;
      if (up < 0) { const k = Math.min(1, -up * 6); r = hor.r + (low.r - hor.r) * k; gg = hor.g + (low.g - hor.g) * k; b = hor.b + (low.b - hor.b) * k; } else { r = hor.r + (top.r - hor.r) * f; gg = hor.g + (top.g - hor.g) * f; b = hor.b + (top.b - hor.b) * f; }
      const d = dx * S[0] + up * S[1] + dz * S[2];
      if (a.stars && up > 0.02) { const st = hash(x * 1.37, y * 2.11); if (st > 1 - 0.0022 * a.stars) { const k = (0.4 + hash(y, x) * 0.6) * Math.min(1, up * 4); r += k; gg += k; b += k; } }
      if (glow && up > -0.05) { const k = Math.pow(Math.max(0, d), night ? 90 : 14) * (night ? 0.28 : 0.45) + Math.pow(Math.max(0, d), 220) * 0.5; r += sunC.r * k; gg += sunC.g * k; b += sunC.b * k; }
      if (cover && up > 0.015) {
        const s = 1 / (up + 0.18), cx = u * 24, cy = el * 9 * (0.6 + s * 0.12);
        let q = noise(cx, cy, 24) * 0.55 + noise(cx * 2, cy * 2.2, 48) * 0.28 + noise(cx * 5, cy * 5.4, 120) * 0.17;
        q = Math.max(0, Math.min(1, (q - (0.78 - cover * 0.62)) / 0.28)) * Math.min(1, up * 9);
        const lit = 0.72 + 0.28 * Math.max(0, d), o = q * (0.55 + cover * 0.4);
        r = r * (1 - o) + (cl.r * lit + sunC.r * 0.16 * Math.max(0, d)) * o; gg = gg * (1 - o) + (cl.g * lit + sunC.g * 0.16 * Math.max(0, d)) * o; b = b * (1 - o) + (cl.b * lit + sunC.b * 0.16 * Math.max(0, d)) * o;
      }
      if (glow && d > disc && up > -0.02) { const k = (1 - cover * 0.7); r += (1 - r) * k; gg += (1 - gg) * k; b += (sunC.b * 0.3 + 0.7 - b) * k; }
      const i = (y * W + x) * 4; px[i] = Math.min(255, r * 255); px[i + 1] = Math.min(255, gg * 255); px[i + 2] = Math.min(255, b * 255); px[i + 3] = 255;
    }
  }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.mapping = THREE.EquirectangularReflectionMapping;
  if (cache.size > 24) cache.clear();
  cache.set(key, t); return t;
}

const hex = (v, d) => { const s = String(v || ''); return /^#?[0-9a-f]{6}$/i.test(s) ? (s[0] === '#' ? s : `#${s}`) : d; };
const num = (v, lo, hi, d) => (v != null && Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);
export const TIMES = ['dawn', 'day', 'dusk', 'night'];
const START = {
  dawn: { top: '#5b78b0', horizon: '#f3b98c', sun: { dir: 140, height: 8, color: '#ffc48a', power: 0.9 }, fill: '#9fb2d8', ambient: 0.7 },
  day: { top: '#3f7cc4', horizon: '#cfe3f2', sun: { dir: 140, height: 48, color: '#fff3dc', power: 1.1 }, fill: '#cfdcf0', ambient: 0.9 },
  dusk: { top: '#34406f', horizon: '#ff9a5a', sun: { dir: 200, height: 6, color: '#ff9d5c', power: 0.9 }, fill: '#8f8fc0', ambient: 0.6 },
  night: { top: '#050916', horizon: '#16233f', sun: { dir: 210, height: 38, color: '#a9c2ff', power: 0.4 }, fill: '#3a4a78', ambient: 0.4, stars: 0.7 },
};
// merge a change (from the conversation) into a location's sky; what it does not mention stays
export function mergeAtmo(prev, a) {
  const time = TIMES.includes(a.time) ? a.time : prev?.time || 'day';
  const base = prev && prev.time === time ? prev : { ...START[time], ...(prev ? { clouds: prev.clouds, haze: prev.haze } : {}) };
  const sun = { ...base.sun, ...(a.sun ? { dir: num(a.sun.dir, -360, 720, base.sun.dir), height: num(a.sun.height, 1, 90, base.sun.height), color: hex(a.sun.color, base.sun.color), power: num(a.sun.power, 0, 4, base.sun.power), size: num(a.sun.size, 0.3, 15, base.sun.size) } : {}) };
  const out = { ...base, time, top: hex(a.top, base.top), horizon: hex(a.horizon, base.horizon), sun, fill: hex(a.fill, base.fill), ambient: num(a.ambient, 0, 3, base.ambient), clouds: num(a.clouds, 0, 1, base.clouds), cloudColor: hex(a.cloudColor, base.cloudColor), stars: num(a.stars, 0, 1, base.stars), haze: num(a.haze, 0, 10, base.haze), hazeColor: hex(a.hazeColor, base.hazeColor), words: a.words ? String(a.words).slice(0, 160) : base.words };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  if (out.sun.size === undefined) delete out.sun.size;
  return out;
}
