// The free voice on this computer, in its own process: Whisper listens, Kokoro speaks. Both run on the CPU.
// Models are downloaded once from huggingface.co into the app's data folder; after that no internet is needed.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const dir = process.argv[2];
const port = process.parentPort || { postMessage: (m) => process.send?.(m), on: (ev, fn) => process.on(ev, (data) => fn({ data })) };
const STT = 'onnx-community/whisper-base', TTS = 'onnx-community/Kokoro-82M-v1.0-ONNX';
let loading = null, stt = null, tts = null, tok = null;

async function load() {
  fs.mkdirSync(dir, { recursive: true });
  const { env, pipeline } = await import('@huggingface/transformers');
  env.cacheDir = dir; env.allowLocalModels = false;
  const { KokoroTTS } = await import('kokoro-js');
  // one figure for both downloads: bytes so far / the bytes of every file announced
  const files = new Map(); let last = 0;
  const EXPECT = 175e6;
  const progress_callback = (p) => {
    if (p.status !== 'progress' && p.status !== 'done') return;
    const f = files.get(p.file + p.name) || {}; files.set(p.file + p.name, { n: p.loaded ?? f.total ?? f.n ?? 0, total: p.total ?? f.total });
    const n = [...files.values()].reduce((a, x) => a + x.n, 0), k = Math.min(0.99, n / EXPECT);
    if (k - last > 0.01) { last = k; port.postMessage({ type: 'progress', progress: k }); }
  };
  const threads = Math.max(2, Math.min(8, Math.floor((os.cpus()?.length || 4) * 0.6)));
  const session_options = { intraOpNumThreads: threads };
  stt = await pipeline('automatic-speech-recognition', STT, { dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }, device: 'cpu', progress_callback, session_options });
  tts = await KokoroTTS.from_pretrained(TTS, { dtype: 'q8', device: 'cpu', progress_callback, session_options });
  tok = stt.tokenizer;
  await stt(new Float32Array(16000), { language: 'english', max_new_tokens: 4 }); // the first run is slow: do it now
  await tts.generate('Ready.', { voice: 'af_heart' });
  fs.writeFileSync(path.join(dir, 'ready.json'), JSON.stringify({ stt: STT, tts: TTS }));
  port.postMessage({ type: 'ready' });
}
const ensure = () => (loading = loading || load().catch((e) => { loading = null; throw e; }));

const jobs = {
  load: async () => { await ensure(); return true; },
  hear: async ({ pcm }) => {
    await ensure();
    const a = pcm instanceof Float32Array ? pcm : new Float32Array(pcm);
    const r = await stt(a, { language: 'english', task: 'transcribe', max_new_tokens: Math.min(400, 30 + Math.round(a.length / 16000 * 8)), ...(a.length > 29 * 16000 ? { chunk_length_s: 29, stride_length_s: 4 } : {}) });
    return String(r?.text || '').trim();
  },
  say: async ({ text, voice, speed }) => {
    await ensure();
    const r = await tts.generate(String(text).slice(0, 600), { voice: voice || 'af_heart', speed: speed || 1 });
    return { pcm: r.audio, rate: r.sampling_rate };
  },
};
// listening and speaking each go one at a time, but don't wait for each other
const lanes = {};
port.on('message', (e) => {
  const m = e.data; const lane = m.cmd === 'say' ? 'say' : 'hear';
  lanes[lane] = (lanes[lane] || Promise.resolve()).then(async () => {
    try { port.postMessage({ id: m.id, out: await jobs[m.cmd](m) }); } catch (err) { port.postMessage({ id: m.id, error: String(err?.message || err).slice(0, 500) }); }
  });
});
