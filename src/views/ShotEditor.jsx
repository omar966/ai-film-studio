import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, update } from '../store.js';
import { api } from '../api.js';
import { Btn, Icon, NameField } from '../components/ui.jsx';
import { MovementIcon } from '../components/Diagrams.jsx';
import { Stage } from '../three/Stage.js';
import { useFrame, shotFrameArgs } from '../three/thumbs.js';
import { frameShot } from '../film/plan.js';
import { SHOT_SIZES, ANGLES, MOVEMENTS, LENSES, PROP_TYPES, lookById, aspectValue, lensFeel } from '../film/vocab.js';
import { describeMove, autoBlocking } from '../film/camera.js';
import { layoutAt, sampleCharacter } from '../film/anim.js';
import { ActItOut } from '../components/ActItOut.jsx';
import { patchShot, reframe } from '../film/shotOps.js';
import { buildShotItem, titleCase } from '../export/promptBuilder.js';
import { uid } from '../script/parse.js';
import { PoseGallery, BodyPreview } from '../components/Bodies.jsx';
import { Timeline, LightPanel, DirectPanel, setCameraKeyAt, setCharKeyAt } from '../components/EditorPanels.jsx';
import { Segmented } from '../components/ui.jsx';
import { AnimaticDialog } from '../components/Animatic.jsx';
import { Assistant } from '../components/Assistant.jsx';
import { FramesPanel } from '../components/Frames.jsx';
import { sceneLighting, locationSet } from '../three/lighting.js';
import { aiBlocking, aiPose } from '../ai/tasks.js';
import { mirrorPose, poseLabel } from '../three/rig.js';
import { aiReady } from '../ai/run.js';
import { tripoGenerate } from '../ai/tripo.js';
import { shotLayout, blockingOf, isOwn, makeOwn, makeShared, addToCast, removeFromCast, previousShot } from '../film/setup.js';
import { newCharacter, renameCharacter } from '../film/breakdown.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function VariantThumb({ project, shot, variant, label, on, onPick }) {
  // framed like the real re-frame would (same side of the action as the shot before; a still camera frames where the action lands)
  const v = frameShot(project, { ...shot, ...variant, movement: 'static' }, previousShot(project, shot));
  const url = useFrame(shotFrameArgs(project, v, v.anim ? 'end' : 'start', 220));
  return (
    <button className={`gi ${on ? 'on' : ''}`} onClick={onPick} title={label}>
      {url ? <img src={url} alt="" /> : <div className="svgw"><div className="spin" /></div>}
      <span>{label}</span>
    </button>
  );
}

// Is this shot the same moment as the others (shared blocking) or its own action?
function SetupBar({ shot, own, prev }) {
  const toast = useStore((s) => s.toast);
  const set = (mode) => {
    update((d) => {
      const s = d.shots.find((x) => x.id === shot.id);
      if (mode === 'shared') makeShared(d, s); else makeOwn(d, s, mode === 'continue' ? 'prev' : 'scene');
      reframe(d, s);
    });
    toast(mode === 'shared' ? 'This shot now shares the scene blocking' : mode === 'continue' ? `This shot starts where shot ${prev?.number} ends` : 'This shot has its own blocking now: move people freely, other shots stay as they are', 'good');
  };
  const from = shot.blocking?.from;
  return (
    <div className="card" style={{ padding: 10 }}>
      <div className="small muted" style={{ marginBottom: 6 }}>Shot setup</div>
      <div className="segmented" style={{ display: 'flex' }}>
        <button className={!own ? 'on' : ''} style={{ flex: 1 }} onClick={() => own && window.confirm('Go back to the shared scene blocking? This shot\'s own positions and animation are dropped.') && set('shared')} title="Same moment as the other shared shots: only the camera is different (classic coverage)">Same setup</button>
        <button className={own && from !== 'prev' ? 'on' : ''} style={{ flex: 1 }} onClick={() => set('own')} title="New action: this shot gets its own copy of the blocking; moving people here doesn't touch other shots">New action</button>
        <button className={own && from === 'prev' ? 'on' : ''} style={{ flex: 1 }} disabled={!prev} onClick={() => set('continue')} title={prev ? `Own blocking that starts where shot ${prev.number} ends` : 'No earlier shot in this scene'}>Continue{prev ? ` from ${prev.number}` : ''}</button>
      </div>
      <div className="small dim" style={{ marginTop: 6 }}>{own ? (from === 'prev' ? `Starts where shot ${prev?.number || 'before'} ends. Changes here only affect this shot.` : 'Own blocking: changes here only affect this shot.') : 'Shares the scene blocking: moving people here moves them in every "same setup" shot of this scene.'}</div>
    </div>
  );
}

// Who is in this scene / shot: add, remove, create
function CastPanel({ project, shot, own, onSelect }) {
  const toast = useStore((s) => s.toast);
  const [name, setName] = useState('');
  const layout = shotLayout(project, shot);
  const set = locationSet(project, shot.sceneId);
  const inShot = (id) => !!layout.characters?.[id];
  const add = (id) => update((d) => { const s = d.shots.find((x) => x.id === shot.id); addToCast(d, s, id, set); reframe(d, s); });
  const remove = (id) => update((d) => { const s = d.shots.find((x) => x.id === shot.id); removeFromCast(d, s, id); });
  const create = () => {
    const n = name.trim().toUpperCase(); if (!n) return;
    let newId = null;
    update((d) => {
      newId = newCharacter(d, n);
      const s = d.shots.find((x) => x.id === shot.id); addToCast(d, s, newId, set);
    });
    setName(''); toast(`${n} added${own ? ' to this shot' : ' to the scene'}`, 'good');
  };
  const chars = [...project.bible.characters].sort((a, b) => (inShot(b.id) ? 1 : 0) - (inShot(a.id) ? 1 : 0));
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="small muted">{own ? 'Who is in THIS shot (it has its own blocking).' : 'Who is in this scene. Shared shots all see the same people; switch the shot to New action to change only this shot.'}</div>
      {chars.map((c) => {
        const here = inShot(c.id);
        return (
          <div key={c.id} className="row" style={{ flexWrap: 'nowrap', opacity: here ? 1 : 0.75 }}>
            <span style={{ width: 10, height: 10, borderRadius: 5, background: c.color, flex: 'none' }} />
            <span className="grow row" style={{ gap: 6, flexWrap: 'nowrap', minWidth: 0 }}><NameField value={titleCase(c.name)} title="Rename (everywhere in the film; the old name still matches the script)" onPick={here ? () => onSelect(c.id) : undefined} onRename={(n) => update((d) => renameCharacter(d, c.id, n))} /><span className="small dim">{c.role}</span></span>
            {here ? <>
              {shot.subjects.includes(c.id) && <span className="tag good">in frame</span>}
              <Btn sm kind="ghost danger" onClick={() => remove(c.id)}>Remove</Btn>
            </> : <Btn sm icon="plus" onClick={() => add(c.id)}>Add</Btn>}
          </div>
        );
      })}
      <div className="row" style={{ flexWrap: 'nowrap', marginTop: 4 }}>
        <input className="inp" placeholder="New character or extra, e.g. WAITER" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} />
        <Btn sm kind="primary" disabled={!name.trim()} onClick={create}>Add</Btn>
      </div>
    </div>
  );
}

function Section({ title, right, children }) {
  return <div><h4><span className="grow">{title}</span>{right}</h4>{children}</div>;
}

export default function ShotEditor() {
  const project = useStore((s) => s.project);
  const shotId = useStore((s) => s.editorShotId);
  const openEditor = useStore((s) => s.openEditor);
  const close = useStore((s) => s.closeEditor);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const platforms = useStore((s) => s.platforms);
  const toast = useStore((s) => s.toast);
  const shot = project.shots.find((s) => s.id === shotId);
  const scene = project.scenes.find((s) => s.id === shot?.sceneId);
  const sceneShots = project.shots.filter((s) => s.sceneId === shot?.sceneId);
  const idx = project.shots.findIndex((s) => s.id === shotId);
  const aspect = aspectValue(project.direction.aspect);
  const look = lookById(project.direction.look);
  const profile = platforms.find((p) => p.id === project.platformId) || platforms[0];

  const host = useRef(null);
  const stage = useRef(null);
  const [main, setMain] = useState('director');
  const [editKey, setEditKey] = useState('start');
  const [tool, setTool] = useState('move');
  const [scaling, setScaling] = useState(null); // size while dragging the scale handles
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [sel, setSel] = useState(null);
  const [showOthers, setShowOthers] = useState(true);
  const [carryTarget, setCarryTarget] = useState(true);
  const [blocking, setBlocking] = useState(false);
  const [tab, setTab] = useState('shot');
  const [animatic, setAnimatic] = useState(false);
  const [autoKey, setAutoKey] = useState(false);
  const [selKey, setSelKey] = useState(null);
  useEffect(() => { stage.current?.setAutoKey(autoKey); }, [autoKey]);
  const [tripoText, setTripoText] = useState(null);
  const library = useStore((s) => s.library);
  const loadLibrary = useStore((s) => s.loadLibrary);
  useEffect(() => { loadLibrary(); }, []);
  const carryRef = useRef(carryTarget); carryRef.current = carryTarget;
  const [poseEditId, setPoseEditId] = useState(null);
  const [poseNote, setPoseNote] = useState('');
  const [poseBusy, setPoseBusy] = useState(false);
  const poseCb = useRef(null);

  // stage lifecycle
  useEffect(() => {
    const st = new Stage(host.current, {
      onCameraChange: (which, key, t) => {
        const id = useStore.getState().editorShotId;
        if (which === 'cur') { setCameraKeyAt(id, t, key); return; }
        if (String(which).startsWith('k:')) { update((d) => { const s = d.shots.find((x) => x.id === id); const i = Number(which.slice(2)); s.camera.mid[i] = { ...key, t: s.camera.mid[i].t }; s.movement = 'keyframed'; s.cameraByHand = true; }); return; }
        update((d) => {
          const s = d.shots.find((x) => x.id === id); if (!s) return;
          const wasStill = same(s.camera.start, s.camera.end);
          s.camera[which] = key; s.cameraByHand = true;
          if (wasStill && which === 'start') s.camera.end = { ...key };
          s.lens = s.camera.start.lens;
          const mv = describeMove(s.camera);
          if ((s.camera.mid || []).length) s.movement = 'keyframed';
          else if (!(s.movement === 'handheld' && mv === 'static')) s.movement = mv;
        });
      },
      onLayoutChange: (layout) => {
        const id = useStore.getState().editorShotId;
        update((d) => { const s = d.shots.find((x) => x.id === id); if (!s) return; const B = blockingOf(d, s); B.characters = layout.characters || {}; B.props = layout.props || []; });
      },
      onSelect: (s) => setSel(s),
      onCharKey: (cid, t, st) => setCharKeyAt(useStore.getState().editorShotId, cid, t, st),
      onScaling: (k) => setScaling(k),
      // size of a person: a size key at the playhead (Animate on, or their size is already keyed), otherwise their size in the blocking
      onCharScale: (cid, k, at, auto) => {
        setScaling(null);
        const id = useStore.getState().editorShotId;
        update((d) => {
          const s = d.shots.find((x) => x.id === id); if (!s) return;
          const ks = s.xkeys?.[cid] || [];
          if (auto || ks.some((x) => x.scale != null)) {
            const t = at <= 0.02 ? 0 : +at.toFixed(3);
            const i = ks.findIndex((x) => Math.abs(x.t - t) < 0.02);
            const next = i >= 0 ? ks.map((x, j) => (j === i ? { ...x, scale: k } : x)) : [...ks, { t, scale: k }].sort((a, b) => a.t - b.t);
            s.xkeys = { ...(s.xkeys || {}), [cid]: next };
          } else { const c = blockingOf(d, s).characters[cid]; if (c) c.scale = k; }
        });
      },
      onPoseChange: (cid, pose) => poseCb.current?.(cid, pose),
      onLightsChange: (lights) => { const id = useStore.getState().editorShotId; update((d) => { const s = d.shots.find((x) => x.id === id); d.layouts[s.sceneId].lighting.lights = lights; }); },
      onPickShot: (id) => openEditor(id),
      onEditKey: (k) => setEditKey(k),
      onTime: (tt) => setT(tt),
      onEnded: () => setPlaying(false),
      onSwap: () => setMain((m) => (m === 'director' ? 'camera' : 'director')),
      moveTargetWithCamera: () => carryRef.current,
    });
    stage.current = st;
    window.__afsStage = st; // handy for debugging from devtools
    return () => st.dispose();
  }, []);

  useEffect(() => {
    if (!stage.current || !shot || !scene) return;
    stage.current.setData({
      scene, layout: { ...shotLayout(project, shot), lighting: sceneLighting(project, shot.sceneId) }, characters: project.bible.characters, look, aspect, shot,
      otherShots: showOthers ? sceneShots.filter((s) => s.id !== shot.id) : [],
      set: locationSet(project, shot.sceneId),
    });
  }, [project, shotId, showOthers]);

  useEffect(() => { stage.current?.setMain(main); }, [main]);
  useEffect(() => { stage.current?.setEditKey(editKey); }, [editKey]);
  useEffect(() => { stage.current?.setTool(tool); }, [tool]);
  useEffect(() => { setT(0); setPlaying(false); stage.current?.pause(); stage.current?.setTime(0); setSel(null); setSelKey(null); stage.current?.select(null); stage.current?.stopPoseEdit(); setPoseEditId(null); }, [shotId]);
  const seek = (v) => { setT(v); setPlaying(false); stage.current?.setTime(v); };

  useEffect(() => {
    const h = (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
      if (e.key === 'Escape') close();
      if (e.key === ' ') { e.preventDefault(); togglePlay(); }
      if (e.key === 'g') setTool('move');
      if (e.key === 'r') setTool('rotate');
      if (e.key === 't' && !e.ctrlKey && !e.metaKey) setTool('scale');
      if (e.key === 'c') setMain((m) => (m === 'director' ? 'camera' : 'director'));
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel?.kind === 'prop') removeProp(sel.id);
      if (e.key === 'ArrowRight' && e.altKey) nav(1);
      if (e.key === 'ArrowLeft' && e.altKey) nav(-1);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const item = useMemo(() => (shot && profile ? buildShotItem(project, shot, profile) : null), [project, shot, profile]);
  if (!shot || !scene) return null;

  const togglePlay = () => {
    if (playing) { stage.current.pause(); setPlaying(false); }
    else { if (t >= 0.999) setT(0); stage.current.play(); setPlaying(true); }
  };
  const nav = (dir) => { const n = project.shots[idx + dir]; if (n) openEditor(n.id); };
  const pick = (patch) => patchShot(shot.id, patch);
  const layout = shotLayout(project, shot);
  const sceneChars = Object.keys(layout.characters || {});
  const own = isOwn(shot);
  const prev = previousShot(project, shot);
  const addProp = (type, modelId) => update((d) => {
    const L = blockingOf(d, d.shots.find((x) => x.id === shot.id));
    const tg = shot.camera.start.target;
    L.props.push({ id: uid('pr'), type, ...(modelId ? { modelId, size: 1.5 } : {}), x: +(tg[0] + (Math.random() - 0.5) * 2).toFixed(2), z: +(tg[2] - 1.5).toFixed(2), rot: 0, scale: 1 });
  });
  const runBlocking = async () => {
    if (!window.confirm('Let AI block this scene? It places the characters (with poses) and props, then re-frames every shot of the scene. You can undo it.')) return;
    setBlocking(true);
    try { const n = await aiBlocking(shot.sceneId, library); toast(n ? `Blocked: ${n}` : 'Scene blocked', 'good'); } catch (e) { toast(e.message, 'error'); }
    setBlocking(false);
  };
  const genProp = async () => {
    const text = tripoText; setTripoText(null);
    if (!text?.trim()) return;
    toast('Tripo is generating the prop. Progress is in the bottom bar.', 'info');
    try { const meta = await tripoGenerate({ name: text.slice(0, 40), kind: 'set', prompt: text }); await loadLibrary(); addProp('model', meta.id); toast('Prop added', 'good'); }
    catch (e) { toast(e.message, 'error'); }
  };
  const setCharPose = (id, pose) => {
    if (autoKey || shot.anim?.[id]?.length) { setCharKeyAt(shot.id, id, t, { pose }); return; }
    update((d) => { const c = blockingOf(d, d.shots.find((x) => x.id === shot.id)).characters[id]; if (c) c.pose = pose; });
  };
  poseCb.current = (id, pose) => setCharPose(id, pose);
  // Act it out (webcam or a video): the acted poses become pose keys through the shot; where they stand (or walk) stays as it is
  const actIt = (id, ks) => update((d) => {
    const s = d.shots.find((x) => x.id === shot.id); const st = shotLayout(d, s).characters?.[id]; if (!st || !ks.length) return;
    const base = s.anim?.[id]?.length ? s.anim[id] : null;
    const at = (tt) => { const c = base ? sampleCharacter(st, base, tt, s.duration) : st; return { x: c.x, z: c.z, rot: c.rot || 0 }; };
    const out = [{ t: 0, ...at(0), pose: ks[0].pose }];
    for (const k of ks) if (k.t > 0.02) out.push({ t: k.t, ...at(k.t), pose: k.pose, smooth: 'linear' });
    if (out[out.length - 1].t < 0.999) out.push({ t: 1, ...at(1), pose: out[out.length - 1].pose, smooth: true });
    s.anim = { ...(s.anim || {}), [id]: out };
  });
  const poseChar = poseEditId || (sel?.kind === 'character' ? sel.id : null);
  const togglePoseEdit = (id) => { if (poseEditId) { stage.current?.stopPoseEdit(); setPoseEditId(null); } else if (stage.current?.startPoseEdit(id)) setPoseEditId(id); else toast('This model has no rig, so it cannot be posed by hand.', 'info'); };
  const runPoseAI = async (mode) => {
    setPoseBusy(true);
    try { const pose = await aiPose(shot.id, poseChar, t, { mode, note: poseNote }); setCharPose(poseChar, pose); toast(`Pose: ${pose.label}`, 'good'); if (mode === 'describe') setPoseNote(''); }
    catch (e) { toast(e.message, 'error'); }
    setPoseBusy(false);
  };
  const setPropSize = (id, size) => update((d) => { const p = blockingOf(d, d.shots.find((x) => x.id === shot.id)).props.find((x) => x.id === id); if (p) p.size = size; });
  function removeProp(id) { update((d) => { const L = blockingOf(d, d.shots.find((x) => x.id === shot.id)); L.props = L.props.filter((p) => p.id !== id); }); setSel(null); stage.current.select(null); }
  const rotateSel = (deg) => update((d) => {
    const L = blockingOf(d, d.shots.find((x) => x.id === shot.id));
    const o = sel.kind === 'character' ? L.characters[sel.id] : L.props.find((p) => p.id === sel.id);
    if (o) o.rot = +((o.rot || 0) + (deg * Math.PI) / 180).toFixed(4);
  });
  const selName = sel?.kind === 'character' ? titleCase(project.bible.characters.find((c) => c.id === sel.id)?.name)
    : sel?.kind === 'prop' ? PROP_TYPES.find((p) => p.id === layout.props.find((x) => x.id === sel.id)?.type)?.label
    : sel?.kind === 'cam' ? `Camera ${sel.which}` : sel?.kind === 'tgt' ? `Look-at point (${sel.which})` : null;
  const lim = profile?.limits || { minDuration: 2, maxDuration: 15 };

  return (
    <div className="editor">
      <div className="bar">
        <Btn kind="ghost" icon="close" onClick={close}>Close</Btn>
        <span className="tag" style={{ fontFamily: 'var(--mono)', fontSize: 13 }}>{shot.number}</span>
        <b className="grow" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{scene.heading}</b>
        <Btn sm kind="ghost" icon="undo" onClick={undo} title="Undo (Ctrl+Z)" />
        <Btn sm kind="ghost" icon="redo" onClick={redo} title="Redo (Ctrl+Y)" />
        <Btn sm icon="film" onClick={() => setAnimatic(true)} title="Render this shot, its scene or the film to video">Animatic</Btn>
        {animatic && <AnimaticDialog onClose={() => setAnimatic(false)} shotId={shot.id} sceneId={shot.sceneId} />}
        <Btn sm icon="refresh" onClick={() => update((d) => { const s = d.shots.find((x) => x.id === shot.id); reframe(d, s, { force: true }); s.camera.mid = []; })} title="Recompute the camera from size, angle, lens and move">Re-frame</Btn>
        <Btn sm icon="up" style={{ transform: 'rotate(-90deg)' }} onClick={() => nav(-1)} disabled={idx <= 0} title="Previous shot (Alt+Left)" />
        <span className="small muted">{idx + 1} / {project.shots.length}</span>
        <Btn sm icon="up" style={{ transform: 'rotate(90deg)' }} onClick={() => nav(1)} disabled={idx >= project.shots.length - 1} title="Next shot (Alt+Right)" />
      </div>
      <div className="work">
        <div className="viewport">
          <div className="stage" ref={host}>
            <div className="hud">
              <Btn sm kind={main === 'director' ? 'on' : ''} icon="eye" onClick={() => setMain('director')}>Director view</Btn>
              <Btn sm kind={main === 'camera' ? 'on' : ''} icon="camera" onClick={() => setMain('camera')}>Through the lens</Btn>
              <span style={{ width: 8 }} />
              {main === 'director' && <>
                <Btn sm kind={tool === 'move' ? 'on' : ''} icon="move" onClick={() => setTool('move')} title="Move (G)">Move</Btn>
                <Btn sm kind={tool === 'rotate' ? 'on' : ''} icon="rotate" onClick={() => setTool('rotate')} title="Rotate (R)">Rotate</Btn>
                <Btn sm kind={tool === 'scale' ? 'on' : ''} icon="expand" onClick={() => setTool('scale')} title="Scale (T): select a person or a prop, then drag any handle (or the white centre) to make it bigger or smaller. With Animate on, or once their size is keyed, it sets a size key at the playhead.">Scale</Btn>
                {tool === 'scale' && scaling != null && <span className="tag" style={{ alignSelf: 'center' }}>{scaling.toFixed(2)}x</span>}
                <select className="btn sm" value="" onChange={(e) => { const v = e.target.value; if (!v) return; if (v === '__tripo') setTripoText(''); else if (v.startsWith('model:')) addProp('model', v.slice(6)); else addProp(v); }} style={{ background: '#11141bdd', width: 120 }}>
                  <option value="">+ Add prop</option>
                  <optgroup label="Blocks">{PROP_TYPES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</optgroup>
                  {library.filter((m) => m.kind === 'set').length > 0 && <optgroup label="My 3D models">{library.filter((m) => m.kind === 'set').map((m) => <option key={m.id} value={'model:' + m.id}>{m.name}</option>)}</optgroup>}
                  {api.tripo && <option value="__tripo">Generate with Tripo AI...</option>}
                </select>
                <Btn sm kind="ai" icon="sparkle" disabled={blocking || !aiReady()} onClick={runBlocking} title={aiReady() ? 'AI places the characters (with poses) and props from the scene text' : 'Set up an AI engine in Settings'}>{blocking ? 'Blocking...' : 'AI blocking'}</Btn>
                <Btn sm kind={showOthers ? 'on' : ''} onClick={() => setShowOthers(!showOthers)} title="Show the other shots of this scene as grey cameras (click one to jump to it)">Other cameras</Btn>
                <Btn sm kind={carryTarget ? 'on' : ''} onClick={() => setCarryTarget(!carryTarget)} title="When you drag the camera, its look-at point moves with it">Carry aim</Btn>
                <Btn sm onClick={() => window.confirm(own ? 'Reset the blocking of this shot?' : 'Reset the shared blocking of this scene?') && update((d) => { const s0 = d.shots.find((x) => x.id === shot.id); const B = blockingOf(d, s0); B.characters = autoBlocking(Object.keys(B.characters)); for (const s of own ? [s0] : d.shots.filter((x) => x.sceneId === shot.sceneId && !isOwn(x))) reframe(d, s); })}>Reset blocking</Btn>
              </>}
            </div>
            {tripoText !== null && (
              <div className="hud" style={{ top: 52 }}>
                <input className="inp" autoFocus style={{ width: 340, background: '#11141bee' }} placeholder="Describe the prop, e.g. rusty fishing boat" value={tripoText} onChange={(e) => setTripoText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') genProp(); if (e.key === 'Escape') setTripoText(null); }} />
                <Btn sm kind="primary" onClick={genProp}>Generate</Btn>
                <Btn sm onClick={() => setTripoText(null)}>Cancel</Btn>
              </div>
            )}
            {sel && main === 'director' && (
              <div className="hud" style={{ top: 'auto', bottom: 54, left: 12 }}>
                <span className="btn sm" style={{ cursor: 'default' }}><b>{selName}</b></span>
                {(sel.kind === 'character' || sel.kind === 'prop') && <>
                  <Btn sm onClick={() => rotateSel(-45)}>Turn left</Btn>
                  <Btn sm onClick={() => rotateSel(45)}>Turn right</Btn>
                  <Btn sm onClick={() => rotateSel(180)}>Turn around</Btn>
                </>}
                {sel.kind === 'prop' && layout.props.find((p) => p.id === sel.id)?.type === 'model' && (
                  <span className="btn sm" style={{ cursor: 'default' }}>Size
                    <input type="range" min="0.2" max="12" step="0.1" value={layout.props.find((p) => p.id === sel.id)?.size || 1.5} onChange={(e) => setPropSize(sel.id, Number(e.target.value))} style={{ width: 110, accentColor: 'var(--accent)' }} />
                    {layout.props.find((p) => p.id === sel.id)?.size || 1.5} m
                  </span>
                )}
                {sel.kind === 'prop' && <Btn sm kind="danger" icon="trash" onClick={() => removeProp(sel.id)}>Delete</Btn>}
              </div>
            )}
            <div className="help">
              {main === 'director'
                ? <>Click a character, prop, camera (<b style={{ color: 'var(--good)' }}>green = start</b>, <b style={{ color: 'var(--bad)' }}>red = end</b>) or a look-at dot and drag the arrows. Drag empty space to orbit, right-drag to pan, scroll to zoom. Click the small view to swap.</>
                : <>You are looking through the lens. Drag to swing the camera around its look-at point, right-drag to slide it, scroll to dolly in or out. Editing the <b style={{ color: editKey === 'start' ? 'var(--good)' : 'var(--bad)' }}>{editKey}</b> frame.</>}
            </div>
          </div>
          <Timeline shot={shot} project={project} t={t} setT={seek} autoKey={autoKey} setAutoKey={setAutoKey} playing={playing} togglePlay={togglePlay}
            selKey={selKey} setSelKey={(k) => { setSelKey(k); if (k?.track === 'cam') { const n = 2 + (shot.camera.mid || []).length; const w = k.i === 0 ? 'start' : k.i === n - 1 ? 'end' : 'k:' + (k.i - 1); setEditKey(w); } }}
            onPickChar={(id) => { stage.current?.select({ kind: 'character', id }); }} />
        </div>

        <div className="side2">
          <SetupBar shot={shot} own={own} prev={prev} />
          <Segmented value={tab} onChange={setTab} options={[{ id: 'cast', label: 'Cast' }, { id: 'chat', label: 'Assistant' }, { id: 'shot', label: 'Shot' }, { id: 'direct', label: 'Direct' }, { id: 'light', label: 'Light' }, { id: 'frames', label: 'Frames' }]} />
          {poseChar && project.bible.characters.find((c) => c.id === poseChar) && layout.characters[poseChar] && (
            <Section title={`Pose: ${titleCase(project.bible.characters.find((c) => c.id === poseChar).name)}`} right={<Btn sm kind="ghost" icon="close" onClick={() => { stage.current?.stopPoseEdit(); setPoseEditId(null); setSel(null); stage.current.select(null); }} />}>
              <div className="row" style={{ marginBottom: 8 }}>
                <Btn sm kind={poseEditId ? 'primary' : ''} onClick={() => togglePoseEdit(poseChar)} title="Drag the coloured handles on hands, feet, head and chest">{poseEditId ? '✓ Done posing' : '✋ Pose by hand'}</Btn>
                <Btn sm onClick={() => setCharPose(poseChar, mirrorPose(layoutAt(layout, shot, t).characters[poseChar]?.pose || 'stand'))}>Mirror</Btn>
                <Btn sm kind="ai" icon="sparkle" disabled={poseBusy || !aiReady()} onClick={() => runPoseAI('enhance')}>{poseBusy ? 'Posing...' : 'Enhance pose'}</Btn>
              </div>
              <div className="row" style={{ marginBottom: 8, flexWrap: 'nowrap' }}>
                <input className="inp" placeholder="Describe a pose, e.g. 'hands on head in despair'" value={poseNote} onChange={(e) => setPoseNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && poseNote.trim() && runPoseAI('describe')} />
                <Btn sm kind="ai" disabled={poseBusy || !poseNote.trim() || !aiReady()} onClick={() => runPoseAI('describe')}>Make it</Btn>
              </div>
              {poseEditId && <p className="small" style={{ margin: '0 0 8px', color: 'var(--accent)' }}>Press on a coloured circle and drag it (cyan = left hand and foot, pink = right, yellow = head, green = chest). Elbows and knees bend naturally. Drag empty space to look around.</p>}
              <div className="card" style={{ padding: 8, marginBottom: 8 }}><ActItOut duration={shot.duration || 5} onActed={(ks) => actIt(poseChar, ks)} /></div>
              <div className="small muted" style={{ marginBottom: 6 }}>Now: {poseLabel(layoutAt(layout, shot, t).characters[poseChar]?.pose || 'stand')}</div>
              <PoseGallery character={project.bible.characters.find((c) => c.id === poseChar)} pose={layout.characters[poseChar]?.pose || 'stand'} onPick={(p) => setCharPose(poseChar, p)} />
              <p className="small dim" style={{ margin: '6px 0 0' }}>{autoKey || shot.anim?.[sel.id]?.length ? `Sets a pose key at ${(t * shot.duration).toFixed(1)}s.` : own ? 'Applies to this shot only (it has its own blocking).' : 'Applies to every shot sharing the scene blocking. Make this shot independent above to change only this shot.'} Poses go into the prompt.</p>
            </Section>
          )}
          {tab === 'cast' && <CastPanel project={project} shot={shot} own={own} onSelect={(id) => stage.current?.select({ kind: 'character', id })} />}
          {tab === 'chat' && <Assistant shot={shot} t={t} />}
          {tab === 'frames' && <FramesPanel shot={shot} />}
          {tab === 'direct' && <DirectPanel shot={shot} project={project} />}
          {tab === 'light' && <LightPanel shot={shot} project={project} selected={sel?.kind === 'light' ? sel.id : null} onSelectLight={(id) => stage.current?.select({ kind: 'light', id })} />}
          {tab === 'shot' && <>
          <Section title="Shot size">
            <div className="gal">
              {SHOT_SIZES.map((s) => <VariantThumb key={s.id} project={project} shot={shot} variant={{ size: s.id }} label={`${s.short} · ${s.label}`} on={shot.size === s.id} onPick={() => pick({ size: s.id })} />)}
            </div>
          </Section>
          <Section title="Angle">
            <div className="gal four">
              {ANGLES.map((a) => <VariantThumb key={a.id} project={project} shot={shot} variant={{ angle: a.id }} label={a.label} on={shot.angle === a.id} onPick={() => pick({ angle: a.id })} />)}
            </div>
          </Section>
          <Section title="Camera move" right={<span className="small" style={{ color: '#fbbf24', textTransform: 'none', letterSpacing: 0 }}>{MOVEMENTS.find((m) => m.id === shot.movement)?.label}</span>}>
            <div className="gal four">
              {MOVEMENTS.filter((m) => m.id !== 'keyframed').map((m) => (
                <button key={m.id} className={`gi ${shot.movement === m.id ? 'on' : ''}`} onClick={() => pick({ movement: m.id })} title={m.hint}>
                  <div className="svgw"><MovementIcon id={m.id} width={84} height={52} /></div>
                  <span>{m.label}</span>
                </button>
              ))}
            </div>
          </Section>
          <Section title="Lens" right={<span className="small" style={{ textTransform: 'none', letterSpacing: 0 }}>{Math.round(shot.camera.start.lens)}mm · {lensFeel(shot.camera.start.lens)}</span>}>
            <div className="gal four">
              {LENSES.map((l) => <VariantThumb key={l} project={project} shot={shot} variant={{ lens: l }} label={`${l}mm`} on={shot.lens === l} onPick={() => pick({ lens: l })} />)}
            </div>
          </Section>
          <Section title="Duration" right={<span className="small" style={{ textTransform: 'none' }}>{shot.duration}s</span>}>
            <input type="range" min={lim.minDuration || 1} max={Math.max(lim.maxDuration || 15, shot.duration)} value={shot.duration} style={{ width: '100%', accentColor: 'var(--accent)' }}
              onChange={(e) => patchShot(shot.id, { duration: Number(e.target.value) }, { recompute: false })} />
          </Section>
          <Section title="In this shot">
            <div className="chips">
              {sceneChars.map((id) => {
                const c = project.bible.characters.find((x) => x.id === id); if (!c) return null;
                const on = shot.subjects.includes(id);
                return <button key={id} className={`chip ${on ? 'on' : ''}`} style={on ? { color: c.color, borderColor: c.color, background: c.color + '1a' } : null}
                  onClick={() => pick({ subjects: on ? shot.subjects.filter((x) => x !== id) : [...shot.subjects, id] })}>{titleCase(c.name)}</button>;
              })}
              {!sceneChars.length && <span className="small dim">No characters placed in this scene.</span>}
            </div>
            <p className="small dim" style={{ margin: '6px 0 0' }}>The first selected character is the focus of the framing.</p>
          </Section>
          <Section title="Action">
            <textarea className="inp" rows={3} value={shot.action} onChange={(e) => patchShot(shot.id, { action: e.target.value }, { recompute: false })} placeholder="What visibly happens" />
          </Section>
          <Section title="Dialogue" right={<Btn sm kind="ghost" icon="plus" onClick={() => update((d) => { d.shots.find((x) => x.id === shot.id).dialogue.push({ speaker: project.bible.characters.find((c) => c.id === shot.subjects[0])?.name || '', line: '' }); })} />}>
            {(shot.dialogue || []).map((l, i) => (
              <div key={i} className="row" style={{ marginBottom: 6, flexWrap: 'nowrap', alignItems: 'flex-start' }}>
                <select className="inp" style={{ width: 120 }} value={l.speaker} onChange={(e) => update((d) => { d.shots.find((x) => x.id === shot.id).dialogue[i].speaker = e.target.value; })}>
                  <option value="">-</option>
                  {project.bible.characters.map((c) => <option key={c.id} value={c.name}>{titleCase(c.name)}</option>)}
                </select>
                <textarea className="inp" rows={2} style={{ minHeight: 38 }} value={l.line} onChange={(e) => update((d) => { d.shots.find((x) => x.id === shot.id).dialogue[i].line = e.target.value; })} />
                <Btn sm kind="ghost" icon="trash" onClick={() => update((d) => { d.shots.find((x) => x.id === shot.id).dialogue.splice(i, 1); })} />
              </div>
            ))}
            {!(shot.dialogue || []).length && <span className="small dim">No dialogue.</span>}
          </Section>
          <Section title="Sound">
            <input className="inp" value={shot.sound || ''} onChange={(e) => patchShot(shot.id, { sound: e.target.value }, { recompute: false })} placeholder="rain on metal, distant sirens" />
          </Section>
          </>}
          {item && (
            <Section title={`Prompt for ${profile.name}`} right={<Btn sm icon="copy" onClick={async () => { await api.copyText(item.ai || item.text); toast('Prompt copied', 'good'); }}>Copy</Btn>}>
              <div className="promptbox">{item.ai && !item.aiStale ? item.ai : item.text}</div>
              {item.refs.length > 0 && (
                <div className="reflist" style={{ marginTop: 8 }}>
                  {item.refs.map((r) => <span key={r.tag} className="refchip"><img src={r.image.dataUrl} alt="" /><code>{r.tag}</code>{r.label}</span>)}
                </div>
              )}
              {item.warnings.map((w) => <div key={w} className="small" style={{ color: 'var(--accent)', marginTop: 6 }}>⚠ {w}</div>)}
            </Section>
          )}
        </div>
      </div>
    </div>
  );
}
