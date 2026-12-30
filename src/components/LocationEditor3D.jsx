// Full-screen 3D location editor: move / turn / scale set pieces, add new ones, sculpt and paint the ground,
// and project photos or AI-painted views onto the set (camera projection).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, update } from '../store.js';
import { Btn, Icon } from './ui.jsx';
import { LocEditor } from '../three/locEditor.js';
import { lookById, PROP_TYPES } from '../film/vocab.js';
import { GROUNDS, GROUND_IDS, sculptToStore, encodeGrid, LAYER_N, LAYER_SPAN } from '../three/terrain.js';
import { BRUSHES } from '../three/sculpt.js';
import { MAX_PROJECTORS } from '../three/projection.js';
import { renderFrame } from '../three/thumbs.js';
import { paintLocationView, imageReady } from '../ai/media.js';
import { prepImage } from '../script/importer.js';
import { api } from '../api.js';
import { uid } from '../script/parse.js';
import { setExtras } from '../three/lighting.js';
import { TalkDock } from './TalkDock.jsx';
import { locationTalk } from '../talk/locationTalk.js';
import { titleCase } from '../export/promptBuilder.js';

const NOT_PIECES = new Set(['hdri', 'image', 'video', 'character', 'audio', 'mannequin']);
const TOOLS = [
  { id: 'select', label: 'Select', icon: 'move', hint: 'Click a piece to pick it. W move, E turn, R scale' },
  { id: 'place', label: 'Add', icon: 'plus', hint: 'Add pieces and 3D models' },
  { id: 'sculpt', label: 'Sculpt', icon: 'map', hint: 'Shape the ground with brushes' },
  { id: 'paint', label: 'Paint ground', icon: 'wand', hint: 'Paint grass, sand, rock, snow, roads...' },
  { id: 'project', label: 'Project', icon: 'image', hint: 'Throw photos or painted views onto the set' },
];

// the set as the 3D world draws it (like lighting.locationSet, but from the location itself)
const worldSet = (loc) => {
  const st = loc.set || {};
  const bd = loc.backdrop?.mode === 'matched' ? { ...loc.backdrop, keep3d: true } : loc.backdrop || null;
  return { ...(loc.setModel || {}), room: st.w ? { w: st.w, d: st.d, h: st.h || 3.2 } : undefined, props: st.props || [], terrain: st.terrain || null, backdrop: bd, fog: st.fog ?? 1, projectors: st.projectors?.length ? st.projectors : undefined, ...setExtras(st) };
};

export function LocationEditor3D({ locationId, onClose, startCam = null }) {
  const project = useStore((s) => s.project);
  const toast = useStore((s) => s.toast);
  const library = useStore((s) => s.library);
  const loadLibrary = useStore((s) => s.loadLibrary);
  const loc = project.bible.locations.find((l) => l.id === locationId);
  const ext = (loc?.intExt || 'INT').startsWith('EXT');
  const look = lookById(project.direction.look);
  const box = useRef(null);
  const ed = useRef(null);
  const pendingSel = useRef(null);
  const [tool, setToolS] = useState('select');
  const [sel, setSel] = useState(null);
  const [gizmo, setGizmoS] = useState('translate');
  const [brush, setBrushS] = useState({ brush: 'raise', radius: 4, strength: 0.5, ground: 'dirt' });
  const [frame, setFrame] = useState(null);
  const [lens, setLensS] = useState(24);
  const [align, setAlign] = useState(null); // { dataUrl, aspect, opacity }
  const [busy, setBusy] = useState(false);
  const [canPaint, setCanPaint] = useState(false);
  const [placing, setPlacing] = useState(null);
  const fileRef = useRef(null);

  const setS = (fn, opts) => update((d) => { const l = d.bible.locations.find((x) => x.id === locationId); l.set = l.set || { w: ext ? 0 : 10, d: ext ? 0 : 8, h: 3, props: [] }; l.set.props = l.set.props || []; delete l.set.starter; fn(l.set, l); }, opts);

  useEffect(() => {
    loadLibrary(); imageReady().then(setCanPaint);
    const e = new LocEditor(box.current, {
      onSelect: (id) => setSel(id),
      onGizmo: (m) => setGizmoS(m),
      onFrame: (f) => setFrame({ ...f }),
      onTool: (t) => { setToolS(t); setPlacing(null); },
      onBrush: (b) => setBrushS(b),
      onPiece: (id, p) => setS((s) => {
        const q = s.props.find((y) => y.id === id); if (!q) return;
        q.x = p.x; q.z = p.z; q.rot = p.rot;
        if (p.y) q.y = p.y; else delete q.y;
        if (Math.abs(p.scaleFactor - 1) > 1e-3) { if (q.type === 'model') q.size = +((q.size || 1.5) * p.scaleFactor).toFixed(3); else q.scale = +((q.scale || 1) * p.scaleFactor).toFixed(3); }
      }),
      onPlace: (piece, more) => { const id = uid('sp'); if (!more) pendingSel.current = id; setS((s) => { s.props.push({ id, ...piece }); }); if (!more) { setToolS('select'); setPlacing(null); } },
      onDelete: (id) => { setS((s) => { s.props = s.props.filter((y) => y.id !== id); if (s.scatter) s.scatter = s.scatter.filter((y) => y.id !== id); }); e.select(null); },
      onDuplicate: (id) => dup(id),
      onTerrain: (work) => setS((s) => {
        const t = { ...(s.terrain || {}) };
        t.sculpt = { n: work.sculpt.n || LAYER_N, span: work.sculpt.span || LAYER_SPAN, h: sculptToStore(work.sculpt.live) };
        if (work.paint?.live?.some((v) => v)) t.paint = { n: work.paint.n || LAYER_N, span: work.paint.span || LAYER_SPAN, m: encodeGrid(work.paint.live) };
        s.terrain = t;
      }),
    });
    ed.current = e; window.__afsLocEditor = e;
    document.body.classList.add('loced-open'); // other pages' shortcuts stay quiet while the editor is open
    const c0 = startCam || loc?.set?.photoCam;
    if (c0?.pos) { const lens0 = Math.round(Math.min(85, Math.max(12, c0.lens || 24))); e.goTo(c0, lens0); setLensS(lens0); }
    return () => { document.body.classList.remove('loced-open'); e.dispose(); ed.current = null; if (window.__afsLocEditor === e) window.__afsLocEditor = null; };
  }, []);
  useEffect(() => {
    if (!ed.current || !loc) return;
    ed.current.setData({ set: worldSet(loc), look, intExt: ext ? 'EXT' : 'INT' });
    if (pendingSel.current) { ed.current.select(pendingSel.current); pendingSel.current = null; }
  }, [loc, look]);
  const talk = useMemo(() => locationTalk({ locationId, editor: () => ed.current }), [locationId]);
  useEffect(() => { ed.current?.setFrameAspect(tool === 'project' ? align?.aspect || 16 / 9 : null); }, [tool, align?.aspect]);
  if (!loc) return null;

  const st = loc.set || {};
  const selS = (st.scatter || []).find((p) => p.id === sel);
  const selP = (st.props || []).find((p) => p.id === sel);
  const setTool = (t) => { setToolS(t); setPlacing(null); ed.current?.setTool(t === 'project' ? 'select' : t); if (t !== 'project') setAlign(null); };
  const setBrush = (patch) => { const b = { ...brush, ...patch }; setBrushS(b); ed.current?.setBrush(b); };
  const setLens = (mm) => { setLensS(mm); ed.current?.setLens(mm); };
  const place = (spec) => { setToolS('place'); setPlacing(spec); ed.current?.startPlacing(spec); };
  const dup = (id) => {
    const p = (useStore.getState().project.bible.locations.find((l) => l.id === locationId)?.set?.props || []).find((y) => y.id === id); if (!p) return;
    const nid = uid('sp'); pendingSel.current = nid;
    setS((s) => { s.props.push({ ...structuredClone(p), id: nid, x: +(p.x + 0.6).toFixed(2), z: +(p.z + 0.6).toFixed(2) }); });
  };
  const patchSel = (fn) => setS((s) => { const q = s.props.find((y) => y.id === sel); if (q) fn(q); });
  const patchScatter = (fn) => setS((s) => { const q = (s.scatter || []).find((y) => y.id === sel); if (q) fn(q); });
  const pieces = library.filter((m) => !NOT_PIECES.has(m.kind));

  // ---- projection
  const projectors = st.projectors || [];
  const addProjector = (dataUrl, cam, label) => {
    if (projectors.length >= MAX_PROJECTORS) { toast(`Up to ${MAX_PROJECTORS} projected images per location. Remove one first.`, 'error'); return false; }
    setS((s, l) => {
      s.projectors = [...(s.projectors || []), { id: uid('pj'), dataUrl, cam, label, on: true }];
      if (l.backdrop?.mode === 'matched') l.backdrop = null; // the projection replaces the flat photo plate
    });
    return true;
  };
  const photo = st.photoCam ? (loc.refs || []).find((r) => r.id === st.photoRef) || loc.refs?.[0] : null;
  const projectPhoto = () => { if (addProjector(photo.dataUrl, { ...st.photoCam }, 'Location photo')) toast('The photo is projected onto the set from its camera', 'good'); };
  const pickImage = async (file) => {
    if (!file) return;
    const dataUrl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
    const small = await prepImage({ dataUrl, name: file.name, path: null }, 'gen');
    const im = new Image(); im.onload = () => setAlign({ dataUrl: small.dataUrl, aspect: im.width / im.height, opacity: 0.5, label: file.name }); im.src = small.dataUrl;
  };
  const projectAligned = () => { if (addProjector(align.dataUrl, ed.current.viewCam(), align.label)) { setAlign(null); toast('Projected from this view', 'good'); } };
  const paintView = async () => {
    setBusy(true);
    try {
      const cam = ed.current.viewCam();
      const previz = renderFrame({ scene: { intExt: ext ? 'EXT' : 'INT', time: 'DAY', id: loc.id }, layout: { characters: {}, props: [] }, characters: [], look, aspect: 16 / 9, key: { ...cam, roll: 0 }, width: 1024, set: { ...worldSet(loc), projectors: undefined, backdrop: null } });
      const url = await paintLocationView(loc.id, previz);
      if (addProjector(url, cam, 'Painted view')) toast('Painted and projected from this view', 'good');
    } catch (err) { toast(err.message, 'error'); }
    setBusy(false);
  };
  const addGround = () => setS((s) => { s.terrain = { ground: 'grass', roughness: 0.2, features: [], ...(s.terrain || {}) }; });

  const panel = () => {
    if (tool === 'select' && selS) return (
      <div className="col" style={{ gap: 8 }}>
        <b>{selS.label || selS.type}</b>
        {selS.line
          ? <><label className="small muted">One every {(selS.spacing || 4).toFixed(1)} m</label><input type="range" min="0.5" max="20" step="0.5" value={selS.spacing || 4} onChange={(e) => patchScatter((q) => { q.spacing = Number(e.target.value); })} /></>
          : <><label className="small muted">How many: {selS.count}</label><input type="range" min="1" max="400" step="1" value={selS.count || 30} onChange={(e) => patchScatter((q) => { q.count = Number(e.target.value); })} /></>}
        <div className="row" style={{ gap: 4 }}>
          <Btn sm icon="refresh" onClick={() => patchScatter((q) => { q.seed = (q.seed || 1) + 1; })} title="Same amount, other places">Shuffle</Btn>
          <Btn sm kind="ghost danger" icon="trash" onClick={() => { setS((s) => { s.scatter = s.scatter.filter((y) => y.id !== sel); }); ed.current.select(null); }}>Delete</Btn>
        </div>
      </div>
    );
    if (tool === 'select') return selP ? (
      <div className="col" style={{ gap: 8 }}>
        <b>{selP.label || PROP_TYPES.find((x) => x.id === selP.type)?.label || selP.type}</b>
        <div className="row" style={{ gap: 4 }}>
          {[['translate', 'Move', 'W'], ['rotate', 'Turn', 'E'], ['scale', 'Scale', 'R']].map(([m, l, k]) => <Btn key={m} sm kind={gizmo === m ? 'primary' : undefined} onClick={() => ed.current.setGizmo(m)} title={`${l} (${k})`}>{l}</Btn>)}
        </div>
        <div className="row" style={{ gap: 4 }}>
          <Btn sm icon="rotate" onClick={() => patchSel((q) => { q.rot = +((q.rot || 0) + Math.PI / 2).toFixed(4); })}>Turn 90°</Btn>
          {selP.y ? <Btn sm onClick={() => patchSel((q) => { delete q.y; })}>Drop to ground</Btn> : null}
        </div>
        <label className="small muted">Size</label>
        <input type="range" min="0.2" max="4" step="0.05" value={selP.type === 'model' ? (selP.size || 1.5) / 1.5 : selP.scale || 1} onChange={(e) => patchSel((q) => { const v = Number(e.target.value); if (q.type === 'model') q.size = +(v * 1.5).toFixed(3); else q.scale = v; })} />
        <div className="row" style={{ gap: 4 }}>
          <Btn sm icon="dup" onClick={() => dup(sel)}>Duplicate</Btn>
          <Btn sm kind="ghost danger" icon="trash" onClick={() => { setS((s) => { s.props = s.props.filter((y) => y.id !== sel); }); ed.current.select(null); }}>Delete</Btn>
        </div>
        <span className="small dim">Drag the arrows to move, the rings to turn, the cubes to scale. Pieces can stand on top of other pieces.</span>
      </div>
    ) : <div className="small dim col" style={{ gap: 6 }}><span>Click a piece to pick it.</span><span>Use <b>Add</b> to put new pieces in the set, <b>Sculpt</b> and <b>Paint ground</b> to shape the land, and <b>Project</b> to put photos on it.</span></div>;
    if (tool === 'place') return (
      <div className="col" style={{ gap: 8 }}>
        <span className="small dim">{placing ? 'Click where it goes (on the ground or on top of something). Hold Shift to place several. Esc to stop.' : 'Pick a piece, then click in the set.'}</span>
        <div className="edgrid">{PROP_TYPES.map((p) => <button key={p.id} className={`edtile ${placing?.type === p.id ? 'on' : ''}`} onClick={() => place({ type: p.id })}>{p.label}</button>)}</div>
        <label className="small muted">My 3D models</label>
        <div className="edgrid">{pieces.map((m) => <button key={m.id} className={`edtile ${placing?.modelId === m.id ? 'on' : ''}`} title={m.name} onClick={() => place({ type: 'model', modelId: m.id, size: 1.5, label: m.name })}>{(m.name || 'Model').slice(0, 18)}</button>)}</div>
        <Btn sm icon="open" onClick={async () => { const a = await api.importModels('set'); await loadLibrary(); if (a?.[0]) place({ type: 'model', modelId: a[0].id, size: 1.5, label: a[0].name }); }}>Import GLB / FBX / OBJ</Btn>
      </div>
    );
    if (tool === 'sculpt' || tool === 'paint') {
      if (!ext) return <span className="small dim">Interiors have a flat floor. Sculpting and ground paint are for exterior locations.</span>;
      if (!st.terrain) return <div className="col" style={{ gap: 8 }}><span className="small dim">This location has flat ground. Add shapeable ground to sculpt and paint it.</span><Btn kind="primary" onClick={addGround}>Add ground</Btn></div>;
      return (
        <div className="col" style={{ gap: 8 }}>
          {tool === 'sculpt'
            ? <div className="edgrid">{BRUSHES.filter((b) => b.id !== 'paint').map((b) => <button key={b.id} className={`edtile ${brush.brush === b.id ? 'on' : ''}`} title={b.hint} onClick={() => setBrush({ brush: b.id })}>{b.label}</button>)}</div>
            : <div className="edgrid">{GROUND_IDS.map((g) => <button key={g} className={`edtile ${brush.ground === g ? 'on' : ''}`} onClick={() => setBrush({ ground: g })}><span className="swatch" style={{ background: GROUNDS[g].base }} />{GROUNDS[g].label}</button>)}</div>}
          <label className="small muted">Brush size: {brush.radius.toFixed(1)} m <span className="dim">([ and ])</span></label>
          <input type="range" min="0.5" max="30" step="0.5" value={brush.radius} onChange={(e) => setBrush({ radius: Number(e.target.value) })} />
          <label className="small muted">Strength</label>
          <input type="range" min="0.05" max="1" step="0.05" value={brush.strength} onChange={(e) => setBrush({ strength: Number(e.target.value) })} />
          <span className="small dim">{tool === 'sculpt' ? `${BRUSHES.find((b) => b.id === brush.brush)?.hint}. Drag on the ground. Alt+drag turns the view.` : 'Drag on the ground to paint. Shift+drag rubs paint out.'} Hand shaping covers the middle {LAYER_SPAN} m.</span>
        </div>
      );
    }
    // project
    return (
      <div className="col" style={{ gap: 8 }}>
        <span className="small dim">A projected image sits on the set's shapes like a slide projector: from its own camera it looks exactly like the image, and moving away shows real depth. Add views from other sides to cover what one image can't see.</span>
        {align ? (
          <div className="col card" style={{ gap: 6, padding: 10 }}>
            <b className="small">Line the view up with the image</b>
            <span className="small dim">Move the view (drag, right-drag + W A S D, wheel) and set the lens until the set matches the image, then project it.</span>
            <label className="small muted">See-through</label>
            <input type="range" min="0" max="1" step="0.05" value={align.opacity} onChange={(e) => setAlign({ ...align, opacity: Number(e.target.value) })} />
            <div className="row" style={{ gap: 4 }}><Btn sm kind="primary" icon="check" onClick={projectAligned}>Project it</Btn><Btn sm kind="ghost" onClick={() => setAlign(null)}>Cancel</Btn></div>
          </div>
        ) : (
          <div className="col" style={{ gap: 6 }}>
            {photo && st.photoCam && <Btn sm icon="image" onClick={projectPhoto}>Project the location photo</Btn>}
            <Btn sm icon="open" onClick={() => fileRef.current?.click()}>Line up an image and project it</Btn>
            <Btn sm kind="ai" icon="sparkle" disabled={busy || !canPaint} onClick={paintView} title={canPaint ? 'The AI paints this exact view of the set in the look of the location photos, then projects it' : 'Set up an image engine in Settings first'}>{busy ? 'Painting this view...' : 'Paint this view with AI'}</Btn>
            <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => { pickImage(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
        )}
        <label className="small muted">Lens: {lens} mm</label>
        <input type="range" min="12" max="85" step="1" value={lens} onChange={(e) => setLens(Number(e.target.value))} />
        {projectors.length > 0 && <label className="small muted">Projected images ({projectors.length}/{MAX_PROJECTORS})</label>}
        {projectors.map((pj) => (
          <div key={pj.id} className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
            <img src={pj.dataUrl} alt="" style={{ width: 64, height: 36, objectFit: 'cover', borderRadius: 4, opacity: pj.on === false ? 0.4 : 1 }} />
            <span className="small grow" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pj.label || 'Image'}</span>
            <Btn sm kind="ghost" icon="eye" title="Look through its camera" onClick={() => ed.current.goTo(pj.cam)} />
            <Btn sm kind="ghost" icon={pj.on === false ? 'lock' : 'check'} title={pj.on === false ? 'Turn on' : 'Turn off'} onClick={() => setS((s) => { const q = s.projectors.find((y) => y.id === pj.id); q.on = q.on === false; })} />
            <Btn sm kind="ghost danger" icon="trash" title="Remove" onClick={() => setS((s) => { s.projectors = s.projectors.filter((y) => y.id !== pj.id); })} />
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="loced">
      <div className="row loced-top">
        <b style={{ marginRight: 8 }}>{titleCase(loc.name)}</b>
        {TOOLS.map((t) => <Btn key={t.id} sm kind={tool === t.id ? 'primary' : 'ghost'} icon={t.icon} title={t.hint} onClick={() => setTool(t.id)}>{t.label}</Btn>)}
        <span className="grow" />
        <Btn sm kind="ghost" icon="undo" title="Undo (Ctrl+Z)" onClick={() => useStore.getState().undo()} />
        <Btn sm kind="ghost" icon="redo" title="Redo (Ctrl+Shift+Z)" onClick={() => useStore.getState().redo()} />
        <Btn sm kind="ghost" icon="focus" title="Frame the selection (F)" onClick={() => ed.current?.frame()} />
        <Btn sm kind="primary" icon="check" onClick={onClose}>Done</Btn>
      </div>
      <div className="row loced-body">
        <div className="loced-side">{panel()}</div>
        <div className="loced-view" ref={box}>
          {align && frame && <img src={align.dataUrl} alt="" style={{ position: 'absolute', left: frame.x, top: frame.y, width: frame.w, height: frame.h, opacity: align.opacity, pointerEvents: 'none' }} />}
          <TalkDock adapter={talk} />
          <div className="loced-help small">Left-drag: orbit · Middle-drag: pan · Wheel: zoom · Right-drag: look (+ W A S D Q E to fly, Shift faster) · F: frame · Del: delete · Ctrl+D: duplicate</div>
        </div>
      </div>
    </div>
  );
}
