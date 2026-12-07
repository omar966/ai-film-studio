// Bridge to the Electron main process. Falls back to a browser stub so the UI can run in a plain browser for development.
import seedance from '../platforms/seedance.json';

const memModels = []; // browser preview only

const browserStub = {
  isDesktop: false,
  platform: 'browser',
  detectProviders: async (providers) => Object.fromEntries(providers.map((p) => [p.id, { found: false, path: null, version: '' }])),
  runAI: async () => ({ ok: false, error: 'AI engines are only available in the desktop app.' }),
  cancelAI: async () => false,
  openTerminal: async () => false,
  onAILog: () => () => {},
  openScriptFile: () => pickFile('.pdf,.fountain,.spmd,.fdx,.txt,.md').then(async (f) => {
    if (!f) return null;
    const ext = f.name.split('.').pop().toLowerCase();
    if (ext === 'pdf') {
      const buf = new Uint8Array(await f.arrayBuffer());
      let bin = ''; for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
      return { name: f.name, ext, base64: btoa(bin), text: null };
    }
    return { name: f.name, ext, text: await f.text(), base64: null };
  }),
  openImages: () => pickFile('image/*', true).then((files) => Promise.all((files || []).map((f) => new Promise((res) => {
    const r = new FileReader(); r.onload = () => res({ name: f.name, path: null, dataUrl: r.result }); r.readAsDataURL(f);
  })))),
  readImagePaths: async () => [],
  saveProject: async (json) => { download('project.afilm', json); return 'project.afilm'; },
  openProject: () => pickFile('.afilm,.json').then(async (f) => (f ? { path: f.name, json: await f.text() } : null)),
  autosave: async (json) => { try { localStorage.setItem('afs-autosave', json); } catch (_) {} return true; },
  loadAutosave: async () => { try { return localStorage.getItem('afs-autosave'); } catch (_) { return null; } },
  getSettings: async () => { try { return JSON.parse(localStorage.getItem('afs-settings') || '{}'); } catch (_) { return {}; } },
  setSettings: async (s) => { try { localStorage.setItem('afs-settings', JSON.stringify(s)); } catch (_) {} return true; },
  listPlatforms: async () => {
    let user = {};
    try { user = JSON.parse(localStorage.getItem('afs-platforms') || '{}'); } catch (_) {}
    const all = { seedance: { ...seedance, _source: 'builtin', _builtin: true } };
    for (const [id, p] of Object.entries(user)) all[id] = { ...p, _source: 'user', _builtin: id in all };
    return Object.values(all);
  },
  savePlatform: async (p) => { const u = JSON.parse(localStorage.getItem('afs-platforms') || '{}'); u[p.id] = p; localStorage.setItem('afs-platforms', JSON.stringify(u)); return true; },
  resetPlatform: async (id) => { const u = JSON.parse(localStorage.getItem('afs-platforms') || '{}'); delete u[id]; localStorage.setItem('afs-platforms', JSON.stringify(u)); return true; },
  deletePlatform: async (id) => browserStub.resetPlatform(id),
  openPlatformsFolder: async () => false,
  exportFolder: async (files) => { for (const f of files.filter((f) => !f.dataUrl && !f.copyFrom)) download(f.name.replace(/\//g, '_'), f.content); return 'downloads'; },
  listModels: async () => memModels.map(({ bytes, ...m }) => m),
  readModel: async (id) => memModels.find((m) => m.id === id)?.bytes || null,
  importModels: (kind) => pickFile(kind === 'video' ? 'video/*,.mp4,.webm,.mov' : kind === 'image' ? 'image/*' : kind === 'audio' ? 'audio/*,.wav,.mp3,.ogg,.m4a' : kind === 'hdri' ? '.hdr,.exr,.jpg,.jpeg,.png' : '.glb,.gltf,.fbx,.obj', true).then((files) => Promise.all((files || []).map(async (f) => {
    const m = { id: 'm_' + Math.random().toString(36).slice(2, 10), ext: f.name.split('.').pop().toLowerCase(), name: f.name.replace(/\.[^.]+$/, ''), kind, source: 'upload', bytes: new Uint8Array(await f.arrayBuffer()) };
    memModels.push(m); const { bytes, ...meta } = m; return meta;
  }))),
  saveModel: async ({ data, ...meta }) => { const m = { id: 'm_' + Math.random().toString(36).slice(2, 10), source: 'upload', ...meta, ...(meta.extra || {}), bytes: new Uint8Array(data) }; memModels.push(m); const { bytes, ...out } = m; return out; },
  ttsVoices: async () => (window.speechSynthesis?.getVoices() || []).map((v) => ({ id: v.name, name: v.name, lang: v.lang })),
  ttsSpeak: async ({ text }) => { // browser preview: a short tone sized like speech, so the edit can be tested
    const sr = 22050, dur = Math.max(0.8, text.split(/\s+/).length / 2.6); const n = Math.floor(sr * dur);
    const dv = new DataView(new ArrayBuffer(44 + n * 2)); const w = (o, s2) => [...s2].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const env = Math.abs(Math.sin((i / sr) * 7)); dv.setInt16(44 + i * 2, Math.sin(i / sr * 2 * Math.PI * 180) * env * 9000, true); }
    return new Uint8Array(dv.buffer);
  },
  hasSecret: async () => false,
  setSecret: async () => true,
  updateModel: async (id, patch) => { const m = memModels.find((x) => x.id === id); Object.assign(m || {}, patch); return m; },
  deleteModel: async (id) => { const i = memModels.findIndex((m) => m.id === id); if (i >= 0) memModels.splice(i, 1); return true; },
  openModelsFolder: async () => false,
  saveBinary: async ({ data, defaultName }) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = defaultName; a.click(); return defaultName; },
  copyText: async (t) => { try { await navigator.clipboard.writeText(t); } catch (_) {} return true; },
  openExternal: async (u) => { window.open(u, '_blank'); return true; },
};

function pickFile(accept, multiple = false) {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept; i.multiple = multiple;
    i.onchange = () => resolve(multiple ? [...i.files] : i.files[0] || null);
    i.click();
  });
}
function download(name, content) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
  a.download = name; a.click();
}

export const api = window.api || browserStub;
if (!window.api) window.__afsApi = browserStub; // browser preview: lets tests stand in for desktop-only features
