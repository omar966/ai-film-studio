import { create } from 'zustand';
import { produce } from 'immer';
import { api } from './api.js';
import { uid } from './script/parse.js';
import { mergeProviders } from './ai/providers.js';
import { refreshLibrary } from './three/models.js';
import { setCustomLook, lookFromPalette } from './film/vocab.js';
import { fillStarterSets } from './film/starterSets.js';
import { linkSceneLocations, recomputeRefSlots } from './film/breakdown.js';

export const defaultDirection = () => ({
  answered: false,
  genres: [],
  look: 'golden-natural',
  aspect: '16:9',
  cameraStyle: 'gliding',
  coverage: 'standard',
  pacing: 'measured',
  lensFeel: 'natural',
  texture: '35mm',
  realism: 'photoreal',
  era: '',
  references: '',
  notes: '',
  refs: [],          // mood board: { id, dataUrl, path, name, role: style | lighting | color | composition, send: bool }
  palette: [],
  customLookPrompt: '',
  envPreset: 'look',
});

export const newProject = () => ({
  version: 1,
  id: uid('proj'),
  name: 'Untitled Film',
  source: null,
  scenes: [],
  direction: defaultDirection(),
  bible: { characters: [], locations: [], costumes: [] },
  layouts: {},          // sceneId -> { characters: {charId: {x,z,rot}}, props: [] }
  shots: [],
  platformId: 'seedance',
  exportSettings: { mode: 'shot', style: 'rule', resolution: '1080p' },
  aiPrompts: {},        // key -> AI-polished prompt text
});

const MAX_HISTORY = 80;

export const useStore = create((set, get) => ({
  project: newProject(),
  filePath: null,
  dirty: false,
  past: [],
  future: [],
  view: 'script',
  selectedShotId: null,
  editorShotId: null,
  settings: { providers: {}, defaultProvider: 'claude' },
  providerStatus: {},
  platforms: [],
  jobs: [],
  toasts: [],
  library: [],
  chats: {},           // scene assistant conversations (per scene, this session only)
  loadLibrary: async () => { const library = await refreshLibrary(); set({ library: [...library] }); return library; },

  setView: (view) => set({ view }),
  select: (selectedShotId) => set({ selectedShotId }),
  openEditor: (editorShotId) => set({ editorShotId, selectedShotId: editorShotId }),
  closeEditor: () => set({ editorShotId: null }),

  // All project edits go through here (immer + undo history)
  update: (fn, { history = true } = {}) => set((s) => {
    const next = produce(s.project, (d) => { const r = fn(d); if (r !== undefined) return r; fillStarterSets(d); });
    if (next === s.project) return {};
    return history
      ? { project: next, past: [...s.past.slice(-MAX_HISTORY), s.project], future: [], dirty: true }
      : { project: next, dirty: true };
  }),
  undo: () => set((s) => (s.past.length ? { project: s.past[s.past.length - 1], past: s.past.slice(0, -1), future: [s.project, ...s.future], dirty: true } : {})),
  redo: () => set((s) => (s.future.length ? { project: s.future[0], future: s.future.slice(1), past: [...s.past, s.project], dirty: true } : {})),
  loadProject: (project, filePath = null) => set({ project: produce({ ...newProject(), ...project, direction: { ...defaultDirection(), ...(project.direction || {}) } }, (d) => { if (linkSceneLocations(d)) recomputeRefSlots(d); fillStarterSets(d); }), filePath, past: [], future: [], dirty: false, editorShotId: null, selectedShotId: null }),

  toast: (text, kind = 'info') => {
    const id = uid('t');
    set((s) => ({ toasts: [...s.toasts, { id, text, kind }] }));
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? 7000 : 3500);
  },

  // settings & providers
  providers: () => mergeProviders(get().settings.providers),
  saveSettings: async (patch) => {
    const settings = { ...get().settings, ...patch };
    set({ settings });
    await api.setSettings(settings);
  },
  detectProviders: async () => {
    const status = await api.detectProviders(get().providers());
    set({ providerStatus: status });
    const s = get().settings;
    if (!status[s.defaultProvider]?.found) {
      const first = get().providers().find((p) => status[p.id]?.found);
      if (first) get().saveSettings({ defaultProvider: first.id });
    }
    return status;
  },
  loadPlatforms: async () => set({ platforms: await api.listPlatforms() }),

  // background AI jobs (shown in the status bar)
  addJob: (job) => set((s) => ({ jobs: [...s.jobs, { log: '', ...job }] })),
  patchJob: (id, patch) => set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...(typeof patch === 'function' ? patch(j) : patch) } : j)) })),
  removeJob: (id) => set((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) })),
}));

export const getProject = () => useStore.getState().project;
export const update = (fn, opts) => useStore.getState().update(fn, opts);

// keep the custom look (from reference images) in sync with the project
const syncLook = (p) => setCustomLook(p.direction?.palette?.length ? lookFromPalette(p.direction.palette, p.direction.customLookPrompt) : null);
syncLook(useStore.getState().project);

// autosave
let saveTimer = null;
useStore.subscribe((s, prev) => {
  if (s.project === prev.project) return;
  if (s.project.direction !== prev.project.direction) syncLook(s.project);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api.autosave(JSON.stringify(useStore.getState().project)), 900);
});
