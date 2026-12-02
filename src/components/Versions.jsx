import { useState } from 'react';
import { useStore } from '../store.js';
import { Btn, Modal } from './ui.jsx';
import { saveSnapshot, restoreSnapshot, deleteSnapshot } from '../ai/review.js';
import { useFrame, shotFrameArgs } from '../three/thumbs.js';

function SnapThumb({ project, snap }) {
  const shot = snap.shots[0];
  const p2 = shot ? { ...project, layouts: { ...project.layouts, [snap.sceneId]: snap.layout || project.layouts[snap.sceneId] } } : null;
  const url = useFrame(shot ? shotFrameArgs(p2, shot, 'start', 220) : null);
  return url ? <img src={url} alt="" style={{ width: 160, borderRadius: 6, display: 'block' }} /> : <div style={{ width: 160, height: 90, background: '#000', borderRadius: 6 }} />;
}

export function VersionsDialog({ sceneId, onClose }) {
  const project = useStore((s) => s.project);
  const toast = useStore((s) => s.toast);
  const [name, setName] = useState('');
  const scene = project.scenes.find((s) => s.id === sceneId);
  const snaps = (project.snapshots || []).filter((s) => s.sceneId === sceneId).slice().reverse();
  return (
    <Modal title={`Versions of scene ${scene?.number}`} onClose={onClose} width={760}>
      <p className="small muted" style={{ marginTop: 0 }}>Save the scene's blocking, shots, camera, animation and lighting as a version, try something different, and switch back any time. Restoring first saves what's there now, so nothing is lost.</p>
      <div className="row" style={{ marginBottom: 12 }}>
        <input className="inp grow" placeholder="Name, e.g. 'tense standoff' or 'wide and slow'" value={name} onChange={(e) => setName(e.target.value)} />
        <Btn kind="primary" icon="save" onClick={() => { saveSnapshot(sceneId, name.trim()); setName(''); toast('Version saved', 'good'); }}>Save current version</Btn>
      </div>
      {!snaps.length && <p className="small dim">No versions yet.</p>}
      {snaps.map((s) => (
        <div key={s.id} className="row" style={{ padding: '8px 0', borderTop: '1px solid var(--line)', flexWrap: 'nowrap' }}>
          <SnapThumb project={project} snap={s} />
          <div className="grow"><b>{s.name}</b><div className="small dim">{new Date(s.createdAt).toLocaleString()} · {s.shots.length} shots</div></div>
          <Btn sm onClick={() => { restoreSnapshot(s.id); toast(`Restored "${s.name}"`, 'good'); }}>Restore</Btn>
          <Btn sm kind="ghost danger" icon="trash" onClick={() => deleteSnapshot(s.id)} />
        </div>
      ))}
    </Modal>
  );
}
