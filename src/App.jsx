import { useEffect, useState } from 'react';
import { useStore, newProject } from './store.js';
import { api } from './api.js';
import { Btn, Icon, Modal } from './components/ui.jsx';
import ScriptView from './views/ScriptView.jsx';
import DirectionView from './views/DirectionView.jsx';
import BibleView, { refStats } from './views/BibleView.jsx';
import ShotsView from './views/ShotsView.jsx';
import DirectorView from './views/DirectorView.jsx';
import ShotEditor from './views/ShotEditor.jsx';
import ExportView from './views/ExportView.jsx';
import EditView from './views/EditView.jsx';
import StoryboardView from './views/StoryboardView.jsx';
import SettingsView from './views/SettingsView.jsx';
import { cancelJob } from './ai/run.js';

const STEPS = [
  { id: 'script', label: 'Script', icon: 'script', hint: 'Import or paste' },
  { id: 'direction', label: 'Direction', icon: 'direction', hint: 'Look and style' },
  { id: 'bible', label: 'Story bible', icon: 'bible', hint: 'Cast, wardrobe, places' },
  { id: 'shots', label: 'Shots', icon: 'shots', hint: 'Shot list and 3D previz' },
  { id: 'board', label: 'Storyboard', icon: 'image', hint: 'Frames, coverage, checks' },
  { id: 'edit', label: 'Edit', icon: 'film', hint: 'Voices, pacing, music, cut' },
  { id: 'export', label: 'Export', icon: 'export', hint: 'Prompts for your platform' },
];

function UpdateBadge() {
  const [u, setU] = useState(null);
  useEffect(() => {
    if (!api.getUpdate) return;
    api.getUpdate().then(setU);
    return api.onUpdate((st) => setU((x) => ({ ...x, ...st })));
  }, []);
  if (!u) return null;
  if (u.status === 'ready') return <button className="btn sm primary" onClick={() => api.installUpdate()}>Version {u.version} ready: restart to update</button>;
  if (u.status === 'downloading') return <span>Downloading update {u.version || ''} {u.percent ? `${u.percent}%` : ''}</span>;
  return <span title={u.status === 'error' ? u.error : ''} style={{ cursor: u.packaged ? 'pointer' : 'default' }} onClick={() => u.packaged && api.checkUpdate()}>
    v{u.current}{u.status === 'checking' ? ' · checking for updates' : u.status === 'latest' ? ' · up to date' : ''}
  </span>;
}

function JobBar() {
  const jobs = useStore((s) => s.jobs);
  const [log, setLog] = useState(null);
  const job = jobs.find((j) => j.id === log);
  return (
    <>
      {jobs.map((j) => (
        <span key={j.id} className={`job ${j.status === 'error' ? 'err' : ''}`}>
          {j.status === 'running' ? <span className="spin" /> : <Icon name="close" size={12} />}
          <span>{j.title} · {j.provider}{j.status === 'error' ? `: ${j.error}` : ''}</span>
          <button className="btn ghost sm" onClick={() => setLog(j.id)}>log</button>
          {j.status === 'running' && <button className="btn ghost sm" onClick={() => cancelJob(j.id)}>cancel</button>}
        </span>
      ))}
      {job && <Modal title={`${job.title}: live output`} onClose={() => setLog(null)}><div className="joblog">{job.log || 'Waiting for output...'}</div></Modal>}
    </>
  );
}

export default function App() {
  const s = useStore();
  const { project, view, setView, editorShotId, toasts } = s;
  const [ready, setReady] = useState(false);

  useEffect(() => {
    (async () => {
      const settings = await api.getSettings();
      useStore.setState({ settings: { providers: {}, defaultProvider: 'claude', ...settings } });
      await s.loadPlatforms();
      s.loadLibrary();
      const auto = await api.loadAutosave();
      if (auto) { try { s.loadProject(JSON.parse(auto)); } catch (_) {} }
      setReady(true);
      s.detectProviders();
    })();
  }, []);

  useEffect(() => {
    const h = (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
      if (e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? s.redo() : s.undo(); }
      if (e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); s.redo(); }
      if (e.key.toLowerCase() === 's') { e.preventDefault(); save(false); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const save = async (as) => {
    const st = useStore.getState();
    const path = await api.saveProject(JSON.stringify(st.project), as ? null : st.filePath);
    if (path) { useStore.setState({ filePath: path, dirty: false }); st.toast(`Saved ${path.split(/[\\/]/).pop()}`, 'good'); }
  };
  const open = async () => {
    const r = await api.openProject();
    if (!r) return;
    try { s.loadProject(JSON.parse(r.json), r.path); setView('shots'); s.toast(`Opened ${r.path.split(/[\\/]/).pop()}`, 'good'); }
    catch (e) { s.toast('Could not read that project file', 'error'); }
  };
  const fresh = () => { if (!s.dirty || window.confirm('Start a new project? Unsaved changes are kept only in the autosave until you save.')) { s.loadProject(newProject()); setView('script'); } };

  const providers = s.providers();
  const found = providers.filter((p) => s.providerStatus[p.id]?.found);
  const { need, have } = refStats(project.bible);
  const done = {
    script: project.scenes.length > 0,
    direction: project.direction.answered,
    bible: project.bible.characters.length > 0 && (need === 0 || have >= need),
    shots: project.shots.length > 0,
    board: project.shots.some((s) => s.selectedStill || s.selectedTake),
    edit: project.shots.some((s) => (s.dialogue || []).some((l) => l.audio)) || !!project.edit?.music?.length,
    export: false,
  };
  if (!ready) return <div style={{ display: 'grid', placeItems: 'center', height: '100vh' }}><div className="spin" /></div>;

  return (
    <div className="app">
      <div className="top">
        <div className="brand"><div className="logo">RD</div>Raw Ai Director</div>
        <input className="projname" value={project.name} onChange={(e) => s.update((d) => { d.name = e.target.value; }, { history: false })} title="Project name" />
        {s.dirty && <span className="small dim">unsaved</span>}
        <Btn sm kind="ghost" icon="undo" onClick={s.undo} disabled={!s.past.length} title="Undo (Ctrl+Z)" />
        <Btn sm kind="ghost" icon="redo" onClick={s.redo} disabled={!s.future.length} title="Redo (Ctrl+Y)" />
        <div className="spacer" />
        <span className="small muted">AI engine</span>
        <select className="inp" style={{ width: 190 }} value={s.settings.defaultProvider} onChange={(e) => s.saveSettings({ defaultProvider: e.target.value })}>
          {found.length === 0 && <option value={s.settings.defaultProvider}>None installed</option>}
          {found.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <span className="small muted">Platform</span>
        <select className="inp" style={{ width: 150 }} value={project.platformId} onChange={(e) => s.update((d) => { d.platformId = e.target.value; })}>
          {s.platforms.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <Btn sm icon="file" onClick={fresh}>New</Btn>
        <Btn sm icon="open" onClick={open}>Open</Btn>
        <Btn sm icon="save" onClick={() => save(false)} title="Ctrl+S">Save</Btn>
      </div>
      <nav className="side">
        {STEPS.map((st, i) => (
          <button key={st.id} className={`navitem ${view === st.id || (st.id === 'shots' && view === 'director') ? 'on' : ''} ${done[st.id] ? 'done' : ''}`} onClick={() => setView(st.id)}>
            <span className="num">{done[st.id] && view !== st.id && !(st.id === 'shots' && view === 'director') ? '✓' : i + 1}</span>
            <span><span>{st.label}</span><small>{st.hint}</small></span>
          </button>
        ))}
        <div className="sep" />
        <button className={`navitem ${view === 'settings' ? 'on' : ''}`} onClick={() => setView('settings')}>
          <span className="num"><Icon name="settings" size={12} /></span>
          <span><span>Settings</span><small>{found.length ? `${found.length} AI engine${found.length > 1 ? 's' : ''} found` : 'Set up an AI engine'}</small></span>
        </button>
      </nav>
      <main className="main">
        {view === 'script' && <ScriptView />}
        {view === 'direction' && <DirectionView />}
        {view === 'bible' && <BibleView />}
        {view === 'shots' && <ShotsView />}
        {view === 'director' && <DirectorView />}
        {view === 'board' && <StoryboardView />}
        {view === 'edit' && <EditView />}
        {view === 'export' && <ExportView />}
        {view === 'settings' && <SettingsView />}
      </main>
      <div className="status">
        <span>{project.scenes.length} scenes · {project.bible.characters.length} characters · {project.shots.length} shots · refs {have}/{need}</span>
        <div className="grow" />
        <JobBar />
        <UpdateBadge />
      </div>
      {editorShotId && <ShotEditor />}
      <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
    </div>
  );
}
