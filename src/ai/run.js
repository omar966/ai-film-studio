import { api } from '../api.js';
import { useStore } from '../store.js';
import { uid } from '../script/parse.js';

export function activeProvider(providerId) {
  const st = useStore.getState();
  const id = providerId || st.settings.defaultProvider;
  return st.providers().find((p) => p.id === id);
}

export function aiReady() {
  const st = useStore.getState();
  const p = activeProvider();
  return !!(p && st.providerStatus[p.id]?.found);
}

// Replies that are the CLI or the service talking, not an answer: no point asking again
const SERVICE = /usage limit|rate limit|limit reached|credit balance|please run \/login|not logged in|log ?in again|invalid api key|authentication|unauthori[sz]ed|overloaded|api error|quota|subscription/i;
const excerpt = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 280);

// Like runOnce, but a JSON task whose reply has no JSON is asked again once ("only the JSON"), and if images were the
// problem ("I can't see the image") once more without them. The final error quotes what the AI actually said.
export async function runAI(prompt, opts = {}) {
  if (!opts.json) return runOnce(prompt, opts);
  const first = await runOnce(prompt, { ...opts, json: false });
  try { return extractJson(first); } catch (_) { /* ask again below */ }
  if (SERVICE.test(first)) throw new Error(`The AI engine answered: "${excerpt(first)}"`);
  const strict = `${prompt}\n\nIMPORTANT: reply with ONLY the JSON object described above. No questions, no explanations, no markdown outside it. If something is unclear (or an image can't be opened), make your best guess and still return the JSON.`;
  const cantSee = /can(no|')t (see|open|view|read|access)|unable to (see|open|view|read|access)|no image|image (is|was) not|couldn't (open|read|view)/i.test(first);
  const second = await runOnce(strict, { ...opts, json: false, images: cantSee ? [] : opts.images, title: `${opts.title || 'AI task'} (asking again)` });
  try { return extractJson(second); } catch (_) {
    throw new Error(`The AI reply did not contain JSON, twice. It said: "${excerpt(second || first)}"`);
  }
}

async function runOnce(prompt, { title = 'AI task', providerId, json = false, images = [] } = {}) {
  const st = useStore.getState();
  const provider = activeProvider(providerId);
  if (!provider) throw new Error('No AI engine selected. Open Settings, AI Engines.');
  if (!st.providerStatus[provider.id]?.found) throw new Error(`${provider.name} is not installed or not on PATH. Open Settings, AI Engines.`);
  const jobId = uid('job');
  st.addJob({ id: jobId, title, provider: provider.name, status: 'running', started: Date.now() });
  const off = api.onAILog((m) => {
    if (m.jobId !== jobId) return;
    useStore.getState().patchJob(jobId, (j) => ({ log: (j.log + m.text).slice(-3000) }));
  });
  try {
    const { _found, ...clean } = provider;
    const res = await api.runAI({ jobId, provider: clean, prompt, images });
    if (!res.ok) throw new Error(res.error || 'AI engine failed');
    useStore.getState().removeJob(jobId);
    return json ? extractJson(res.text) : res.text.trim();
  } catch (err) {
    useStore.getState().patchJob(jobId, { status: 'error', error: String(err.message || err) });
    setTimeout(() => useStore.getState().removeJob(jobId), 8000);
    throw err;
  } finally { off(); }
}

export const cancelJob = (id) => api.cancelAI(id);
export const canSee = () => (activeProvider()?.imageMode || 'read') !== 'none';

// Pull a JSON object out of a chatty model reply.
export function extractJson(text) {
  let t = String(text).trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const starts = [t.indexOf('{'), t.indexOf('[')].filter((i) => i >= 0);
  if (!starts.length) throw new Error(`The AI reply did not contain JSON. It said: "${excerpt(text)}"`);
  const s = Math.min(...starts);
  const open = t[s], close = open === '{' ? '}' : ']';
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let i = s; i < t.length; i++) {
    const c = t[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close) { depth--; if (depth === 0) { end = i; break; } }
  }
  let body = end > 0 ? t.slice(s, end + 1) : t.slice(s);
  try { return JSON.parse(body); } catch (_) {
    body = body.replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"');
    return JSON.parse(body);
  }
}
