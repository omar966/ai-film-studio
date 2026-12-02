// Location set editor: floor plan with draggable set dressing, room size, live 3D preview, rebuild from photos.
import { useEffect, useRef, useState } from 'react';
import { useStore, update } from '../store.js';
import { Btn, Modal, Icon } from './ui.jsx';
import { useFrame } from '../three/thumbs.js';
import { lookById, PROP_TYPES } from '../film/vocab.js';
import { aiBuildSet, aiBlocking, autoBlockLocation } from '../ai/tasks.js';
import { Segmented } from './ui.jsx';
import { ensureLayout, sceneCharacterIds } from '../film/breakdown.js';
import { autoBlocking } from '../film/camera.js';
import { POSES } from '../three/rig.js';
import { reframe } from '../film/shotOps.js';
import { aiReady, canSee } from '../ai/run.js';
import { titleCase } from '../export/promptBuilder.js';
import { uid } from '../script/parse.js';

const FOOT = { table: [1.6, 0.9], chair: [0.5, 0.5], sofa: [2.1, 0.9], bed: [1.6, 2.1], door: [1.1, 0.12], window: [1.5, 0.1], wall: [4, 0.15], box: [0.8, 0.8], car: [4.2, 1.8], tree: [1.6, 1.6], lamp: [0.4, 0.4], pillar: [0.6, 0.6], counter: [2.4, 0.65], shelf: [1.2, 0.35], desk: [1.4, 0.7], bench: [1.8, 0.4], stairs: [1.2, 2.2], fence: [3.1, 0.1], railing: [3.1, 0.08], rock: [1.6, 1.2], tv: [1.2, 0.08], model: [1.5, 1.5] };

export function SetPreview({ location, width = 520, look, layout = null, viewKey = null, aspect = 16 / 9 }) {
  const project = useStore((s) => s.project);
  const st = location.set || {};
  const ext = (location.intExt || 'INT').startsWith('EXT');
  const w = st.w || 14, d = st.d || 14;
  const span = Math.max(w, d, 6);
  const key = { pos: [span * 0.55, span * 0.75, span * 0.95], target: [0, 0.6, -d * 0.08], lens: 24, roll: 0 };
  const url = useFrame({ scene: { intExt: ext ? 'EXT' : 'INT', time: 'DAY', id: location.id }, layout: layout || { characters: {}, props: [] }, characters: project.bible.characters, look: look || lookById(project.direction.look), aspect, key: viewKey || key, width, set: { ...(location.setModel || {}), room: st.w ? { w: st.w, d: st.d, h: st.h || 3 } : undefined, props: st.props || [] } });
  return url ? <img src={url} alt="" style={{ width: '100%', display: 'block', borderRadius: 8 }} /> : <div className="spin" />;
}

// The 3D set rendered from the photo's own viewpoint, with the photo laid over it
function PhotoCompare({ location, layout }) {
  const photo = (location.refs || []).find((r) => r.id === location.set?.photoRef) || location.refs?.[0];
  const [aspect, setAspect] = useState(null);
  const [mix, setMix] = useState(0.5);
  useEffect(() => { if (!photo) return; const im = new Image(); im.onload = () => setAspect(im.width / im.height); im.src = photo.dataUrl; }, [photo?.id]);
  if (!photo || !location.set?.photoCam) return <p className="small dim">Build the set from photos first: the comparison uses the viewpoint the AI read from the main photo.</p>;
  if (!aspect) return <div className="spin" />;
  return (
    <div className="col" style={{ gap: 8 }}>
      <div style={{ position: 'relative', borderRadius: 8, overflow: 'hidden' }}>
        <SetPreview location={location} width={640} layout={layout} viewKey={location.set.photoCam} aspect={aspect} />
        <img src={photo.dataUrl} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: mix, pointerEvents: 'none' }} />
      </div>
      <label className="row small"><span className="muted">3D set</span><input type="range" min="0" max="1" step="0.01" value={mix} onChange={(e) => setMix(Number(e.target.value))} style={{ flex: 1, accentColor: 'var(--accent)' }} /><span className="muted">Photo</span></label>
      <span className="small dim">Slide between the 3D set and your photo seen from the same viewpoint. Drag pieces on the plan until they line up.</span>
    </div>
  );
}

export function SetEditor({ location, onClose }) {
  const toast = useStore((s) => s.toast);
  const project = useStore((s) => s.project);
  const loc = project.bible.locations.find((l) => l.id === location.id) || location;
  const st = loc.set || { w: 10, d: 8, h: 3, props: [] };
  const ext = (loc.intExt || 'INT').startsWith('EXT');
  const [sel, setSel] = useState(null);
  const [busy, setBusy] = useState(false);
  const scenesHere = project.scenes.filter((s2) => s2.locationId === loc.id);
  const [mode, setMode] = useState('set');
  const [view, setView] = useState(loc.set?.photoCam ? 'compare' : 'overview');
  const [sceneId, setSceneId] = useState(scenesHere[0]?.id || null);
  const layout = sceneId ? project.layouts[sceneId] : null;
  const enterBlocking = (sid) => {
    setMode('block'); setSel(null);
    if (sid && !project.layouts[sid]) update((d) => ensureLayout(d, d.scenes.find((x) => x.id === sid)));
  };
  const setL = (fn, opts) => update((d) => { const L = d.layouts[sceneId]; fn(L); L.blockedBy = 'user'; for (const sh of d.shots.filter((x) => x.sceneId === sceneId)) if (!(sh.camera?.mid || []).length) reframe(d, sh); }, opts);
  const svg = useRef(null);
  const W = ext ? 20 : st.w || 10, D = ext ? 20 : st.d || 8;
  const pad = 1.2, VW = 560, sc = VW / (W + pad * 2), VH = (D + pad * 2) * sc;
  const X = (x) => (x + W / 2 + pad) * sc, Z = (z) => (z + D / 2 + pad) * sc;
  const set = (fn, opts) => update((d) => { const l = d.bible.locations.find((x) => x.id === loc.id); l.set = l.set || { w: ext ? 0 : 10, d: ext ? 0 : 8, h: 3, props: [] }; fn(l.set); }, opts);
  const drag = (e, p, what = 'set') => {
    e.preventDefault(); setSel(what === 'char' ? 'c:' + p.id : p.id);
    useStore.setState((st2) => ({ past: [...st2.past.slice(-80), st2.project], future: [] })); // the whole drag is one undo step
    const r = svg.current.getBoundingClientRect(); const k = VW / r.width;
    const move = (ev) => {
      const x = Math.round((((ev.clientX - r.left) * k) / sc - W / 2 - pad) * 20) / 20, z = Math.round((((ev.clientY - r.top) * k) / sc - D / 2 - pad) * 20) / 20;
      const quiet = { history: false };
      if (what === 'set') set((s) => { const q = s.props.find((y) => y.id === p.id); q.x = x; q.z = z; }, quiet);
      else if (what === 'char') setL((L) => { Object.assign(L.characters[p.id], { x, z }); }, quiet);
      else setL((L) => { const q = L.props.find((y) => y.id === p.id); q.x = x; q.z = z; }, quiet);
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const selP = st.props?.find((p) => p.id === sel);
  const rebuild = async () => {
    setBusy(true);
    try {
      const n = await aiBuildSet(loc.id); toast(n || 'Set built from the photos', 'good');
      const b = await autoBlockLocation(loc.id); if (b) toast(`Re-blocked ${b} scene${b === 1 ? '' : 's'} (scenes you blocked yourself were kept)`, 'good');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const scenes = project.scenes.filter((s) => s.locationId === loc.id);
  return (
    <Modal title={`3D set: ${titleCase(loc.name)}`} onClose={onClose} width={1180}>
      <div className="row" style={{ alignItems: 'flex-start', gap: 16, flexWrap: 'nowrap' }}>
        <div style={{ width: 560, flex: 'none' }}>
          {loc.refs?.length > 0 && !canSee() && <div className="card small" style={{ borderColor: 'var(--bad)', marginBottom: 8, padding: 10 }}>Your current AI engine can't see images, so it can't read the photos and the set will be guessed. Switch to Claude Code, Codex or Gemini CLI in the top bar.</div>}
          {loc.set && loc.refs?.length > 0 && loc.set.seen === false && <div className="card small" style={{ borderColor: 'var(--accent)', marginBottom: 8, padding: 10 }}>This set was built without the AI seeing the photos. Rebuild it with an engine that can see images.</div>}
          <label className="lbl">What matters here (the AI treats this as top priority)</label>
          <textarea className="inp" rows={2} style={{ marginBottom: 8 }} value={loc.focus || ''} placeholder="e.g. Door on the right is where Noor enters. The table is the centre of the action. The window matters for the light."
            onChange={(e) => update((d) => { d.bible.locations.find((x) => x.id === loc.id).focus = e.target.value; }, { history: false })} />
          <div className="row" style={{ marginBottom: 8 }}>
            <Segmented value={mode} onChange={(m2) => (m2 === 'block' ? enterBlocking(sceneId) : (setMode('set'), setSel(null)))} options={[{ id: 'set', label: 'Set dressing' }, { id: 'block', label: `Blocking${scenesHere.length ? ` (${scenesHere.length} scene${scenesHere.length > 1 ? 's' : ''})` : ''}` }]} />
            {mode === 'block' && <select className="inp" style={{ width: 260 }} value={sceneId || ''} onChange={(e) => { setSceneId(e.target.value); enterBlocking(e.target.value); }}>{scenesHere.map((x) => <option key={x.id} value={x.id}>{x.number}. {x.heading}{project.layouts[x.id]?.blockedBy === 'user' ? ' (yours)' : project.layouts[x.id]?.blockedBy === 'ai' ? ' (AI)' : ''}</option>)}</select>}
          </div>
          <div className="row" style={{ marginBottom: 8, display: mode === 'set' ? 'flex' : 'none' }}>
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
            {[...(st.props || []).map((p) => ({ ...p, _w: 'set' })), ...(mode === 'block' ? (layout?.props || []).map((p) => ({ ...p, _w: 'prop' })) : [])].map((p) => {
              const [fw, fd] = FOOT[p.type] || [1, 1];
              const fixed = mode === 'block' && p._w === 'set';
              return (
                <g key={p.id} opacity={fixed ? 0.55 : 1} transform={`translate(${X(p.x)} ${Z(p.z)}) rotate(${(-(p.rot || 0) * 180) / Math.PI})`} onPointerDown={(e) => !fixed && drag(e, p, p._w)} style={{ cursor: fixed ? 'default' : 'move' }}>
                  <rect x={(-fw / 2) * sc} y={(-fd / 2) * sc} width={fw * sc} height={Math.max(4, fd * sc)} rx="3" fill={sel === p.id ? '#f5b54455' : '#3a4560'} stroke={sel === p.id ? '#f5b544' : '#7b88a8'} />
                  <line x1="0" y1="0" x2="0" y2={Math.max(8, (fd / 2) * sc + 6)} stroke={sel === p.id ? '#f5b544' : '#7b88a8'} strokeWidth="2" />
                  <text y="4" fontSize="9.5" fill="#dfe4ee" textAnchor="middle" style={{ pointerEvents: 'none' }} transform={`rotate(${((p.rot || 0) * 180) / Math.PI})`}>{(() => { const t = p.label || PROP_TYPES.find((x) => x.id === p.type)?.label || p.type; return t.length > 16 ? t.slice(0, 15) + '…' : t; })()}</text>
                  <title>{p.label || p.type}</title>
                </g>
              );
            })}
            {mode === 'block' && Object.entries(layout?.characters || {}).map(([id, c]) => {
              const ch = project.bible.characters.find((x) => x.id === id); if (!ch) return null;
              const on = sel === 'c:' + id; const r = 0.28 * sc;
              return (
                <g key={id} transform={`translate(${X(c.x)} ${Z(c.z)})`} onPointerDown={(e) => drag(e, { id }, 'char')} style={{ cursor: 'move' }}>
                  <line x1="0" y1="0" x2={Math.sin(c.rot || 0) * r * 2} y2={Math.cos(c.rot || 0) * r * 2} stroke={ch.color} strokeWidth="3" />
                  <circle r={r} fill={ch.color} stroke={on ? '#fff' : '#000'} strokeWidth={on ? 3 : 1.5} />
                  <text y={-r - 5} fontSize="11.5" fill={ch.color} textAnchor="middle" fontWeight="700" style={{ pointerEvents: 'none' }}>{titleCase(ch.name)}{c.pose && c.pose !== 'stand' ? ` · ${c.pose}` : ''}</text>
                </g>
              );
            })}
          </svg>
          {mode === 'block' && <BlockTools project={project} sceneId={sceneId} sel={sel} setSel={setSel} setL={setL} />}
          {mode === 'set' && <div className="row" style={{ marginTop: 8 }}>
            <select className="btn sm" value="" onChange={(e) => e.target.value && set((s) => { s.props.push({ id: uid('sp'), type: e.target.value, x: 0, z: 0, rot: 0, scale: 1 }); })} style={{ width: 130 }}>
              <option value="">+ Add piece</option>{PROP_TYPES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            {selP && <>
              <Btn sm icon="rotate" onClick={() => set((s) => { const q = s.props.find((y) => y.id === sel); q.rot = +((q.rot || 0) + Math.PI / 4).toFixed(4); })}>Turn 45°</Btn>
              <Btn sm onClick={() => set((s) => { const q = s.props.find((y) => y.id === sel); q.rot = +((q.rot || 0) + Math.PI / 2).toFixed(4); })}>Turn 90°</Btn>
              <Btn sm kind="ghost danger" icon="trash" onClick={() => { set((s) => { s.props = s.props.filter((y) => y.id !== sel); }); setSel(null); }}>Delete</Btn>
            </>}
            <span className="small dim">Drag pieces on the plan. The short line shows which way a piece faces.</span>
          </div>}
        </div>
        <div className="col grow" style={{ gap: 12, minWidth: 0 }}>
          <Segmented value={view} onChange={setView} options={[{ id: 'overview', label: '3D overview' }, { id: 'compare', label: 'Compare with photo' }]} />
          {view === 'overview' ? <SetPreview location={loc} width={600} layout={mode === 'block' ? layout : null} /> : <PhotoCompare location={loc} layout={mode === 'block' ? layout : null} />}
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

// Blocking tools for one scene inside its location
function BlockTools({ project, sceneId, sel, setSel, setL }) {
  const toast = useStore((s) => s.toast);
  const library = useStore((s) => s.library);
  const [busy, setBusy] = useState(false);
  const scene = project.scenes.find((x) => x.id === sceneId);
  const L = project.layouts[sceneId];
  if (!scene || !L) return <p className="small dim">This location has no scenes yet.</p>;
  const cid = sel?.startsWith('c:') ? sel.slice(2) : null;
  const c = cid && L.characters[cid];
  const ch = cid && project.bible.characters.find((x) => x.id === cid);
  const propSel = !cid && (L.props || []).find((p) => p.id === sel);
  const missing = sceneCharacterIds(project, scene).filter((id) => !L.characters[id]);
  const ai = async () => { setBusy(true); try { const n = await aiBlocking(sceneId, library); toast(n ? `Blocked: ${n}` : 'Scene blocked', 'good'); } catch (e) { toast(e.message, 'error'); } setBusy(false); };
  const quick = () => setL((Lx) => { const pos = autoBlocking(Object.keys(Lx.characters)); for (const [id, p] of Object.entries(pos)) Lx.characters[id] = { ...Lx.characters[id], ...p }; });
  const turnTo = (other) => setL((Lx) => { const a = Lx.characters[cid], b = Lx.characters[other]; a.rot = +Math.atan2(b.x - a.x, b.z - a.z).toFixed(4); });
  return (
    <div className="col" style={{ gap: 8, marginTop: 8 }}>
      <textarea className="inp" rows={2} value={L.notes || ''} placeholder={`What matters in scene ${scene.number}, e.g. "she must be near the door to leave fast; he never stands up"`}
        onChange={(e) => update((d) => { d.layouts[sceneId].notes = e.target.value; }, { history: false })} />
      <div className="row">
        <Btn sm kind="ai" icon="sparkle" disabled={busy || !aiReady()} onClick={ai}>{busy ? 'Blocking...' : 'Auto-block with AI'}</Btn>
        <Btn sm icon="bolt" onClick={quick}>Quick arrange</Btn>
        <select className="btn sm" value="" onChange={(e) => e.target.value && setL((Lx) => { Lx.props = Lx.props || []; Lx.props.push({ id: uid('pr'), type: e.target.value, x: 0, z: 0.5, rot: 0, scale: 1 }); })} style={{ width: 150 }}>
          <option value="">+ Scene prop</option>{PROP_TYPES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        {missing.map((id) => { const x = project.bible.characters.find((y) => y.id === id); return x && <Btn sm key={id} onClick={() => setL((Lx) => { Lx.characters[id] = { x: 0, z: 1, rot: 0, pose: 'stand' }; })}>+ {titleCase(x.name)}</Btn>; })}
      </div>
      {c && ch && (
        <div className="card" style={{ padding: 10 }}>
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <b style={{ color: ch.color }} className="grow">{titleCase(ch.name)}</b>
            <Btn sm onClick={() => setL((Lx) => { Lx.characters[cid].rot = +((Lx.characters[cid].rot || 0) + Math.PI / 4).toFixed(4); })}>Turn 45°</Btn>
            <Btn sm onClick={() => setL((Lx) => { Lx.characters[cid].rot = +((Lx.characters[cid].rot || 0) + Math.PI).toFixed(4); })}>Turn around</Btn>
            <Btn sm kind="ghost danger" icon="trash" onClick={() => { setL((Lx) => { delete Lx.characters[cid]; }); setSel(null); }} title="Remove from this scene" />
          </div>
          <div className="row small" style={{ marginTop: 6 }}>
            <span className="muted">Face</span>
            {Object.keys(L.characters).filter((id) => id !== cid).map((id) => { const o = project.bible.characters.find((y) => y.id === id); return o && <button key={id} className="chip" style={{ padding: '1px 8px', fontSize: 11 }} onClick={() => turnTo(id)}>{titleCase(o.name)}</button>; })}
            <button className="chip" style={{ padding: '1px 8px', fontSize: 11 }} onClick={() => setL((Lx) => { Lx.characters[cid].rot = 0; })}>Camera</button>
          </div>
          <div className="chips" style={{ marginTop: 6, gap: 4 }}>
            {POSES.map((p) => <button key={p.id} className={`chip ${(c.pose || 'stand') === p.id ? 'on' : ''}`} style={{ padding: '1px 8px', fontSize: 11 }} onClick={() => setL((Lx) => { Lx.characters[cid].pose = p.id; })}>{p.label}</button>)}
          </div>
        </div>
      )}
      {propSel && (
        <div className="row">
          <Btn sm icon="rotate" onClick={() => setL((Lx) => { const q = Lx.props.find((y) => y.id === sel); q.rot = +((q.rot || 0) + Math.PI / 4).toFixed(4); })}>Turn 45°</Btn>
          <Btn sm kind="ghost danger" icon="trash" onClick={() => { setL((Lx) => { Lx.props = Lx.props.filter((y) => y.id !== sel); }); setSel(null); }}>Delete prop</Btn>
        </div>
      )}
      <span className="small dim">Drag people and scene props on the plan. Faded pieces belong to the set (edit them in Set dressing). Every shot of this scene re-frames to your blocking; scenes you block by hand are never overwritten by auto-blocking.</span>
    </div>
  );
}
