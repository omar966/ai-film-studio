import { useEffect, useState } from 'react';
import { useStore } from '../store.js';
import { api } from '../api.js';
import { Btn, Modal, Segmented, Icon } from '../components/ui.jsx';
import { runAI } from '../ai/run.js';
import { aiPlatformProfile } from '../ai/tasks.js';
import { DEFAULT_TRIPO, tripoConfig } from '../ai/tripo.js';
import { forget } from '../three/models.js';
import { DEFAULT_MEDIA, mediaSettings } from '../ai/media.js';

function KeyRow({ name, label, url, hint }) {
  const toast = useStore((s) => s.toast);
  const [has, setHas] = useState(false); const [v, setV] = useState('');
  useEffect(() => { api.hasSecret?.(name).then(setHas); }, []);
  return (
    <div className="row small" style={{ flexWrap: 'nowrap' }}>
      <span style={{ width: 150 }}>{label}</span>
      {has ? <span className="tag good">saved</span> : <span className="tag">no key</span>}
      <input className="inp" type="password" style={{ maxWidth: 300 }} placeholder={has ? 'Paste to replace' : hint || 'API key'} value={v} onChange={(e) => setV(e.target.value)} />
      <Btn sm disabled={!v.trim()} onClick={async () => { await api.setSecret(name, v); setV(''); setHas(true); toast(`${label} key saved (encrypted)`, 'good'); }}>Save</Btn>
      {has && <Btn sm kind="ghost danger" onClick={async () => { await api.setSecret(name, ''); setHas(false); }}>Remove</Btn>}
      {url && <a href="#" className="small" onClick={(e) => { e.preventDefault(); api.openExternal(url); }}>get a key</a>}
    </div>
  );
}

function Generation() {
  const settings = useStore((s) => s.settings);
  const saveSettings = useStore((s) => s.saveSettings);
  const m = mediaSettings();
  const set = (k, patch) => saveSettings({ media: { ...(settings.media || {}), [k]: typeof patch === 'object' ? { ...m[k], ...patch } : patch } });
  if (!api.isDesktop) return <div className="card small">Generation connectors work in the desktop app.</div>;
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="card small muted">Optional connectors that use your own accounts. Keys are stored encrypted on this computer and only sent to that service. You pay the provider directly.</div>
      <div className="card col" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}>Images: first-frame stills, location backdrops, model sheets, missing references</h3>
        <div className="row">
          <select className="inp" style={{ width: 290 }} value={m.image.provider} onChange={(e) => set('image', { provider: e.target.value, model: '' })}>
            <option value="gemini">Google Gemini image (best with references)</option><option value="openai">ChatGPT images (OpenAI gpt-image)</option><option value="seedream">Seedream (BytePlus ModelArk)</option>
          </select>
          <input className="inp" style={{ width: 260 }} placeholder="Model (leave empty for the default)" value={m.image.model} onChange={(e) => set('image', { model: e.target.value })} />
        </div>
        <KeyRow name="gemini" label="Google Gemini" url="https://aistudio.google.com/apikey" />
        <KeyRow name="openai" label="OpenAI (ChatGPT)" url="https://platform.openai.com/api-keys" hint="sk-..." />
        <p className="small dim" style={{ margin: 0 }}>ChatGPT images need an OpenAI API key (platform.openai.com). A ChatGPT Plus subscription alone does not include API access.</p>
      </div>
      <div className="card col" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}>Video: generate Seedance takes inside the app</h3>
        <KeyRow name="byteplus" label="BytePlus ModelArk" url="https://console.byteplus.com/ark" />
        <div className="row small">
          <span style={{ width: 150 }}>Seedance model id</span><input className="inp" style={{ width: 300 }} value={m.video.model} onChange={(e) => set('video', { model: e.target.value })} />
          <select className="inp" style={{ width: 100 }} value={m.video.resolution} onChange={(e) => set('video', { resolution: e.target.value })}>{['480p', '720p', '1080p'].map((r) => <option key={r}>{r}</option>)}</select>
        </div>
        <div className="row small"><span style={{ width: 150 }}>API base</span><input className="inp" style={{ width: 420 }} value={m.video.base} onChange={(e) => set('video', { base: e.target.value })} /></div>
        <p className="small dim" style={{ margin: 0 }}>Use the model id your ModelArk console shows for the Seedance version you have access to. The same BytePlus key also powers Seedream images.</p>
      </div>
      <div className="card col" style={{ gap: 10 }}>
        <h3 style={{ margin: 0 }}>Voice directing: speech to text for the scene assistant</h3>
        <div className="row">
          <select className="inp" style={{ width: 300 }} value={m.stt.provider} onChange={(e) => set('stt', { provider: e.target.value })}>
            <option value="windows">Windows speech recognition (free, offline)</option><option value="openai">OpenAI transcription</option><option value="eleven">ElevenLabs Scribe</option>
          </select>
          <label className="row small"><input type="checkbox" checked={m.speakReplies} onChange={(e) => set('speakReplies', e.target.checked)} /> Speak the assistant's replies aloud</label>
        </div>
        <KeyRow name="elevenlabs" label="ElevenLabs" url="https://elevenlabs.io/app/settings/api-keys" />
      </div>
    </div>
  );
}

function SketchfabAccount() {
  const toast = useStore((s) => s.toast);
  const [who, setWho] = useState(null);
  const test = async () => { try { const me = await api.sketchfab.me(); setWho(me.displayName || me.username); toast(`Connected to Sketchfab as ${me.displayName || me.username}`, 'good'); } catch (e) { setWho(null); toast(e.message, 'error'); } };
  return (
    <div className="card col" style={{ gap: 8 }}>
      <h3 style={{ margin: 0 }}>Sketchfab</h3>
      <p className="small muted" style={{ margin: 0 }}>Connect your account to use free, downloadable Sketchfab models as set pieces and locations. Get your API token at sketchfab.com, Settings, Password & API. Models are Creative Commons: the app keeps each author and licence and writes them to credits.txt when you export.</p>
      <KeyRow name="sketchfab" label="Sketchfab API token" url="https://sketchfab.com/settings/password" />
      <div className="row"><Btn sm onClick={test}>Test connection</Btn>{who && <span className="tag good">{who}</span>}</div>
    </div>
  );
}

function Models3D() {
  const settings = useStore((s) => s.settings);
  const saveSettings = useStore((s) => s.saveSettings);
  const library = useStore((s) => s.library);
  const loadLibrary = useStore((s) => s.loadLibrary);
  const toast = useStore((s) => s.toast);
  const [hasKey, setHasKey] = useState(false);
  const [key, setKey] = useState('');
  const [credits, setCredits] = useState(null);
  const [adv, setAdv] = useState(false);
  const [cfg, setCfg] = useState(() => JSON.stringify(tripoConfig(), null, 2));
  useEffect(() => { loadLibrary(); api.tripo?.hasKey().then(setHasKey); }, []);
  const saveKey = async () => { await api.tripo.setKey(key); setKey(''); setHasKey(true); toast('Tripo key saved (encrypted on this computer)', 'good'); };
  const check = async () => {
    try { const r = await api.tripo.balance({ base: tripoConfig().base }); setCredits(r?.data ? `${r.data.balance ?? '?'} credits${r.data.frozen ? ` (${r.data.frozen} reserved)` : ''}` : JSON.stringify(r).slice(0, 120)); }
    catch (e) { setCredits(`Error: ${e.message}`); }
  };
  const saveCfg = () => { try { saveSettings({ tripo: JSON.parse(cfg) }); toast('Connector settings saved', 'good'); } catch (e) { toast(`JSON error: ${e.message}`, 'error'); } };
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="card">
        <h3>Tripo AI connector</h3>
        {!api.tripo ? <p className="small muted">Available in the desktop app.</p> : (
          <>
            <p className="small muted" style={{ marginTop: 0 }}>Generates rigged 3D characters from your reference images or descriptions, plus 3D sets and props. Uses your own Tripo account and credits. Get an API key at <a href="#" onClick={(e) => { e.preventDefault(); api.openExternal('https://platform.tripo3d.ai/'); }}>platform.tripo3d.ai</a>.</p>
            <div className="row">
              {hasKey ? <span className="tag good">API key saved</span> : <span className="tag">No key</span>}
              <input className="inp" type="password" style={{ maxWidth: 340 }} placeholder={hasKey ? 'Paste a new key to replace it' : 'tsk_...'} value={key} onChange={(e) => setKey(e.target.value)} />
              <Btn kind="primary" disabled={!key.trim()} onClick={saveKey}>Save key</Btn>
              {hasKey && <Btn onClick={check}>Check credits</Btn>}
              {hasKey && <Btn kind="ghost danger" onClick={async () => { await api.tripo.setKey(''); setHasKey(false); }}>Remove</Btn>}
              {credits && <span className="small">{credits}</span>}
            </div>
            <div style={{ marginTop: 10 }}>
              <Btn sm kind="ghost" onClick={() => setAdv(!adv)}>{adv ? 'Hide' : 'Show'} connector settings</Btn>
              {adv && (
                <div className="col" style={{ marginTop: 8 }}>
                  <p className="small dim" style={{ margin: 0 }}>Endpoint paths and task bodies sent to Tripo. Placeholders: {'{token} {imageType} {prompt} {taskId}'}. Only change these if Tripo changes its API.</p>
                  <textarea className="inp json" style={{ minHeight: 300 }} value={cfg} onChange={(e) => setCfg(e.target.value)} spellCheck={false} />
                  <div className="row"><Btn onClick={() => { setCfg(JSON.stringify(DEFAULT_TRIPO, null, 2)); saveSettings({ tripo: null }); }}>Reset to defaults</Btn><Btn kind="primary" onClick={saveCfg}>Save</Btn></div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {api.sketchfab && <SketchfabAccount />}
      <div className="card">
        <div className="row" style={{ marginBottom: 8 }}>
          <h3 className="grow" style={{ margin: 0 }}>Model library ({library.length})</h3>
          <Btn sm icon="open" onClick={async () => { await api.importModels('character'); loadLibrary(); }}>Import character</Btn>
          <Btn sm icon="open" onClick={async () => { await api.importModels('set'); loadLibrary(); }}>Import set / prop</Btn>
          {api.isDesktop && <Btn sm kind="ghost" icon="folder" onClick={() => api.openModelsFolder()}>Open folder</Btn>}
        </div>
        {!library.length && <p className="small dim">Uploaded and Tripo-generated models appear here and can be used in any project on this computer.</p>}
        {library.map((m) => (
          <div key={m.id} className="row" style={{ padding: '6px 0', borderTop: '1px solid var(--line)' }}>
            <input className="inp" style={{ maxWidth: 260 }} value={m.name} onChange={async (e) => { await api.updateModel(m.id, { name: e.target.value }); loadLibrary(); }} />
            <select className="inp" style={{ width: 130 }} value={m.kind} onChange={async (e) => { await api.updateModel(m.id, { kind: e.target.value }); loadLibrary(); }}>
              <option value="character">Character</option><option value="set">Set / prop</option>
            </select>
            <span className="tag" title={m.sketchfab ? `${m.sketchfab.author} · ${m.sketchfab.license}` : ''}>{m.source === 'tripo' ? 'Tripo' : m.source === 'sketchfab' ? `Sketchfab · ${m.sketchfab?.license || ''}` : 'Upload'}</span>
            <span className="small dim">{m.ext?.toUpperCase()} · {((m.size || 0) / 1048576).toFixed(1)} MB{m.rigged === false ? ' · no rig' : ''}</span>
            <div className="grow" />
            <Btn sm kind="ghost danger" icon="trash" onClick={async () => { if (window.confirm(`Delete ${m.name} from the library?`)) { await api.deleteModel(m.id); forget(m.id); loadLibrary(); } }} />
          </div>
        ))}
      </div>
    </div>
  );
}

function ProviderCard({ p, status, isDefault }) {
  const saveSettings = useStore((s) => s.saveSettings);
  const settings = useStore((s) => s.settings);
  const toast = useStore((s) => s.toast);
  const [open, setOpen] = useState(false);
  const [test, setTest] = useState(null);
  const [form, setForm] = useState({ cmd: p.cmd, args: JSON.stringify(p.args), stdin: p.stdin, model: p.model || '' });
  const found = status?.found;
  const save = () => {
    let args;
    try { args = JSON.parse(form.args); if (!Array.isArray(args)) throw 0; } catch (_) { toast('Arguments must be a JSON list, like ["-p"]', 'error'); return; }
    saveSettings({ providers: { ...settings.providers, [p.id]: { ...(settings.providers[p.id] || {}), cmd: form.cmd, args, stdin: form.stdin, model: form.model, ...(p.custom ? { custom: true, name: p.name, vendor: p.vendor } : {}) } } });
    toast('Saved. Re-scan to check the command.', 'good');
  };
  const runTest = async () => {
    setTest('running');
    try { const r = await runAI('Reply with exactly the word READY and nothing else.', { providerId: p.id, title: `Test ${p.name}` }); setTest(r.slice(0, 200) || '(empty reply)'); }
    catch (e) { setTest(`Error: ${e.message}`); }
  };
  return (
    <div className={`prov ${isDefault ? 'def' : ''}`}>
      <div className="col" style={{ gap: 4 }}>
        <div className="row">
          <b>{p.name}</b><span className="small dim">{p.vendor}</span>
          {found ? <span className="tag good">Installed{status.version ? ` · ${status.version.slice(0, 40)}` : ''}</span> : <span className="tag">Not found</span>}
          {isDefault && <span className="tag warn">Default</span>}
        </div>
        <div className="small muted">{p.note}</div>
        {found && <div className="small dim">Command: <span className="code">{status.path}</span></div>}
        {test && <div className="small" style={{ color: test.startsWith('Error') ? 'var(--bad)' : 'var(--good)' }}>{test === 'running' ? <span className="row"><span className="spin" /> Testing...</span> : `Reply: ${test}`}</div>}
        {open && (
          <div className="col" style={{ marginTop: 8, gap: 8 }}>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <div style={{ width: 160 }}><label className="lbl">Command</label><input className="inp" value={form.cmd} onChange={(e) => setForm({ ...form, cmd: e.target.value })} /></div>
              <div className="grow"><label className="lbl">Arguments (JSON list; {'{prompt}'} {'{outfile}'} {'{model}'} are filled in)</label><input className="inp" style={{ fontFamily: 'var(--mono)', fontSize: 12 }} value={form.args} onChange={(e) => setForm({ ...form, args: e.target.value })} /></div>
            </div>
            <div className="row">
              <div style={{ width: 260 }}><label className="lbl">Model (optional)</label><input className="inp" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="leave empty for the CLI default" /></div>
              <label className="row small" style={{ marginTop: 18 }}><input type="checkbox" checked={form.stdin} onChange={(e) => setForm({ ...form, stdin: e.target.checked })} /> Send the prompt on stdin</label>
              <div className="grow" />
              <Btn sm kind="primary" onClick={save}>Save</Btn>
            </div>
          </div>
        )}
      </div>
      <div className="col" style={{ gap: 6, alignItems: 'stretch' }}>
        {found && !isDefault && <Btn sm kind="primary" onClick={() => saveSettings({ defaultProvider: p.id })}>Use this</Btn>}
        {found && <Btn sm icon="bolt" onClick={runTest}>Test</Btn>}
        {found && p.login && <Btn sm icon="terminal" onClick={() => api.openTerminal(p.login)} title={`Opens a terminal running: ${p.login}`}>Log in</Btn>}
        {!found && p.install && <Btn sm icon="terminal" onClick={() => api.openTerminal(p.install)} title={`Opens a terminal running: ${p.install}`}>Install</Btn>}
        {p.docs && <Btn sm kind="ghost" onClick={() => api.openExternal(p.docs)}>Docs</Btn>}
        <Btn sm kind="ghost" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Configure'}</Btn>
      </div>
    </div>
  );
}

function AddEngine({ onClose }) {
  const settings = useStore((s) => s.settings);
  const saveSettings = useStore((s) => s.saveSettings);
  const detect = useStore((s) => s.detectProviders);
  const [f, setF] = useState({ name: '', cmd: '', args: '["-p", "{prompt}"]', stdin: false });
  const add = async () => {
    const id = 'custom-' + f.cmd.replace(/[^a-z0-9]/gi, '').toLowerCase();
    await saveSettings({ providers: { ...settings.providers, [id]: { custom: true, name: f.name || f.cmd, vendor: 'Custom', cmd: f.cmd, args: JSON.parse(f.args), stdin: f.stdin, note: 'Custom command' } } });
    await detect(); onClose();
  };
  return (
    <Modal title="Add a custom AI command" onClose={onClose}>
      <p className="small muted">Any command-line tool that takes a prompt and prints an answer. Use {'{prompt}'} where the prompt goes, or tick stdin.</p>
      <div className="col">
        <div><label className="lbl">Name</label><input className="inp" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="My local model" /></div>
        <div><label className="lbl">Command</label><input className="inp" value={f.cmd} onChange={(e) => setF({ ...f, cmd: e.target.value })} placeholder="llm" /></div>
        <div><label className="lbl">Arguments (JSON list)</label><input className="inp" value={f.args} onChange={(e) => setF({ ...f, args: e.target.value })} /></div>
        <label className="row small"><input type="checkbox" checked={f.stdin} onChange={(e) => setF({ ...f, stdin: e.target.checked })} /> Send the prompt on stdin</label>
        <div className="row"><div className="grow" /><Btn kind="primary" onClick={add} disabled={!f.cmd}>Add</Btn></div>
      </div>
    </Modal>
  );
}

function PlatformEditor({ profile, onClose }) {
  const load = useStore((s) => s.loadPlatforms);
  const toast = useStore((s) => s.toast);
  const { _source, _builtin, guide, ...rest } = profile;
  const [json, setJson] = useState(JSON.stringify(rest, null, 2));
  const [g, setG] = useState(guide || '');
  const [tab, setTab] = useState('json');
  const save = async () => {
    let p;
    try { p = JSON.parse(json); } catch (e) { toast(`JSON error: ${e.message}`, 'error'); return; }
    if (!p.id || !p.name) { toast('A profile needs "id" and "name"', 'error'); return; }
    await api.savePlatform({ ...p, guide: g });
    await load(); toast('Platform saved', 'good'); onClose();
  };
  return (
    <Modal title={`Edit ${profile.name}`} onClose={onClose} width={980}>
      <Segmented value={tab} onChange={setTab} options={[{ id: 'json', label: 'Format and limits' }, { id: 'guide', label: 'Prompting guide' }]} />
      <div style={{ marginTop: 10 }}>
        {tab === 'json'
          ? <textarea className="inp json" value={json} onChange={(e) => setJson(e.target.value)} spellCheck={false} />
          : <textarea className="inp json" style={{ whiteSpace: 'pre-wrap' }} value={g} onChange={(e) => setG(e.target.value)} />}
      </div>
      <p className="small dim">Template placeholders: {'{{refs_header}} {{size}} {{angle}} {{lens}} {{subjects}} {{action}} {{setting}} {{composition}} {{camera}} {{lighting}} {{style}} {{dialogue}} {{sound}} {{duration}} {{aspect}} {{time}}'}. Multi-shot lines also get {'{{start}} {{end}} {{index}} {{total}}'}.</p>
      <div className="row"><div className="grow" /><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" icon="save" onClick={save}>Save profile</Btn></div>
    </Modal>
  );
}

function Platforms() {
  const platforms = useStore((s) => s.platforms);
  const load = useStore((s) => s.loadPlatforms);
  const toast = useStore((s) => s.toast);
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(null);
  const [newName, setNewName] = useState('');
  const base = platforms.find((p) => p.id === 'seedance') || platforms[0];
  const aiUpdate = async (p) => {
    setBusy(p.id);
    try { const r = await aiPlatformProfile({ base: p, mode: 'update' }); r.id = p.id; await api.savePlatform(r); await load(); toast(`${p.name} profile updated`, 'good'); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(null);
  };
  const aiCreate = async () => {
    if (!newName.trim()) return;
    setBusy('new');
    try { const r = await aiPlatformProfile({ name: newName.trim(), base, mode: 'create' }); await api.savePlatform(r); await load(); toast(`Created profile for ${r.name}`, 'good'); setNewName(''); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(null);
  };
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="card">
        <h3>Add a video platform</h3>
        <p className="small muted" style={{ marginTop: 0 }}>Your AI engine writes a new profile (prompt format, reference syntax, limits, camera wording) by studying the model. Engines with web access, like Claude Code, read the latest docs.</p>
        <div className="row">
          <input className="inp grow" style={{ maxWidth: 380 }} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Kling 2.5, MiniMax Hailuo 02, Veo 3, Runway Gen-4" onKeyDown={(e) => e.key === 'Enter' && aiCreate()} />
          <Btn kind="ai" icon="sparkle" onClick={aiCreate} disabled={!newName.trim() || busy}>{busy === 'new' ? 'Creating...' : 'Create with AI'}</Btn>
          <Btn icon="plus" onClick={() => setEdit({ ...base, id: 'new-platform', name: 'New platform', _source: 'user' })}>Create by hand</Btn>
          <div className="grow" />
          {api.isDesktop && <Btn kind="ghost" icon="folder" onClick={() => api.openPlatformsFolder()}>Open profiles folder</Btn>}
        </div>
      </div>
      {platforms.map((p) => (
        <div key={p.id} className="prov">
          <div className="col" style={{ gap: 4 }}>
            <div className="row"><b>{p.name}</b><span className="small dim">{p.vendor}</span>
              <span className="tag">{p._source === 'user' ? (p._builtin ? 'Customised' : 'Your profile') : 'Built-in'}</span>
              {p.updatedAt && <span className="small dim">updated {p.updatedAt}</span>}</div>
            <div className="small muted">{p.limits?.minDuration}-{p.limits?.maxDuration}s · up to {p.limits?.maxImages} reference images · {p.features?.multiShot ? 'multi-shot' : 'single shot'} · {p.features?.nativeAudio ? 'native audio' : 'no audio'} · tag <span className="code">{p.references?.imageTag}</span></div>
            {p.notes && <div className="small dim">{p.notes}</div>}
          </div>
          <div className="col" style={{ gap: 6 }}>
            <Btn sm onClick={() => setEdit(p)}>Edit</Btn>
            <Btn sm kind="ai" icon="sparkle" disabled={!!busy} onClick={() => aiUpdate(p)}>{busy === p.id ? 'Updating...' : 'Update with AI'}</Btn>
            {p._source === 'user' && <Btn sm kind="ghost danger" onClick={async () => { await (p._builtin ? api.resetPlatform(p.id) : api.deletePlatform(p.id)); await load(); }}>{p._builtin ? 'Reset to built-in' : 'Delete'}</Btn>}
          </div>
        </div>
      ))}
      {edit && <PlatformEditor profile={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

export default function SettingsView() {
  const providers = useStore((s) => s.providers)();
  const status = useStore((s) => s.providerStatus);
  const settings = useStore((s) => s.settings);
  const detect = useStore((s) => s.detectProviders);
  const [tab, setTab] = useState('engines');
  const [scanning, setScanning] = useState(false);
  const [adding, setAdding] = useState(false);
  const rescan = async () => { setScanning(true); await detect(); setScanning(false); };
  useEffect(() => { if (tab === 'engines') rescan(); }, [tab]);
  const sorted = [...providers].sort((a, b) => (status[b.id]?.found ? 1 : 0) - (status[a.id]?.found ? 1 : 0));
  return (
    <div className="page">
      <h1>Settings</h1>
      <p className="sub">AI engines do the thinking: script breakdown, shot planning and prompt writing. Video platforms decide the prompt format.</p>
      <div className="row" style={{ marginBottom: 16 }}>
        <Segmented value={tab} onChange={setTab} options={[{ id: 'engines', label: 'AI engines' }, { id: 'platforms', label: 'Video platforms' }, { id: 'models', label: '3D models' }, { id: 'gen', label: 'Generation' }]} />
        <div className="grow" />
        {tab === 'engines' && <><Btn icon="plus" onClick={() => setAdding(true)}>Custom command</Btn><Btn icon="refresh" onClick={rescan} disabled={scanning}>{scanning ? 'Scanning...' : 'Re-scan'}</Btn></>}
      </div>
      {tab === 'engines' ? (
        <div className="col" style={{ gap: 10 }}>
          {!api.isDesktop && <div className="card small" style={{ borderColor: 'var(--accent)' }}>You are running in a browser preview. AI engines only work in the desktop app.</div>}
          <div className="card small muted">
            The app runs AI command-line tools installed on this computer, using <b>your own logged-in accounts and subscriptions</b>. No API keys are stored here. Install one, click <b>Log in</b> once, then <b>Test</b>. Ollama runs free models offline.
          </div>
          {sorted.map((p) => <ProviderCard key={p.id} p={p} status={status[p.id]} isDefault={settings.defaultProvider === p.id} />)}
        </div>
      ) : tab === 'platforms' ? <Platforms /> : tab === 'gen' ? <Generation /> : <Models3D />}
      {adding && <AddEngine onClose={() => setAdding(false)} />}
    </div>
  );
}
