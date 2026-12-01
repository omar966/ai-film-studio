const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  isDesktop: true,
  pathForFile: (f) => { try { return webUtils.getPathForFile(f); } catch (_) { return null; } },
  platform: process.platform,
  // updates
  getUpdate: () => ipcRenderer.invoke('update:get'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  onUpdate: (cb) => { const h = (_e, s) => cb(s); ipcRenderer.on('update:state', h); return () => ipcRenderer.removeListener('update:state', h); },
  // AI engines
  detectProviders: (providers) => ipcRenderer.invoke('ai:detect', providers),
  runAI: (job) => ipcRenderer.invoke('ai:run', job),
  cancelAI: (jobId) => ipcRenderer.invoke('ai:cancel', jobId),
  openTerminal: (command) => ipcRenderer.invoke('shell:terminal', command),
  onAILog: (cb) => {
    const h = (_e, msg) => cb(msg);
    ipcRenderer.on('ai:log', h);
    return () => ipcRenderer.removeListener('ai:log', h);
  },
  // files
  openScriptFile: () => ipcRenderer.invoke('dialog:openScript'),
  openImages: () => ipcRenderer.invoke('dialog:openImages'),
  readImagePaths: (paths) => ipcRenderer.invoke('file:readImages', paths),
  // projects
  saveProject: (json, filePath) => ipcRenderer.invoke('project:save', json, filePath),
  openProject: () => ipcRenderer.invoke('project:open'),
  autosave: (json) => ipcRenderer.invoke('project:autosave', json),
  loadAutosave: () => ipcRenderer.invoke('project:loadAutosave'),
  // settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (s) => ipcRenderer.invoke('settings:set', s),
  // platform profiles ("skills")
  listPlatforms: () => ipcRenderer.invoke('platforms:list'),
  savePlatform: (p) => ipcRenderer.invoke('platforms:save', p),
  resetPlatform: (id) => ipcRenderer.invoke('platforms:reset', id),
  deletePlatform: (id) => ipcRenderer.invoke('platforms:delete', id),
  openPlatformsFolder: () => ipcRenderer.invoke('platforms:openFolder'),
  // export
  exportFolder: (files, suggestedName) => ipcRenderer.invoke('export:folder', files, suggestedName),
  copyText: (t) => ipcRenderer.invoke('clipboard:write', t),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
});
