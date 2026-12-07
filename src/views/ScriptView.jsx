import { useState } from 'react';
import { useStore, update } from '../store.js';
import { api } from '../api.js';
import { prepareFilm } from '../ai/tasks.js';
import { aiReady } from '../ai/run.js';
import { Btn, Modal, Empty, Icon, Segmented } from '../components/ui.jsx';
import { scenesFromFile } from '../script/importer.js';
import { parseScriptText, parsePastedScene, finalizeScene, parseFountain, parseHeading, uid } from '../script/parse.js';

function Screenplay({ scene }) {
  return (
    <div className="screenplay">
      <div className="heading">{scene.heading}</div>
      {scene.elements.map((e, i) => <div key={i} className={e.type}>{e.text}</div>)}
    </div>
  );
}

function PasteModal({ onClose }) {
  const project = useStore((s) => s.project);
  const toast = useStore((s) => s.toast);
  const [text, setText] = useState('');
  const [mode, setMode] = useState(project.scenes.length ? 'append' : 'replace');
  const [ie, setIe] = useState('INT');
  const [loc, setLoc] = useState('');
  const [time, setTime] = useState('DAY');
  const hasHeading = /^(?:\d+\s*)?(INT|EXT|EST|I\/E)[.\s]/im.test(text) || /^\.[A-Z]/m.test(text);
  const go = () => {
    if (!text.trim()) return;
    const start = mode === 'append' ? project.scenes.length + 1 : 1;
    const scenes = hasHeading ? parseScriptText(text).map((s, i) => ({ ...s, number: start + i })) : parsePastedScene(text, `${ie}. ${(loc || `SCENE ${start}`).toUpperCase()} - ${time}`, start);
    update((d) => {
      if (mode === 'replace') { d.scenes = scenes; d.shots = []; d.layouts = {}; }
      else d.scenes.push(...scenes);
    });
    toast(`Added ${scenes.length} scene${scenes.length === 1 ? '' : 's'}`, 'good');
    onClose();
  };
  return (
    <Modal title="Paste script or a scene" onClose={onClose} width={820}>
      <p className="muted small" style={{ marginTop: 0 }}>Paste a full screenplay or a single scene. Scene headings like <span className="code">INT. KITCHEN - NIGHT</span> split scenes automatically.</p>
      <textarea className="inp" style={{ minHeight: 300, fontFamily: 'var(--mono)', fontSize: 13 }} value={text} onChange={(e) => setText(e.target.value)} placeholder={'INT. KITCHEN - NIGHT\n\nRain against the window. MARA (30s) stares at a letter.\n\nMARA\nHe knew all along.'} autoFocus />
      {!hasHeading && text.trim() && (
        <div className="row" style={{ marginTop: 10 }}>
          <span className="muted small">No scene heading found. Set one:</span>
          <select className="inp" style={{ width: 110 }} value={ie} onChange={(e) => setIe(e.target.value)}><option>INT</option><option>EXT</option><option>INT/EXT</option></select>
          <input className="inp" style={{ width: 220 }} placeholder="Location" value={loc} onChange={(e) => setLoc(e.target.value)} />
          <select className="inp" style={{ width: 130 }} value={time} onChange={(e) => setTime(e.target.value)}>{['DAY', 'NIGHT', 'DAWN', 'DUSK', 'MORNING', 'EVENING', 'CONTINUOUS'].map((t) => <option key={t}>{t}</option>)}</select>
        </div>
      )}
      <div className="row" style={{ marginTop: 14 }}>
        {project.scenes.length > 0 && <Segmented value={mode} onChange={setMode} options={[{ id: 'append', label: 'Add after existing scenes' }, { id: 'replace', label: 'Replace the script' }]} />}
        <div className="grow" />
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn kind="primary" icon="plus" onClick={go} disabled={!text.trim()}>Add</Btn>
      </div>
    </Modal>
  );
}

// One click: the AI drafts the whole film (bible, sets, blocking, shots) in the background; you refine it shot by shot
function PrepareBtn() {
  const preparing = useStore((s) => s.preparing);
  const toast = useStore((s) => s.toast);
  const ready = aiReady();
  const go = async () => {
    toast('Preparing your film in the background: story bible, sets, blocking and a first shot plan for every scene. Keep working; the status bar shows where it is.', 'info');
    try { const n = await prepareFilm(); toast(`Your film is drafted: ${n} new shot${n === 1 ? '' : 's'}. Open Shots, Direct shot by shot to change anything.`, 'good'); }
    catch (e) { toast(e.message, 'error'); }
  };
  return <Btn kind="ai" icon="sparkle" disabled={!ready || preparing} onClick={go} title={ready ? 'The AI drafts everything (story bible, sets, blocking, shots for every scene) so you start from a full first version and only change what you want' : 'Set up an AI engine in Settings first'}>{preparing ? 'Preparing...' : 'Prepare my film'}</Btn>;
}

export default function ScriptView() {
  const project = useStore((s) => s.project);
  const setView = useStore((s) => s.setView);
  const toast = useStore((s) => s.toast);
  const [sel, setSel] = useState(null);
  const [paste, setPaste] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const scene = project.scenes.find((s) => s.id === sel) || project.scenes[0];

  const loadFile = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const scenes = await scenesFromFile(file);
      if (!scenes.length) throw new Error('No scenes found in this file.');
      const replace = !project.scenes.length || window.confirm(`Replace the current script with "${file.name}"?\n\nOK = replace, Cancel = add its scenes at the end.`);
      update((d) => {
        if (replace) {
          d.scenes = scenes; d.shots = []; d.layouts = {}; d.bible = { characters: [], locations: [], costumes: [] };
          d.source = file.name;
          if (d.name === 'Untitled Film') d.name = file.name.replace(/\.[^.]+$/, '');
        } else {
          const n = d.scenes.length;
          d.scenes.push(...scenes.map((s, i) => ({ ...s, number: n + i + 1 })));
        }
      });
      toast(`Imported ${scenes.length} scenes from ${file.name}`, 'good');
    } catch (e) { toast(`Import failed: ${e.message}`, 'error'); }
    setBusy(false);
  };
  const importClick = async () => loadFile(await api.openScriptFile());
  const onDrop = async (e) => {
    e.preventDefault(); setOver(false);
    const f = e.dataTransfer.files[0];
    if (!f) return;
    const ext = f.name.split('.').pop().toLowerCase();
    if (ext === 'pdf') {
      const buf = new Uint8Array(await f.arrayBuffer());
      let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      loadFile({ name: f.name, ext, base64: btoa(bin) });
    } else loadFile({ name: f.name, ext, text: await f.text() });
  };

  const move = (id, dir) => update((d) => {
    const i = d.scenes.findIndex((s) => s.id === id); const j = i + dir;
    if (j < 0 || j >= d.scenes.length) return;
    [d.scenes[i], d.scenes[j]] = [d.scenes[j], d.scenes[i]];
    d.scenes.forEach((s, k) => (s.number = k + 1));
  });
  const del = (id) => {
    if (!window.confirm('Delete this scene and its shots?')) return;
    update((d) => { d.scenes = d.scenes.filter((s) => s.id !== id); d.shots = d.shots.filter((s) => s.sceneId !== id); d.scenes.forEach((s, k) => (s.number = k + 1)); });
  };
  const saveEdit = () => {
    update((d) => {
      const sc = d.scenes.find((s) => s.id === scene.id);
      const els = parseFountain(draft);
      const h = els[0]?.type === 'heading' ? els.shift().text : sc.heading;
      Object.assign(sc, { heading: h, ...parseHeading(h), elements: els });
      finalizeScene(sc);
    });
    setEditing(false);
  };

  if (!project.scenes.length) {
    return (
      <div className="page">
        <h1>Script</h1>
        <p className="sub">Start with your screenplay. Import a file, or paste it in whole or one scene at a time.</p>
        <div className={`dropzone ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
          <Icon name="script" size={40} stroke={1.3} />
          <h2 style={{ margin: '10px 0 4px' }}>Drop your script here</h2>
          <p className="muted" style={{ margin: '0 0 18px' }}>PDF, Fountain, Final Draft (.fdx) or plain text</p>
          <div className="row" style={{ justifyContent: 'center' }}>
            <Btn kind="primary" icon="open" onClick={importClick} disabled={busy}>{busy ? 'Reading...' : 'Import script file'}</Btn>
            <Btn icon="copy" onClick={() => setPaste(true)}>Paste script or a scene</Btn>
          </div>
        </div>
        {paste && <PasteModal onClose={() => setPaste(false)} />}
      </div>
    );
  }

  const shotCount = (id) => project.shots.filter((s) => s.sceneId === id).length;
  return (
    <div className="page" onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
      <div className="row" style={{ marginBottom: 16 }}>
        <div className="grow">
          <h1>Script</h1>
          <p className="sub" style={{ margin: 0 }}>{project.scenes.length} scenes{project.source ? ` from ${project.source}` : ''}. Click a scene to read or edit it.</p>
        </div>
        <Btn icon="open" onClick={importClick} disabled={busy}>Import file</Btn>
        <Btn icon="plus" onClick={() => setPaste(true)}>Paste scene(s)</Btn>
        <PrepareBtn />
        <Btn kind="primary" icon="direction" onClick={() => setView('direction')}>Next: Direction</Btn>
      </div>
      <div className="scenes">
        <div className="scenelist">
          {project.scenes.map((s) => (
            <div key={s.id} className={`sceneitem ${scene?.id === s.id ? 'on' : ''}`} onClick={() => { setSel(s.id); setEditing(false); }}>
              <div className="h">{s.number}. {s.heading}</div>
              <div className="m">{(s.characterNames || []).slice(0, 4).join(', ') || 'No dialogue'} · {shotCount(s.id)} shots</div>
            </div>
          ))}
        </div>
        {scene && (
          <div>
            <div className="row" style={{ marginBottom: 10 }}>
              <b className="grow">Scene {scene.number}</b>
              {editing ? (<><Btn sm onClick={() => setEditing(false)}>Cancel</Btn><Btn sm kind="primary" icon="check" onClick={saveEdit}>Save scene</Btn></>) : (
                <>
                  <Btn sm icon="up" onClick={() => move(scene.id, -1)} title="Move up" />
                  <Btn sm icon="down" onClick={() => move(scene.id, 1)} title="Move down" />
                  <Btn sm icon="script" onClick={() => { setDraft(`${scene.heading}\n\n${scene.text}`); setEditing(true); }}>Edit text</Btn>
                  <Btn sm kind="danger" icon="trash" onClick={() => del(scene.id)} />
                </>
              )}
            </div>
            {editing
              ? <textarea className="inp" style={{ minHeight: '62vh', fontFamily: 'var(--mono)', fontSize: 13 }} value={draft} onChange={(e) => setDraft(e.target.value)} />
              : <Screenplay scene={scene} />}
          </div>
        )}
      </div>
      {paste && <PasteModal onClose={() => setPaste(false)} />}
    </div>
  );
}
