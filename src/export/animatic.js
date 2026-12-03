// Animatic export: renders shots frame by frame (camera moves, character animation, lighting) and encodes a video.
// Uses WebCodecs: H.264 MP4 when available, otherwise VP9 WebM.
import * as THREE from 'three';
import { Muxer as Mp4Muxer, ArrayBufferTarget as Mp4Target } from 'mp4-muxer';
import { Muxer as WebmMuxer, ArrayBufferTarget as WebmTarget } from 'webm-muxer';
import { World, applyKey } from '../three/world.js';
import { preload, modelIdsFor } from '../three/models.js';
import { sampleCamera } from '../film/camera.js';
import { layoutAt } from '../film/anim.js';
import { lookById, aspectValue } from '../film/vocab.js';
import { titleCase } from './promptBuilder.js';
import { sceneLighting, locationSet } from '../three/lighting.js';
import { shotLayout } from '../film/setup.js';

const even = (n) => Math.max(2, Math.round(n / 2) * 2);
const tc = (sec, fps) => { const f = Math.floor(sec * fps); const s = Math.floor(f / fps); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}:${String(f % fps).padStart(2, '0')}`; };

async function pickAudio(container) {
  const tries = container === 'mp4' ? [['mp4a.40.2', 'aac'], ['opus', 'opus']] : [['opus', 'A_OPUS']];
  for (const [codec, mux] of tries) {
    try { const cfg = { codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 }; if ((await AudioEncoder.isConfigSupported(cfg)).supported) return { cfg, mux }; } catch (_) {}
  }
  return null;
}

async function pickCodec(width, height, fps) {
  const tries = [
    { container: 'mp4', codec: 'avc1.640028', muxCodec: 'avc' },
    { container: 'mp4', codec: 'avc1.4d0028', muxCodec: 'avc' },
    { container: 'mp4', codec: 'avc1.42001f', muxCodec: 'avc' },
    { container: 'webm', codec: 'vp09.00.10.08', muxCodec: 'V_VP9' },
    { container: 'webm', codec: 'vp8', muxCodec: 'V_VP8' },
  ];
  for (const t of tries) {
    try {
      const cfg = { codec: t.codec, width, height, bitrate: Math.round(width * height * fps * 0.12), framerate: fps };
      const r = await VideoEncoder.isConfigSupported(cfg);
      if (r.supported) return { ...t, config: cfg };
    } catch (_) { /* try next */ }
  }
  throw new Error('This computer cannot encode video (WebCodecs not available).');
}

function drawOverlay(g, W, H, info, opts) {
  const s = H / 720;
  g.textBaseline = 'top';
  if (opts.burnIn) {
    g.font = `600 ${Math.round(20 * s)}px Inter, Segoe UI, sans-serif`;
    const label = `${info.shot.number}  ·  ${info.sizeLabel}`;
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(16 * s, 14 * s, g.measureText(label).width + 20 * s, 32 * s);
    g.fillStyle = '#f5b544'; g.fillText(label, 26 * s, 20 * s);
    const t = tc(info.time, info.fps);
    g.font = `500 ${Math.round(18 * s)}px Consolas, monospace`;
    const w = g.measureText(t).width;
    g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(W - w - 36 * s, 14 * s, w + 20 * s, 32 * s);
    g.fillStyle = '#fff'; g.fillText(t, W - w - 26 * s, 21 * s);
  }
  if (opts.subtitles && info.line) {
    g.font = `500 ${Math.round(26 * s)}px Inter, Segoe UI, sans-serif`;
    const text = `${titleCase(info.line.speaker || '')}${info.line.speaker ? ': ' : ''}${info.line.line}`;
    const words = text.split(' '); const lines = []; let cur = '';
    for (const w of words) { const t2 = cur ? cur + ' ' + w : w; if (g.measureText(t2).width > W * 0.8) { lines.push(cur); cur = w; } else cur = t2; }
    if (cur) lines.push(cur);
    const lh = 34 * s;
    lines.forEach((l, i) => {
      const y = H - (lines.length - i) * lh - 26 * s;
      const w = g.measureText(l).width;
      g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillRect((W - w) / 2 - 10 * s, y - 4 * s, w + 20 * s, lh);
      g.fillStyle = '#fff'; g.fillText(l, (W - w) / 2, y);
    });
  }
}

function drawCard(g, W, H, title, sub) {
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  const s = H / 720;
  g.fillStyle = '#f5b544'; g.font = `700 ${Math.round(34 * s)}px Inter, Segoe UI, sans-serif`;
  const w = g.measureText(title).width; g.fillText(title, (W - w) / 2, H / 2 - 30 * s);
  g.fillStyle = '#bbb'; g.font = `400 ${Math.round(22 * s)}px Inter, Segoe UI, sans-serif`;
  const w2 = g.measureText(sub).width; g.fillText(sub, (W - w2) / 2, H / 2 + 20 * s);
}

export async function renderAnimatic(project, shots, opts = {}, onProgress, isCancelled) {
  const fps = opts.fps || 24;
  const aspect = aspectValue(project.direction.aspect);
  const H = even(opts.height || 720), W = even(H * aspect);
  const codec = await pickCodec(W, H, fps);
  const aud = opts.audio ? await pickAudio(codec.container) : null;
  const audioTrack = aud ? { codec: aud.mux, numberOfChannels: 2, sampleRate: 48000 } : undefined;
  const muxer = codec.container === 'mp4'
    ? new Mp4Muxer({ target: new Mp4Target(), video: { codec: codec.muxCodec, width: W, height: H, frameRate: fps }, audio: audioTrack, fastStart: 'in-memory', firstTimestampBehavior: 'offset' })
    : new WebmMuxer({ target: new WebmTarget(), video: { codec: codec.muxCodec, width: W, height: H, frameRate: fps }, audio: audioTrack, firstTimestampBehavior: 'offset' });
  let encErr = null;
  const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { encErr = e; } });
  enc.configure(codec.config);

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const g = out.getContext('2d');
  const world = new World();
  const cam = new THREE.PerspectiveCamera();
  const look = lookById(project.direction.look);
  const clips = opts.clips || shots.map((s) => ({ shot: s, in: 0, dur: s.duration || 5 }));
  if (opts.clips) opts.cards = false;
  shots = clips.map((c) => c.shot);
  const total = clips.reduce((n, c) => n + Math.round(c.dur * fps), 0) + (opts.cards ? shots.filter((s, i) => i === 0 || shots[i - 1].sceneId !== s.sceneId).length * fps : 0);
  let frame = 0, time = 0;
  const push = async () => {
    const vf = new VideoFrame(out, { timestamp: Math.round((frame * 1e6) / fps), duration: Math.round(1e6 / fps) });
    enc.encode(vf, { keyFrame: frame % (fps * 2) === 0 });
    vf.close();
    frame++;
    if (enc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 0));
    if (frame % 6 === 0) { onProgress?.(frame / total); await new Promise((r) => setTimeout(r, 0)); }
    if (encErr) throw encErr;
  };
  try {
    for (let si = 0; si < shots.length; si++) {
      const shot = shots[si];
      const scene = project.scenes.find((s) => s.id === shot.sceneId);
      const layout = shotLayout(project, shot);
      const set = locationSet(project, shot.sceneId);
      if (opts.cards && (si === 0 || shots[si - 1].sceneId !== shot.sceneId)) {
        drawCard(g, W, H, `Scene ${scene?.number}`, scene?.heading || '');
        for (let f = 0; f < fps; f++) { await push(); time += 1 / fps; }
      }
      await preload(modelIdsFor({ characters: project.bible.characters, layout, set }));
      world.setEnvironment({ look, intExt: scene?.intExt || 'INT', time: scene?.time || 'DAY', set });
      const clip = clips[si];
      const n = Math.round(clip.dur * fps);
      let vid = null;
      if (opts.takes?.[shot.id]) {
        vid = document.createElement('video'); vid.muted = true; vid.preload = 'auto'; vid.src = opts.takes[shot.id];
        await new Promise((r) => { vid.onloadeddata = r; vid.onerror = () => { vid = null; r(); }; });
      }
      const lines = (shot.dialogue || []).filter((l) => l.line);
      for (let f = 0; f < n; f++) {
        if (isCancelled?.()) throw new Error('Cancelled');
        const t = Math.min(1, (clip.in + (n > 1 ? (f / (n - 1)) * clip.dur : 0)) / Math.max(0.01, shot.duration || 5));
        if (vid) {
          // a real take: draw its frame, letterboxed to the film's aspect
          vid.currentTime = Math.min(Math.max(0, vid.duration - 0.04), clip.in + f / fps);
          await new Promise((r) => { vid.onseeked = r; setTimeout(r, 500); });
          g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
          const k = Math.min(W / vid.videoWidth, H / vid.videoHeight);
          g.drawImage(vid, (W - vid.videoWidth * k) / 2, (H - vid.videoHeight * k) / 2, vid.videoWidth * k, vid.videoHeight * k);
        } else {
          world.setLayout(layoutAt(layout, shot, t), project.bible.characters);
          world.setLighting(renderer, sceneLighting(project, shot.sceneId));
          applyKey(cam, sampleCamera(shot.camera, t), aspect);
          renderer.render(world.scene, cam);
          g.filter = look.grade && look.grade !== 'none' ? look.grade : look.mono ? 'grayscale(1) contrast(1.15)' : 'none';
          g.drawImage(renderer.domElement, 0, 0, W, H);
          g.filter = 'none';
        }
        const line = lines.length ? lines[Math.min(lines.length - 1, Math.floor(t * lines.length))] : null;
        drawOverlay(g, W, H, { shot, sizeLabel: `${shot.size} ${shot.angle} ${shot.movement}`, time, fps, line }, opts);
        await push();
        time += 1 / fps;
      }
    }
    await enc.flush();
    if (aud && opts.audio) {
      onProgress?.(0.99);
      const ab = opts.audio; let aerr = null;
      const aenc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (e) => { aerr = e; } });
      aenc.configure(aud.cfg);
      const N = Math.min(ab.length, Math.round(time * 48000)), CH = 1024;
      const L = ab.getChannelData(0), R = ab.numberOfChannels > 1 ? ab.getChannelData(1) : L;
      for (let i = 0; i < N; i += CH) {
        const len = Math.min(CH, N - i); const data = new Float32Array(len * 2);
        data.set(L.subarray(i, i + len), 0); data.set(R.subarray(i, i + len), len);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: len, numberOfChannels: 2, timestamp: Math.round((i / 48000) * 1e6), data });
        aenc.encode(ad); ad.close();
        if (aenc.encodeQueueSize > 20) await new Promise((r) => setTimeout(r, 0));
      }
      await aenc.flush(); aenc.close();
      if (aerr) throw aerr;
    }
    muxer.finalize();
    return { data: muxer.target.buffer, ext: codec.container, width: W, height: H, seconds: time, audio: !!aud };
  } finally {
    try { enc.close(); } catch (_) {}
    renderer.dispose();
  }
}
