// Audio: voices for dialogue (system TTS, ElevenLabs, or your own recording), the edit timeline model, and mixing.
import { api } from '../api.js';
import { useStore, update, getProject } from '../store.js';
import { titleCase } from '../export/promptBuilder.js';

let ctx = null;
export const audioCtx = () => (ctx || (ctx = new (window.AudioContext || window.webkitAudioContext)()));

const buffers = new Map(); // audioId -> Promise<AudioBuffer>
export function loadAudio(id) {
  if (!id) return Promise.resolve(null);
  if (!buffers.has(id)) buffers.set(id, (async () => {
    const bytes = await api.readModel(id);
    if (!bytes) throw new Error('Audio file missing');
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    return await audioCtx().decodeAudioData(buf);
  })().catch((e) => { buffers.delete(id); throw e; }));
  return buffers.get(id);
}
const peakCache = new Map();
export async function peaks(id, n = 400) {
  const k = id + ':' + n;
  if (peakCache.has(k)) return peakCache.get(k);
  const b = await loadAudio(id);
  const d = b.getChannelData(0); const step = Math.max(1, Math.floor(d.length / n)); const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let m = 0; for (let j = i * step; j < Math.min(d.length, (i + 1) * step); j += 4) m = Math.max(m, Math.abs(d[j])); out[i] = m; }
  peakCache.set(k, out);
  return out;
}

export async function saveAudio(bytes, name, ext, extra = {}) {
  const meta = await api.saveModel({ data: bytes, name, ext, kind: 'audio', extra });
  const b = await loadAudio(meta.id);
  return { ...meta, duration: b.duration };
}

// ---- voices
export const voiceFor = (project, charId) => project.voices?.[charId] || { engine: 'system', voice: '', rate: 1 };

export async function synthLine(text, v) {
  if (v.engine === 'eleven') return { bytes: await api.elevenSpeak({ text, voice: v.voice }), ext: 'mp3' };
  return { bytes: await api.ttsSpeak({ text, voice: v.voice, rate: v.rate || 1 }), ext: 'wav' };
}

// Generate audio for one dialogue line and attach it to the shot
export async function generateLine(shotId, idx) {
  const p = getProject();
  const shot = p.shots.find((s) => s.id === shotId);
  const line = shot.dialogue[idx];
  const ch = p.bible.characters.find((c) => c.id === line.charId) || p.bible.characters.find((c) => c.name === line.speaker);
  const v = voiceFor(p, ch?.id);
  if (v.engine === 'record') throw new Error(`${titleCase(line.speaker)} is set to "My voice": record this line instead.`);
  const { bytes, ext } = await synthLine(line.line, v);
  const meta = await saveAudio(bytes, `${shot.number} ${titleCase(line.speaker)}`, ext);
  attachAudio(shotId, idx, { id: meta.id, duration: meta.duration, text: line.line, engine: v.engine, voice: v.voice });
}
export function attachAudio(shotId, idx, audio) {
  update((d) => { const l = d.shots.find((s) => s.id === shotId).dialogue[idx]; l.audio = audio; });
}

// Microphone recording of your own voice
export async function startRecording() {
  await api.askMic?.();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start(100);
  return {
    stop: () => new Promise((resolve) => {
      rec.onstop = async () => { stream.getTracks().forEach((t) => t.stop()); const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' }); resolve(new Uint8Array(await blob.arrayBuffer())); };
      rec.stop();
    }),
  };
}

// ---- the edit timeline (computed from the project)
export const lineDur = (l) => (l.audio?.duration || estimate(l.line)) / (l.rate || 1);
export const estimate = (text) => Math.max(0.8, String(text || '').split(/\s+/).length / 2.6 + 0.3);
export const isStale = (l) => !!l.audio && l.audio.text !== l.line;

export function lineOffsets(shot) {
  const out = []; let t = 0.4;
  for (const l of shot.dialogue || []) { const o = l.offset ?? t; out.push(o); t = o + lineDur(l) + 0.25; }
  return out;
}

export function buildTimeline(project) {
  const clips = []; const dialogue = []; let t = 0;
  for (const shot of project.shots) {
    const inn = Math.min(shot.editIn || 0, Math.max(0, shot.duration - 0.5));
    const dur = Math.max(0.5, shot.duration - inn);
    clips.push({ shot, start: t, in: inn, dur });
    const offs = lineOffsets(shot);
    (shot.dialogue || []).forEach((l, i) => { if (l.line) dialogue.push({ key: `${shot.id}:${i}`, shot, idx: i, line: l, start: t + offs[i] - inn, dur: lineDur(l) }); });
    t += dur;
  }
  const music = (project.edit?.music || []).map((m) => ({ ...m, dur: Math.max(0.1, (m.out ?? m.length ?? 10) - (m.in || 0)) }));
  const end = Math.max(t, ...music.map((m) => m.start + m.dur), 0);
  return { clips, dialogue, music, total: t, end };
}

// Pacing: make each shot long enough for its dialogue (within the platform's limits)
export function fitShotsToDialogue(limits = {}) {
  let over = 0;
  update((d) => {
    for (const s of d.shots) {
      if (!(s.dialogue || []).some((l) => l.line)) continue;
      let t = 0.4;
      for (const l of s.dialogue) { l.offset = +t.toFixed(2); t += lineDur(l) + 0.25; }
      const need = Math.ceil(t + 0.35 + (s.editIn || 0));
      const max = limits.maxDuration || 15, min = limits.minDuration || 2;
      if (need > max) over++;
      s.duration = Math.max(min, Math.min(Math.max(max, need), need));
    }
  });
  return over;
}

// ---- mixing (offline): dialogue + music with gain, fades, trims and speed
export async function mixAudio(project, sampleRate = 48000, clipsOverride) {
  const tl = buildTimeline(project);
  const length = Math.max(1, Math.ceil(tl.end * sampleRate));
  const off = new OfflineAudioContext(2, length, sampleRate);
  const place = async (audioId, start, inn, dur, gain = 1, rate = 1, fadeIn = 0, fadeOut = 0) => {
    if (!audioId) return;
    const b = await loadAudio(audioId).catch(() => null);
    if (!b) return;
    const src = off.createBufferSource(); src.buffer = b; src.playbackRate.value = rate;
    const g = off.createGain();
    const t0 = Math.max(0, start), skip = Math.max(0, -start) * rate;
    g.gain.setValueAtTime(fadeIn ? 0 : gain, t0);
    if (fadeIn) g.gain.linearRampToValueAtTime(gain, t0 + fadeIn);
    if (fadeOut) { g.gain.setValueAtTime(gain, Math.max(t0, t0 + dur - fadeOut)); g.gain.linearRampToValueAtTime(0, t0 + dur); }
    src.connect(g).connect(off.destination);
    src.start(t0, (inn || 0) + skip, Math.max(0.01, dur * rate - skip));
  };
  for (const d of tl.dialogue) await place(d.line.audio?.id, d.start, 0, d.dur, d.line.gain ?? 1, d.line.rate || 1);
  for (const m of tl.music) await place(m.audioId, m.start, m.in || 0, m.dur, m.gain ?? 0.6, 1, m.fadeIn || 0, m.fadeOut || 0);
  return { buffer: await off.startRendering(), timeline: tl };
}

export function encodeWav(buffer) {
  const ch = buffer.numberOfChannels, sr = buffer.sampleRate, n = buffer.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, sr, true);
  out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const chans = [...Array(ch)].map((_, i) => buffer.getChannelData(i));
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, chans[c][i])); out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new Uint8Array(out.buffer);
}
