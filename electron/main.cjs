// AI Film Studio: Electron main process
const { app, BrowserWindow, ipcMain, dialog, shell, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const cp = require('child_process');
const { execFileSync, execFile } = cp;
const spawn = require('cross-spawn');
let autoUpdater = null;
try { ({ autoUpdater } = require('electron-updater')); } catch (_) { /* dev without updater */ }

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
    backgroundColor: '#0d0f14', title: 'AI Film Studio', icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false },
  });
  const dev = process.env.VITE_DEV_SERVER;
  if (dev) win.loadURL(dev);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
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
  const { jobId, provider, prompt, timeoutMs = 15 * 60 * 1000 } = job;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'afs-'));
  const promptFile = path.join(tmp, 'prompt.md');
  const outFile = path.join(tmp, 'answer.txt');
  fs.writeFileSync(promptFile, prompt, 'utf8');
  // Long prompts on argv-only CLIs: hand them a short instruction that points at the file instead.
  const argPrompt = !provider.stdin && prompt.length > 6000
    ? 'Read the file prompt.md in the current working directory. It contains your complete task. Follow it exactly and reply with only the requested output (no commentary).'
    : prompt;
  const map = { prompt: argPrompt, promptFile, outfile: outFile, model: provider.model || '' };
  let args = (provider.args || []).map((a) => sub(String(a), map));
  if (provider.model && provider.modelArgs) args = [...provider.modelArgs.map((a) => sub(String(a), map)), ...args];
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
      cp.spawn('cmd.exe', ['/c', 'start', 'AI Film Studio', 'cmd.exe', '/k', command], { detached: true, windowsHide: false, shell: false }).unref();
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
    const r = await dialog.showSaveDialog(win, { title: 'Save project', defaultPath: 'My Film.afilm', filters: [{ name: 'AI Film Studio project', extensions: ['afilm'] }] });
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
  }
  fs.writeFileSync(target, json, 'utf8');
  return target;
});
ipcMain.handle('project:open', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Open project', properties: ['openFile'], filters: [{ name: 'AI Film Studio project', extensions: ['afilm', 'json'] }] });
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
