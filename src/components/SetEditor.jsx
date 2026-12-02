// Location set editor: floor plan with draggable set dressing, room size, live 3D preview, rebuild from photos.
import { useRef, useState } from 'react';
import { useStore, update } from '../store.js';
import { Btn, Modal, Icon } from './ui.jsx';
import { useFrame } from '../three/thumbs.js';
import { lookById, PROP_TYPES } from '../film/vocab.js';
import { aiBuildSet } from '../ai/tasks.js';
import { aiReady, canSee } from '../ai/run.js';
import { titleCase } from '../export/promptBuilder.js';
import { uid } from '../script/parse.js';

const FOOT = { table: [1.6, 0.9], chair: [0.5, 0.5], sofa: [2.1, 0.9], bed: [1.6, 2.1], door: [1.1, 0.12], window: [1.5, 0.1], wall: [4, 0.15], box: [0.8, 0.8], car: [4.2, 1.8], tree: [1.6, 1.6], lamp: [0.4, 0.4], pillar: [0.6, 0.6], counter: [2.4, 0.65], shelf: [1.2, 0.35], desk: [1.4, 0.7], bench: [1.8, 0.4], stairs: [1.2, 2.2], fence: [3.1, 0.1], railing: [3.1, 0.08], rock: [1.6, 1.2], tv: [1.2, 0.08], model: [1.5, 1.5] };

export function SetPreview({ location, width = 520, look }) {
  const project = useStore((s) => s.project);
  const st = location.set || {};
  const ext = (location.intExt || 'INT').startsWith('EXT');
  const w = st.w || 14, d = st.d || 14;
  const span = Math.max(w, d, 6);
  const key = { pos: [span * 0.55, span * 0.75, span * 0.95], target: [0, 0.6, -d * 0.08], lens: 24, roll: 0 };
  const url = useFrame({ scene: { intExt: ext ? 'EXT' : 'INT', time: 'DAY', id: location.id }, layout: { characters: {}, props: [] }, characters: [], look: look || lookById(project.direction.look), aspect: 16 / 9, key, width, set: { ...(location.setModel || {}), room: st.w ? { w: st.w, d: st.d, h: st.h || 3 } : undefined, props: st.props || [] } });
  return url ? <img src={url} alt="" style={{ width: '100%', display: 'block', borderRadius: 8 }} /> : <div className="spin" />;
}

export function SetEditor({ location, onClose }) {
  const toast = useStore((s) => s.toast);
  const project = useStore((s) => s.project);
  const loc = project.bible.locations.find((l) => l.id === location.id) || location;
  const st = loc.set || { w: 10, d: 8, h: 3, props: [] };
  const ext = (loc.intExt || 'INT').startsWith('EXT');
  const [sel, setSel] = useState(null);
  const [busy, setBusy] = useState(false);
  const svg = useRef(null);
  const W = ext ? 20 : st.w || 10, D = ext ? 20 : st.d || 8;
  const pad = 1.2, VW = 560, sc = VW / (W + pad * 2), VH = (D + pad * 2) * sc;
  const X = (x) => (x + W / 2 + pad) * sc, Z = (z) => (z + D / 2 + pad) * sc;
  const set = (fn) => update((d) => { const l = d.bible.locations.find((x) => x.id === loc.id); l.set = l.set || { w: ext ? 0 : 10, d: ext ? 0 : 8, h: 3, props: [] }; fn(l.set); });
  const drag = (e, p) => {
    e.preventDefault(); setSel(p.id);
    const r = svg.current.getBoundingClientRect(); const k = VW / r.width;
    const move = (ev) => {
      const x = ((ev.clientX - r.left) * k) / sc - W / 2 - pad, z = ((ev.clientY - r.top) * k) / sc - D / 2 - pad;
      set((s) => { const q = s.props.find((y) => y.id === p.id); q.x = Math.round(x * 20) / 20; q.z = Math.round(z * 20) / 20; });
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const selP = st.props?.find((p) => p.id === sel);
  const rebuild = async () => {
    setBusy(true);
    try { const n = await aiBuildSet(loc.id); toast(n || 'Set built from the photos', 'good'); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const scenes = project.scenes.filter((s) => s.locationId === loc.id);
  return (
    <Modal title={`3D set: ${titleCase(loc.name)}`} onClose={onClose} width={1180}>
      <div className="row" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'nowrap' }}>
        <div style={{ width: 560, flex: 'none' }}>
          <div className="row" style={{ marginBottom: 8 }}>
            {!ext && <>
              <span className="small muted">Room</span>
              {[['w', 'width'], ['d', 'depth'], ['h', 'height']].map(([k, l]) => (
                <label key={k} className="row small" style={{ gap: 4 }}>{l}<input className="inp" type="number" step="0.5" min="2" max="60" style={{ width: 64, padding: '3px 6px' }} value={st[k] || (k === 'h' ? 3 : 10)} onChange={(e) => set((s) => { s[k] = Number(e.target.value) || 3; })} />m</label>
              ))}
            </>}
            {ext && <span className="small muted">Exterior: open ground. The grid is 1 m.</span>}
          </div>
          <svg ref={svg} viewBox={`0 0 ${VW} ${VH}`} style={{ width: '100%', background: '#0e1118', borderRadius: 10, border: '1px solid var(--line)', touchAction: 'none' }} onPointerDown={(e) => e.target === svg.current && setSel(null)}>
            {Array.from({ length: Math.ceil(W + pad * 2) + 1 }, (_, i) => <line key={'x' + i} x1={i * sc} y1={0} x2={i * sc} y2={VH} stroke="#1a2030" />)}
            {Array.from({ length: Math.ceil(D + pad * 2) + 1 }, (_, i) => <line key={'z' + i} x1={0} y1={i * sc} x2={VW} y2={i * sc} stroke="#1a2030" />)}
            {!ext && <rect x={X(-W / 2)} y={Z(-D / 2)} width={W * sc} height={D * sc} fill="#1b2130" stroke="#8b93a7" strokeWidth="3" strokeDasharray={`${W * sc + D * sc * 2} ${W * sc}`} />}
            {!ext && <text x={X(0)} y={Z(D / 2) + 18} fill="#6b7487" fontSize="11" textAnchor="middle">open side, toward the camera</text>}
            {(st.props || []).map((p) => {
              const [fw, fd] = FOOT[p.type] || [1, 1];
              return (
                <g key={p.id} transform={`translate(${X(p.x)} ${Z(p.z)}) rotate(${(-(p.rot || 0) * 180) / Math.PI})`} onPointerDown={(e) => drag(e, p)} style={{ cursor: 'move' }}>
                  <rect x={(-fw / 2) * sc} y={(-fd / 2) * sc} width={fw * sc} height={Math.max(4, fd * sc)} rx="3" fill={sel === p.id ? '#f5b54455' : '#3a4560'} stroke={sel === p.id ? '#f5b544' : '#7b88a8'} />
                  <line x1="0" y1="0" x2="0" y2={Math.max(8, (fd / 2) * sc + 6)} stroke={sel === p.id ? '#f5b544' : '#7b88a8'} strokeWidth="2" />
                  <text y="4" fontSize="10.5" fill="#dfe4ee" textAnchor="middle" style={{ pointerEvents: 'none' }} transform={`rotate(${((p.rot || 0) * 180) / Math.PI})`}>{PROP_TYPES.find((t) => t.id === p.type)?.label || p.type}</text>
                </g>
              );
            })}
          </svg>
          <div className="row" style={{ marginTop: 8 }}>
            <select className="btn sm" value="" onChange={(e) => e.target.value && set((s) => { s.props.push({ id: uid('sp'), type: e.target.value, x: 0, z: 0, rot: 0, scale: 1 }); })} style={{ width: 130 }}>
              <option value="">+ Add piece</option>{PROP_TYPES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            {selP && <>
              <Btn sm icon="rotate" onClick={() => set((s) => { const q = s.props.find((y) => y.id === sel); q.rot = +((q.rot || 0) + Math.PI / 4).toFixed(4); })}>Turn 45°</Btn>
              <Btn sm onClick={() => set((s) => { const q = s.props.find((y) => y.id === sel); q.rot = +((q.rot || 0) + Math.PI / 2).toFixed(4); })}>Turn 90°</Btn>
              <Btn sm kind="ghost danger" icon="trash" onClick={() => { set((s) => { s.props = s.props.filter((y) => y.id !== sel); }); setSel(null); }}>Delete</Btn>
            </>}
            <span className="small dim">Drag pieces on the plan. The short line shows which way a piece faces.</span>
          </div>
        </div>
        <div className="col grow" style={{ gap: 12, minWidth: 0 }}>
          <SetPreview location={loc} width={600} />
          <div className="row">
            <Btn kind="ai" icon="sparkle" disabled={busy || !aiReady()} onClick={rebuild}>{busy ? 'Reading the photos...' : loc.set ? 'Rebuild from photos' : 'Build from photos'}</Btn>
            <span className="small dim">{loc.refs?.length ? `${loc.refs.length} photo${loc.refs.length > 1 ? 's' : ''}` : 'No photos yet: the AI designs it from the script'}{loc.refs?.length && !canSee() ? '. Your AI engine cannot see images.' : ''}</span>
          </div>
          {loc.refs?.length > 0 && <div className="row" style={{ gap: 6 }}>{loc.refs.map((r) => <img key={r.id} src={r.dataUrl} alt="" style={{ height: 70, borderRadius: 6 }} />)}</div>}
          {loc.set?.notes && <p className="small muted" style={{ margin: 0 }}>AI notes: {loc.set.notes}</p>}
          <p className="small dim" style={{ margin: 0 }}>Used by {scenes.length} scene{scenes.length === 1 ? '' : 's'}: {scenes.map((s) => s.number).join(', ') || '-'}. Every shot, blocking and AI direction in these scenes plays out inside this set.</p>
        </div>
      </div>
    </Modal>
  );
}
