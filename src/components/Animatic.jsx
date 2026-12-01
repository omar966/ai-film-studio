import { useRef, useState } from 'react';
import { useStore } from '../store.js';
import { api } from '../api.js';
import { Btn, Modal, Segmented } from './ui.jsx';
import { renderAnimatic } from '../export/animatic.js';

export function AnimaticDialog({ onClose, shotId, sceneId: initialScene }) {
  const project = useStore((s) => s.project);
  const toast = useStore((s) => s.toast);
  const [scope, setScope] = useState(shotId ? 'shot' : initialScene ? 'scene' : 'all');
  const [sceneId, setSceneId] = useState(initialScene || project.scenes[0]?.id);
  const [height, setHeight] = useState(720);
  const [fps, setFps] = useState(24);
  const [burnIn, setBurnIn] = useState(true);
  const [subtitles, setSubtitles] = useState(true);
  const [cards, setCards] = useState(true);
  const [progress, setProgress] = useState(null);
  const cancel = useRef(false);
  const shots = scope === 'shot' ? project.shots.filter((s) => s.id === shotId) : scope === 'scene' ? project.shots.filter((s) => s.sceneId === sceneId) : project.shots;
  const secs = shots.reduce((n, s) => n + (s.duration || 5), 0);
  const go = async () => {
    cancel.current = false; setProgress(0);
    try {
      const r = await renderAnimatic(project, shots, { height, fps, burnIn, subtitles, cards: cards && scope !== 'shot' }, setProgress, () => cancel.current);
      const name = `${project.name}${scope === 'shot' ? ' - shot ' + shots[0].number : scope === 'scene' ? ' - scene ' + project.scenes.find((s) => s.id === sceneId)?.number : ''} animatic.${r.ext}`;
      const path = await api.saveBinary({ data: new Uint8Array(r.data), defaultName: name, filters: [{ name: 'Video', extensions: [r.ext] }] });
      if (path) toast(`Animatic saved (${r.width}x${r.height}, ${r.seconds.toFixed(1)}s, ${r.ext.toUpperCase()})`, 'good');
      onClose();
    } catch (e) { toast(e.message === 'Cancelled' ? 'Animatic cancelled' : `Animatic failed: ${e.message}`, e.message === 'Cancelled' ? 'info' : 'error'); setProgress(null); }
  };
  return (
    <Modal title="Export animatic" onClose={() => { cancel.current = true; onClose(); }} width={620}>
      <div className="col" style={{ gap: 14 }}>
        <div>
          <label className="lbl">What to render</label>
          <Segmented value={scope} onChange={setScope} options={[{ id: 'all', label: 'Whole film' }, { id: 'scene', label: 'One scene' }, ...(shotId ? [{ id: 'shot', label: 'This shot' }] : [])]} />
          {scope === 'scene' && <select className="inp" style={{ marginTop: 8 }} value={sceneId} onChange={(e) => setSceneId(e.target.value)}>{project.scenes.map((s) => <option key={s.id} value={s.id}>{s.number}. {s.heading}</option>)}</select>}
        </div>
        <div className="row" style={{ gap: 24 }}>
          <div><label className="lbl">Resolution</label><Segmented value={height} onChange={setHeight} options={[{ id: 480, label: '480p' }, { id: 720, label: '720p' }, { id: 1080, label: '1080p' }]} /></div>
          <div><label className="lbl">Frame rate</label><Segmented value={fps} onChange={setFps} options={[{ id: 24, label: '24' }, { id: 25, label: '25' }, { id: 30, label: '30' }]} /></div>
        </div>
        <div className="col" style={{ gap: 6 }}>
          <label className="row small"><input type="checkbox" checked={burnIn} onChange={(e) => setBurnIn(e.target.checked)} /> Shot number and timecode</label>
          <label className="row small"><input type="checkbox" checked={subtitles} onChange={(e) => setSubtitles(e.target.checked)} /> Dialogue subtitles</label>
          {scope !== 'shot' && <label className="row small"><input type="checkbox" checked={cards} onChange={(e) => setCards(e.target.checked)} /> Scene title cards (1 second)</label>}
        </div>
        <div className="small muted">{shots.length} shots · {secs}s of film. Camera moves, character animation and lighting are all rendered.</div>
        {progress != null ? (
          <div className="col" style={{ gap: 8 }}>
            <div className="meter"><i style={{ width: `${Math.round(progress * 100)}%` }} /></div>
            <div className="row"><span className="small muted grow">Rendering... {Math.round(progress * 100)}%</span><Btn onClick={() => { cancel.current = true; }}>Cancel</Btn></div>
          </div>
        ) : (
          <div className="row"><div className="grow" /><Btn onClick={onClose}>Close</Btn><Btn kind="primary" icon="film" disabled={!shots.length} onClick={go}>Render video</Btn></div>
        )}
      </div>
    </Modal>
  );
}
