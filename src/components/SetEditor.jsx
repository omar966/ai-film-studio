// Location set editor: floor plan with draggable set dressing, room size, live 3D preview, rebuild from photos.
import { useEffect, useRef, useState } from 'react';
import { useStore, update } from '../store.js';
import { Btn, Modal, Icon } from './ui.jsx';
import { useFrame } from '../three/thumbs.js';
import { lookById, PROP_TYPES } from '../film/vocab.js';
import { aiBuildSet, aiBlocking, autoBlockLocation } from '../ai/tasks.js';
import { aiRefineSet } from '../ai/setRefine.js';
import { Segmented } from './ui.jsx';
import { ensureLayout, sceneCharacterIds } from '../film/breakdown.js';
import { autoBlocking } from '../film/camera.js';
import { POSES } from '../three/rig.js';
import { terrainHeight, waterLevel, onPath, GROUNDS, TERRAIN_FEATURES, TERRAIN_PRESETS } from '../three/terrain.js';
import * as THREE from 'three';
import { applyKey } from '../three/world.js';
import { api } from '../api.js';
import { generateBackdrop, mediaSettings } from '../ai/media.js';
import { tripoGenerate } from '../ai/tripo.js';
import { sketchfabReady, searchModels, downloadModel, upgradePieces, pieceSize } from '../ai/sketchfab.js';
import { prepImage, filesToImages } from '../script/importer.js';
import { reframe } from '../film/shotOps.js';
import { aiReady, canSee } from '../ai/run.js';
import { titleCase } from '../export/promptBuilder.js';
import { uid } from '../script/parse.js';
import { LocationEditor3D } from './LocationEditor3D.jsx';

const FOOT = { table: [1.6, 0.9], chair: [0.5, 0.5], sofa: [2.1, 0.9], bed: [1.6, 2.1], door: [1.1, 0.12], window: [1.5, 0.1], wall: [4, 0.15], box: [0.8, 0.8], car: [4.2, 1.8], tree: [1.6, 1.6], lamp: [0.4, 0.4], pillar: [0.6, 0.6], counter: [2.4, 0.65], shelf: [1.2, 0.35], desk: [1.4, 0.7], bench: [1.8, 0.4], stairs: [1.2, 2.2], fence: [3.1, 0.1], railing: [3.1, 0.08], rock: [1.6, 1.2], tv: [1.2, 0.08], model: [1.5, 1.5] };

export function SetPreview({ location, width = 520, look, layout = null, viewKey = null, aspect: aspectIn = 16 / 9, fog, photoView = false }) {
  const project = useStore((s) => s.project);
  const phase = useStore((s) => s.setBuilds?.[location.id]);
  const st = location.set || {};
  // photoView: show the set from the photo's own camera, with the photo in the corner, so the likeness is easy to judge
  const photo = photoView && st.photoCam && !st.starter ? (location.refs || []).find((r) => r.id === st.photoRef) || location.refs?.[0] : null;
  const [photoAspect, setPhotoAspect] = useState(null);
  useEffect(() => { if (!photo) return; const im = new Image(); im.onload = () => setPhotoAspect(im.width / im.height); im.src = photo.dataUrl; }, [photo?.id]);
  const aspect = photo && photoAspect ? photoAspect : aspectIn;
  const ext = (location.intExt || 'INT').startsWith('EXT');
  // Exteriors have no walls (w/d = 0): frame the acting area instead, from higher up, so the card shows the whole place
  const w = st.w || st.area?.w || 14, d = st.d || st.area?.d || 14;
  const span = Math.min(Math.max(w, d, 6), 40);
  const key = ext && !st.w
    ? { pos: [7.5, 8.5, 14], target: [0, 0.5, -2], lens: 16, roll: 0 } // wide lens, but inside the outdoor haze (starts ~18 m out)
    : { pos: [span * 0.55, span * 0.75, span * 0.95], target: [0, 0.6, -d * 0.08], lens: 24, roll: 0 };
  const url = useFrame({ scene: { intExt: ext ? 'EXT' : 'INT', time: 'DAY', id: location.id }, layout: layout || { characters: {}, props: [] }, characters: project.bible.characters, look: look || lookById(project.direction.look), aspect, key: viewKey || (photo ? st.photoCam : key), width, set: { ...(location.setModel || {}), room: st.w ? { w: st.w, d: st.d, h: st.h || 3 } : undefined, props: st.props || [], terrain: st.terrain || null, backdrop: location.backdrop || null, fog: fog ?? st.fog ?? 1, projectors: st.projectors?.length ? st.projectors : undefined } });
  return (
    <div style={{ position: 'relative' }}>
      {url ? <img src={url} alt="" style={{ width: '100%', display: 'block', borderRadius: 8, filter: phase ? 'blur(3px) brightness(0.45)' : 'none' }} /> : <div className="spin" />}
      {photo && !phase && <img src={photo.dataUrl} alt="" title="The photo, for comparison" style={{ position: 'absolute', right: 6, bottom: 6, width: '30%', borderRadius: 5, border: '2px solid #0008', boxShadow: '0 2px 8px #0008' }} />}
      {phase && <div className="col" style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', gap: 8, textAlign: 'center', padding: 12 }}><div className="spin" /><span className="small" style={{ color: '#fff' }}>{phase}</span></div>}
    </div>
  );
}

// The 3D set rendered from the photo's own viewpoint, with the photo laid over it.
// Click the photo to put a piece exactly there; match the camera with the sliders so walls line up.
function PhotoCompare({ location, layout }) {
  const photo = (location.refs || []).find((r) => r.id === location.set?.photoRef) || location.refs?.[0];
  const [aspect, setAspect] = useState(null);
  const [mix, setMix] = useState(0.5);
  const [place, setPlace] = useState('table');
  const toast = useStore((s) => s.toast);
  useEffect(() => { if (!photo) return; const im = new Image(); im.onload = () => setAspect(im.width / im.height); im.src = photo.dataUrl; }, [photo?.id]);
  if (!photo) return <p className="small dim">Add a photo to this location to compare with it.</p>;
  if (!aspect) return <div className="spin" />;
  const st = location.set || {};
  const ext = (location.intExt || 'INT').startsWith('EXT');
  const cam = st.photoCam || { pos: [0, 1.6, (st.d || 8) / 2 + 0.3], target: [0, 1.3, -(st.d || 8) / 2], lens: 24, roll: 0 };
  const setSet = (fn, opts) => update((d) => { const l = d.bible.locations.find((x) => x.id === location.id); l.set = l.set || { w: ext ? 0 : 8, d: ext ? 0 : 6, h: 3, props: [] }; delete l.set.starter; l.set.photoCam = l.set.photoCam || cam; l.set.photoRef = l.set.photoRef || photo.id; fn(l.set); }, opts);
  // camera matching
  const nudge = (kind, v) => setSet((s) => {
    const c = s.photoCam; const P = new THREE.Vector3(...c.pos), T = new THREE.Vector3(...c.target); const dir = T.clone().sub(P);
    if (kind === 'height') { const dy = v - P.y; P.y = v; T.y += dy; }
    if (kind === 'lens') c.lens = v;
    if (kind === 'turn') dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), (v * Math.PI) / 180);
    if (kind === 'tilt') dir.y += v * dir.length();
    if (kind === 'dolly') { const f = dir.clone().setY(0).normalize().multiplyScalar(v); P.add(f); }
    if (kind === 'truck') { const l = new THREE.Vector3(dir.z, 0, -dir.x).normalize().multiplyScalar(v); P.add(l); }
    if (kind === 'turn' || kind === 'tilt' || kind === 'dolly' || kind === 'truck') T.copy(P.clone().add(dir));
    c.pos = P.toArray().map((n) => +n.toFixed(3)); c.target = T.toArray().map((n) => +n.toFixed(3));
  });
  // click: cast a ray from the photo camera through the clicked pixel onto the floor (or a wall for doors and windows)
  const onClick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const c3 = new THREE.PerspectiveCamera(); applyKey(c3, cam, aspect);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, c3);
    const W = st.w || 14, D = st.d || 14;
    const onWall = ['door', 'window', 'tv', 'shelf', 'counter'].includes(place) && !ext;
    let hit = null, rot = 0;
    if (onWall) {
      const walls = [[new THREE.Plane(new THREE.Vector3(0, 0, 1), D / 2), 0], [new THREE.Plane(new THREE.Vector3(1, 0, 0), W / 2), Math.PI / 2], [new THREE.Plane(new THREE.Vector3(-1, 0, 0), W / 2), -Math.PI / 2]];
      let best = Infinity;
      for (const [pl, rr] of walls) { const v = ray.ray.intersectPlane(pl, new THREE.Vector3()); if (v && v.distanceTo(c3.position) < best && Math.abs(v.x) <= W / 2 + 0.01 && Math.abs(v.z) <= D / 2 + 0.01) { best = v.distanceTo(c3.position); hit = v; rot = rr; } }
      if (hit) { const inset = place === 'counter' ? 0.33 : place === 'shelf' ? 0.18 : 0.06; hit.x -= Math.sin(rot) * -inset; hit.z += Math.cos(rot) * inset; if (rot === Math.PI / 2) hit.x = -W / 2 + inset; if (rot === -Math.PI / 2) hit.x = W / 2 - inset; if (rot === 0) hit.z = -D / 2 + inset; }
    }
    if (!hit) {
      // floor / terrain: march along the ray until it goes under the ground
      const ga = (x, z) => (st.terrain && ext ? terrainHeight(st.terrain, x, z) : 0);
      const o = ray.ray.origin, dv = ray.ray.direction;
      for (let tt = 0.2; tt < 400; tt += 0.1 + tt * 0.01) { const x = o.x + dv.x * tt, y = o.y + dv.y * tt, z = o.z + dv.z * tt; if (y <= ga(x, z)) { hit = new THREE.Vector3(x, 0, z); break; } }
      if (!hit) { toast('That point is in the sky. Click on the ground or a wall.', 'info'); return; }
      rot = Math.atan2(c3.position.x - hit.x, c3.position.z - hit.z); // face the photo camera
      rot = Math.round(rot / (Math.PI / 4)) * (Math.PI / 4);
    }
    setSet((s) => { s.props = s.props || []; s.props.push({ id: Math.random().toString(36).slice(2, 9), type: place, label: '', x: +hit.x.toFixed(2), z: +hit.z.toFixed(2), rot: +rot.toFixed(4), scale: 1 }); });
  };
  const P = cam.pos; const dir = [cam.target[0] - P[0], cam.target[1] - P[1], cam.target[2] - P[2]];
  return (
    <div className="col" style={{ gap: 8 }}>
      <div style={{ position: 'relative', borderRadius: 8, overflow: 'hidden', cursor: 'crosshair' }} onClick={onClick} title={`Click where the ${place} is in the photo`}>
        <SetPreview location={location} width={640} layout={layout} viewKey={cam} aspect={aspect} />
        <img src={photo.dataUrl} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: mix, pointerEvents: 'none' }} />
      </div>
      <label className="row small"><span className="muted">3D set</span><input type="range" min="0" max="1" step="0.01" value={mix} onChange={(e) => setMix(Number(e.target.value))} style={{ flex: 1, accentColor: 'var(--accent)' }} /><span className="muted">Photo</span></label>
      <div className="row small">
        <b>Click the photo to place:</b>
        <select className="inp" style={{ width: 140, padding: '2px 6px' }} value={place} onChange={(e) => setPlace(e.target.value)}>{PROP_TYPES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        <span className="dim">Doors, windows, shelves and counters snap to the wall you click.</span>
      </div>
      <details>
        <summary className="small" style={{ cursor: 'pointer' }}>Match the photo's camera (if the room's walls don't line up)</summary>
        <div className="col" style={{ gap: 4, marginTop: 6 }}>
          <label className="row small"><span style={{ width: 90 }} className="muted">Height</span><input type="range" min="0.2" max={ext ? 40 : 4} step="0.05" value={P[1]} onChange={(e) => nudge('height', Number(e.target.value))} style={{ flex: 1 }} /><span style={{ width: 50 }}>{P[1].toFixed(2)} m</span></label>
          <label className="row small"><span style={{ width: 90 }} className="muted">Lens</span><input type="range" min="10" max="85" step="1" value={cam.lens} onChange={(e) => nudge('lens', Number(e.target.value))} style={{ flex: 1 }} /><span style={{ width: 50 }}>{cam.lens}mm</span></label>
          <div className="row small"><span style={{ width: 90 }} className="muted">Turn</span><Btn sm onClick={() => nudge('turn', 3)}>◀ left</Btn><Btn sm onClick={() => nudge('turn', -3)}>right ▶</Btn><span style={{ width: 14 }} /><span className="muted">Tilt</span><Btn sm onClick={() => nudge('tilt', 0.03)}>up</Btn><Btn sm onClick={() => nudge('tilt', -0.03)}>down</Btn></div>
          <div className="row small"><span style={{ width: 90 }} className="muted">Move</span><Btn sm onClick={() => nudge('dolly', 0.3)}>forward</Btn><Btn sm onClick={() => nudge('dolly', -0.3)}>back</Btn><Btn sm onClick={() => nudge('truck', 0.3)}>left</Btn><Btn sm onClick={() => nudge('truck', -0.3)}>right</Btn></div>
          <span className="small dim">Tip: blend toward the photo and line up the floor and wall corners first, then click to place pieces.</span>
        </div>
      </details>
    </div>
  );
}

function UpgradeAll({ loc }) {
  const toast = useStore((s) => s.toast);
  const [ok, setOk] = useState(false); const [busy, setBusy] = useState(null);
  useEffect(() => { sketchfabReady().then(setOk); }, []);
  if (!ok || !(loc.set?.props || []).some((p) => p.type !== 'model' && !['wall', 'door', 'window'].includes(p.type))) return null;
  return <Btn sm kind="ai" disabled={!!busy} title="Replace each block with the best free Sketchfab model for it (uses the names the AI read from your photos)" onClick={async () => { setBusy('...'); try { const n = await upgradePieces(loc.id, { onStep: (q) => setBusy(q) }); toast(`${n} piece${n === 1 ? '' : 's'} upgraded with Sketchfab models`, 'good'); } catch (e) { toast(e.message, 'error'); } setBusy(null); }}>{busy ? `Sketchfab: ${busy}` : 'Upgrade pieces (Sketchfab)'}</Btn>;
}

// Sketchfab: search free models; add as a piece, replace the selected piece, or use as the whole location
function SketchfabPanel({ loc, selId }) {
  const toast = useStore((s) => s.toast);
  const [ok, setOk] = useState(null);
  const [q, setQ] = useState('');
  const [res, setRes] = useState([]);
  const [busy, setBusy] = useState(null);
  useEffect(() => { sketchfabReady().then(setOk); }, []);
  if (!api.sketchfab) return null;
  if (ok === false) return <div className="card small" style={{ padding: 10 }}><b>Sketchfab</b>: connect your account in Settings, 3D models to search free models here.</div>;
  const sel = (loc.set?.props || []).find((p) => p.id === selId);
  const search = async (text) => { const t2 = (text ?? q).trim(); if (!t2) return; setBusy('search'); try { setRes(await searchModels(t2)); } catch (e) { toast(e.message, 'error'); } setBusy(null); };
  const use = async (r, how) => {
    setBusy(r.uid);
    try {
      const meta = await downloadModel(r, 'set');
      update((d) => {
        const l = d.bible.locations.find((x) => x.id === loc.id);
        if (how === 'location') { l.setModel = { modelId: meta.id, size: 12, yaw: 0, offset: { x: 0, y: 0, z: 0 }, hideRoom: true }; return; }
        l.set = l.set || { w: 8, d: 6, h: 3, props: [] }; delete l.set.starter;
        const p = l.set.props.find((x) => x.id === selId);
        if (how === 'replace' && p) Object.assign(p, { type: 'model', modelId: meta.id, size: pieceSize(p), label: p.label || r.name, was: p.type });
        else l.set.props.push({ id: Math.random().toString(36).slice(2, 9), type: 'model', modelId: meta.id, size: 1.5, label: r.name, x: 0, z: 0, rot: 0, scale: 1 });
      });
      toast(`"${r.name}" by ${r.author} added (${r.license})`, 'good');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(null);
  };
  return (
    <div className="card col" style={{ gap: 8, padding: 10 }}>
      <b className="small">Sketchfab models (free, Creative Commons)</b>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <input className="inp" placeholder={sel ? `e.g. "${sel.label || sel.type}"` : 'e.g. wood-burning stove, fishing boat, lighthouse'} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} />
        <Btn sm disabled={busy === 'search'} onClick={() => search()}>{busy === 'search' ? 'Searching...' : 'Search'}</Btn>
        {sel && <Btn sm onClick={() => { const t2 = sel.label || sel.type; setQ(t2); search(t2); }}>Find "{(sel.label || sel.type).slice(0, 18)}"</Btn>}
      </div>
      {res.length > 0 && (
        <div className="gal" style={{ gridTemplateColumns: 'repeat(3, 1fr)', maxHeight: 330, overflow: 'auto' }}>
          {res.map((r) => (
            <div key={r.uid} className="gi" style={{ cursor: 'default' }} title={`${r.name} by ${r.author} · ${r.license} · ${(r.faces / 1000).toFixed(0)}k faces`}>
              <img src={r.thumb} alt="" />
              <span>{r.name}</span>
              <span className="dim" style={{ fontSize: 10 }}>{r.author} · {String(r.license).replace(/\bAttribution\b/, 'BY')}</span>
              <div className="row" style={{ gap: 3, justifyContent: 'center', padding: '0 0 5px' }}>
                {sel ? <Btn sm disabled={!!busy} onClick={() => use(r, 'replace')}>{busy === r.uid ? '...' : 'Replace piece'}</Btn> : <Btn sm disabled={!!busy} onClick={() => use(r, 'piece')}>{busy === r.uid ? '...' : 'Add'}</Btn>}
                <Btn sm kind="ghost" disabled={!!busy} onClick={() => use(r, 'location')} title="Use as the whole location">Location</Btn>
              </div>
            </div>
          ))}
        </div>
      )}
      <span className="small dim">Select a piece on the plan to replace it with a real model at the same place and size.</span>
    </div>
  );
}

// A real 3D model as (part of) the location
function LocationModel({ loc }) {
  const library = useStore((s) => s.library);
  const loadLibrary = useStore((s) => s.loadLibrary);
  const toast = useStore((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const sets = library.filter((m) => m.kind === 'set');
  const sm = loc.setModel;
  const setM = (v) => update((d) => { d.bible.locations.find((x) => x.id === loc.id).setModel = v; });
  const ref = (loc.refs || []).find((r) => r.slot === 'establishing')?.dataUrl || loc.refs?.[0]?.dataUrl;
  return (
    <div className="card col" style={{ gap: 8, padding: 10 }}>
      <b className="small">3D model of the location</b>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <select className="inp" value={sm?.modelId || ''} onChange={(e) => setM(e.target.value ? { modelId: e.target.value, size: sm?.size || 12, yaw: 0, offset: { x: 0, y: 0, z: 0 }, hideRoom: true } : null)}>
          <option value="">No model (use the built set)</option>{sets.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <Btn sm icon="open" onClick={async () => { const a = await api.importModels('set'); await loadLibrary(); if (a?.[0]) setM({ modelId: a[0].id, size: 12, yaw: 0, offset: { x: 0, y: 0, z: 0 }, hideRoom: true }); }}>Import GLB / FBX</Btn>
        {api.tripo && ref && <Btn sm kind="ai" disabled={busy} onClick={async () => { setBusy(true); try { const m = await tripoGenerate({ name: loc.name, kind: 'set', image: ref }); await loadLibrary(); setM({ modelId: m.id, size: 12, yaw: 0, offset: { x: 0, y: 0, z: 0 }, hideRoom: true }); toast('3D location model ready', 'good'); } catch (e) { toast(e.message, 'error'); } setBusy(false); }}>{busy ? 'Tripo...' : 'Tripo from photo'}</Btn>}
      </div>
      {sm && (
        <div className="col" style={{ gap: 4 }}>
          <label className="row small"><span style={{ width: 70 }} className="muted">Size</span><input type="range" min="1" max="200" value={sm.size || 12} onChange={(e) => setM({ ...sm, size: Number(e.target.value) })} style={{ flex: 1 }} /><span style={{ width: 50 }}>{sm.size || 12} m</span></label>
          <label className="row small"><span style={{ width: 70 }} className="muted">Turn</span><input type="range" min="0" max="359" value={sm.yaw || 0} onChange={(e) => setM({ ...sm, yaw: Number(e.target.value) })} style={{ flex: 1 }} /><span style={{ width: 50 }}>{sm.yaw || 0}°</span></label>
          {['x', 'z', 'y'].map((k) => <label key={k} className="row small"><span style={{ width: 70 }} className="muted">Move {k}</span><input type="range" min={k === 'y' ? -10 : -40} max={k === 'y' ? 10 : 40} step="0.1" value={sm.offset?.[k] || 0} onChange={(e) => setM({ ...sm, offset: { ...(sm.offset || {}), [k]: Number(e.target.value) } })} style={{ flex: 1 }} /><span style={{ width: 50 }}>{(sm.offset?.[k] || 0).toFixed(1)} m</span></label>)}
          <label className="row small"><input type="checkbox" checked={sm.hideRoom !== false} onChange={(e) => setM({ ...sm, hideRoom: e.target.checked })} /> Hide the simple room walls</label>
        </div>
      )}
    </div>
  );
}

// An image behind the set: your photo, an upload, or generated (ChatGPT / OpenAI, Gemini or Seedream)
function LocationBackdrop({ loc }) {
  const toast = useStore((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState('');
  const bd = loc.backdrop;
  const setB = (v) => update((d) => { d.bible.locations.find((x) => x.id === loc.id).backdrop = v; });
  const prov = { openai: 'ChatGPT (OpenAI)', gemini: 'Gemini', seedream: 'Seedream' }[mediaSettings().image.provider] || 'AI';
  const photo = (loc.refs || []).find((r) => r.id === loc.set?.photoRef) || loc.refs?.[0];
  const usePlate = () => { if (photo && loc.set?.photoCam) setB({ dataUrl: photo.dataUrl, mode: 'matched', cam: loc.set.photoCam, source: 'photo' }); };
  const useImage = async (imgs) => { if (!imgs?.[0]) return; const r = await prepImage(imgs[0], 'backdrop'); setB({ dataUrl: r.dataUrl, mode: bd?.mode || 'wall', source: 'upload' }); };
  return (
    <div className="card col" style={{ gap: 8, padding: 10 }}>
      <b className="small">Backdrop (what's seen behind the set)</b>
      <div className="row">
        <select className="inp" style={{ width: 200, padding: '3px 6px' }} value={bd?.mode || 'wall'} onChange={(e) => { const m = e.target.value; if (m === 'matched') usePlate(); else if (bd) setB({ ...bd, mode: m, cam: undefined }); }}>
          <option value="matched" disabled={!loc.set?.photoCam}>The photo itself, lined up with its camera</option><option value="wall">Backdrop wall behind the set</option><option value="screen">Full-screen background</option><option value="360">360° surround (panorama)</option>
        </select>
        {loc.refs?.[0] && <Btn sm onClick={() => (loc.set?.photoCam ? usePlate() : setB({ dataUrl: loc.refs[0].dataUrl, mode: bd?.mode || 'wall', source: 'photo' }))} title={loc.set?.photoCam ? 'Use the photo itself as the location, lined up with the camera it was taken from. People and props stand in it and cast shadows; the built set pieces hide.' : 'Put the photo behind the set'}>Use location photo</Btn>}
        <Btn sm icon="open" onClick={async () => useImage(await api.openImages())}>Upload</Btn>
        {bd && <Btn sm kind="ghost danger" onClick={() => setB(null)}>Remove</Btn>}
      </div>
      {api.genImage && (
        <div className="row" style={{ flexWrap: 'nowrap' }}>
          <input className="inp" placeholder="Describe it (optional), e.g. 'stormy sea and lighthouse at dusk'" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          <Btn sm kind="ai" disabled={busy} onClick={async () => { setBusy(true); try { await generateBackdrop(loc.id, { prompt, mode: bd?.mode || 'wall', usePhotos: true }); toast('Backdrop ready', 'good'); } catch (e) { toast(e.message, 'error'); } setBusy(false); }}>{busy ? 'Painting...' : `Create with ${prov}`}</Btn>
        </div>
      )}
      {bd?.mode === 'matched' && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={!!bd.keep3d} onChange={(e) => setB({ ...bd, keep3d: e.target.checked })} />Also show the built set pieces (to check they line up with the photo)</label>}
      {bd?.mode === 'matched' && <span className="small dim">Looks exact from the photo's camera and close to it. Shots far from that angle will show the photo stretched: move the camera back towards the photo's view, or switch to a backdrop wall.</span>}
      {bd && (
        <div className="row small" style={{ flexWrap: 'nowrap' }}>
          <img src={bd.dataUrl} alt="" style={{ height: 46, borderRadius: 4 }} />
          {bd.mode === 'wall' && <><span className="muted">Distance</span><input type="range" min="2" max="300" value={bd.dist || ((loc.intExt || '').startsWith('EXT') ? 60 : 7)} onChange={(e) => setB({ ...bd, dist: Number(e.target.value) })} style={{ flex: 1 }} /><span className="muted">Size</span><input type="range" min="0.3" max="3" step="0.05" value={bd.scale || 1} onChange={(e) => setB({ ...bd, scale: Number(e.target.value) })} style={{ flex: 1 }} /></>}
        </div>
      )}
      <span className="small dim">Pick the image model (ChatGPT / OpenAI, Gemini or Seedream) and add its key in Settings, Generation.</span>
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
  const [in3d, setIn3d] = useState(false);
  const loadLibrary = useStore((s) => s.loadLibrary);
  useEffect(() => { loadLibrary(); }, []);
  const [sceneId, setSceneId] = useState(scenesHere[0]?.id || null);
  const layout = sceneId ? project.layouts[sceneId] : null;
  const enterBlocking = (sid) => {
    setMode('block'); setSel(null);
    if (sid && !project.layouts[sid]) update((d) => ensureLayout(d, d.scenes.find((x) => x.id === sid)));
  };
  const setL = (fn, opts) => update((d) => { const L = d.layouts[sceneId]; fn(L); L.blockedBy = 'user'; for (const sh of d.shots.filter((x) => x.sceneId === sceneId)) if (!(sh.camera?.mid || []).length) reframe(d, sh); }, opts);
  const svg = useRef(null);
  const extSpan = ext ? Math.max(30, Math.min(120, Math.max(st.area?.w || 24, st.area?.d || 24) * 1.5)) : 0;
  const W = ext ? extSpan : st.w || 10, D = ext ? extSpan : st.d || 8;
  const pad = 1.2, VW = 560, sc = VW / (W + pad * 2), VH = (D + pad * 2) * sc;
  const X = (x) => (x + W / 2 + pad) * sc, Z = (z) => (z + D / 2 + pad) * sc;
  const set = (fn, opts) => update((d) => { const l = d.bible.locations.find((x) => x.id === loc.id); l.set = l.set || { w: ext ? 0 : 10, d: ext ? 0 : 8, h: 3, props: [] }; delete l.set.starter; fn(l.set); }, opts);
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
  const refine = async () => {
    setBusy('refine');
    try { const n = await aiRefineSet(loc.id); toast(n || 'Set matched to the photo', 'good'); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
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
      {in3d && <LocationEditor3D locationId={loc.id} onClose={() => setIn3d(false)} />}
      <div className="row card" style={{ marginBottom: 12, padding: '10px 12px', gap: 10 }}>
        <Btn kind="primary" icon="expand" onClick={() => setIn3d(true)}>Edit in 3D</Btn>
        <span className="small muted grow">Walk around the set in 3D: move and add pieces, sculpt and paint the ground, and project photos onto the set.</span>
      </div>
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
            {ext && <span className="small muted">Exterior: the map shows the terrain height (lighter = higher, blue = water). Grid lines every {W > 60 ? 10 : 5} m.</span>}
          </div>
          <svg ref={svg} viewBox={`0 0 ${VW} ${VH}`} style={{ width: '100%', background: '#0e1118', borderRadius: 10, border: '1px solid var(--line)', touchAction: 'none' }} onPointerDown={(e) => e.target === svg.current && setSel(null)}>
            {ext && st.terrain && <image href={terrainMap(st.terrain, W, D)} x={X(-W / 2)} y={Z(-D / 2)} width={W * sc} height={D * sc} preserveAspectRatio="none" />}
            {Array.from({ length: Math.ceil((W + pad * 2) / (ext ? (W > 60 ? 10 : 5) : 1)) + 1 }, (_, i) => <line key={'x' + i} x1={i * sc * (ext ? (W > 60 ? 10 : 5) : 1)} y1={0} x2={i * sc * (ext ? (W > 60 ? 10 : 5) : 1)} y2={VH} stroke={ext ? '#ffffff14' : '#1a2030'} />)}
            {Array.from({ length: Math.ceil((D + pad * 2) / (ext ? (W > 60 ? 10 : 5) : 1)) + 1 }, (_, i) => <line key={'z' + i} x1={0} y1={i * sc * (ext ? (W > 60 ? 10 : 5) : 1)} x2={VW} y2={i * sc * (ext ? (W > 60 ? 10 : 5) : 1)} stroke={ext ? '#ffffff14' : '#1a2030'} />)}
            {ext && mode === 'set' && st.terrain && <TerrainHandles terrain={st.terrain} X={X} Z={Z} sc={sc} svg={svg} W={W} D={D} pad={pad} VW={VW} set={set} />}
            {!ext && <rect x={X(-W / 2)} y={Z(-D / 2)} width={W * sc} height={D * sc} fill="#1b2130" stroke="#8b93a7" strokeWidth="3" strokeDasharray={`${W * sc + D * sc * 2} ${W * sc}`} />}
            {!ext && <text x={X(0)} y={Z(D / 2) + 18} fill="#6b7487" fontSize="11" textAnchor="middle">open side, toward the camera</text>}
            {[...(st.props || []).map((p) => ({ ...p, _w: 'set' })), ...(mode === 'block' ? (layout?.props || []).map((p) => ({ ...p, _w: 'prop' })) : [])].map((p) => {
              const [fw, fd] = p.foot || FOOT[p.type] || [1, 1];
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
          {mode === 'set' && ext && <TerrainPanel terrain={st.terrain} set={set} fog={st.fog} />}
          {mode === 'set' && <div className="row" style={{ marginTop: 8 }}>
            <select className="btn sm" value="" onChange={(e) => e.target.value && set((s) => { s.props.push({ id: uid('sp'), type: e.target.value, x: 0, z: 0, rot: 0, scale: 1 }); })} style={{ width: 130 }}>
              <option value="">+ Add piece</option>{PROP_TYPES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            {selP && <>
              <Btn sm icon="rotate" onClick={() => set((s) => { const q = s.props.find((y) => y.id === sel); q.rot = +((q.rot || 0) + Math.PI / 4).toFixed(4); })}>Turn 45°</Btn>
              <Btn sm onClick={() => set((s) => { const q = s.props.find((y) => y.id === sel); q.rot = +((q.rot || 0) + Math.PI / 2).toFixed(4); })}>Turn 90°</Btn>
              <Btn sm kind="ghost danger" icon="trash" onClick={() => { set((s) => { s.props = s.props.filter((y) => y.id !== sel); }); setSel(null); }}>Delete</Btn>
            </>}
            <UpgradeAll loc={loc} />
            <span className="small dim">Drag pieces on the plan. The short line shows which way a piece faces.</span>
          </div>}
        </div>
        <div className="col grow" style={{ gap: 12, minWidth: 0 }}>
          <Segmented value={view} onChange={setView} options={[{ id: 'overview', label: '3D overview' }, { id: 'compare', label: 'Compare with photo' }]} />
          {view === 'overview' ? <SetPreview location={loc} width={600} layout={mode === 'block' ? layout : null} /> : <PhotoCompare location={loc} layout={mode === 'block' ? layout : null} />}
          {mode === 'set' && <SketchfabPanel loc={loc} selId={sel} />}
          {mode === 'set' && <LocationModel loc={loc} />}
          {mode === 'set' && <LocationBackdrop loc={loc} />}
          <div className="row">
            <Btn kind="ai" icon="sparkle" disabled={busy || !aiReady()} onClick={rebuild}>{busy === true ? (loc.refs?.length ? 'Building from the photos (1-3 min)...' : 'Designing...') : loc.refs?.length ? (loc.set && !loc.set.starter ? 'Rebuild from photos' : 'Build from photos') : 'Design set with AI'}</Btn>
            {loc.refs?.length > 0 && loc.set && !loc.set.starter && canSee() && <Btn icon="sparkle" disabled={busy || !aiReady()} onClick={refine} title="The AI looks at the photo and a render of the set from the same camera, and fixes what differs">{busy === 'refine' ? 'Comparing...' : 'Match photo again'}</Btn>}
            {loc.set?.photoCam && loc.refs?.length > 0 && <Btn icon="image" kind={loc.backdrop?.mode === 'matched' ? 'primary' : undefined} onClick={() => update((d) => { const l = d.bible.locations.find((x) => x.id === loc.id); if (l.backdrop?.mode === 'matched') l.backdrop = null; else { const ph = (l.refs || []).find((r) => r.id === l.set.photoRef) || l.refs[0]; l.backdrop = { dataUrl: ph.dataUrl, mode: 'matched', cam: l.set.photoCam, source: 'photo' }; } })} title="Use the photo itself as the location, lined up with the camera it was taken from: exact likeness. People and props stand in it and cast shadows; the built pieces hide. Best for shots near the photo's angle.">{loc.backdrop?.mode === 'matched' ? 'Photo is the set (on)' : 'Use the photo as the set'}</Btn>}
            <span className="small dim">{loc.set?.starter ? 'Starter set (from the name). ' : loc.set?.refined ? `Matched to the photo ${loc.set.refined}x. ` : ''}{loc.refs?.length ? `${loc.refs.length} photo${loc.refs.length > 1 ? 's' : ''}` : 'No photos yet: the AI designs it from the script'}{loc.refs?.length && !canSee() ? '. Your AI engine cannot see images.' : ''}</span>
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

// ---- terrain: a shaded height map for the floor plan, draggable feature handles, and the terrain panel
const mapCache = new Map();
function terrainMap(t, W, D) {
  const key = JSON.stringify([t, W, D]);
  if (mapCache.has(key)) return mapCache.get(key);
  const N = 160, c = document.createElement('canvas'); c.width = N; c.height = N;
  const g = c.getContext('2d'); const img = g.createImageData(N, N);
  const wl = waterLevel(t); const hs = []; let lo = Infinity, hi = -Infinity;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const h = terrainHeight(t, (i / (N - 1) - 0.5) * W, (j / (N - 1) - 0.5) * D); hs.push(h); lo = Math.min(lo, h); hi = Math.max(hi, h); }
  const base = (GROUNDS[t.ground] || GROUNDS.grass).base;
  const br = parseInt(base.slice(1, 3), 16), bg = parseInt(base.slice(3, 5), 16), bb = parseInt(base.slice(5, 7), 16);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const h = hs[j * N + i], k = hi - lo > 0.01 ? (h - lo) / (hi - lo) : 0.5;
    const hx = i < N - 1 ? hs[j * N + i + 1] - h : 0, hz = j < N - 1 ? hs[(j + 1) * N + i] - h : 0;
    const shade = Math.max(0.45, Math.min(1.25, 0.85 + k * 0.35 - (hx + hz) * 0.6));
    const contour = Math.abs((h / 2) - Math.round(h / 2)) < 0.04 ? 0.8 : 1;
    let r = br * shade * contour, gg = bg * shade * contour, b = bb * shade * contour;
    const x = (i / (N - 1) - 0.5) * W, z = (j / (N - 1) - 0.5) * D;
    const p = onPath(t, x, z); if (p) { r = p === 'road' ? 60 : 155; gg = p === 'road' ? 62 : 135; b = p === 'road' ? 66 : 103; }
    if (wl != null && h < wl) { r = 36; gg = 84; b = 110 + Math.min(60, (wl - h) * 4); }
    const o = (j * N + i) * 4; img.data[o] = r; img.data[o + 1] = gg; img.data[o + 2] = b; img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const url = c.toDataURL();
  if (mapCache.size > 30) mapCache.clear();
  mapCache.set(key, url);
  return url;
}

function TerrainHandles({ terrain, X, Z, sc, svg, W, D, pad, VW, set }) {
  const drag = (e, fi, field) => {
    e.preventDefault(); e.stopPropagation();
    useStore.setState((st2) => ({ past: [...st2.past.slice(-80), st2.project], future: [] }));
    const r = svg.current.getBoundingClientRect(); const k = VW / r.width;
    const move = (ev) => {
      const x = Math.round(((ev.clientX - r.left) * k) / sc - W / 2 - pad), z = Math.round(((ev.clientY - r.top) * k) / sc - D / 2 - pad);
      set((s) => { const f = s.terrain.features[fi]; if (field === 'c') { f.x = x; f.z = z; } else if (field === 'p1') { f.x1 = x; f.z1 = z; } else if (field === 'p2') { f.x2 = x; f.z2 = z; } else if (field.startsWith('pt')) { f.points[Number(field.slice(2))] = [x, z]; } }, { history: false });
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const dot = (x, z, color, onDown, title, r = 7) => <circle cx={X(x)} cy={Z(z)} r={r} fill={color} stroke="#000" strokeWidth="1.5" style={{ cursor: 'move' }} onPointerDown={onDown}><title>{title}</title></circle>;
  return (
    <g>
      {terrain.features.map((f, i) => {
        if (f.type === 'hill' || f.type === 'dip') return <g key={i}><circle cx={X(f.x)} cy={Z(f.z)} r={(f.radius || 6) * sc} fill="none" stroke={f.type === 'hill' ? '#ffd166' : '#5eb1ff'} strokeDasharray="4 4" />{dot(f.x, f.z, f.type === 'hill' ? '#ffd166' : '#5eb1ff', (e) => drag(e, i, 'c'), `${f.type}: drag to move`)}</g>;
        if (f.type === 'cliff') return <g key={i}><line x1={X(f.x1)} y1={Z(f.z1)} x2={X(f.x2)} y2={Z(f.z2)} stroke="#f87171" strokeWidth="3" />{dot(f.x1, f.z1, '#f87171', (e) => drag(e, i, 'p1'), 'cliff edge end')}{dot(f.x2, f.z2, '#f87171', (e) => drag(e, i, 'p2'), 'cliff edge end')}</g>;
        if ((f.type === 'path' || f.type === 'road') && f.points?.length) return <g key={i}><polyline points={f.points.map((p) => `${X(p[0])},${Z(p[1])}`).join(' ')} fill="none" stroke="#e8d3a6" strokeWidth="2" strokeDasharray="5 3" />{f.points.map((p, j) => <g key={j}>{dot(p[0], p[1], '#e8d3a6', (e) => drag(e, i, 'pt' + j), `${f.type} point`, 5)}</g>)}</g>;
        return null;
      })}
    </g>
  );
}

function TerrainPanel({ terrain, set, fog }) {
  const t = terrain || { ground: 'grass', roughness: 0.3, features: [] };
  const setT = (fn) => set((s) => { s.terrain = s.terrain || { ground: 'grass', roughness: 0.3, features: [] }; fn(s.terrain); });
  const addF = (type) => setT((tt) => {
    const f = type === 'hill' ? { type, x: 0, z: -20, radius: 12, height: 6 } : type === 'dip' ? { type, x: 8, z: 6, radius: 8, height: 2 }
      : type === 'slope' ? { type, angle: 180, grade: 0.08 } : type === 'cliff' ? { type, x1: -40, z1: -10, x2: 40, z2: -10, drop: 12, side: 1 }
      : type === 'water' ? { type, level: -1.5 } : { type, points: [[-10, 15], [0, 0], [10, -15]], width: type === 'road' ? 6 : 1.6 };
    tt.features.push(f);
  });
  const field = (i, k, label, min, max, step = 0.5) => (
    <label className="row small" style={{ gap: 4 }}>{label}<input className="inp" type="number" step={step} min={min} max={max} style={{ width: 64, padding: '2px 5px' }} value={t.features[i][k] ?? ''} onChange={(e) => setT((tt) => { tt.features[i][k] = Number(e.target.value); })} /></label>
  );
  return (
    <div className="col" style={{ gap: 8, marginTop: 8 }}>
      <div className="row small">
        <span className="muted">Start from</span>
        {TERRAIN_PRESETS.map((p) => <button key={p.id} className="chip" style={{ padding: '2px 9px', fontSize: 11.5 }} onClick={() => set((s) => { s.terrain = { ...JSON.parse(JSON.stringify(p.t)), size: 160, seed: Math.floor(Math.random() * 1000) }; })}>{p.label}</button>)}
      </div>
      <div className="row small">
        <span className="muted">Ground</span>
        <select className="inp" style={{ width: 140, padding: '2px 6px' }} value={t.ground} onChange={(e) => setT((tt) => { tt.ground = e.target.value; })}>{Object.entries(GROUNDS).map(([id, g]) => <option key={id} value={id}>{g.label}</option>)}</select>
        <span className="muted">Roughness</span><input type="range" min="0" max="1" step="0.05" value={t.roughness ?? 0.3} onChange={(e) => setT((tt) => { tt.roughness = Number(e.target.value); })} style={{ width: 120, accentColor: 'var(--accent)' }} />
        <span className="muted" title="Distance haze: 0 = crystal clear, 1 = normal, 3 = thick mist">Haze</span><input type="range" min="0" max="3" step="0.1" value={fog ?? 1} onChange={(e) => set((s) => { s.fog = Number(e.target.value); })} style={{ width: 90, accentColor: 'var(--accent)' }} />
        <select className="btn sm" value="" onChange={(e) => e.target.value && addF(e.target.value)} style={{ width: 130 }}><option value="">+ Add feature</option>{TERRAIN_FEATURES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select>
      </div>
      {t.features.map((f, i) => (
        <div key={i} className="row small" style={{ flexWrap: 'wrap', gap: 6, borderTop: '1px solid var(--line)', paddingTop: 6 }}>
          <b style={{ width: 70 }}>{TERRAIN_FEATURES.find((x) => x.id === f.type)?.label || f.type}</b>
          {(f.type === 'hill' || f.type === 'dip') && <>{field(i, 'height', 'height m', 0.2, 300)}{field(i, 'radius', 'radius m', 1, 200)}</>}
          {f.type === 'slope' && <>{field(i, 'grade', 'steepness', 0, 1, 0.01)}<label className="row small" style={{ gap: 4 }}>rises toward<select className="inp" style={{ width: 110, padding: '2px 5px' }} value={((Math.round(f.angle || 0) % 360) + 360) % 360} onChange={(e) => setT((tt) => { tt.features[i].angle = Number(e.target.value); })}><option value={180}>back (-z)</option><option value={0}>camera (+z)</option><option value={90}>right (+x)</option><option value={270}>left (-x)</option></select></label></>}
          {f.type === 'cliff' && <>{field(i, 'drop', 'drop m', 0.5, 500)}<Btn sm onClick={() => setT((tt) => { tt.features[i].side = -(tt.features[i].side || 1); })}>Flip side</Btn></>}
          {f.type === 'water' && field(i, 'level', 'level m', -500, 50, 0.1)}
          {(f.type === 'path' || f.type === 'road') && <>{field(i, 'width', 'width m', 0.5, 40)}<Btn sm onClick={() => setT((tt) => { const pts = tt.features[i].points; const a = pts[pts.length - 1]; pts.push([a[0] + 5, a[1] - 5]); })}>+ point</Btn></>}
          <div className="grow" />
          <Btn sm kind="ghost danger" icon="trash" onClick={() => setT((tt) => { tt.features.splice(i, 1); })} />
        </div>
      ))}
      <span className="small dim">Drag the yellow (hills), blue (dips), red (cliff edges) and sand (paths) handles on the map. People and props stand on the ground; the camera follows it.</span>
    </div>
  );
}
