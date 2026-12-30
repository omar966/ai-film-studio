// Ears and mouth of the conversation: hears when you start and stop talking (no button), and speaks sentence by
// sentence through a queue that can be cut off the moment you talk over it.
import { api } from '../api.js';
import { useStore } from '../store.js';
import { encodeWav, audioCtx } from '../audio/audio.js';
import { DEFAULT_MEDIA } from '../ai/media.js';

// ---- which engines
export const VOICES = {
  local: [['af_heart', 'Heart, warm'], ['af_bella', 'Bella, lively'], ['af_nicole', 'Nicole, soft and close'], ['bf_emma', 'Emma, British'], ['am_michael', 'Michael, calm'], ['am_fenrir', 'Fenrir, deep'], ['bm_george', 'George, British']],
  openai: [['coral', 'Coral, warm'], ['marin', 'Marin, clear'], ['cedar', 'Cedar, relaxed'], ['nova', 'Nova, bright'], ['sage', 'Sage, calm'], ['ash', 'Ash, easygoing'], ['ballad', 'Ballad, soft'], ['verse', 'Verse, expressive']],
};
export const talkSettings = () => {
  const t = useStore.getState().settings.media?.talk || {};
  const can = api.voice ? 'local' : 'system';
  return { ears: t.ears || (api.voice ? 'local' : 'windows'), mouth: t.mouth || can, voice: t.voice || {}, speed: t.speed || 1.05, effort: t.effort || 'low' };
};
export const saveTalkSettings = (patch) => {
  const s = useStore.getState().settings, m = s.media || {};
  return useStore.getState().saveSettings({ media: { ...DEFAULT_MEDIA, ...m, talk: { ...(m.talk || {}), ...patch } } });
};

// things speech recognisers write when nobody said anything
const NOTHING = /^[\s.,!?*♪\-–]*$|^\W*(\[.*\]|\(.*\))\W*$|^(you|thank you|thanks for watching|bye|so|the|um|uh|hmm+|mm+)[.!\s]*$/i;
export async function transcribe(pcm) {
  const { ears } = talkSettings();
  let text;
  if (ears === 'local') text = await api.voice.hear({ pcm });
  else {
    const b = audioCtx().createBuffer(1, pcm.length, 16000); b.copyToChannel(pcm, 0);
    text = await api.transcribe({ provider: ears, wav: encodeWav(b) });
  }
  text = String(text || '').replace(/\s+/g, ' ').trim();
  return NOTHING.test(text) ? '' : text;
}

// ---- ears: the microphone, cut into utterances by loudness against the room's own noise
const WORKLET = 'registerProcessor("afs-ears", class extends AudioWorkletProcessor { constructor() { super(); this.b = new Float32Array(512); this.n = 0; } process(i) { const c = i[0][0]; if (c) for (let k = 0; k < c.length; k++) { this.b[this.n++] = c[k]; if (this.n === 512) { this.port.postMessage(this.b.slice()); this.n = 0; } } return true; } });';
export class Ears {
  // cb: onLevel(0..1), onStart(), onUtterance(Float32Array 16 kHz), onDrop() ; aiTalking() is true while the app itself is speaking
  constructor(cb) { this.cb = cb; this.floor = 0.004; this.pre = []; this.buf = []; this.on = 0; this.off = 0; this.talking = false; this.paused = false; }
  async open() {
    await api.askMic?.();
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    this.ctx = new AudioContext({ sampleRate: 16000 });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    await this.ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
    this.node = new AudioWorkletNode(this.ctx, 'afs-ears');
    this.node.port.onmessage = (e) => this.frame(e.data);
    this.ctx.createMediaStreamSource(this.stream).connect(this.node);
    await this.ctx.resume();
  }
  frame(f) { // 32 ms
    let e = 0; for (let i = 0; i < f.length; i++) e += f[i] * f[i];
    const rms = Math.sqrt(e / f.length), ai = !!this.cb.aiTalking?.();
    if (this.paused) { this.cb.onLevel?.(0); return; }
    this.cb.onLevel?.(Math.min(1, rms * 9));
    if (!this.talking) this.floor = Math.max(0.0008, rms < this.floor ? this.floor * 0.9 + rms * 0.1 : this.floor * 0.995 + Math.min(rms, this.floor * 3) * 0.005);
    const gate = ai ? Math.max(this.floor * 6, 0.03) : Math.max(this.floor * 3.2, 0.007); // talking over the app takes a clear voice, so it doesn't hear itself
    const loud = rms > (this.talking ? gate * 0.6 : gate);
    if (!this.talking) {
      this.pre.push(f); if (this.pre.length > 14) this.pre.shift();
      this.on = loud ? this.on + 1 : Math.max(0, this.on - 0.5);
      if (this.on >= (ai ? 9 : 4)) { this.talking = true; this.buf = [...this.pre]; this.pre = []; this.off = 0; this.voiced = this.on; this.cb.onStart?.(); }
      return;
    }
    this.buf.push(f);
    if (loud) { if (this.off >= 14) this.cb.onResume?.(); this.off = 0; this.voiced++; } else this.off++;
    if (this.off === 14 && this.voiced >= 7) this.cb.onPause?.(this.joined(0)); // likely done: start writing it down already
    if (this.off >= 28 || this.buf.length > 1400) this.finish(); // 0.9 s of quiet ends it (or 45 s of talking)
  }
  finish() {
    const n = this.buf.length, frames = this.buf; this.talking = false; this.on = 0; this.buf = [];
    if (this.voiced < 7) { this.cb.onDrop?.(); return; } // a click or a cough
    this.buf = frames; const out = this.joined(16), quiet = this.off === 28; this.buf = []; void n; this.cb.onUtterance?.(out, quiet);
  }
  joined(cut) { const keep = this.buf.slice(0, Math.max(1, this.buf.length - cut)), out = new Float32Array(keep.length * 512); keep.forEach((x, i) => out.set(x, i * 512)); return out; }
  pause(on) { this.paused = on; if (on) { if (this.talking) this.cb.onDrop?.(); this.talking = false; this.buf = []; this.pre = []; this.on = 0; } this.stream?.getAudioTracks().forEach((t) => { t.enabled = !on; }); }
  close() { this.stream?.getTracks().forEach((t) => t.stop()); if (this.node) this.node.port.onmessage = null; this.ctx?.close().catch(() => {}); this.stream = null; }
}

// ---- mouth
const STYLE = 'A relaxed, warm creative partner on a film set: natural, conversational, quick, with quiet enthusiasm.';
async function synth(text) {
  const s = talkSettings(), v = s.voice[s.mouth];
  if (s.mouth === 'local') { const r = await api.voice.say({ text, voice: v, speed: s.speed }); const pcm = new Float32Array(r.pcm); const b = audioCtx().createBuffer(1, pcm.length, r.rate); b.copyToChannel(pcm, 0); return b; }
  const bytes = s.mouth === 'openai' ? await api.openaiSpeak({ text, voice: v, style: STYLE }) : s.mouth === 'eleven' ? await api.elevenSpeak({ text, voice: v, model: 'eleven_flash_v2_5' }) : await api.ttsSpeak({ text, voice: v, rate: s.speed });
  return audioCtx().decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}
export class Mouth {
  constructor({ onState, onError }) { this.q = []; this.cb = { onState, onError }; this.gen = 0; this.playing = false; this.level = 0; }
  say(text) {
    const t = String(text || '').replace(/[*_`#]/g, '').trim(); if (!t || talkSettings().mouth === 'off') return;
    const gen = this.gen; this.q.push({ gen, audio: synth(t).catch((e) => { if (gen === this.gen) this.cb.onError?.(e); return null; }) });
    if (!this.playing) this.run();
  }
  async run() {
    this.playing = true; const gen = this.gen;
    while (this.q.length && gen === this.gen) {
      const buf = await this.q[0].audio; if (gen !== this.gen) return; this.q.shift(); if (!buf) continue;
      this.audible = true; this.cb.onState?.(true);
      await new Promise((res) => {
        const c = audioCtx(); c.resume(); const s = c.createBufferSource(), an = c.createAnalyser(); an.fftSize = 512; s.buffer = buf; s.connect(an); an.connect(c.destination);
        const d = new Uint8Array(an.fftSize); const tick = setInterval(() => { an.getByteTimeDomainData(d); let e = 0; for (const x of d) e += (x - 128) ** 2; this.level = Math.min(1, Math.sqrt(e / d.length) / 28); }, 50);
        this.src = s; s.onended = () => { clearInterval(tick); this.level = 0; res(); }; s.start();
      });
    }
    if (gen === this.gen) { this.playing = false; this.audible = false; this.cb.onState?.(false); }
  }
  stop() { this.gen++; this.q = []; this.playing = false; const was = this.audible; this.audible = false; try { this.src?.stop(); } catch (_) { /* not started */ } if (was) this.cb.onState?.(false); }
}
// a soft tick: "I heard you"
export function blip() {
  try { const c = audioCtx(), o = c.createOscillator(), g = c.createGain(), t = c.currentTime; o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(780, t + 0.07); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12); o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.13); } catch (_) { /* no audio */ }
}
