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
  importModels: (kind) => pickFile('.glb,.gltf,.fbx', true).then((files) => Promise.all((files || []).map(async (f) => {
    const m = { id: 'm_' + Math.random().toString(36).slice(2, 10), ext: f.name.split('.').pop().toLowerCase(), name: f.name.replace(/\.[^.]+$/, ''), kind, source: 'upload', bytes: new Uint8Array(await f.arrayBuffer()) };
    memModels.push(m); const { bytes, ...meta } = m; return meta;
  }))),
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
