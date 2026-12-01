// Tripo AI connector: image/text -> 3D model -> auto-rig -> saved in the local model library.
// Endpoint details live in settings (Settings, 3D models) so they can be adjusted if Tripo changes its API.
import { api } from '../api.js';
import { useStore } from '../store.js';
import { uid } from '../script/parse.js';
import { refreshLibrary } from '../three/models.js';

export const DEFAULT_TRIPO = {
  base: 'https://api.tripo3d.ai/v2/openapi',
  uploadPath: '/upload',
  uploadField: 'file',
  taskPath: '/task',
  imageTask: { type: 'image_to_model', file: { type: '{imageType}', file_token: '{token}' }, texture: true, pbr: true },
  textTask: { type: 'text_to_model', prompt: '{prompt}', texture: true, pbr: true },
  rigTask: { type: 'animate_rig', original_model_task_id: '{taskId}', out_format: 'glb', spec: 'mixamo' },
  outputKeys: ['pbr_model', 'model', 'base_model'],
  rigOutputKeys: ['model', 'pbr_model'],
};

export const tripoConfig = () => ({ ...DEFAULT_TRIPO, ...(useStore.getState().settings.tripo || {}) });

const fillDeep = (o, vars) => {
  if (typeof o === 'string') return o.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  if (Array.isArray(o)) return o.map((x) => fillDeep(x, vars));
  if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, fillDeep(x, vars)]));
  return o;
};
const pick = (obj, keys) => { for (const k of keys) { const v = obj?.[k]; if (v) return typeof v === 'string' ? v : v.url || null; } return null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function job(title) {
  const st = useStore.getState();
  const id = uid('job');
  st.addJob({ id, title, provider: 'Tripo AI', status: 'running', started: Date.now() });
  return {
    id,
    step: (text) => useStore.getState().patchJob(id, (j) => ({ title: `${title}: ${text}`, log: (j.log + text + '\n').slice(-3000) })),
    done: () => useStore.getState().removeJob(id),
    fail: (e) => { useStore.getState().patchJob(id, { status: 'error', error: String(e.message || e) }); setTimeout(() => useStore.getState().removeJob(id), 9000); },
  };
}

async function runTask(cfg, body, j, label) {
  const r = await api.tripo.createTask({ base: cfg.base, taskPath: cfg.taskPath, body });
  const taskId = r?.data?.task_id || r?.task_id;
  if (!taskId) throw new Error(`Tripo did not return a task id (${JSON.stringify(r).slice(0, 200)})`);
  const t0 = Date.now();
  while (Date.now() - t0 < 20 * 60 * 1000) {
    await sleep(3000);
    const t = await api.tripo.getTask({ base: cfg.base, taskPath: cfg.taskPath, id: taskId });
    const d = t?.data || t;
    const status = String(d.status || '').toLowerCase();
    j.step(`${label} ${d.progress != null ? d.progress + '%' : status}`);
    if (status === 'success') return { taskId, output: d.output || {}, result: d.result || {} };
    if (['failed', 'cancelled', 'banned', 'expired', 'unknown'].includes(status)) throw new Error(`Tripo ${label} ${status}`);
  }
  throw new Error(`Tripo ${label} timed out`);
}

const outUrl = (res, keys) => pick(res.output, keys) || pick(res.result, keys);

// Generate a model. source: { image: dataUrl } or { prompt }. rig: true for characters.
export async function tripoGenerate({ name, kind, image, prompt, rig }) {
  if (!api.tripo) throw new Error('Tripo works in the desktop app.');
  if (!(await api.tripo.hasKey())) throw new Error('Add your Tripo API key in Settings, 3D models.');
  const cfg = tripoConfig();
  const j = job(`Tripo ${kind === 'set' ? 'set piece' : 'character'} "${name}"`);
  try {
    let body;
    if (image) {
      j.step('uploading reference');
      const up = await api.tripo.upload({ base: cfg.base, uploadPath: cfg.uploadPath, field: cfg.uploadField, dataUrl: image, name: 'reference.jpg' });
      const token = up?.data?.image_token || up?.data?.file_token || up?.data?.token;
      if (!token) throw new Error('Tripo upload returned no token');
      body = fillDeep(cfg.imageTask, { token, imageType: image.startsWith('data:image/png') ? 'png' : 'jpg' });
    } else body = fillDeep(cfg.textTask, { prompt });
    const model = await runTask(cfg, body, j, 'modelling');
    let url = outUrl(model, cfg.outputKeys);
    let rigged = false;
    if (rig) {
      try {
        const r = await runTask(cfg, fillDeep(cfg.rigTask, { taskId: model.taskId }), j, 'rigging');
        const ru = outUrl(r, cfg.rigOutputKeys);
        if (ru) { url = ru; rigged = true; }
      } catch (e) { j.step(`rigging skipped (${e.message}); using the unrigged model`); }
    }
    if (!url) throw new Error('Tripo finished but returned no model URL');
    j.step('downloading');
    const meta = await api.tripo.download({ url, meta: { name, kind, extra: { tripoTaskId: model.taskId, rigged } } });
    await refreshLibrary();
    j.done();
    return meta;
  } catch (e) { j.fail(e); throw e; }
}
