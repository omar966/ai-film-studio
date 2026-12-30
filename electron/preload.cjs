const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  isDesktop: true,
  pathForFile: (f) => { try { return webUtils.getPathForFile(f); } catch (_) { return null; } },
  platform: process.platform,
  setFullScreen: (on) => ipcRenderer.invoke('win:fullscreen', !!on),
  // 3D model library
  listModels: () => ipcRenderer.invoke('models:list'),
  readModel: (id) => ipcRenderer.invoke('models:read', id),
  readAsset: (rel) => ipcRenderer.invoke('asset:read', rel),
  importModels: (kind) => ipcRenderer.invoke('models:import', kind),
  saveModel: (m) => ipcRenderer.invoke('models:save', m),
  updateModel: (id, patch) => ipcRenderer.invoke('models:update', id, patch),
  deleteModel: (id) => ipcRenderer.invoke('models:delete', id),
  openModelsFolder: () => ipcRenderer.invoke('models:openFolder'),
  // Tripo
  tripo: {
    setKey: (k) => ipcRenderer.invoke('tripo:setKey', k),
    hasKey: () => ipcRenderer.invoke('tripo:hasKey'),
    upload: (a) => ipcRenderer.invoke('tripo:upload', a),
    createTask: (a) => ipcRenderer.invoke('tripo:createTask', a),
    getTask: (a) => ipcRenderer.invoke('tripo:getTask', a),
    balance: (a) => ipcRenderer.invoke('tripo:balance', a),
    download: (a) => ipcRenderer.invoke('tripo:download', a),
  },
  // voices and secrets
  setSecret: (n, v) => ipcRenderer.invoke('secret:set', n, v),
  hasSecret: (n) => ipcRenderer.invoke('secret:has', n),
  askMic: () => ipcRenderer.invoke('mic:ask'),
  ttsVoices: () => ipcRenderer.invoke('tts:voices'),
  ttsSpeak: (a) => ipcRenderer.invoke('tts:speak', a),
  elevenVoices: () => ipcRenderer.invoke('eleven:voices'),
  elevenSpeak: (a) => ipcRenderer.invoke('eleven:speak', a),
  openaiSpeak: (a) => ipcRenderer.invoke('openai:speak', a),
  // live conversation
  talk: {
    start: (a) => ipcRenderer.invoke('talk:start', a),
    send: (a) => ipcRenderer.invoke('talk:send', a),
    interrupt: (id) => ipcRenderer.invoke('talk:interrupt', id),
    stop: (id) => ipcRenderer.invoke('talk:stop', id),
    onEvent: (cb) => { const h = (_e, m) => cb(m); ipcRenderer.on('talk:event', h); return () => ipcRenderer.removeListener('talk:event', h); },
  },
  // the free on-device voice
  voice: {
    state: () => ipcRenderer.invoke('voice:state'),
    load: () => ipcRenderer.invoke('voice:load'),
    hear: (a) => ipcRenderer.invoke('voice:hear', a),
    say: (a) => ipcRenderer.invoke('voice:say', a),
    onState: (cb) => { const h = (_e, m) => cb(m); ipcRenderer.on('voice:state', h); return () => ipcRenderer.removeListener('voice:state', h); },
  },
  // media generation and speech recognition
  genImage: (a) => ipcRenderer.invoke('gen:image', a),
  genVideoCreate: (a) => ipcRenderer.invoke('gen:videoCreate', a),
  genVideoPoll: (a) => ipcRenderer.invoke('gen:videoPoll', a),
  genDownload: (a) => ipcRenderer.invoke('gen:download', a),
  transcribe: (a) => ipcRenderer.invoke('stt:transcribe', a),
  sketchfab: {
    me: (a) => ipcRenderer.invoke('sketchfab:me', a),
    search: (a) => ipcRenderer.invoke('sketchfab:search', a),
    download: (a) => ipcRenderer.invoke('sketchfab:download', a),
  },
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
  saveBinary: (a) => ipcRenderer.invoke('file:saveBinary', a),
  copyText: (t) => ipcRenderer.invoke('clipboard:write', t),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
});
