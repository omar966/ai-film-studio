// Shot editor panels: keyframe timeline, lighting, and "direct with words".
import { useRef, useState } from 'react';
import { useStore, update } from '../store.js';
import { api } from '../api.js';
import { Btn, Icon } from './ui.jsx';
import { sampleCamera } from '../film/camera.js';
import { sampleCharacter, cameraKeys, layoutAt } from '../film/anim.js';
import { ENV_PRESETS, LIGHT_TYPES, LIGHT_SETUPS, buildSetup } from '../three/lighting.js';
import { aiDirectShot, aiBlocking, aiInbetweens } from '../ai/tasks.js';
import { aiReady, canSee } from '../ai/run.js';
import { prepImage, filesToImages } from '../script/importer.js';
import { titleCase } from '../export/promptBuilder.js';
import { uid } from '../script/parse.js';
import { shotLayout, blockingOf } from '../film/setup.js';
import { useFrame, lightingPreviewArgs } from '../three/thumbs.js';
import { lookById } from '../film/vocab.js';

// Rendered previews so you see what an environment or a lighting setup does before choosing it
function EnvThumb({ env, look }) {
  const url = useFrame(lightingPreviewArgs({ env, look, width: 160 }));
  return url ? <img src={url} alt="" style={{ aspectRatio: '4 / 3' }} /> : <div className="svgw" style={{ aspectRatio: '4 / 3' }}><div className="spin" /></div>;
}
function SetupThumb({ setup }) {
  const url = useFrame(lightingPreviewArgs({ setup, buildSetup, width: 160 }));
  return url ? <img src={url} alt="" style={{ aspectRatio: '4 / 3' }} /> : <div className="svgw" style={{ aspectRatio: '4 / 3' }}><div className="spin" /></div>;
}

const near = (a, b) => Math.abs(a - b) < 0.02;
const cleanKey = (k) => ({ pos: k.pos.map((n) => +n.toFixed(3)), target: k.target.map((n) => +n.toFixed(3)), lens: Math.round(k.lens * 10) / 10, roll: k.roll || 0 });

// ---- keyframe operations (all undoable)
export function setCameraKeyAt(shotId, t, key) {
  update((d) => {
    const s = d.shots.find((x) => x.id === shotId);
    const c = s.camera;
    const k = cleanKey(key);
    if (t <= 0.02) c.start = k;
    else if (t >= 0.98) c.end = k;
    else {
      c.mid = c.mid || [];
      const i = c.mid.findIndex((m) => near(m.t, t));
      if (i >= 0) c.mid[i] = { t: c.mid[i].t, ...k }; else { c.mid.push({ t: +t.toFixed(3), ...k }); c.mid.sort((a, b) => a.t - b.t); }
    }
    s.movement = 'keyframed'; s.cameraByHand = true;
  });
}
export function addCameraKey(shotId, t) {
  const s = useStore.getState().project.shots.find((x) => x.id === shotId);
  setCameraKeyAt(shotId, t, sampleCamera({ ...s.camera, handheld: 0 }, t));
}
export function setCharKeyAt(shotId, charId, t, patch) {
  update((d) => {
    const s = d.shots.find((x) => x.id === shotId);
    const base = shotLayout(d, s).characters?.[charId] || { x: 0, z: 0, rot: 0, pose: 'stand' };
    s.anim = s.anim || {};
    const keys = s.anim[charId] || [];
    const cur = sampleCharacter(base, keys, t, s.duration);
    const ground = typeof cur.pose === 'object' ? cur.pose.ground : cur.pose || 'stand';
    if (!keys.length && t > 0.02) keys.push({ t: 0, x: base.x, z: base.z, rot: base.rot || 0, pose: base.pose || 'stand' });
    const i = keys.findIndex((k) => near(k.t, t));
    const next = { t: +t.toFixed(3), x: +cur.x.toFixed(3), z: +cur.z.toFixed(3), rot: +(cur.rot || 0).toFixed(4), pose: ground, ...patch };
    if (i >= 0) keys[i] = { ...keys[i], ...patch, t: keys[i].t }; else keys.push(next);
    keys.sort((a, b) => a.t - b.t);
    s.anim[charId] = keys;
  });
}

function Diamond({ t, color, on, onPick, onDrag, title }) {
  const ref = useRef(null);
  const down = (e) => {
    e.stopPropagation(); onPick();
    if (!onDrag) return;
    const track = ref.current.parentElement.getBoundingClientRect();
    const move = (ev) => onDrag(Math.max(0, Math.min(1, (ev.clientX - track.left) / track.width)), false);
    const up = (ev) => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); onDrag(Math.max(0, Math.min(1, (ev.clientX - track.left) / track.width)), true); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  return <span ref={ref} title={title} onPointerDown={down} style={{ position: 'absolute', left: `calc(${t * 100}% - 6px)`, top: 5, width: 12, height: 12, transform: 'rotate(45deg)', background: color, border: on ? '2px solid #fff' : '1px solid #0008', cursor: onDrag ? 'ew-resize' : 'pointer', borderRadius: 2 }} />;
}

export function Timeline({ shot, project, t, setT, autoKey, setAutoKey, playing, togglePlay, selKey, setSelKey, onPickChar }) {
  const layout = shotLayout(project, shot);
  const chars = Object.keys(layout.characters || {}).map((id) => project.bible.characters.find((c) => c.id === id)).filter(Boolean);
  const [drag, setDrag] = useState(null);
  const trackClick = (e) => { const r = e.currentTarget.getBoundingClientRect(); setT(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))); };
  const camKeys = cameraKeys(shot.camera);
  const retimeCam = (i, nt, done) => {
    const v = Math.max(0.03, Math.min(0.97, nt));
    if (!done) { setDrag({ cam: i, t: v }); return; }
    setDrag(null);
    update((d) => { const c = d.shots.find((x) => x.id === shot.id).camera; c.mid[i].t = +v.toFixed(3); c.mid.sort((a, b) => a.t - b.t); });
  };
  const retimeChar = (id, i, nt, done) => {
    if (!done) { setDrag({ char: id, i, t: nt }); return; }
    setDrag(null);
    update((d) => { const ks = d.shots.find((x) => x.id === shot.id).anim[id]; ks[i].t = +nt.toFixed(3); ks.sort((a, b) => a.t - b.t); });
  };
  const delKey = () => {
    if (!selKey) return;
    update((d) => {
      const s = d.shots.find((x) => x.id === shot.id);
      if (selKey.track === 'cam' && selKey.mid != null) s.camera.mid.splice(selKey.mid, 1);
      if (selKey.track !== 'cam') { s.anim[selKey.track].splice(selKey.i, 1); if (s.anim[selKey.track].length < 2) { const k = s.anim[selKey.track][0]; if (k) { const L = blockingOf(d, s).characters[selKey.track]; if (L) Object.assign(L, { x: k.x, z: k.z, rot: k.rot, pose: k.pose }); } delete s.anim[selKey.track]; } }
    });
    setSelKey(null);
  };
  const row = { display: 'grid', gridTemplateColumns: '120px 1fr 132px', alignItems: 'center', gap: 8, height: 24 };
  const toast = useStore((s) => s.toast);
  const [ib, setIb] = useState(null);
  const inbetween = async (id) => { setIb(id); try { const n = await aiInbetweens(shot.id, id); toast(`${n} in-between pose${n === 1 ? '' : 's'} added`, 'good'); } catch (e) { toast(e.message, 'error'); } setIb(null); };
  const track = { position: 'relative', height: 22, background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 6, cursor: 'pointer' };
  const head = <span style={{ position: 'absolute', left: `${t * 100}%`, top: -3, bottom: -3, width: 2, background: 'var(--accent)', pointerEvents: 'none' }} />;
  return (
    <div className="timeline" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <Btn kind="primary" icon={playing ? 'pause' : 'play'} onClick={togglePlay} title="Play (Space)">{playing ? 'Pause' : 'Play'}</Btn>
        <span className="small muted" style={{ width: 78, fontFamily: 'var(--mono)' }}>{(t * shot.duration).toFixed(2)}s / {shot.duration}s</span>
        <button className={`kbtn ${autoKey ? 'end on' : ''}`} onClick={() => setAutoKey(!autoKey)} title="Animate mode: moving the camera or a character at the current time creates a keyframe">● {autoKey ? 'Animating' : 'Animate'}</button>
        <Btn sm icon="camera" onClick={() => addCameraKey(shot.id, t)} title="Keyframe the camera as it is now">Key camera</Btn>
        <div className="grow" />
        {selKey && <Btn sm kind="danger" icon="trash" onClick={delKey} disabled={selKey.track === 'cam' && selKey.mid == null}>Delete key</Btn>}
        <span className="small dim">{autoKey ? 'Move the camera or characters to set keys at the playhead.' : 'Click a track to move the playhead. Drag keys to retime.'}</span>
      </div>
      <div style={row}>
        <span className="small" style={{ color: '#fbbf24' }}><Icon name="camera" size={12} /> Camera</span>
        <div style={track} onClick={trackClick}>
          {camKeys.map((k, i) => {
            const mi = i > 0 && i < camKeys.length - 1 ? i - 1 : null;
            const tt = drag?.cam === mi && mi != null ? drag.t : k.t;
            return <Diamond key={i} t={tt} color={i === 0 ? 'var(--good)' : i === camKeys.length - 1 ? 'var(--bad)' : '#fbbf24'} on={selKey?.track === 'cam' && selKey.i === i}
              title={`${(tt * shot.duration).toFixed(2)}s`} onPick={() => { setSelKey({ track: 'cam', i, mid: mi }); setT(k.t); }} onDrag={mi != null ? (nt, done) => retimeCam(mi, nt, done) : null} />;
          })}
          {head}
        </div>
        <span />
      </div>
      {chars.map((c) => {
        const keys = shot.anim?.[c.id] || [];
        return (
          <div key={c.id} style={row}>
            <span className="small" style={{ color: c.color, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'pointer' }} onClick={() => onPickChar(c.id)}>{titleCase(c.name)}</span>
            <div style={track} onClick={trackClick}>
              {keys.map((k, i) => {
                const tt = drag?.char === c.id && drag.i === i ? drag.t : k.t;
                return <Diamond key={i} t={tt} color={c.color} on={selKey?.track === c.id && selKey.i === i} title={`${(tt * shot.duration).toFixed(2)}s · ${k.pose}`}
                  onPick={() => { setSelKey({ track: c.id, i }); setT(k.t); onPickChar(c.id); }} onDrag={(nt, done) => retimeChar(c.id, i, nt, done)} />;
              })}
              {!keys.length && <span className="small dim" style={{ position: 'absolute', left: 8, top: 2, pointerEvents: 'none' }}>holds its blocking</span>}
              {head}
            </div>
            <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}><button className="btn sm" onClick={() => setCharKeyAt(shot.id, c.id, t, {})} title="Keyframe this character at the playhead">+ key</button>{keys.length >= 2 && <button className="btn sm ai" disabled={!!ib || !aiReady()} onClick={() => inbetween(c.id)} title="AI adds natural breakdown poses between your key poses">{ib === c.id ? '...' : '✦ in-betweens'}</button>}</span>
          </div>
        );
      })}
    </div>
  );
}

// ---- lighting panel
export function LightPanel({ shot, project, onSelectLight, selected }) {
  const library = useStore((s) => s.library);
  const loadLibrary = useStore((s) => s.loadLibrary);
  const layout = project.layouts[shot.sceneId] || {};
  const lighting = layout.lighting || { env: { preset: project.direction.envPreset || 'look' }, lookLights: 1, lights: [] };
  const env = lighting.env || { preset: 'look' };
  const set = (fn) => update((d) => { const L = d.layouts[shot.sceneId]; L.lighting = L.lighting || { env: { preset: d.direction.envPreset || 'look' }, lookLights: 1, lights: [] }; fn(L.lighting); });
  const setEnv = (patch) => set((l) => { l.env = { ...(l.env || {}), ...patch }; });
  const hdris = library.filter((m) => m.kind === 'hdri');
  const L0 = layoutAt(shotLayout(project, shot), shot, 0);
  const subject = () => { const f = L0?.characters?.[shot.subjects[0]] || Object.values(L0?.characters || {})[0] || { x: 0, z: 0 }; return [f.x, 1.4, f.z]; };
  const addLight = (type) => set((l) => {
    const s = subject(); const c = shot.camera.start.pos;
    l.lights.push({ id: uid('li'), type, name: LIGHT_TYPES.find((x) => x.id === type).label, x: +(s[0] + (c[0] - s[0]) * 0.5 + 1.2).toFixed(2), y: 2.6, z: +(s[2] + (c[2] - s[2]) * 0.5).toFixed(2), tx: s[0], ty: 1.3, tz: s[2], color: type === 'point' ? '#ffc27a' : '#ffffff', intensity: 1 });
  });
  const patchLight = (id, patch) => set((l) => { Object.assign(l.lights.find((x) => x.id === id), patch); });
  const chars = Object.entries(L0?.characters || {}).map(([id, c]) => ({ id, c, ch: project.bible.characters.find((x) => x.id === id) })).filter((x) => x.ch);
  return (
    <div className="col" style={{ gap: 14 }}>
      <div>
        <h4>Environment (HDRI)</h4>
        <div className="gal">
          {ENV_PRESETS.map((e) => (
            <button key={e.id} className={`gi ${env.preset === e.id ? 'on' : ''}`} onClick={() => setEnv({ preset: e.id })} title={e.phrase || e.hint}>
              <EnvThumb env={e.id} look={lookById(project.direction.look)} />
              <span>{e.label}</span>
            </button>
          ))}
          {hdris.map((h) => (
            <button key={h.id} className={`gi ${env.preset === 'hdri' && env.hdriId === h.id ? 'on' : ''}`} onClick={() => setEnv({ preset: 'hdri', hdriId: h.id })}>
              <div className="svgw" style={{ aspectRatio: '4 / 3' }}><Icon name="image" /></div><span>{h.name}</span>
            </button>
          ))}
          <button className="gi" onClick={async () => { const a = await api.importModels('hdri'); await loadLibrary(); if (a?.[0]) setEnv({ preset: 'hdri', hdriId: a[0].id }); }} title="Upload an HDRI (.hdr, .exr) or a 360 panorama (.jpg, .png)">
            <div className="svgw" style={{ aspectRatio: '4 / 3' }}><Icon name="plus" /></div><span>Upload HDRI</span>
          </button>
        </div>
        <p className="small dim" style={{ margin: '4px 0 0' }}>Grey ball: how soft the light is and where it comes from. Mirror ball: what surrounds the scene.</p>
        {env.preset !== 'look' && (
          <div className="col" style={{ gap: 6, marginTop: 8 }}>
            <label className="row small"><span style={{ width: 90 }} className="muted">Intensity</span><input type="range" min="0" max="3" step="0.05" value={env.intensity ?? 1} onChange={(e) => setEnv({ intensity: Number(e.target.value) })} style={{ flex: 1, accentColor: 'var(--accent)' }} /></label>
            <label className="row small"><span style={{ width: 90 }} className="muted">Rotation</span><input type="range" min="0" max="360" value={env.rotation || 0} onChange={(e) => setEnv({ rotation: Number(e.target.value) })} style={{ flex: 1, accentColor: 'var(--accent)' }} /></label>
            <label className="row small"><input type="checkbox" checked={!!env.background} onChange={(e) => setEnv({ background: e.target.checked })} /> Show as background</label>
          </div>
        )}
        <label className="row small" style={{ marginTop: 6 }}><span style={{ width: 90 }} className="muted">Exposure</span><input type="range" min="0.2" max="2.5" step="0.05" value={env.exposure ?? 1} onChange={(e) => setEnv({ exposure: Number(e.target.value) })} style={{ flex: 1, accentColor: 'var(--accent)' }} /></label>
        <label className="row small"><span style={{ width: 90 }} className="muted">Look light</span><input type="range" min="0" max="1.5" step="0.05" value={lighting.lookLights ?? 1} onChange={(e) => set((l) => { l.lookLights = Number(e.target.value); })} style={{ flex: 1, accentColor: 'var(--accent)' }} /></label>
      </div>
      <div>
        <h4>Lighting setups</h4>
        <div className="gal">
          {LIGHT_SETUPS.map((x) => (
            <button key={x.id} className="gi" title={x.hint} onClick={() => set((l) => { const b = buildSetup(x.id, subject(), shot.camera.start.pos); l.lights = b.lights; l.lookLights = b.lookLights; })}>
              <SetupThumb setup={x.id} /><span>{x.label}</span>
            </button>
          ))}
        </div>
        <p className="small dim" style={{ margin: '6px 0 0' }}>Setups are placed around the shot's main character, relative to this shot's camera. They replace the scene's lights.</p>
      </div>
      <div>
        <h4><span className="grow">Lights ({lighting.lights?.length || 0})</span>
          <select className="btn sm" value="" onChange={(e) => e.target.value && addLight(e.target.value)} style={{ width: 110 }}><option value="">+ Add light</option>{LIGHT_TYPES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        </h4>
        {(lighting.lights || []).map((L) => (
          <div key={L.id} className="card" style={{ padding: 10, marginBottom: 8, borderColor: selected === L.id ? 'var(--accent)' : 'var(--line)' }} onClick={() => onSelectLight(L.id)}>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input type="color" value={L.color || '#ffffff'} onChange={(e) => patchLight(L.id, { color: e.target.value })} style={{ width: 30, height: 26, border: 'none', background: 'none', padding: 0 }} />
              <input className="inp" value={L.name || ''} onChange={(e) => patchLight(L.id, { name: e.target.value })} style={{ padding: '3px 6px' }} />
              <select className="inp" value={L.type} onChange={(e) => patchLight(L.id, { type: e.target.value })} style={{ width: 100, padding: '3px 6px' }}>{LIGHT_TYPES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
              <Btn sm kind="ghost danger" icon="trash" onClick={(e) => { e.stopPropagation(); set((l) => { l.lights = l.lights.filter((x) => x.id !== L.id); }); }} />
            </div>
            <label className="row small" style={{ marginTop: 6 }}><span className="muted" style={{ width: 70 }}>Intensity</span><input type="range" min="0" max="4" step="0.05" value={L.intensity ?? 1} onChange={(e) => patchLight(L.id, { intensity: Number(e.target.value) })} style={{ flex: 1, accentColor: 'var(--accent)' }} /></label>
            {L.type === 'spot' && <label className="row small"><span className="muted" style={{ width: 70 }}>Beam</span><input type="range" min="5" max="80" value={L.angle || 35} onChange={(e) => patchLight(L.id, { angle: Number(e.target.value) })} style={{ flex: 1, accentColor: 'var(--accent)' }} /></label>}
            {L.type === 'spot' && <label className="row small"><span className="muted" style={{ width: 70 }}>Softness</span><input type="range" min="0" max="1" step="0.05" value={L.softness ?? 0.4} onChange={(e) => patchLight(L.id, { softness: Number(e.target.value) })} style={{ flex: 1, accentColor: 'var(--accent)' }} /></label>}
            {L.type === 'area' && <label className="row small"><span className="muted" style={{ width: 70 }}>Size</span><input type="range" min="0.3" max="5" step="0.1" value={L.width || 1.5} onChange={(e) => patchLight(L.id, { width: Number(e.target.value), height: Number(e.target.value) * 0.8 })} style={{ flex: 1, accentColor: 'var(--accent)' }} /></label>}
            <div className="row small" style={{ marginTop: 4 }}>
              <span className="muted">Aim at</span>
              {chars.map(({ id, c, ch }) => <button key={id} className="chip" style={{ padding: '1px 8px', fontSize: 11 }} onClick={(e) => { e.stopPropagation(); patchLight(L.id, { tx: c.x, ty: 1.4, tz: c.z }); }}>{titleCase(ch.name)}</button>)}
              {L.type !== 'area' && L.type !== 'sun' && <label className="row"><input type="checkbox" checked={L.type === 'point' ? !!L.shadows : L.shadows !== false} onChange={(e) => patchLight(L.id, { shadows: e.target.checked })} /> Shadows</label>}
            </div>
          </div>
        ))}
        <p className="small dim" style={{ margin: 0 }}>Click a light in the director view to drag it. Lighting belongs to the scene and is described in the prompts.</p>
      </div>
    </div>
  );
}

// ---- direct with words
const EXAMPLES = [
  'She walks in from the door, stops at the table and sits; slow push in',
  'Low angle, he turns to face the window as the camera orbits around him',
  'Both stand facing each other, tense; handheld over-the-shoulder on her',
  'Wide shot, he runs across the frame from left to right, camera tracks with him',
];
export function DirectPanel({ shot, project }) {
  const toast = useStore((s) => s.toast);
  const library = useStore((s) => s.library);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(null);
  const [over, setOver] = useState(false);
  const ready = aiReady();
  const setRef = async (imgs) => { if (!imgs?.[0]) return; const r = await prepImage(imgs[0], 'frame'); update((d) => { d.shots.find((x) => x.id === shot.id).refImage = r; }); };
  const go = async () => {
    setBusy('direct');
    try { const n = await aiDirectShot(shot.id, text, library); toast(n || 'Shot directed. Press Play.', 'good'); } catch (e) { toast(e.message, 'error'); }
    setBusy(null);
  };
  const block = async () => {
    setBusy('block');
    try { const n = await aiBlocking(shot.sceneId, library, shot.id); toast(n ? `Blocked: ${n}` : 'Scene blocked', 'good'); } catch (e) { toast(e.message, 'error'); }
    setBusy(null);
  };
  return (
    <div className="col" style={{ gap: 14 }}>
      <div>
        <h4>Describe the shot</h4>
        <textarea className="inp" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="What happens, how people move, how the camera behaves, the light..." onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) go(); }} />
        <div className="row" style={{ marginTop: 8 }}>
          <Btn kind="primary" icon="wand" disabled={!text.trim() || !!busy || !ready} onClick={go}>{busy === 'direct' ? 'Directing...' : 'Direct it'}</Btn>
          <span className="small dim">Blocks, animates, frames and lights the shot. Ctrl+Enter. Undo with Ctrl+Z.</span>
        </div>
        <div className="chips" style={{ marginTop: 8 }}>{EXAMPLES.map((x) => <button key={x} className="chip" style={{ fontSize: 11.5, padding: '3px 9px' }} onClick={() => setText(x)}>{x}</button>)}</div>
        {!ready && <p className="small" style={{ color: 'var(--accent)' }}>Set up an AI engine in Settings to use this.</p>}
      </div>
      <div>
        <h4>Reference frame</h4>
        <div className={`dropzone ${over ? 'over' : ''}`} style={{ padding: shot.refImage ? 0 : 18, overflow: 'hidden', position: 'relative' }}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={async (e) => { e.preventDefault(); setOver(false); setRef(await filesToImages(e.dataTransfer.files, api)); }}
          onClick={async () => !shot.refImage && setRef(await api.openImages())}>
          {shot.refImage ? (
            <>
              <img src={shot.refImage.dataUrl} alt="" style={{ width: '100%', display: 'block' }} />
              <button className="btn sm" style={{ position: 'absolute', top: 6, right: 6 }} onClick={(e) => { e.stopPropagation(); update((d) => { delete d.shots.find((x) => x.id === shot.id).refImage; }); }}>Remove</button>
            </>
          ) : <span className="small muted">Drop a frame grab or photo here. The AI matches its framing, blocking and light. It's also sent with the prompt.</span>}
        </div>
        {!canSee() && shot.refImage && <p className="small" style={{ color: 'var(--accent)' }}>Your current AI engine can't see images. Claude Code, Codex or Gemini can.</p>}
      </div>
      <div>
        <h4>Blocking</h4>
        <div className="row"><Btn kind="ai" icon="sparkle" disabled={!!busy || !ready} onClick={block}>{busy === 'block' ? 'Blocking...' : 'AI blocking from references'}</Btn></div>
        <p className="small dim" style={{ margin: '6px 0 0' }}>Places everyone and the props for the whole scene, using the location photos and this shot's reference frame.</p>
      </div>
    </div>
  );
}
