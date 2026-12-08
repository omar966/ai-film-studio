// Raw Ai Director: Electron main process
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, safeStorage, session, systemPreferences } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const cp = require('child_process');
const { execFileSync, execFile } = cp;
const spawn = require('cross-spawn');
let autoUpdater = null;
try { ({ autoUpdater } = require('electron-updater')); } catch (_) { /* dev without updater */ }

// The app was called AI Film Studio before 0.8.8: keep its settings, keys, 3D models and autosave in the same folder
try { app.setPath('userData', path.join(app.getPath('appData'), 'AI Film Studio')); } catch (_) { /* default folder */ }

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const userDir = () => app.getPath('userData');
const builtinPlatformsDir = path.join(__dirname, '..', 'platforms');
const userPlatformsDir = () => path.join(userDir(), 'platforms');

// ---------- PATH fix: GUI apps don't inherit the shell PATH (npm -g, brew, ~/.local/bin ...)
function fixPath() {
  const home = os.homedir();
  const extra = [];
  if (isWin) {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    extra.push(
      path.join(appData, 'npm'),
      path.join(local, 'Programs', 'Ollama'),
      path.join(home, '.local', 'bin'),
      path.join(home, '.bun', 'bin'),
      path.join(home, '.opencode', 'bin'),
      path.join(local, 'Microsoft', 'WinGet', 'Links'),
      path.join(local, 'cursor-agent')
    );
  } else {
    try {
      const sh = process.env.SHELL || (isMac ? '/bin/zsh' : '/bin/bash');
      const out = execFileSync(sh, ['-ilc', 'printf "__AFS__%s__AFS__" "$PATH"'], { encoding: 'utf8', timeout: 6000 });
      const m = out.match(/__AFS__(.*)__AFS__/);
      if (m && m[1]) process.env.PATH = (process.env.PATH || '') + path.delimiter + m[1];
    } catch (_) { /* ignore */ }
    extra.push('/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local', 'bin'), path.join(home, '.npm-global', 'bin'),
      path.join(home, '.bun', 'bin'), path.join(home, '.opencode', 'bin'), path.join(home, '.claude', 'local'), path.join(home, '.volta', 'bin'));
  }
  const parts = [...new Set((process.env.PATH || '').split(path.delimiter).filter(Boolean))];
  for (const p of extra) if (p && !parts.includes(p)) parts.push(p);
  process.env.PATH = parts.join(path.delimiter);
}

function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}
function writeJSON(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 940, minWidth: 1100, minHeight: 700,
    backgroundColor: '#0d0f14', title: 'Raw Ai Director', icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false },
  });
  const dev = process.env.VITE_DEV_SERVER;
  if (dev) win.loadURL(dev);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  // Alt held to turn the camera (Alt + drag) must not pop up the hidden menu bar when it is let go; a quick Alt tap still does
  let altAt = 0;
  win.webContents.on('before-input-event', (e, input) => {
    if (input.key !== 'Alt') return;
    if (input.type === 'keyDown' && !input.isAutoRepeat) altAt = Date.now();
    else if (input.type === 'keyUp' && Date.now() - altAt > 350) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

// ---------- auto update (installed builds only): checks GitHub Releases, downloads in the background
let updateState = { status: 'idle' };
function sendUpdate(patch) {
  updateState = { ...updateState, ...patch };
  if (win && !win.isDestroyed()) win.webContents.send('update:state', updateState);
}
function setupUpdates() {
  if (!autoUpdater || !app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => sendUpdate({ status: 'checking' }));
  autoUpdater.on('update-available', (i) => sendUpdate({ status: 'downloading', version: i.version, percent: 0 }));
  autoUpdater.on('update-not-available', () => sendUpdate({ status: 'latest' }));
  autoUpdater.on('download-progress', (p) => sendUpdate({ status: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => sendUpdate({ status: 'ready', version: i.version }));
  autoUpdater.on('error', (e) => sendUpdate({ status: 'error', error: String(e && e.message || e).slice(0, 300) }));
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 4000);
  setInterval(check, 4 * 60 * 60 * 1000);
}
ipcMain.handle('update:get', () => ({ ...updateState, current: app.getVersion(), packaged: app.isPackaged }));
ipcMain.handle('update:check', async () => { if (autoUpdater && app.isPackaged) { try { await autoUpdater.checkForUpdates(); } catch (e) { sendUpdate({ status: 'error', error: String(e.message || e) }); } } return true; });
ipcMain.handle('update:install', () => { if (autoUpdater) autoUpdater.quitAndInstall(); return true; });

app.whenReady().then(() => {
  fixPath();
  // microphone for recording your own voice
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media' || perm === 'clipboard-sanitized-write'));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => perm === 'media');
  createWindow();
  setupUpdates();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (!isMac) app.quit(); });

// ---------- AI engines (local CLIs, using the user's own logged-in accounts)
function which(cmd) {
  return new Promise((resolve) => {
    execFile(isWin ? 'where' : 'which', [cmd], { env: process.env, timeout: 5000 }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      resolve(stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0] || null);
    });
  });
}
function versionOf(cmd) {
  return new Promise((resolve) => {
    const child = spawn(cmd, ['--version'], { env: process.env, windowsHide: true });
    let out = '';
    const t = setTimeout(() => { try { child.kill(); } catch (_) {} resolve(''); }, 8000);
    child.stdout && child.stdout.on('data', (d) => (out += d));
    child.on('error', () => { clearTimeout(t); resolve(''); });
    child.on('close', () => { clearTimeout(t); resolve(stripAnsi(out).trim().split(/\r?\n/)[0] || ''); });
  });
}
ipcMain.handle('ai:detect', async (_e, providers) => {
  const results = {};
  await Promise.all((providers || []).map(async (p) => {
    const found = await which(p.cmd);
    results[p.id] = { found: !!found, path: found, version: found ? await versionOf(p.cmd) : '' };
  }));
  return results;
});

const jobs = new Map();
const stripAnsi = (s) => String(s).replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '').replace(/\x1B\][^\x07]*\x07/g, '');
const sub = (s, map) => s.replace(/\{(prompt|promptFile|outfile|model)\}/g, (_m, k) => map[k] ?? '');

ipcMain.handle('ai:run', async (e, job) => {
  const { jobId, provider, timeoutMs = 15 * 60 * 1000 } = job;
  let { prompt } = job;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'afs-'));
  const promptFile = path.join(tmp, 'prompt.md');
  const outFile = path.join(tmp, 'answer.txt');
  // reference images: written next to the prompt so agent CLIs can look at them
  const imageFiles = [];
  for (const [i, im] of (job.images || []).entries()) {
    const m = String(im.dataUrl || '').match(/^data:image\/(\w+);base64,(.*)$/);
    if (!m) continue;
    const f = path.join(tmp, `ref${i + 1}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
    fs.writeFileSync(f, Buffer.from(m[2], 'base64'));
    imageFiles.push({ file: f, name: path.basename(f), label: im.label || '' });
  }
  const mode = provider.imageMode || 'read';
  if (imageFiles.length && mode !== 'none') {
    const list = imageFiles.map((x) => `- ${mode === 'at' ? '@' + x.name : x.name}${x.label ? ': ' + x.label : ''}`).join('\n');
    prompt = `REFERENCE IMAGES (in the current working directory; open and look at each one before answering):\n${list}\n\n${prompt}`;
  }
  fs.writeFileSync(promptFile, prompt, 'utf8');
  // Long prompts on argv-only CLIs: hand them a short instruction that points at the file instead.
  const argPrompt = !provider.stdin && prompt.length > 6000
    ? 'Read the file prompt.md in the current working directory. It contains your complete task. Follow it exactly and reply with only the requested output (no commentary).'
    : prompt;
  const map = { prompt: argPrompt, promptFile, outfile: outFile, model: provider.model || '' };
  let args = (provider.args || []).map((a) => sub(String(a), map));
  if (provider.model && provider.modelArgs) args = [...provider.modelArgs.map((a) => sub(String(a), map)), ...args];
  if (imageFiles.length && mode === 'read' && provider.readArgs) args = [...provider.readArgs, ...args];
  if (imageFiles.length && mode === 'flag' && provider.imageArgs) args = [...imageFiles.flatMap((x) => provider.imageArgs.map((a) => a.replace('{image}', x.file))), ...args];
  const send = (type, text) => { try { e.sender.send('ai:log', { jobId, type, text }); } catch (_) {} };
  send('info', `$ ${provider.cmd} ${args.map((a) => (a.length > 60 ? a.slice(0, 57) + '...' : a)).join(' ')}`);

  return await new Promise((resolve) => {
    let stdout = '', stderr = '', done = false;
    let child;
    try {
      child = spawn(provider.cmd, args, { cwd: tmp, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' }, windowsHide: true });
    } catch (err) {
      return resolve({ ok: false, error: String(err && err.message || err) });
    }
    jobs.set(jobId, child);
    const finish = (res) => {
      if (done) return; done = true; clearTimeout(timer); jobs.delete(jobId);
      try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
      resolve(res);
    };
    const timer = setTimeout(() => { try { child.kill(); } catch (_) {} finish({ ok: false, error: 'Timed out', text: stripAnsi(stdout) }); }, timeoutMs);
    child.stdout && child.stdout.on('data', (d) => { stdout += d; send('out', String(d)); });
    child.stderr && child.stderr.on('data', (d) => { stderr += d; send('err', String(d)); });
    child.on('error', (err) => finish({ ok: false, error: `Could not start "${provider.cmd}": ${err.message}` }));
    child.on('close', (code, signal) => {
      let text = stripAnsi(stdout);
      try { const o = fs.readFileSync(outFile, 'utf8'); if (o.trim()) text = o; } catch (_) {}
      if (signal === 'SIGTERM' && !text.trim()) return finish({ ok: false, error: 'Cancelled' });
      if (code !== 0 && !text.trim()) return finish({ ok: false, error: stripAnsi(stderr).slice(-2000) || `Exited with code ${code}` });
      finish({ ok: true, text, stderr: stripAnsi(stderr).slice(-4000) });
    });
    if (child.stdin) {
      child.stdin.on('error', () => {});
      if (provider.stdin) child.stdin.write(prompt);
      child.stdin.end();
    }
  });
});
ipcMain.handle('ai:cancel', (_e, jobId) => {
  const c = jobs.get(jobId);
  if (c) { try { c.kill(); } catch (_) {} jobs.delete(jobId); return true; }
  return false;
});

// Open a real terminal window (for logging into a CLI or installing one)
ipcMain.handle('shell:terminal', (_e, command) => {
  try {
    if (isWin) {
      cp.spawn('cmd.exe', ['/c', 'start', 'Raw Ai Director', 'cmd.exe', '/k', command], { detached: true, windowsHide: false, shell: false }).unref();
    } else if (isMac) {
      const esc = command.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      execFile('osascript', ['-e', `tell application "Terminal" to do script "${esc}"`, '-e', 'tell application "Terminal" to activate']);
    } else {
      const shellCmd = `${command}; exec bash`;
      const candidates = [['x-terminal-emulator', ['-e', 'bash', '-lc', shellCmd]], ['gnome-terminal', ['--', 'bash', '-lc', shellCmd]],
        ['konsole', ['-e', 'bash', '-lc', shellCmd]], ['xterm', ['-e', 'bash', '-lc', shellCmd]]];
      const tryNext = (i) => {
        if (i >= candidates.length) return;
        const c = cp.spawn(candidates[i][0], candidates[i][1], { detached: true, stdio: 'ignore' });
        c.on('error', () => tryNext(i + 1));
        c.unref && c.unref();
      };
      tryNext(0);
    }
    return true;
  } catch (err) { return false; }
});

// ---------- files
ipcMain.handle('dialog:openScript', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Import script', properties: ['openFile'],
    filters: [{ name: 'Scripts', extensions: ['pdf', 'fountain', 'spmd', 'fdx', 'txt', 'md', 'text'] }, { name: 'All files', extensions: ['*'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  const ext = path.extname(p).slice(1).toLowerCase();
  const buf = fs.readFileSync(p);
  return { name: path.basename(p), ext, base64: ext === 'pdf' ? buf.toString('base64') : null, text: ext === 'pdf' ? null : buf.toString('utf8') };
});
function imageFile(p) {
  const ext = path.extname(p).slice(1).toLowerCase();
  const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' }[ext] || 'image/png';
  return { name: path.basename(p), path: p, dataUrl: `data:${mime};base64,${fs.readFileSync(p).toString('base64')}` };
}
ipcMain.handle('dialog:openImages', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Add reference images', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }] });
  if (r.canceled) return [];
  return r.filePaths.map(imageFile);
});
ipcMain.handle('file:readImages', (_e, paths) => (paths || []).filter((p) => fs.existsSync(p)).map(imageFile));

// ---------- projects
ipcMain.handle('project:save', async (_e, json, filePath) => {
  let target = filePath;
  if (!target) {
    const r = await dialog.showSaveDialog(win, { title: 'Save project', defaultPath: 'My Film.afilm', filters: [{ name: 'Raw Ai Director project', extensions: ['afilm'] }] });
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
  }
  fs.writeFileSync(target, json, 'utf8');
  return target;
});
ipcMain.handle('project:open', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Open project', properties: ['openFile'], filters: [{ name: 'Raw Ai Director project', extensions: ['afilm', 'json'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  return { path: r.filePaths[0], json: fs.readFileSync(r.filePaths[0], 'utf8') };
});
ipcMain.handle('project:autosave', (_e, json) => { fs.mkdirSync(userDir(), { recursive: true }); fs.writeFileSync(path.join(userDir(), 'autosave.afilm'), json, 'utf8'); return true; });
ipcMain.handle('project:loadAutosave', () => { try { return fs.readFileSync(path.join(userDir(), 'autosave.afilm'), 'utf8'); } catch (_) { return null; } });

// ---------- settings
ipcMain.handle('settings:get', () => readJSON(path.join(userDir(), 'settings.json'), {}));
ipcMain.handle('settings:set', (_e, s) => { writeJSON(path.join(userDir(), 'settings.json'), s); return true; });

// ---------- platform profiles (editable "skills"): built-ins + user copies (user copies win)
ipcMain.handle('platforms:list', () => {
  const out = {};
  for (const dir of [builtinPlatformsDir, userPlatformsDir()]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      const p = readJSON(path.join(dir, f), null);
      if (p && p.id) out[p.id] = { ...p, _source: dir === builtinPlatformsDir ? 'builtin' : 'user', _builtin: !!out[p.id] || dir === builtinPlatformsDir };
    }
  }
  return Object.values(out);
});
ipcMain.handle('platforms:save', (_e, p) => {
  const clean = { ...p }; delete clean._source; delete clean._builtin;
  writeJSON(path.join(userPlatformsDir(), `${clean.id}.json`), clean);
  return true;
});
ipcMain.handle('platforms:reset', (_e, id) => { try { fs.unlinkSync(path.join(userPlatformsDir(), `${id}.json`)); } catch (_) {} return true; });
ipcMain.handle('platforms:delete', (_e, id) => { try { fs.unlinkSync(path.join(userPlatformsDir(), `${id}.json`)); } catch (_) {} return true; });
ipcMain.handle('platforms:openFolder', () => { fs.mkdirSync(userPlatformsDir(), { recursive: true }); shell.openPath(userPlatformsDir()); return true; });

// ---------- export
ipcMain.handle('export:folder', async (_e, files, suggestedName) => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose export folder', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const root = path.join(r.filePaths[0], (suggestedName || 'export').replace(/[\\/:*?"<>|]/g, '_'));
  for (const f of files) {
    const target = path.join(root, f.name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (f.copyFrom && fs.existsSync(f.copyFrom)) fs.copyFileSync(f.copyFrom, target);
    else if (f.dataUrl) fs.writeFileSync(target, Buffer.from(f.dataUrl.split(',')[1] || '', 'base64'));
    else fs.writeFileSync(target, f.content || '', 'utf8');
  }
  shell.openPath(root);
  return root;
});
ipcMain.handle('clipboard:write', (_e, t) => { clipboard.writeText(String(t || '')); return true; });
ipcMain.handle('shell:openExternal', (_e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return true; });

// ---------- 3D model library (character rigs, set pieces): userData/models/<id>.<ext> + index.json
const modelsDir = () => path.join(userDir(), 'models');
const modelIndexFile = () => path.join(modelsDir(), 'index.json');
const readModelIndex = () => readJSON(modelIndexFile(), []);
const writeModelIndex = (list) => writeJSON(modelIndexFile(), list);
function addModel(buf, meta) {
  fs.mkdirSync(modelsDir(), { recursive: true });
  const id = 'm_' + Math.random().toString(36).slice(2, 10);
  const ext = (meta.ext || 'glb').toLowerCase();
  fs.writeFileSync(path.join(modelsDir(), `${id}.${ext}`), buf);
  const entry = { id, ext, name: meta.name || id, kind: meta.kind || 'character', source: meta.source || 'upload', createdAt: new Date().toISOString(), size: buf.length, ...(meta.extra || {}) };
  writeModelIndex([...readModelIndex(), entry]);
  return entry;
}
ipcMain.handle('win:fullscreen', (_e, on) => { if (win && !win.isDestroyed()) win.setFullScreen(!!on); return true; });
ipcMain.handle('models:list', () => readModelIndex());
// Files that ship with the app (default mannequins)
ipcMain.handle('asset:read', (_e, rel) => {
  if (!/^mannequins\/[\w-]+\.glb$/.test(String(rel)) && !/^mediapipe\/[\w-]+\.(js|wasm|task)$/.test(String(rel))) return null;
  const p = path.join(__dirname, '..', 'dist', rel);
  try { return fs.readFileSync(p); } catch (_) { return null; }
});
ipcMain.handle('models:read', (_e, id) => {
  const m = readModelIndex().find((x) => x.id === id);
  if (!m) return null;
  try { return new Uint8Array(fs.readFileSync(path.join(modelsDir(), `${id}.${m.ext}`))); } catch (_) { return null; }
});
ipcMain.handle('models:import', async (_e, kind) => {
  const r = await dialog.showOpenDialog(win, { title: kind === 'video' ? 'Import generated clips' : kind === 'image' ? 'Import images' : kind === 'audio' ? 'Import music or sound' : kind === 'hdri' ? 'Import an HDRI or 360 panorama' : kind === 'set' ? 'Import a 3D set piece' : 'Import a character model', properties: ['openFile', 'multiSelections'],
    filters: kind === 'video' ? [{ name: 'Video', extensions: ['mp4', 'webm', 'mov', 'm4v', 'mkv'] }] : kind === 'image' ? [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] : kind === 'hdri' ? [{ name: 'HDRI / panorama', extensions: ['hdr', 'exr', 'jpg', 'jpeg', 'png'] }] : kind === 'audio' ? [{ name: 'Audio', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'webm'] }] : [{ name: '3D models', extensions: ['glb', 'gltf', 'fbx', 'obj'] }] });
  if (r.canceled) return [];
  return r.filePaths.map((p) => addModel(fs.readFileSync(p), { name: path.basename(p).replace(/\.[^.]+$/, ''), ext: path.extname(p).slice(1), kind, source: 'upload' }));
});
ipcMain.handle('models:save', (_e, { data, ...meta }) => addModel(Buffer.from(data), meta));
ipcMain.handle('models:update', (_e, id, patch) => { const l = readModelIndex().map((m) => (m.id === id ? { ...m, ...patch, id } : m)); writeModelIndex(l); return l.find((m) => m.id === id); });
ipcMain.handle('models:delete', (_e, id) => {
  const l = readModelIndex(); const m = l.find((x) => x.id === id);
  if (m) { try { fs.unlinkSync(path.join(modelsDir(), `${id}.${m.ext}`)); } catch (_) {} writeModelIndex(l.filter((x) => x.id !== id)); }
  return true;
});
ipcMain.handle('models:openFolder', () => { fs.mkdirSync(modelsDir(), { recursive: true }); shell.openPath(modelsDir()); return true; });

// ---------- Tripo AI connector. The key is stored encrypted with the OS keychain when available.
const tripoKeyFile = () => path.join(userDir(), 'tripo.key');
function getTripoKey() {
  try {
    const raw = fs.readFileSync(tripoKeyFile());
    if (raw.slice(0, 4).toString() === 'enc:') return safeStorage.decryptString(raw.slice(4));
    return raw.toString('utf8').replace(/^plain:/, '');
  } catch (_) { return null; }
}
ipcMain.handle('tripo:setKey', (_e, key) => {
  if (!key) { try { fs.unlinkSync(tripoKeyFile()); } catch (_) {} return true; }
  fs.mkdirSync(userDir(), { recursive: true });
  if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(tripoKeyFile(), Buffer.concat([Buffer.from('enc:'), safeStorage.encryptString(key.trim())]));
  else fs.writeFileSync(tripoKeyFile(), 'plain:' + key.trim());
  return true;
});
ipcMain.handle('tripo:hasKey', () => !!getTripoKey());
async function tripoFetch(base, pathPart, opts = {}) {
  const key = getTripoKey();
  if (!key) throw new Error('No Tripo API key. Add it in Settings, 3D models.');
  const res = await fetch(base.replace(/\/$/, '') + pathPart, { ...opts, headers: { Authorization: `Bearer ${key}`, ...(opts.headers || {}) } });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch (_) { json = null; }
  if (!res.ok || (json && json.code !== undefined && json.code !== 0)) {
    throw new Error(`Tripo ${res.status}: ${(json && (json.message || json.suggestion)) || text.slice(0, 300)}`);
  }
  return json;
}
ipcMain.handle('tripo:upload', async (_e, { base, uploadPath, field, dataUrl, name }) => {
  const [head, b64] = dataUrl.split(',');
  const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
  const fd = new FormData();
  fd.append(field || 'file', new Blob([Buffer.from(b64, 'base64')], { type: mime }), name || (mime.includes('png') ? 'ref.png' : 'ref.jpg'));
  return await tripoFetch(base, uploadPath || '/upload', { method: 'POST', body: fd });
});
ipcMain.handle('tripo:createTask', async (_e, { base, taskPath, body }) => tripoFetch(base, taskPath || '/task', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
ipcMain.handle('tripo:getTask', async (_e, { base, taskPath, id }) => tripoFetch(base, `${taskPath || '/task'}/${id}`));
ipcMain.handle('tripo:balance', async (_e, { base }) => tripoFetch(base, '/user/balance'));
ipcMain.handle('tripo:download', async (_e, { url, meta }) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const ext = (url.split('?')[0].split('.').pop() || 'glb').toLowerCase();
  return addModel(buf, { ...meta, ext: ['glb', 'gltf', 'fbx'].includes(ext) ? ext : 'glb', source: 'tripo' });
});

// ---------- save a binary file (animatic videos)
ipcMain.handle('file:saveBinary', async (_e, { data, defaultName, filters }) => {
  const r = await dialog.showSaveDialog(win, { title: 'Save', defaultPath: defaultName, filters });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, Buffer.from(data));
  shell.showItemInFolder(r.filePath);
  return r.filePath;
});

// ---------- secrets (API keys) stored with OS encryption
const secretFile = (name) => path.join(userDir(), `${name}.key`);
function getSecret(name) {
  try {
    const raw = fs.readFileSync(secretFile(name));
    if (raw.slice(0, 4).toString() === 'enc:') return safeStorage.decryptString(raw.slice(4));
    return raw.toString('utf8').replace(/^plain:/, '');
  } catch (_) { return null; }
}
ipcMain.handle('secret:set', (_e, name, value) => {
  if (!/^[a-z0-9-]+$/.test(name)) return false;
  if (!value) { try { fs.unlinkSync(secretFile(name)); } catch (_) {} return true; }
  fs.mkdirSync(userDir(), { recursive: true });
  if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(secretFile(name), Buffer.concat([Buffer.from('enc:'), safeStorage.encryptString(value.trim())]));
  else fs.writeFileSync(secretFile(name), 'plain:' + value.trim());
  return true;
});
ipcMain.handle('secret:has', (_e, name) => !!getSecret(name));
ipcMain.handle('mic:ask', async () => { if (isMac) { try { return await systemPreferences.askForMediaAccess('microphone'); } catch (_) { return false; } } return true; });

// ---------- text to speech: the computer's own voices (Windows SAPI, macOS say, Linux espeak-ng)
function runCapture(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { env: process.env, windowsHide: true, timeout: 120000, maxBuffer: 20 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message || '').toString().slice(0, 400))); else resolve(stdout.toString());
    });
  });
}
const PS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];
ipcMain.handle('tts:voices', async () => {
  try {
    if (isWin) {
      const out = await runCapture('powershell.exe', [...PS, "Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + '|' + $_.VoiceInfo.Gender + '|' + $_.VoiceInfo.Culture }"]);
      return out.split(/\r?\n/).filter(Boolean).map((l) => { const [name, gender, lang] = l.split('|'); return { id: name, name, gender, lang }; });
    }
    if (isMac) {
      const out = await runCapture('say', ['-v', '?']);
      return out.split('\n').filter(Boolean).map((l) => { const m = l.match(/^(.+?)\s{2,}(\S+)\s+#/); return m ? { id: m[1].trim(), name: m[1].trim(), lang: m[2] } : null; }).filter(Boolean);
    }
    const out = await runCapture('espeak-ng', ['--voices']);
    return out.split('\n').slice(1).filter(Boolean).map((l) => { const c = l.trim().split(/\s+/); return { id: c[3], name: `${c[3]} (${c[1]})`, gender: c[2] === 'M' ? 'Male' : c[2] === 'F' ? 'Female' : '', lang: c[1] }; });
  } catch (e) { return []; }
});
ipcMain.handle('tts:speak', async (_e, { text, voice, rate = 1 }) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'afs-tts-'));
  const txt = path.join(tmp, 'line.txt'); const wav = path.join(tmp, 'line.wav');
  fs.writeFileSync(txt, text, 'utf8');
  try {
    if (isWin) {
      const r = Math.max(-10, Math.min(10, Math.round((rate - 1) * 10)));
      const v = voice ? `try { $s.SelectVoice('${String(voice).replace(/'/g, "''")}') } catch {};` : '';
      await runCapture('powershell.exe', [...PS, `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ${v} $s.Rate = ${r}; $s.SetOutputToWaveFile('${wav.replace(/'/g, "''")}'); $s.Speak([IO.File]::ReadAllText('${txt.replace(/'/g, "''")}')); $s.Dispose()`]);
    } else if (isMac) {
      await runCapture('say', [...(voice ? ['-v', voice] : []), '-r', String(Math.round(180 * rate)), '-f', txt, '-o', wav, '--file-format=WAVE', '--data-format=LEI16@22050']);
    } else {
      await runCapture('espeak-ng', [...(voice ? ['-v', voice] : []), '-s', String(Math.round(170 * rate)), '-f', txt, '-w', wav]);
    }
    return new Uint8Array(fs.readFileSync(wav));
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
});

// ---------- ElevenLabs (optional, your own key)
ipcMain.handle('eleven:voices', async () => {
  const key = getSecret('elevenlabs'); if (!key) throw new Error('No ElevenLabs key');
  const r = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key } });
  if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return (j.voices || []).map((v) => ({ id: v.voice_id, name: v.name, gender: v.labels?.gender || '', lang: v.labels?.accent || '' }));
});
ipcMain.handle('eleven:speak', async (_e, { text, voice, model, stability, style }) => {
  const key = getSecret('elevenlabs'); if (!key) throw new Error('No ElevenLabs key');
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, {
    method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: model || 'eleven_multilingual_v2', voice_settings: { stability: stability ?? 0.45, similarity_boost: 0.8, style: style ?? 0.2 } }),
  });
  if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return new Uint8Array(await r.arrayBuffer());
});

// ---------- media generation connectors (your own keys). Endpoints/models are editable in Settings, Generation.
const b64 = (dataUrl) => { const m = String(dataUrl).match(/^data:([^;]+);base64,(.*)$/); return m ? { mime: m[1], data: m[2] } : null; };
async function httpJSON(url, opts) {
  const r = await fetch(url, opts);
  const text = await r.text();
  let j; try { j = JSON.parse(text); } catch (_) { j = null; }
  if (!r.ok) throw new Error(`${new URL(url).host} ${r.status}: ${(j && (j.error?.message || j.message || JSON.stringify(j.error || j))) || text.slice(0, 300)}`.slice(0, 500));
  return j;
}
const needKey = (name, label) => { const k = getSecret(name); if (!k) throw new Error(`Add your ${label} key in Settings, Generation.`); return k; };

// Image generation: returns [{ dataUrl }]
ipcMain.handle('gen:image', async (_e, { provider, model, prompt, refs = [], aspect = '16:9', n = 1, base }) => {
  if (provider === 'gemini') {
    const key = needKey('gemini', 'Google Gemini');
    const parts = [{ text: `${prompt}\n\nAspect ratio ${aspect}.` }, ...refs.map((r) => b64(r)).filter(Boolean).map((x) => ({ inline_data: { mime_type: x.mime, data: x.data } }))];
    const out = [];
    for (let i = 0; i < n; i++) {
      const j = await httpJSON(`${base || 'https://generativelanguage.googleapis.com/v1beta'}/models/${model || 'gemini-2.5-flash-image'}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: aspect } } }),
      });
      for (const p of j.candidates?.[0]?.content?.parts || []) { const d = p.inlineData || p.inline_data; if (d?.data) out.push({ dataUrl: `data:${d.mimeType || d.mime_type || 'image/png'};base64,${d.data}` }); }
    }
    if (!out.length) throw new Error('Gemini returned no image (it may have refused the prompt).');
    return out;
  }
  if (provider === 'openai') {
    const key = needKey('openai', 'OpenAI');
    const size = aspect === '9:16' ? '1024x1536' : aspect === '1:1' ? '1024x1024' : '1536x1024';
    let j;
    if (refs.length) {
      const fd = new FormData();
      fd.append('model', model || 'gpt-image-1'); fd.append('prompt', prompt); fd.append('size', size); fd.append('n', String(n));
      refs.slice(0, 10).forEach((r, i) => { const x = b64(r); if (x) fd.append('image[]', new Blob([Buffer.from(x.data, 'base64')], { type: x.mime }), `ref${i}.${x.mime.includes('png') ? 'png' : 'jpg'}`); });
      j = await httpJSON(`${base || 'https://api.openai.com/v1'}/images/edits`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd });
    } else {
      j = await httpJSON(`${base || 'https://api.openai.com/v1'}/images/generations`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: model || 'gpt-image-1', prompt, size, n }) });
    }
    return (j.data || []).map((d) => ({ dataUrl: `data:image/png;base64,${d.b64_json}` }));
  }
  if (provider === 'seedream') {
    const key = needKey('byteplus', 'BytePlus ModelArk');
    const j = await httpJSON(`${base || 'https://ark.ap-southeast.bytepluses.com/api/v3'}/images/generations`, {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: model || 'seedream-4-0-250828', prompt: `${prompt} Aspect ratio ${aspect}.`, ...(refs.length ? { image: refs.slice(0, 10) } : {}), size: '2K', response_format: 'b64_json', watermark: false, sequential_image_generation: 'disabled' }),
    });
    return (j.data || []).map((d) => ({ dataUrl: d.b64_json ? `data:image/jpeg;base64,${d.b64_json}` : d.url }));
  }
  throw new Error(`Unknown image provider ${provider}`);
});

// Video generation (BytePlus ModelArk / Seedance): create a task, poll it, download the result
ipcMain.handle('gen:videoCreate', async (_e, { base, model, prompt, firstFrame, refs = [], duration = 5, ratio = '16:9', resolution = '1080p' }) => {
  const key = needKey('byteplus', 'BytePlus ModelArk');
  const content = [{ type: 'text', text: `${prompt} --resolution ${resolution} --duration ${duration} --ratio ${ratio}` }];
  if (firstFrame) content.push({ type: 'image_url', image_url: { url: firstFrame }, role: 'first_frame' });
  for (const r of refs.slice(0, 9)) content.push({ type: 'image_url', image_url: { url: r }, role: 'reference_image' });
  const j = await httpJSON(`${base || 'https://ark.ap-southeast.bytepluses.com/api/v3'}/contents/generations/tasks`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, content }),
  });
  return { id: j.id || j.task_id };
});
ipcMain.handle('gen:videoPoll', async (_e, { base, id }) => {
  const key = needKey('byteplus', 'BytePlus ModelArk');
  const j = await httpJSON(`${base || 'https://ark.ap-southeast.bytepluses.com/api/v3'}/contents/generations/tasks/${id}`, { headers: { Authorization: `Bearer ${key}` } });
  return { status: j.status, url: j.content?.video_url || j.video_url || null, error: j.error?.message || null };
});
ipcMain.handle('gen:download', async (_e, { url, meta }) => {
  const r = await fetch(url); if (!r.ok) throw new Error(`Download failed: ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  return addModel(buf, meta);
});

// Speech to text: Windows' built-in recogniser (offline), OpenAI or ElevenLabs
ipcMain.handle('stt:transcribe', async (_e, { provider, wav, model }) => {
  const bytes = Buffer.from(wav);
  if (provider === 'openai' || provider === 'eleven') {
    const fd = new FormData();
    fd.append('file', new Blob([bytes], { type: 'audio/wav' }), 'speech.wav');
    if (provider === 'openai') {
      fd.append('model', model || 'gpt-4o-mini-transcribe');
      const j = await httpJSON('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${needKey('openai', 'OpenAI')}` }, body: fd });
      return j.text || '';
    }
    fd.append('model_id', model || 'scribe_v1');
    const j = await httpJSON('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': needKey('elevenlabs', 'ElevenLabs') }, body: fd });
    return j.text || '';
  }
  if (!isWin) throw new Error('Offline speech recognition is built into Windows only. Choose OpenAI or ElevenLabs in Settings, Generation.');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'afs-stt-')); const f = path.join(tmp, 'speech.wav');
  fs.writeFileSync(f, bytes);
  try {
    const out = await runCapture('powershell.exe', [...PS, `Add-Type -AssemblyName System.Speech; $r = New-Object System.Speech.Recognition.SpeechRecognitionEngine; $r.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar)); $r.SetInputToWaveFile('${f.replace(/'/g, "''")}'); $t = @(); while ($true) { $res = $r.Recognize(); if ($res -eq $null) { break }; $t += $res.Text }; $r.Dispose(); [Console]::Out.Write(($t -join ' '))`]);
    return out.trim();
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }
});

// ---------- Sketchfab (your own account token): search free downloadable models and bring them into the library
const SKETCHFAB = 'https://api.sketchfab.com/v3';
async function sketchfabFetch(pathPart, opts = {}) {
  const token = getSecret('sketchfab');
  const r = await fetch((opts.base || SKETCHFAB) + pathPart, { headers: token ? { Authorization: `Token ${token}` } : {} });
  const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (_) {}
  if (!r.ok) throw new Error(`Sketchfab ${r.status}: ${(j && (j.detail || j.message)) || text.slice(0, 200)}`);
  return j;
}
ipcMain.handle('sketchfab:me', async (_e, { base } = {}) => { const j = await sketchfabFetch('/me', { base }); return { username: j.username, displayName: j.displayName }; });
ipcMain.handle('sketchfab:search', async (_e, { q, maxFaces = 300000, count = 18, base } = {}) => {
  const qs = new URLSearchParams({ type: 'models', q, downloadable: 'true', count: String(count), sort_by: '-likeCount' });
  if (maxFaces) qs.set('max_face_count', String(maxFaces));
  const j = await sketchfabFetch(`/search?${qs}`, { base });
  return (j.results || []).map((m) => ({
    uid: m.uid, name: m.name, faces: m.faceCount, author: m.user?.displayName || m.user?.username || '', license: m.license?.label || m.license?.slug || 'see Sketchfab',
    url: m.viewerUrl, thumb: [...(m.thumbnails?.images || [])].sort((a, b) => Math.abs(a.width - 320) - Math.abs(b.width - 320))[0]?.url || '',
  }));
});
ipcMain.handle('sketchfab:download', async (_e, { uid, name, kind = 'set', author, license, url, base }) => {
  if (!getSecret('sketchfab')) throw new Error('Connect your Sketchfab account first (Settings, 3D models).');
  // already in the library: use that copy
  const have = readModelIndex().find((m) => m.sketchfab?.uid === uid && fs.existsSync(path.join(modelsDir(), `${m.id}.${m.ext}`)));
  if (have) return have;
  const j = await sketchfabFetch(`/models/${uid}/download`, { base });
  const pick = j.glb?.url ? { url: j.glb.url, ext: 'glb' } : j.gltf?.url ? { url: j.gltf.url, ext: 'zip' } : null;
  if (!pick) throw new Error('This model has no glTF download.');
  const r = await fetch(pick.url); if (!r.ok) throw new Error(`Download failed: ${r.status}`);
  const buf = Buffer.from(await r.arrayBuffer());
  return addModel(buf, { name: name || uid, ext: pick.ext, kind, source: 'sketchfab', extra: { sketchfab: { uid, author, license, url } } });
});
