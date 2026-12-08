// Shot-by-shot directing: go through the script one moment (beat) at a time. For each moment you see the script,
// the shots that already cover it, and a shot being built: its setup (same moment / continue the action / new setup),
// where people start and where they move (top-down plan), the shot size, angle, move and lens with rendered previews.
// Add it and go on to the next moment, or let the AI suggest ideas for a moment or direct the rest for you.
import { terrainHeight } from '../three/terrain.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, update } from '../store.js';
import { Btn, Empty, Icon, NameField, Segmented } from '../components/ui.jsx';
import { PlanEdit } from '../components/PlanEdit.jsx';
import { MovementIcon } from '../components/Diagrams.jsx';
import { SHOT_SIZES, ANGLES, MOVEMENTS, LENSES, lensFeel, aspectValue } from '../film/vocab.js';
import { useFrame, shotFrameArgs } from '../three/thumbs.js';
import { sceneBeats, beatCoverage, shotBeforeBeat, draftForBeat } from '../film/beats.js';
import { buildShot, startBlocking, addPlannedShot, frameShot, withPlanScene, seatFor } from '../film/plan.js';
import { shotLayout, isOwn, freeSpot } from '../film/setup.js';
import { layoutAt } from '../film/anim.js';
import { mergeBible, heuristicBible, ensureLayout, newCharacter, renameCharacter } from '../film/breakdown.js';
import { locationSet, sceneLighting } from '../three/lighting.js';
import { LocationEditor3D } from '../components/LocationEditor3D.jsx';
import { describeMove, sampleCamera } from '../film/camera.js';
import { Stage } from '../three/Stage.js';
import { lookById } from '../film/vocab.js';
import { POSES, toCustom, dirsOf, twistOf, mirrorPose, poseLabel } from '../three/rig.js';
import { HAND_PROPS } from '../three/handProps.js';
import { PROP_TYPES } from '../film/vocab.js';
import { uid } from '../script/parse.js';
import { api } from '../api.js';
import { deleteShot } from '../film/shotOps.js';
import { aiBeatIdeas, aiDirectRemaining, runSequential, aiPoseFromWords, aiShotCommand } from '../ai/tasks.js';
import { aiReady } from '../ai/run.js';
import { paintFrames, imageReady } from '../ai/media.js';
import { titleCase } from '../export/promptBuilder.js';

const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
const atBeat = (cov, i) => (cov ? cov.order.filter((o) => o.beat === i).map((o) => o.shot) : []);
const SETUPS = {
  same: { label: 'Same moment, new angle', hint: 'Everyone stays where they are in the scene; only the camera changes. Classic coverage of one moment.' },
  continue: { label: 'Continue the action', hint: 'Starts exactly where the previous shot ended. Move people to play the next part of the action.' },
  new: { label: 'New setup', hint: 'A fresh arrangement for this shot only: place people anywhere. The other shots keep theirs.' },
};
const BODY_POSES = POSES.filter((p) => ['stand', 'walk', 'run', 'sit', 'sit-floor', 'kneel', 'crouch', 'lie', 'arms-crossed', 'point', 'hands-up', 'phone'].includes(p.id));
const OTS_LENS = { EWS: 24, WS: 24, FS: 35, MWS: 35, MS: 50, MCU: 85, CU: 85, ECU: 135, INS: 85 }; // the camera may still lengthen it to stay behind the shoulder
const ownName = (s) => (isOwn(s) ? (s.blocking?.from === 'prev' ? 'continues' : 'new setup') : 'same moment');

function Frame({ args, label }) {
  const url = useFrame(args);
  return (
    <div className="f" style={{ aspectRatio: String(args.aspect) }}>
      {url ? <img src={url} alt="" /> : <div className="svgw" style={{ height: '100%' }}><div className="spin" /></div>}
      <span>{label}</span>
    </div>
  );
}

// A rendered option for the shot being built (size or angle), framed on the planned blocking
function DraftThumb({ project, shot, prev, patch, label, hint, on, onPick }) {
  const v = frameShot(project, { ...shot, ...patch, movement: 'static' }, prev);
  const url = useFrame(shotFrameArgs(project, v, v.anim ? 'end' : 'start', 220)); // a still camera frames where the action lands
  return (
    <button className={`gi ${on ? 'on' : ''}`} onClick={onPick} title={hint || label}>
      {url ? <img src={url} alt="" /> : <div className="svgw"><div className="spin" /></div>}
      <span>{label}</span>
    </button>
  );
}

function BeatShot({ project, shot, onOpen }) {
  const url = useFrame(shotFrameArgs(project, shot, 'start', 280));
  return (
    <div className="beatshot">
      <div className="th" onClick={onOpen} title="Open in the 3D editor">{url ? <img src={url} alt="" /> : <div className="spin" />}<span className="badge">{shot.number}</span></div>
      <div className="small" style={{ padding: '6px 8px 0' }}>
        <b>{shot.size} · {(ANGLES.find((a) => a.id === shot.angle) || {}).label} · {(MOVEMENTS.find((m) => m.id === shot.movement) || {}).label}</b>
        <div className="dim">{shot.lens}mm · {shot.duration}s · {ownName(shot)}</div>
      </div>
      <div className="row" style={{ gap: 4, padding: '4px 6px 6px' }}>
        <Btn sm kind="ghost" icon="camera" onClick={onOpen}>3D</Btn>
        <div className="grow" />
        <Btn sm kind="ghost danger" icon="trash" title="Delete this shot" onClick={() => deleteShot(shot.id)} />
      </div>
    </div>
  );
}

function Idea({ project, scene, idea, prev, onUse }) {
  const shot = useMemo(() => {
    const P = withPlanScene(project, scene, idea.plan);
    try { return { P, s: buildShot(P, scene, idea.plan, prev) }; } catch (_) { return null; }
  }, [idea, project, prev, scene]);
  const a = useFrame(shot ? shotFrameArgs(shot.P, shot.s, 'start', 300) : null);
  const b = useFrame(shot && (shot.s.anim || JSON.stringify(shot.s.camera.start) !== JSON.stringify(shot.s.camera.end)) ? shotFrameArgs(shot.P, shot.s, 'end', 300) : null);
  if (!shot) return null;
  const s = shot.s;
  return (
    <div className="idea">
      <div className="frames2">{[a, b].filter(Boolean).map((u, i) => <div key={i} className="f" style={{ aspectRatio: String(aspectValue(project.direction.aspect)) }}><img src={u} alt="" /><span>{i ? 'End' : 'Start'}</span></div>)}{!a && <div className="f"><div className="spin" /></div>}</div>
      <div style={{ padding: '8px 10px' }}>
        <div style={{ fontWeight: 700 }}>{idea.title || `${s.size} ${s.angle}`}</div>
        <div className="small muted">{s.size} · {s.angle} · {(MOVEMENTS.find((m) => m.id === s.movement) || {}).label} · {s.lens}mm · {s.duration}s · {SETUPS[idea.plan.setup]?.label}</div>
        <div className="small" style={{ marginTop: 4 }}>{s.action}</div>
        {idea.notes && <div className="small dim" style={{ marginTop: 4 }}>{idea.notes}</div>}
      </div>
      <div style={{ padding: '0 10px 10px' }}><Btn sm kind="primary" icon="check" onClick={onUse}>Use this</Btn></div>
    </div>
  );
}

// The shot's camera in a live 3D view, like framing a camera in Blender: look through it and fly it (drag to orbit,
// right-drag to slide, wheel to dolly, W A S D / Q E to fly), or look around the set and drag the camera gizmos.
// Play loops the shot so you can watch the move while you adjust it.
function LiveCamera({ project, shot, scene, aspect, onCamera, onPerformed, onPlace, duration, lim, onDuration, poseId, onPose, onPick, onPickProp, onDeleteProp, focusId, painted, onPaint, paintBusy, canPaint, onPlayhead, seek, keyTimes = [], camKeyTimes = [] }) {
  const [showPaint, setShowPaint] = useState(true);
  const [editLoc, setEditLoc] = useState(false);
  const [perf, setPerf] = useState(null); // performing the camera: { phase: 'count' | 'rec', count, progress }
  useEffect(() => { if (painted) setShowPaint(true); }, [painted]);
  const host = useRef(null);
  const stage = useRef(null);
  const cbs = useRef({}); cbs.current = { onCamera, onPerformed, onPlace, onPose, onPick, onPickProp, onDeleteProp, onPlayhead, play: () => playRef.current?.() };
  const lockRef = useRef(true), focusRef = useRef(focusId); focusRef.current = focusId;
  const [main, setMain] = useState('camera');
  const [key, setKey] = useState('start');
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [t, setT] = useState(0);
  const moving = JSON.stringify(shot.camera.start) !== JSON.stringify(shot.camera.end) || !!shot.anim;
  const box = useRef(null);
  // full screen: the panel covers the whole window (works everywhere), and the desktop app also makes the window full screen
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (window.api?.setFullScreen) window.api.setFullScreen(full).catch(() => {});
    else if (full && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (!full && document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    if (!full) return;
    const esc = (e) => { if (e.key === 'Escape' && !document.body.classList.contains('loced-open')) setFull(false); };
    const left = () => { if (!window.api?.setFullScreen && !document.fullscreenElement) setFull(false); };
    window.addEventListener('keydown', esc); document.addEventListener('fullscreenchange', left);
    return () => { window.removeEventListener('keydown', esc); document.removeEventListener('fullscreenchange', left); };
  }, [full]);
  useEffect(() => () => { if (window.api?.setFullScreen) window.api.setFullScreen(false).catch(() => {}); }, []);
  const toggleFull = () => setFull((f) => !f);
  // lock the camera to the view (Blender): on = moving around in the camera view moves the shot camera
  const [lock, setLock] = useState(() => { try { return localStorage.getItem('afs.lockCam') !== '0'; } catch (_) { return true; } });
  lockRef.current = lock;
  useEffect(() => { stage.current?.setLock(lock); try { localStorage.setItem('afs.lockCam', lock ? '1' : '0'); } catch (_) { /* private mode */ } }, [lock]);
  useEffect(() => { stage.current?.setFocus(focusId); }, [focusId]);
  useEffect(() => {
    const st = new Stage(host.current, {
      // the camera is keyed where the playhead is: at the start, at the end, or a key in between
      onCameraChange: (which, k, at) => { const tt = which === 'cur' ? at : which; if (tt === 'start' || tt === 0) cbs.current.onCamera('start', k); else if (tt === 'end' || tt === 1) cbs.current.onCamera('end', k); else if (typeof tt === 'number') cbs.current.onCamera(tt <= 0.02 ? 'start' : tt >= 0.98 ? 'end' : tt, k); },
      onLayoutChange: (layout) => cbs.current.onPlace(layout),
      onTime: (tt) => setT(tt),
      onEnded: () => { setPlaying(false); cbs.current.onPlayhead?.(1); },
      onEditKey: (k) => setKey(k === 'end' ? 'end' : 'start'),
      onPoseChange: (id, pose) => cbs.current.onPose?.(id, pose, stage.current?.t || 0),
      onSelect: (sel) => { if (sel?.kind === 'character') cbs.current.onPick?.(sel.id); else if (sel?.kind === 'prop') cbs.current.onPickProp?.(sel.id); },
      onMain: (m) => setMain(m),
      onSpace: () => cbs.current.play(),
      onDeleteProp: (id) => cbs.current.onDeleteProp?.(id),
    });
    st.setLock(lockRef.current); st.setFocus(focusRef.current); st.setAutoKey(true);
    stage.current = st;
    window.__afsLiveStage = st; // for debugging from devtools
    return () => st.dispose();
  }, []);
  useEffect(() => {
    if (!stage.current) return;
    stage.current.setData({ scene, layout: { ...shotLayout(project, shot), lighting: sceneLighting(project, scene.id) }, characters: project.bible.characters, look: lookById(project.direction.look), aspect, shot, set: locationSet(project, scene.id) });
  }, [project, shot, scene?.id, aspect]);
  const posingRef = useRef(poseId); posingRef.current = poseId;
  useEffect(() => {
    const st = stage.current; if (!st) return;
    if (st.main !== main) st.setMain(main);
    if (main === 'director' && !posingRef.current && !st._keepView) st.frameDirector();
    st._keepView = false;
  }, [main]);
  useEffect(() => { stage.current?.setEditKey(key); if (!playing && stage.current) { stage.current.setTime(key === 'end' ? 1 : 0); setT(key === 'end' ? 1 : 0); cbs.current.onPlayhead?.(key === 'end' ? 1 : 0); } }, [key]);
  useEffect(() => { const st = stage.current; if (!st || !seek) return; st.setTime(seek.t); setT(seek.t); setPlaying(false); cbs.current.onPlayhead?.(seek.t); }, [seek?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const scrub = (v) => { const st = stage.current; if (!st) return; st.pause(); setPlaying(false); st.setTime(v); setT(v); cbs.current.onPlayhead?.(v); };
  useEffect(() => { if (stage.current) stage.current.loop = loop; }, [loop]);
  useEffect(() => { if (!moving && key === 'end') setKey('start'); }, [moving]);
  // pose by hand: look at the person from the side, at the start of the shot, with handles on hands, feet, head and chest
  useEffect(() => {
    const st = stage.current; if (!st) return;
    if (poseId) { st.pause(); setPlaying(false); setMain('director'); st.setMain('director'); st.setTime(st.t); cbs.current.onPlayhead?.(st.t); const id = setTimeout(() => st.startPoseEdit(poseId), 60); return () => clearTimeout(id); }
    else st.stopPoseEdit();
  }, [poseId]);
  const play = () => {
    const st = stage.current; if (!st) return;
    if (st.playing) { st.pause(); setPlaying(false); cbs.current.onPlayhead?.(st.t); return; }
    st.play(); setPlaying(true);
  };
  const playRef = useRef(null); playRef.current = play;
  return (
    <div ref={box} className="col" style={{ gap: 6, ...(full ? { position: 'fixed', inset: 0, zIndex: 5000, background: '#07080c', padding: 12, boxSizing: 'border-box' } : {}) }}>
      <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
        <Segmented value={main} onChange={(m) => { stage.current?.pause(); setPlaying(false); setMain(m); }} options={[{ id: 'camera', label: 'Camera view', hint: 'Look through the shot camera' }, { id: 'director', label: 'Free view', hint: 'Look around the set without touching the shot: drag to orbit, right-drag to slide, wheel to zoom, W A S D Q E to fly, F to frame what is selected' }]} />
        <Btn sm kind={lock ? 'primary' : 'ghost'} icon={lock ? 'lock' : 'unlock'} onClick={() => setLock((v) => !v)} title={lock ? 'Camera locked to the view: moving around in the camera view moves the shot camera. Click to unlock (then moving around only looks around).' : 'Camera not locked: moving around in the camera view takes you to the free view and leaves the shot as it is. Click to lock and move the camera.'}>{lock ? 'Camera follows view' : 'Camera stays'}</Btn>
        {main === 'director' && !poseId && <Btn sm kind="ghost" icon="camera" onClick={() => { stage.current?.cameraToView(); }} title="Put the shot camera exactly where you are looking from now">Camera to view</Btn>}
        <Btn sm kind="ghost" icon="focus" onClick={() => stage.current?.frameSelected()} title="Frame what is selected, or everyone in the shot (F)">Frame (F)</Btn>
        <span className="chip" style={{ padding: '1px 8px', fontSize: 11.5, cursor: 'help' }} title={'Keys (mouse over the 3D view):\nF  frame the selection\nG / R  move / rotate the selected person or prop (drag the arrows or ring)\nSpace  play / pause\nW A S D, Q E  fly (Shift = faster)\nDelete  remove the selected prop\nEsc  let go of the selection\n\nAnywhere on this page:\n1 to 9  shot size (wide to insert)\n[ and ]  previous / next moment\nCtrl+Enter  add the shot, next moment\nCtrl+Shift+Enter  add it, another angle\nCtrl+Z  undo'}>Keys</span>
        {moving && <Segmented value={playing ? key : t <= 0.02 ? 'start' : t >= 0.98 ? 'end' : null} onChange={(k) => { stage.current?.pause(); setPlaying(false); setKey(k); scrub(k === 'end' ? 1 : 0); }} options={[{ id: 'start', label: 'Start' }, { id: 'end', label: 'End' }]} />}
        <span className="grow" />
        <Btn sm icon={playing ? 'pause' : 'play'} onClick={play}>{playing ? 'Pause' : 'Play'}</Btn>
        <label className="row small" style={{ gap: 4, cursor: 'pointer' }}><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} />Loop</label>
        <span className="dim" style={{ width: 70, textAlign: 'right' }}>{(t * shot.duration).toFixed(1)}s / {shot.duration}s</span>
        <span className="muted" title="How long the shot lasts">Length</span>
        <input type="range" min={lim.min} max={lim.max} step="1" value={duration} onChange={(e) => onDuration(Number(e.target.value))} style={{ width: 90, accentColor: 'var(--accent)' }} />
        <span style={{ width: 26 }}>{duration}s</span>
        <Btn sm kind={full ? 'primary' : 'ghost'} icon="expand" onClick={toggleFull} title={full ? 'Leave full screen (Esc)' : 'Full screen'}>{full ? 'Exit full screen' : 'Full screen'}</Btn>
      </div>
      <div style={{ position: 'relative', width: '100%', ...(full ? { flex: 1, minHeight: 0 } : {}) }}>
        <div ref={host} className="livecam" style={{ width: '100%', ...(full ? { height: '100%' } : { aspectRatio: '16 / 10' }), borderRadius: 10, overflow: 'hidden', background: '#07080c', position: 'relative' }} />
        {painted && showPaint && <img src={painted} alt="Painted frame" onClick={() => setShowPaint(false)} title="The painted first frame. Click to go back to the 3D view." style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', background: '#07080c', borderRadius: 10, cursor: 'pointer' }} />}
        <div style={{ position: 'absolute', left: 10, bottom: 10, display: 'flex', gap: 6 }}>
          {onPaint && <Btn sm kind="ai" icon="image" disabled={!canPaint || paintBusy} onClick={onPaint} title={canPaint ? 'Paint this frame as it will look in the film: the 3D view, your characters and locations, the look you chose' : 'Add a key for an image model in Settings, Generation, to paint frames'}>{paintBusy ? 'Painting...' : painted ? 'Paint again' : 'Paint it'}</Btn>}
          {painted && <Btn sm kind={showPaint ? 'primary' : 'ghost'} icon="eye" onClick={() => setShowPaint((v) => !v)}>{showPaint ? 'Back to 3D' : 'Show painted'}</Btn>}
          {!perf && <Btn sm kind="ghost" icon="camera" onClick={() => stage.current?.startPerform({ onState: setPerf, onDone: (keys) => { setPerf(null); cbs.current.onPerformed?.(keys); }, onCancel: () => setPerf(null) })} title="Operate the camera yourself while the shot plays: after a 3-second countdown, move with W A S D (Q E down and up, Shift faster), drag to look, wheel to zoom. A gamepad works too. The move you make becomes the shot's camera.">Perform camera</Btn>}
          {scene?.locationId && <Btn sm kind="ghost" icon="map" onClick={() => setEditLoc(true)} title="Open the location in the 3D editor, starting from this camera: move and add pieces, sculpt the ground, project photos or a painted view">Edit location</Btn>}
        </div>
        {perf && <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', borderRadius: 10, boxShadow: perf.phase === 'rec' ? 'inset 0 0 0 3px #ef4444' : 'inset 0 0 0 3px #f5b544' }}>
          {perf.phase === 'count' && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 72, fontWeight: 700, color: '#fff', textShadow: '0 2px 10px #000' }}>{perf.count || ''}</div>}
          <div className="small" style={{ position: 'absolute', left: 12, top: 10, color: '#fff', textShadow: '0 1px 3px #000', display: 'flex', alignItems: 'center', gap: 6 }}>
            {perf.phase === 'rec' ? <><span style={{ width: 10, height: 10, borderRadius: 5, background: '#ef4444' }} /><b>REC</b></> : <b>Get ready</b>}
            <span>W A S D move · Q E down / up · drag to look · wheel to zoom · Shift faster · Esc cancels</span>
          </div>
          {perf.phase === 'rec' && <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, background: '#0006' }}><div style={{ width: `${Math.round((perf.progress || 0) * 100)}%`, height: '100%', background: '#ef4444' }} /></div>}
        </div>}
        {editLoc && <LocationEditor3D locationId={scene.locationId} startCam={stage.current?._key?.('cur') || shot.camera?.start} onClose={() => setEditLoc(false)} />}
      </div>
      <div className="row small" style={{ gap: 8 }} title="The playhead: drag to any moment of the shot. Moving the camera here sets a camera key (blue); posing someone sets a pose key (yellow).">
        <span className="muted">Time</span>
        <div style={{ position: 'relative', flex: 1, height: 22, display: 'flex', alignItems: 'center' }}>
          <input type="range" min="0" max="1" step="0.005" value={t} onChange={(e) => scrub(Number(e.target.value))} style={{ width: '100%', accentColor: 'var(--accent)' }} aria-label="Playhead" />
          {camKeyTimes.map((k, i) => <span key={'c' + i} onClick={() => scrub(k)} title={`Camera key at ${(k * shot.duration).toFixed(1)}s`} style={{ position: 'absolute', left: `calc(${k * 100}% - 5px)`, bottom: 0, width: 10, height: 10, transform: 'rotate(45deg)', background: '#38bdf8', border: '1px solid #000', cursor: 'pointer' }} />)}
          {keyTimes.map((k, i) => <span key={i} onClick={() => scrub(k)} title={`Pose key at ${(k * shot.duration).toFixed(1)}s`} style={{ position: 'absolute', left: `calc(${k * 100}% - 5px)`, top: 0, width: 10, height: 10, transform: 'rotate(45deg)', background: '#facc15', border: '1px solid #000', cursor: 'pointer' }} />)}
        </div>
        <span style={{ width: 40 }}>{(t * shot.duration).toFixed(1)}s</span>
      </div>
      <div className="small dim">{poseId ? <>Posing: drag a coloured ball to pull a hand, foot, the head or chest (cyan = left, pink = right; elbows and knees bend by themselves). Click a <b>white ring</b> on a joint to turn just that joint with the rotate rings: turn the head, twist the chest, swing an arm. Or type what you want in the character panel. {t > 0.02 ? <b>Posing at {(t * shot.duration).toFixed(1)}s: this sets a pose key at that moment.</b> : 'Move the Time bar first to pose a later moment (a pose key).'}</> : main === 'camera'
        ? (lock ? <>{t <= 0.02 || t >= 0.98 ? <>Moving the <b style={{ color: t >= 0.98 ? '#f87171' : '#4ade80' }}>{t >= 0.98 ? 'end' : 'start'}</b> camera of the shot</> : <>Moving the camera <b style={{ color: '#38bdf8' }}>at {(t * shot.duration).toFixed(1)}s</b>: this sets a camera key there</>}: drag to orbit, <b>Alt + drag</b> to turn it where it stands (look away from the people), right-drag to slide, scroll to dolly, <b>W A S D</b> / <b>Q E</b> to fly (Shift = faster), <b>F</b> to frame the selected person.</>
          : <>Camera stays where it is: drag, scroll or W A S D take you to the free view. Lock the camera to move the shot.</>)
        : <>Free view: orbit, slide, zoom and fly (W A S D Q E) around the set. <b>F</b> frames what is selected. Click a camera or its aim ball and drag the arrows, or press <b>Camera to view</b> to shoot from where you are.</>}</div>
    </div>
  );
}

// Faster posing for the selected person: say what they do (AI), quick fixes, and things in their hands
const groundOf = (p) => (typeof p === 'string' ? (p.startsWith('clip:') ? 'stand' : p) : p?.ground || 'stand');
// Act it out: film yourself (webcam) or pick a video of someone acting; body tracking on this computer turns it into pose keys
function ActItOut({ duration, onActed }) {
  const toast = useStore((s) => s.toast);
  const [secs, setSecs] = useState(() => Math.max(3, Math.min(12, Math.round(duration || 5))));
  const [state, setState] = useState(null); // { what, count, progress }
  const vid = useRef(null);
  const fileIn = useRef(null);
  const done = (keys, from) => {
    if (!keys?.length) return;
    const len = keys[keys.length - 1].time || 0.01;
    const k = len > duration ? duration / len : 1; // longer than the shot: squeeze it in; shorter: real speed, then hold
    onActed(keys.map((x) => ({ t: +Math.min(1, (x.time * k) / duration).toFixed(3), pose: x.pose })));
    toast(`Acted ${from}: ${keys.length} poses over ${(len * k).toFixed(1)}s. Press Play to watch.`, 'good');
  };
  const webcam = async () => {
    if (!navigator.mediaDevices?.getUserMedia) { toast('No camera found on this computer.', 'error'); return; }
    setState({ what: 'Loading body tracking...' });
    try {
      const cap = await import('../three/capture.js');
      const keys = await cap.captureWebcam({ seconds: secs,
        onStream: (st) => { if (vid.current) { vid.current.srcObject = st; if (st) vid.current.play().catch(() => {}); } },
        onCount: (n) => setState({ what: n ? `Get ready... ${n}` : 'Action!', count: n }),
        onProgress: (p) => setState({ what: 'Action!', progress: p }) });
      done(keys, 'on camera');
    } catch (e) { toast(/Permission|NotAllowed/i.test(e.name + e.message) ? 'The camera was blocked. Allow camera access and try again.' : e.message, 'error'); }
    setState(null);
  };
  const video = async (file) => {
    if (!file) return;
    setState({ what: 'Loading body tracking...' });
    try {
      const cap = await import('../three/capture.js');
      const keys = await cap.captureVideo(file, { maxSeconds: Math.max(duration * 2, 12), onProgress: (p) => setState({ what: `Reading the video... ${Math.round(p * 100)}%`, progress: p }) });
      done(keys, 'from the video');
    } catch (e) { toast(e.message, 'error'); }
    setState(null);
  };
  return (
    <div className="col" style={{ gap: 4 }}>
      <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
        <span className="muted" title="Act the moment yourself: your movement becomes this character's poses through the shot">Act it out</span>
        <Btn sm kind="ghost" icon="camera" disabled={!!state} onClick={webcam} title="Film yourself with this computer's camera: a 3-second countdown, then act. Stand back so the camera sees you down to the hips (or your whole body).">Webcam</Btn>
        <select className="inp" style={{ width: 70, padding: '3px 6px' }} value={secs} disabled={!!state} onChange={(e) => setSecs(Number(e.target.value))} title="How long to record">{[3, 5, 8, 12, 20].map((n) => <option key={n} value={n}>{n}s</option>)}</select>
        <Btn sm kind="ghost" icon="film" disabled={!!state} onClick={() => fileIn.current?.click()} title="Use a video of someone acting it (filmed on a phone is fine)">Use a video</Btn>
        <input ref={fileIn} type="file" accept="video/*,.mp4,.webm,.mov,.m4v" style={{ display: 'none' }} onChange={(e) => { video(e.target.files?.[0]); e.target.value = ''; }} />
        {state && <span className="small" style={{ color: 'var(--accent)' }}>{state.what}</span>}
      </div>
      <div style={{ position: 'relative', display: state && !String(state.what).startsWith('Reading') && !String(state.what).startsWith('Loading') ? 'block' : 'none', maxWidth: 260 }}>
        <video ref={vid} muted playsInline style={{ width: '100%', borderRadius: 6, transform: 'scaleX(-1)', background: '#000' }} />
        {state?.count > 0 && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 56, fontWeight: 700, color: '#fff', textShadow: '0 2px 8px #000' }}>{state.count}</div>}
        {state?.progress != null && <div style={{ position: 'absolute', left: 0, bottom: 0, height: 4, width: `${Math.round(state.progress * 100)}%`, background: '#ef4444' }} />}
      </div>
    </div>
  );
}

function CharTools({ shot, id, c, camPos, ready, onChar, onMove, onActed, before }) {
  const toast = useStore((s) => s.toast);
  const saved = useStore((s) => s.project.poseLibrary) || [];
  const savePose = () => {
    const pose = typeof cur === 'object' && cur.custom ? cur : toCustom(dirsOf(cur), groundOf(cur), typeof cur === 'string' ? poseLabel(cur) : 'custom pose', twistOf(cur));
    const label = String(typeof cur === 'string' ? poseLabel(cur) : pose.label && pose.label !== 'custom pose' ? pose.label : `my pose ${saved.length + 1}`).slice(0, 40);
    update((d) => { d.poseLibrary = [...(d.poseLibrary || []), { id: uid('pose'), label, pose: { ...clone(pose), label } }]; });
    toast(`Saved "${label}" to your poses`, 'good');
  };
  const dropSaved = (pid) => update((d) => { d.poseLibrary = (d.poseLibrary || []).filter((x) => x.id !== pid); });
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(null);
  const cur = c.pose || 'stand';
  const go = async (animate) => {
    if (!words.trim()) { toast(animate ? 'Type what they do during the shot, e.g. "walks to the window and looks out"' : 'Type the pose, e.g. "arms crossed, looking down"', 'info'); return; }
    setBusy(animate ? 'anim' : 'pose');
    try {
      const r = await aiPoseFromWords(shot, id, cur, words.trim(), { animate });
      const patch = { pose: r.pose };
      if (Object.keys(r.hold || {}).length) patch.hold = { ...(c.hold || {}), ...r.hold };
      onChar(patch);
      if (r.end) {
        const rot = c.rot || 0, f = r.end.forward, l = r.end.left;
        const x = c.x + f * Math.sin(rot) + l * Math.cos(rot), z = c.z + f * Math.cos(rot) - l * Math.sin(rot);
        onMove({ x: +x.toFixed(2), z: +z.toFixed(2), rot: +(rot + (r.end.turn * Math.PI) / 180).toFixed(4), pose: r.end.pose, gait: r.end.gait === 'run' ? 'run' : 'walk' });
      }
      toast(r.end ? `Animated: ${r.pose.label} → ${r.end.pose.label}. Press Play.` : `Pose: ${r.pose.label}`, 'good');
      setWords('');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(null);
  };
  const lookAtCam = () => {
    const rot = c.rot || 0;
    let rel = Math.atan2(camPos[0] - c.x, camPos[2] - c.z) - rot; rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    const deg = (rel * 180) / Math.PI;
    const tw = { ...(twistOf(cur) || {}), head: Math.round(Math.max(-80, Math.min(80, deg * 0.75))), spine: Math.round(Math.max(-30, Math.min(30, deg * 0.25))) };
    onChar({ pose: toCustom(dirsOf(cur), groundOf(cur), 'looking at the camera', tw) });
  };
  const hold = c.hold || {};
  const library = useStore((s) => s.library) || [];
  const loadLibrary = useStore((s) => s.loadLibrary);
  const models = library.filter((m) => m.kind === 'set');
  const pickHold = async (side, v) => {
    if (!v) return setHold(side, null);
    if (v === '__upload') { const a = await api.importModels?.('set'); await loadLibrary?.(); if (a?.[0]) setHold(side, { model: a[0].id, label: a[0].name }); return; }
    if (v.startsWith('model:')) { const m = models.find((x) => x.id === v.slice(6)); return setHold(side, { model: v.slice(6), label: m?.name || '3D model' }); }
    setHold(side, { item: v });
  };
  const setHold = (side, v) => { const h = { ...hold }; if (v) h[side] = v; else delete h[side]; onChar({ hold: Object.keys(h).length ? h : undefined }); };
  const tweak = (side, patch) => setHold(side, { ...hold[side], ...patch });
  const rotOf = (side) => hold[side]?.rot || [0, 0, 0];
  const slider = (label, title, value, min, max, step, on, unit = '°') => (
    <><span className="muted" title={title}>{label}</span><input type="range" min={min} max={max} step={step} value={value} onChange={(e) => on(Number(e.target.value))} title={title} style={{ flex: 1, minWidth: 50, accentColor: 'var(--accent)' }} /><span style={{ width: 34 }}>{unit === 'x' ? `${value.toFixed(1)}x` : `${Math.round(value)}${unit}`}</span></>
  );
  return (
    <div className="col" style={{ gap: 6, marginBottom: 8 }}>
      <div className="row small" style={{ gap: 6 }}>
        <input className="inp grow" value={words} disabled={!!busy} onChange={(e) => setWords(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') go(e.shiftKey); }}
          placeholder={ready ? 'Say it: "arms crossed, looking at the floor" or "walks to the door and turns back"' : 'Connect the AI in Settings to pose by describing'} style={{ minWidth: 120, padding: '4px 8px' }} title="Enter = Pose, Shift+Enter = Animate" />
        <Btn sm icon="sparkle" disabled={!ready || !!busy} onClick={() => go(false)} title="Set the pose from your words (or fix the current one: &quot;lower the left arm&quot;)">{busy === 'pose' ? 'Posing...' : 'Pose'}</Btn>
        <Btn sm icon="play" disabled={!ready || !!busy} onClick={() => go(true)} title="Make them do it during the shot: a start pose, an end pose, and any walking or turning">{busy === 'anim' ? 'Animating...' : 'Animate'}</Btn>
      </div>
      <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
        <span className="muted">Quick fix</span>
        <Btn sm kind="ghost" icon="eye" onClick={lookAtCam} title="Turn the head (and a little of the chest) towards the camera">Look at camera</Btn>
        <Btn sm kind="ghost" icon="refresh" onClick={() => onChar({ pose: mirrorPose(cur) })} title="Swap left and right">Mirror</Btn>
        {before && <Btn sm kind="ghost" icon="copy" onClick={() => onChar({ pose: clone(before.pose || 'stand'), hold: before.hold ? clone(before.hold) : undefined })} title="Same pose and the same things in their hands as at the end of the previous shot (continuity)">Same as last shot</Btn>}
        <Btn sm kind="ghost" icon="save" onClick={savePose} title="Keep this pose in your poses, to use again on anyone in any shot">Save pose</Btn>
        {twistOf(cur) && <Btn sm kind="ghost" onClick={() => onChar({ pose: toCustom(dirsOf(cur), groundOf(cur), 'custom pose') })} title="Face the head and chest forward again">Face forward</Btn>}
      </div>
      {onActed && <ActItOut duration={shot.duration || 5} onActed={onActed} />}
      {saved.length > 0 && <div className="chips" style={{ gap: 4 }}>
        <span className="small muted" style={{ alignSelf: 'center' }}>My poses</span>
        {saved.map((x) => <span key={x.id} className="chip" style={{ padding: '1px 4px 1px 8px', fontSize: 11.5, display: 'inline-flex', gap: 4, alignItems: 'center' }}><button style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={() => onChar({ pose: clone(x.pose) })} title="Use this pose">{x.label}</button><button style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', opacity: 0.6 }} onClick={() => dropSaved(x.id)} title="Forget this pose">×</button></span>)}
      </div>}
      <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
        <span className="muted">Holds</span>
        {['R', 'L'].map((side) => (
          <select key={side} className="inp" style={{ width: 150, padding: '3px 6px' }} value={hold[side]?.model ? 'model:' + hold[side].model : hold[side]?.item || ''} onChange={(e) => pickHold(side, e.target.value)} title={`Something in their ${side === 'R' ? 'right' : 'left'} hand`}>
            <option value="">{side === 'R' ? 'Right hand: empty' : 'Left hand: empty'}</option>
            <optgroup label="Ready-made">{HAND_PROPS.map((h) => <option key={h.id} value={h.id}>{`${side === 'R' ? 'Right' : 'Left'}: ${h.label}`}</option>)}</optgroup>
            {models.length > 0 && <optgroup label="My 3D models">{models.map((m) => <option key={m.id} value={'model:' + m.id}>{`${side === 'R' ? 'Right' : 'Left'}: ${m.name}`}</option>)}</optgroup>}
            {api.importModels && <option value="__upload">Upload a 3D model from this computer...</option>}
          </select>
        ))}
      </div>
      {['R', 'L'].filter((side) => hold[side]).map((side) => (
        <div key={side} className="small" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr 38px auto 1fr 38px', gap: '4px 6px', alignItems: 'center' }}>
          <b style={{ gridColumn: '1 / 6' }}>{`${side === 'R' ? 'Right hand' : 'Left hand'}: ${hold[side].model ? hold[side].label || '3D model' : HAND_PROPS.find((h) => h.id === hold[side].item)?.label || ''}`}</b>
          <Btn sm kind="ghost danger" icon="trash" onClick={() => setHold(side, null)} title="Empty this hand" />
          {slider('Turn', 'Turn it around the fist', rotOf(side)[1], -180, 180, 5, (v) => tweak(side, { rot: [rotOf(side)[0], v, rotOf(side)[2]] }))}
          {slider('Tilt', 'Tilt it forward or back', rotOf(side)[0], -180, 180, 5, (v) => tweak(side, { rot: [v, rotOf(side)[1], rotOf(side)[2]] }))}
          {slider('Roll', 'Roll it sideways', rotOf(side)[2], -180, 180, 5, (v) => tweak(side, { rot: [rotOf(side)[0], rotOf(side)[1], v] }))}
          {slider('Size', 'Make it bigger or smaller', hold[side].scale || 1, 0.3, 3, 0.05, (v) => tweak(side, { scale: v }), 'x')}
        </div>
      ))}
    </div>
  );
}

// Props in this shot: built-in blocks, your own 3D models (upload GLB / FBX / OBJ from the computer), then move them
// in the 3D free view or with the sliders here
function PropTools({ props, selId, onSelect, onAdd, onEdit, onDelete }) {
  const library = useStore((s) => s.library) || [];
  const loadLibrary = useStore((s) => s.loadLibrary);
  const toast = useStore((s) => s.toast);
  const models = library.filter((m) => m.kind === 'set');
  const nameOf = (p) => p.label || (p.type === 'model' ? models.find((m) => m.id === p.modelId)?.name || '3D model' : PROP_TYPES.find((t) => t.id === p.type)?.label || p.type);
  const add = async (v) => {
    if (!v) return;
    if (v === '__upload') {
      const a = await api.importModels?.('set'); await loadLibrary?.();
      for (const m of a || []) onAdd({ type: 'model', modelId: m.id, size: 1, label: m.name });
      if (a?.length) toast(`${a.length === 1 ? a[0].name : `${a.length} models`} added. Drag it in the free view, or use the sliders.`, 'good');
      return;
    }
    if (v.startsWith('model:')) { const m = models.find((x) => x.id === v.slice(6)); onAdd({ type: 'model', modelId: m.id, size: 1, label: m.name }); return; }
    onAdd({ type: v });
  };
  const p = props.find((x) => x.id === selId);
  const deg = (r) => Math.round(((((r || 0) * 180) / Math.PI + 540) % 360) - 180);
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="chips" style={{ gap: 5, alignItems: 'center' }}>
        <span className="small muted">Props:</span>
        {props.map((x) => <button key={x.id} className={`chip ${x.id === selId ? 'on' : ''}`} style={{ padding: '2px 9px', fontSize: 12 }} onClick={() => onSelect(x.id === selId ? null : x.id)}>{nameOf(x)}</button>)}
        <select className="inp" style={{ width: 170, padding: '3px 6px' }} value="" onChange={(e) => add(e.target.value)} title="Put a prop in this shot">
          <option value="">+ Add a prop...</option>
          {api.importModels && <option value="__upload">Upload a 3D model from this computer (GLB, FBX, OBJ)...</option>}
          {models.length > 0 && <optgroup label="My 3D models">{models.map((m) => <option key={m.id} value={'model:' + m.id}>{m.name}</option>)}</optgroup>}
          <optgroup label="Simple blocks">{PROP_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</optgroup>
        </select>
      </div>
      {p && (
        <div className="card small" style={{ padding: 10, background: 'var(--panel2)', display: 'grid', gridTemplateColumns: 'auto 1fr 44px', gap: '5px 8px', alignItems: 'center' }}>
          <b style={{ gridColumn: '1 / 3' }}>{nameOf(p)}</b>
          <Btn sm kind="ghost danger" icon="trash" onClick={() => onDelete(p.id)} title="Take it out of the shot" />
          <span className="muted">{p.type === 'model' ? 'Size' : 'Scale'}</span>
          {p.type === 'model'
            ? <input type="range" min="0.1" max="12" step="0.05" value={p.size || 1} onChange={(e) => onEdit(p.id, { size: Number(e.target.value) })} title="Its largest side, in metres" style={{ accentColor: 'var(--accent)' }} />
            : <input type="range" min="0.2" max="5" step="0.05" value={p.scale || 1} onChange={(e) => onEdit(p.id, { scale: Number(e.target.value) })} style={{ accentColor: 'var(--accent)' }} />}
          <span>{p.type === 'model' ? `${(p.size || 1).toFixed(2)} m` : `${(p.scale || 1).toFixed(2)}x`}</span>
          <span className="muted">Turn</span>
          <input type="range" min="-180" max="180" step="5" value={deg(p.rot)} onChange={(e) => onEdit(p.id, { rot: +((Number(e.target.value) * Math.PI) / 180).toFixed(4) })} style={{ accentColor: 'var(--accent)' }} />
          <span>{deg(p.rot)}°</span>
          <span className="dim" style={{ gridColumn: '1 / 4' }}>Drag it in the 3D free view to move it (click it first), or press F there to frame it.</span>
        </div>
      )}
    </div>
  );
}

export default function DirectorView() {
  const project = useStore((s) => s.project);
  const platforms = useStore((s) => s.platforms);
  const setView = useStore((s) => s.setView);
  const openEditor = useStore((s) => s.openEditor);
  const toast = useStore((s) => s.toast);
  const pf = platforms.find((p) => p.id === project.platformId);
  const lim = { min: pf?.limits?.minDuration || 4, max: pf?.limits?.maxDuration || 15 };
  const ready = aiReady();

  // where we are in the script
  const pos = project.directorPos || {};
  const firstScene = project.scenes.find((s) => sceneBeats(s).length) || project.scenes[0];
  const [sceneId, setSceneId] = useState(() => (project.scenes.some((s) => s.id === pos.sceneId) ? pos.sceneId : firstScene?.id));
  const scene = project.scenes.find((s) => s.id === sceneId) || firstScene;
  const cov = useMemo(() => (scene ? beatCoverage(project, scene) : null), [project.shots, scene, project.bible.characters]);
  const beats = cov?.beats || [];
  const [beatI, setBeatI] = useState(() => (pos.sceneId === sceneId && pos.beat != null ? pos.beat : null));
  const beat = beats.find((b) => b.i === beatI) || beats.find((b) => !atBeat(cov, b.i).length) || beats[0] || null;
  const bIdx = beat ? beats.indexOf(beat) : -1;
  const progress = useMemo(() => project.scenes.map((sc) => {
    const c = beatCoverage(project, sc);
    return { id: sc.id, total: c.beats.length, covered: c.beats.filter((b) => atBeat(c, b.i).length).length };
  }), [project.shots, project.scenes, project.bible.characters]);
  const total = progress.reduce((n, p) => n + p.total, 0), covered = progress.reduce((n, p) => n + p.covered, 0);
  const allDone = total > 0 && covered >= total;

  useEffect(() => { if (beat && beat.i !== beatI) setBeatI(beat.i); }, [beat?.i]);
  useEffect(() => { if (scene && beat) update((d) => { d.directorPos = { sceneId: scene.id, beat: beat.i }; }, { history: false }); }, [scene?.id, beat?.i]);
  // the scene needs a cast and a blocking to direct
  useEffect(() => {
    if (!scene) return;
    const p = useStore.getState().project;
    if (p.layouts[scene.id] && (p.bible.characters.length || p.bible.locations.length)) return;
    update((d) => {
      if (!d.bible.characters.length && !d.bible.locations.length) mergeBible(d, heuristicBible(d));
      ensureLayout(d, d.scenes.find((s) => s.id === scene.id));
    }, { history: false });
  }, [scene?.id]);

  const prev = cov && beat ? shotBeforeBeat(cov, beat.i) : null;
  const set = scene ? locationSet(project, scene.id) : null;
  // interiors without a built set get the default 14 x 14 m room, like the 3D view
  const planSet = scene && !scene.intExt?.startsWith('EXT') && !set?.room && !set?.modelId ? { ...(set || {}), room: { w: 14, d: 14, h: 3.4 } } : set;

  // the shot being built
  const [seedN, setSeedN] = useState(0);
  const [draft, setDraft] = useState(null);
  const [sel, setSel] = useState(null);
  const [selProp, setSelProp] = useState(null);
  const [playT, setPlayT] = useState(0);
  const [seek, setSeek] = useState(null);
  const [newName, setNewName] = useState(null); // adding a new character on the spot
  useEffect(() => { setPlayT(0); setSeek({ t: 0, n: Date.now() }); }, [beatI, sceneId]);
  useEffect(() => { if (sel) setSelProp(null); }, [sel]);
  const [mode, setMode] = useState('place');
  const [tab, setTab] = useState('size');
  const [side, setSide] = useState('block');
  const [cmd, setCmd] = useState('');
  const [studio, setStudio] = useState(() => { try { return localStorage.getItem('afs.studioLayout') !== 'off'; } catch (_) { return true; } });
  const toggleStudio = () => setStudio((v) => { try { localStorage.setItem('afs.studioLayout', v ? 'off' : 'on'); } catch (_) { /* ok */ } return !v; });
  const [t, setT] = useState(1);
  const [look3d, setLook3d] = useState('live');
  const [posing, setPosing] = useState(null);
  const [ideas, setIdeas] = useState(null);
  const [busy, setBusy] = useState(null);
  const told = useRef(false);
  useEffect(() => {
    if (!scene || !beat) { setDraft(null); return; }
    const p = useStore.getState().project;
    const sc = p.scenes.find((s) => s.id === scene.id);
    if (!sc) return;
    const pv = shotBeforeBeat(beatCoverage(p, sc), beat.i);
    const base = draftForBeat(p, sc, beat, { prev: pv, first: !pv, lim });
    let blocking = null;
    // a line of dialogue picks up the action: whoever talks and whoever listens turn to each other if they had their backs turned
    if (beat.kind === 'dialogue' && base.setup === 'continue' && pv && base.subjects?.length > 1) {
      const st = startBlocking(p, sc, 'continue', pv).characters;
      const [a, b] = base.subjects.map((id) => st[id]);
      if (a && b) {
        for (const [x, y] of [[a, b], [b, a]]) {
          const want = Math.atan2(y.x - x.x, y.z - x.z);
          const diff = Math.abs(((want - (x.rot || 0) + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
          if (diff > (100 * Math.PI) / 180 && x.pose !== 'lie') x.rot = +want.toFixed(3);
        }
        blocking = st;
      }
    }
    setDraft({ id: 'draft', ...base, beat: beat.i, blocking, props: null, moves: {}, sound: '', notes: '' });
    setIdeas(null); setSel(null); setT(1); setMode('place'); setPosing(null); told.current = false;
  }, [scene?.id, beat?.i, seedN]);

  const P = useMemo(() => withPlanScene(project, scene, draft), [project, draft?.sceneBlocking, draft?.sceneProps, scene?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const vshot = useMemo(() => { try { return draft && scene ? buildShot(P, scene, draft, prev) : null; } catch (e) { console.warn(e); return null; } }, [P, draft, prev, scene]);
  const L = vshot ? shotLayout(P, vshot) : null;

  if (!project.scenes.length) return <div className="page"><h1>Direct shot by shot</h1><Empty title="No script yet"><p>Import a script on the Script page first.</p></Empty></div>;

  // ---- editing the draft
  const toOwn = (dr) => {
    const d2 = { ...dr, moves: { ...(dr.moves || {}) } };
    if (d2.setup === 'same') { d2.setup = 'new'; d2.blocking = clone(d2.sceneBlocking || project.layouts[scene.id]?.characters || {}); if (d2.sceneProps) d2.props = clone(d2.sceneProps); delete d2.sceneBlocking; delete d2.sceneProps; }
    d2.blocking = d2.blocking ? { ...d2.blocking } : startBlocking(project, scene, d2.setup, prev).characters;
    return d2;
  };
  const noteOwn = () => { if (draft.setup === 'same' && !told.current) { told.current = true; toast('This shot now has its own blocking (New setup). The other shots keep theirs.', 'info'); } };
  const editProps = (fn) => { noteOwn(); setDraft((dr) => { const d2 = toOwn(dr); d2.props = fn(clone(d2.props || L?.props || [])); return d2; }); };
  const addProp = (p) => {
    const tg = vshot.camera.start.target, cp = vshot.camera.start.pos;
    const id = uid('pr');
    // next to where the camera looks (to one side, so it doesn't hide the actors), so it shows up in the shot
    const dx = tg[0] - cp[0], dz = tg[2] - cp[2], n = Math.hypot(dx, dz) || 1, side = (L?.props || []).length % 2 ? -1.3 : 1.3;
    const x = +(tg[0] + (-dz / n) * side).toFixed(2), z = +(tg[2] + (dx / n) * side).toFixed(2);
    editProps((ps) => [...ps, { id, x, z, rot: 0, scale: 1, ...p }]);
    setSelProp(id);
  };
  // a pose at the playhead: at the start of the shot it is their pose; later it becomes a pose key at that moment
  const poseHere = (id, pose) => {
    if (playT <= 0.02) { editChar(id, { pose }); return; }
    const t = +playT.toFixed(3);
    setDraft((dr) => ({ ...dr, keys: { ...(dr.keys || {}), [id]: [...(dr.keys?.[id] || []).filter((k) => Math.abs(k.t - t) > 0.02), { t, pose }].sort((a, b) => a.t - b.t) } }));
  };
  const dropKey = (id, t) => setDraft((dr) => { const ks = (dr.keys?.[id] || []).filter((k) => k.t !== t); const keys = { ...(dr.keys || {}) }; if (ks.length) keys[id] = ks; else delete keys[id]; return { ...dr, keys }; });
  // size and height at the playhead: at the start of the shot they set the person; later they become a key at that moment
  const xKeyHere = (id, field, v) => {
    if (playT <= 0.02) { editChar(id, { [field]: v }); return; }
    const t = +playT.toFixed(3);
    setDraft((dr) => {
      const ks = (dr.xkeys?.[id] || []).map((k) => ({ ...k }));
      const k = ks.find((q) => Math.abs(q.t - t) <= 0.02);
      if (k) k[field] = v; else ks.push({ t, [field]: v });
      return { ...dr, xkeys: { ...(dr.xkeys || {}), [id]: ks.sort((a, b) => a.t - b.t) } };
    });
  };
  const dropXKey = (id, t) => setDraft((dr) => { const ks = (dr.xkeys?.[id] || []).filter((k) => k.t !== t); const xkeys = { ...(dr.xkeys || {}) }; if (ks.length) xkeys[id] = ks; else delete xkeys[id]; return { ...dr, xkeys }; });
  const editChar = (id, patch) => { noteOwn(); setDraft((dr) => { const d2 = toOwn(dr); d2.blocking[id] = { ...d2.blocking[id], ...patch }; return d2; }); };
  const editMove = (id, patch) => {
    noteOwn();
    setDraft((dr) => { const d2 = dr.setup === 'same' ? toOwn(dr) : { ...dr, moves: { ...(dr.moves || {}) } }; d2.moves[id] = { gait: 'walk', pose: 'stand', ...(d2.moves[id] || {}), ...patch }; return d2; });
  };
  const dropMove = (id) => setDraft((dr) => { const mv = { ...dr.moves }; delete mv[id]; return { ...dr, moves: mv }; });
  const toggleCast = (id) => {
    noteOwn();
    setDraft((dr) => {
      const d2 = toOwn(dr);
      if (d2.blocking[id]) {
        delete d2.blocking[id]; delete d2.moves[id];
        d2.subjects = (d2.subjects || []).filter((x) => x !== id);
      } else {
        const others = Object.values(d2.blocking);
        const near = others.length ? { x: others.reduce((n, c) => n + c.x, 0) / others.length, z: others.reduce((n, c) => n + c.z, 0) / others.length } : { x: 0, z: 0 };
        const p = freeSpot({ characters: d2.blocking, props: L?.props || [] }, set, near);
        d2.blocking[id] = { ...p, rot: others.length ? +Math.atan2(near.x - p.x, near.z - p.z).toFixed(3) : 0, pose: 'stand' };
        if ((d2.subjects || []).length < 3) d2.subjects = [...(d2.subjects || []), id];
      }
      return d2;
    });
  };
  // a new angle reframes automatically; a new camera move keeps a hand-placed camera and plays the move from there
  const setField = (k, v) => setDraft((dr) => ({ ...dr, [k]: v, ...(k === 'angle' ? { cam: undefined } : k === 'movement' && dr.cam ? { cam: { start: dr.cam.start } } : {}) }));
  // a hand-placed camera: starts from where the app put it, then follows the drags
  // heights are kept above the ground under the camera and under the point it looks at (hills, cliffs)
  const ground = (x, z) => (set?.terrain ? terrainHeight(set.terrain, x, z) : 0);
  const above = (p) => p[1] - ground(p[0], p[2]);
  const r3 = (v) => +v.toFixed(3);
  const aimAbove = (k) => { const h = above(k.target); return h < 0.3 || h > 4 ? 1.3 : h; }; // an automatic camera may aim at a far point below the ground
  const setCam = (which, k) => setDraft((dr) => {
    const cur = vshot.camera, prevK = cur[which];
    const cam = { start: dr.cam?.start || { pos: cur.start.pos, target: cur.start.target }, ...(dr.cam?.end ? { end: dr.cam.end } : {}), ...(dr.cam?.mid?.length ? { mid: dr.cam.mid } : {}) };
    const hp = Math.max(0.2, above(prevK.pos)), ht = aimAbove(prevK);
    cam[which] = { pos: [r3(k.pos[0]), r3(ground(k.pos[0], k.pos[2]) + hp), r3(k.pos[2])], target: [r3(k.target[0]), r3(ground(k.target[0], k.target[2]) + ht), r3(k.target[2])] };
    return { ...dr, cam };
  });
  // a performed camera (recorded live while the shot played): every key, the move named from where it starts and ends
  const performed = (keys) => {
    const a = keys[0], b = keys[keys.length - 1];
    const mv = describeMove({ start: a, end: b });
    setDraft((dr) => ({ ...dr, cam: { start: { pos: a.pos, target: a.target }, end: { pos: b.pos, target: b.target }, performed: keys }, ...(MOVEMENTS.some((m) => m.id === mv) ? { movement: mv } : {}) }));
    toast('Camera recorded. Play it back, or perform it again.', 'good');
  };
  // from the live 3D camera: exact position and aim, no ground correction
  // which: 'start', 'end', or a time (0..1) for a camera key in the middle of the shot
  const setCamAbs = (which, k) => setDraft((dr) => {
    const cur = vshot.camera;
    const key = { pos: k.pos.map(r3), target: k.target.map(r3) };
    if (dr.cam?.performed) { // a recorded take: change the nearest recorded key, or add one
      const ks = dr.cam.performed.map((x) => ({ ...x }));
      const t = which === 'start' ? 0 : which === 'end' ? 1 : which;
      const i = ks.findIndex((x) => Math.abs(x.t - t) < 0.02);
      if (i >= 0) ks[i] = { ...ks[i], ...key }; else { const s = sampleCamera({ ...cur, handheld: 0 }, t); ks.push({ t: r3(t), ...s, ...key }); ks.sort((a, b) => a.t - b.t); }
      return { ...dr, cam: { ...dr.cam, start: { pos: ks[0].pos, target: ks[0].target }, end: { pos: ks[ks.length - 1].pos, target: ks[ks.length - 1].target }, performed: ks } };
    }
    const cam = { start: dr.cam?.start || { pos: cur.start.pos, target: cur.start.target }, ...(dr.cam?.end ? { end: dr.cam.end } : {}), ...(dr.cam?.mid?.length ? { mid: dr.cam.mid } : {}) };
    if (typeof which === 'number') {
      if (!cam.end) cam.end = { pos: cur.end.pos, target: cur.end.target }; // a keyed camera: the end stays where it is now
      const t = r3(which);
      cam.mid = [...(cam.mid || []).filter((m) => Math.abs(m.t - t) > 0.02), { t, ...key }].sort((a, b) => a.t - b.t);
    } else cam[which] = key;
    return { ...dr, cam };
  });
  const dropCamKey = (t) => setDraft((dr) => { const mid = (dr.cam?.mid || []).filter((m) => m.t !== t); return { ...dr, cam: { ...dr.cam, mid } }; });
  const camAim = (y) => setDraft((dr) => {
    const cur = vshot.camera;
    const at = (k) => ({ pos: k.pos, target: [k.target[0], r3(ground(k.target[0], k.target[2]) + y), k.target[2]] });
    return { ...dr, cam: { start: at(dr.cam?.start || cur.start), ...(dr.cam?.end ? { end: at(dr.cam.end) } : {}), ...(dr.cam?.mid?.length ? { mid: dr.cam.mid.map((m) => ({ t: m.t, ...at(m) })) } : {}) } };
  });
  const camHeight = (h) => setDraft((dr) => {
    const cur = vshot.camera;
    const lift = (k) => ({ pos: [k.pos[0], r3(ground(k.pos[0], k.pos[2]) + h), k.pos[2]], target: [k.target[0], r3(ground(k.target[0], k.target[2]) + aimAbove(k)), k.target[2]] });
    return { ...dr, cam: { start: lift(dr.cam?.start || cur.start), ...(dr.cam?.end ? { end: lift(dr.cam.end) } : {}), ...(dr.cam?.mid?.length ? { mid: dr.cam.mid.map((m) => ({ t: m.t, ...lift(m) })) } : {}) } };
  });
  // face someone (where they are at the start, or where they end up) or the camera
  const faceChips = (at, apply, atEnd) => [
    ...Object.entries(L?.characters || {}).filter(([id]) => id !== sel).map(([id, o]) => {
      const tgt = atEnd && draft.moves?.[id] ? draft.moves[id] : o;
      return <button key={id} className="chip" style={{ padding: '1px 8px', fontSize: 11 }} onClick={() => apply(+Math.atan2(tgt.x - at.x, tgt.z - at.z).toFixed(3))}>Face {titleCase(chars.find((c) => c.id === id)?.name || '')}</button>;
    }),
    <button key="cam" className="chip" style={{ padding: '1px 8px', fontSize: 11 }} onClick={() => { const k = vshot.camera[atEnd ? 'end' : 'start'].pos; apply(+Math.atan2(k[0] - at.x, k[2] - at.z).toFixed(3)); }}>Face camera</button>,
  ];
  // a pose for someone at the start or at the end of their move; sitting on a chair brings a chair if there is no seat
  const poseAt = (id, pose, atEnd) => {
    const spot = atEnd ? draft.moves[id] : L.characters[id];
    const rot = !spot ? 0 : atEnd ? (spot.rot ?? Math.atan2(spot.x - L.characters[id].x, spot.z - L.characters[id].z)) : spot.rot || 0;
    const chair = pose === 'sit' && spot ? seatFor(spot, rot, [...(L.props || []), ...(set?.props || [])]) : null;
    if (atEnd) editMove(id, { pose }); else editChar(id, { pose });
    if (chair) {
      setDraft((dr) => {
        const d2 = dr.setup === 'same' ? toOwn(dr) : { ...dr };
        return { ...d2, props: [...clone(d2.props || L.props || []), chair] };
      });
      toast('Added a chair to sit on', 'info');
    }
  };
  const setSetup = (v) => setDraft((dr) => { const d2 = { ...dr, setup: v, blocking: null }; if (v !== 'same') { delete d2.sceneBlocking; delete d2.sceneProps; } return d2; });

  // ---- moving through the script
  const go = (sId, bI) => { setSceneId(sId); setBeatI(bI); };
  const nextBeat = () => {
    if (bIdx >= 0 && bIdx < beats.length - 1) return go(scene.id, beats[bIdx + 1].i);
    const si = project.scenes.findIndex((s) => s.id === scene.id);
    for (const sc of project.scenes.slice(si + 1)) { const bs = sceneBeats(sc); if (bs.length) return go(sc.id, bs[0].i); }
    toast('That was the last moment of the script', 'good');
  };
  const prevBeat = () => {
    if (bIdx > 0) return go(scene.id, beats[bIdx - 1].i);
    const si = project.scenes.findIndex((s) => s.id === scene.id);
    for (const sc of project.scenes.slice(0, si).reverse()) { const bs = sceneBeats(sc); if (bs.length) return go(sc.id, bs[bs.length - 1].i); }
  };
  const commit = (then) => {
    let res = null;
    const { id: _draftId, ...plan } = draft;
    update((d) => {
      const sc = d.scenes.find((s) => s.id === scene.id);
      ensureLayout(d, sc);
      const pv = shotBeforeBeat(beatCoverage(d, sc), beat.i);
      const shot = addPlannedShot(d, sc, { ...plan, beat: beat.i }, pv?.id || null);
      if (plan.stills?.length) { shot.stills = clone(plan.stills); shot.selectedStill = plan.selectedStill; }
      res = { id: shot.id, number: shot.number };
    });
    toast(draft.stills?.length ? `Shot ${res.number} added with its painted frame. Make its video in Storyboard.` : `Shot ${res.number} added`, 'good');
    if (then === '3d') openEditor(res.id);
    if (then === 'next') nextBeat(); else setSeedN((n) => n + 1);
  };
  // undo for the shot being built (Ctrl+Z / Ctrl+Shift+Z), before it is added to the project
  const hist = useRef({ past: [], future: [], prev: null, skip: false });
  useEffect(() => {
    const h = hist.current;
    if (h.skip) { h.skip = false; h.prev = draft; return; }
    if (h.prev && draft && h.prev.beat === draft.beat && h.prev !== draft) { h.past.push(h.prev); if (h.past.length > 100) h.past.shift(); h.future = []; }
    else if (h.prev?.beat !== draft?.beat) { h.past = []; h.future = []; }
    h.prev = draft;
  }, [draft]);
  useEffect(() => {
    const k = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || /INPUT|TEXTAREA/.test(document.activeElement?.tagName) || document.body.classList.contains('loced-open')) return;
      const h = hist.current; const from = e.shiftKey ? h.future : h.past; const to = e.shiftKey ? h.past : h.future;
      if (!from.length) return; // nothing here: the project's own undo takes it
      e.preventDefault(); e.stopImmediatePropagation();
      to.push(h.prev); h.skip = true; setDraft(from.pop());
    };
    window.addEventListener('keydown', k, true); return () => window.removeEventListener('keydown', k, true);
  }, []);
  // paint the frame (first frame of the shot, styled) right here; it is kept with the shot when added
  const [canPaint, setCanPaint] = useState(false);
  useEffect(() => { imageReady().then(setCanPaint); }, []);
  const paint = async () => {
    setBusy('paint');
    try {
      const kept = await paintFrames(P, vshot, { n: 1 });
      if (kept[0]) setDraft((dr) => ({ ...dr, stills: [...(dr.stills || []), ...kept], selectedStill: kept[0].id }));
    } catch (e) { toast(e.message, 'error'); }
    setBusy((b) => (b === 'paint' ? null : b));
  };
  const paintedNow = draft?.stills?.find((x) => x.id === draft.selectedStill)?.dataUrl || null;
  // keyboard: Ctrl+Enter = add shot and go on (Ctrl+Shift+Enter = add another angle), [ and ] = previous / next moment, 1-7 = shot size
  const keyRef = useRef(null);
  keyRef.current = (e) => {
    if (!draft || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.body.classList.contains('loced-open')) return; // not under the location editor
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); commit(e.shiftKey ? 'stay' : 'next'); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ']') { e.preventDefault(); nextBeat(); return; }
    if (e.key === '[') { e.preventDefault(); prevBeat(); return; }
    const n = Number(e.key);
    if (n >= 1 && n <= SHOT_SIZES.length && !e.repeat) {
      const s = SHOT_SIZES[n - 1]; e.preventDefault();
      setDraft((dr) => ({ ...dr, size: s.id, ...(dr.angle === 'ots' ? { lens: OTS_LENS[s.id] } : {}), cam: undefined }));
      toast(`${s.short} · ${s.label}`, 'info');
    }
  };
  useEffect(() => { const h = (e) => keyRef.current?.(e); window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, []);
  const askIdeas = async () => {
    setIdeas('loading');
    try { setIdeas(await aiBeatIdeas(scene.id, beat.i, prev?.id || null)); } catch (e) { toast(e.message, 'error'); setIdeas(null); }
  };
  const useIdea = (idea) => { setDraft({ id: 'draft', moves: {}, ...clone(idea.plan), beat: beat.i }); setIdeas(null); setSel(null); toast('Loaded. Change anything, then add it.', 'info'); };
  const aiRest = async () => {
    setBusy('scene');
    try {
      const n = await aiDirectRemaining(scene.id, { fromBeat: beat.i });
      toast(n ? `The AI added ${n} shot${n > 1 ? 's' : ''} to scene ${scene.number}` : 'Every moment from here on already has a shot', 'good');
    } catch (e) { toast(e.message, 'error'); }
    setBusy(null); setSeedN((n) => n + 1);
  };
  const aiScript = async () => {
    setBusy('script');
    const si = project.scenes.findIndex((s) => s.id === scene.id);
    const jobs = project.scenes.slice(si).map((sc, k) => async () => { await aiDirectRemaining(sc.id, { fromBeat: k === 0 ? beat.i : -1 }); });
    await runSequential(jobs, (e) => toast(e.message, 'error'));
    toast('The AI directed the rest of the script. Check it in the shot list or keep going here.', 'good');
    setBusy(null); setSeedN((n) => n + 1);
  };

  const here = beat ? atBeat(cov, beat.i) : [];
  const chars = project.bible.characters;
  const selC = sel && L?.characters?.[sel];
  const selM = sel && draft?.moves?.[sel];
  const aspect = aspectValue(project.direction.aspect);
  const moving = vshot && (vshot.anim || JSON.stringify(vshot.camera.start) !== JSON.stringify(vshot.camera.end));
  const sceneProg = progress.find((p) => p.id === scene?.id) || { total: 0, covered: 0 };

  // One command for the whole shot: size, angle, camera move, lens, length, focus, and what each person does
  const runCommand = async () => {
    const text = cmd.trim();
    if (!text) { toast('Say what the shot is, e.g. "low angle close-up on Noor as she turns to the window, slow push in"', 'info'); return; }
    if (!ready) { toast('Connect an AI engine in Settings to direct in words', 'info'); return; }
    setBusy('cmd');
    try {
      const people = chars.filter((c) => c.role !== 'extra' || L?.characters?.[c.id]).map((c) => ({ id: c.id, name: titleCase(c.name), inShot: !!L?.characters?.[c.id], pose: L?.characters?.[c.id]?.pose || 'stand', poseLabel: poseLabel(L?.characters?.[c.id]?.pose || 'stand') }));
      const r = await aiShotCommand(vshot, text, { people, prev, lim });
      const who = Object.keys(r.people);
      for (const id of who) if (!L?.characters?.[id]) toggleCast(id); // bring them into the shot first
      if (who.length) noteOwn();
      setDraft((dr) => {
        let d2 = { ...dr };
        const sh = r.shot;
        for (const k of ['size', 'angle', 'movement', 'lens', 'duration', 'subjects']) if (sh[k] != null) d2[k] = sh[k];
        if ((sh.size || sh.angle) && d2.angle === 'ots' && sh.lens == null) d2.lens = OTS_LENS[d2.size] || d2.lens;
        if (sh.size || sh.angle) d2.cam = undefined; else if (sh.movement && d2.cam) d2.cam = { start: d2.cam.start };
        if (!who.length) return d2;
        d2 = toOwn(d2);
        for (const id of who) {
          const o = r.people[id]; const c = d2.blocking[id]; if (!c) continue;
          const patch = {};
          if (o.pose) patch.pose = o.pose;
          if (o.hold) patch.hold = { ...(c.hold || {}), ...o.hold };
          d2.blocking[id] = { ...c, ...patch };
          if (o.end) {
            const rot = c.rot || 0, f = o.end.forward, l = o.end.left;
            let x = c.x + f * Math.sin(rot) + l * Math.cos(rot), z = c.z + f * Math.cos(rot) - l * Math.sin(rot), rEnd = rot + (o.end.turn * Math.PI) / 180;
            const T = o.end.to && (d2.blocking[o.end.to] || L?.characters?.[o.end.to]);
            if (T) { // next to someone: stop about 0.9 m from them on the side they come from, facing them
              let dx = c.x - T.x, dz = c.z - T.z; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
              if (!L?.characters?.[id] && d < 2.5) { // just brought in to walk up: start a few metres away so the walk shows
                const far = 0.9 + Math.max(2.5, Math.hypot(f, l));
                d2.blocking[id] = { ...d2.blocking[id], x: +(T.x + dx * far).toFixed(2), z: +(T.z + dz * far).toFixed(2), rot: +Math.atan2(-dx, -dz).toFixed(4) };
              }
              x = T.x + dx * 0.9; z = T.z + dz * 0.9; rEnd = Math.atan2(T.x - x, T.z - z);
            }
            d2.moves = { ...(d2.moves || {}), [id]: { x: +x.toFixed(2), z: +z.toFixed(2), rot: +rEnd.toFixed(4), pose: o.end.pose, gait: o.end.gait === 'run' ? 'run' : 'walk' } };
          }
          if (d2.keys?.[id] && (o.pose || o.end)) { const keys = { ...d2.keys }; delete keys[id]; d2.keys = keys; } // the new action replaces old pose keys
        }
        return d2;
      });
      setCmd('');
      toast(r.summary || 'Done. Press Play to watch.', 'good');
    } catch (e) { toast(e.message, 'error'); }
    setBusy((b) => (b === 'cmd' ? null : b));
  };
  const commandBox = () => (
    <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
      <input className="inp grow" value={cmd} disabled={busy === 'cmd'} onChange={(e) => setCmd(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); runCommand(); } }}
        placeholder={ready ? 'Direct it in one sentence: "low angle close-up on Noor as she turns to the window, slow push in"' : 'Connect an AI engine in Settings to direct the shot in one sentence'}
        title="Camera, framing and what everyone does, in your own words. Enter to apply; Ctrl+Z undoes it." style={{ minWidth: 0, padding: '7px 10px' }} aria-label="Direct the shot in one sentence" />
      <Btn icon="sparkle" kind="ai" disabled={!ready || busy === 'cmd'} onClick={runCommand} title="Apply it to the shot">{busy === 'cmd' ? 'Directing...' : 'Direct'}</Btn>
    </div>
  );
  const shotPanel = () => (
    <>
              <div>
                <Segmented value={tab} onChange={setTab} options={[{ id: 'size', label: `Size · ${draft.size}` }, { id: 'angle', label: `Angle · ${(ANGLES.find((a) => a.id === draft.angle) || {}).label}` }, { id: 'move', label: `Camera · ${(MOVEMENTS.find((m) => m.id === draft.movement) || {}).label}` }, { id: 'lens', label: `Lens & time · ${vshot.lens}mm ${draft.duration}s` }]} />
                <div style={{ marginTop: 10 }}>
                  {tab === 'size' && <div className="gal dirgal">{SHOT_SIZES.map((s) => { const patch = draft.angle === 'ots' ? { size: s.id, lens: OTS_LENS[s.id] } : { size: s.id }; return <DraftThumb key={s.id} project={P} shot={vshot} prev={prev} patch={patch} label={`${s.short} · ${s.label}`} hint={s.hint} on={draft.size === s.id} onPick={() => setDraft((dr) => ({ ...dr, ...patch, cam: undefined }))} />; })}</div>}
                  {tab === 'angle' && <div className="gal dirgal">{ANGLES.map((a) => <DraftThumb key={a.id} project={P} shot={vshot} prev={prev} patch={{ angle: a.id }} label={a.label} hint={a.hint} on={draft.angle === a.id} onPick={() => setField('angle', a.id)} />)}</div>}
                  {tab === 'move' && (
                    <div className="gal dirgal">{MOVEMENTS.map((m) => (
                      <button key={m.id} className={`gi ${draft.movement === m.id ? 'on' : ''}`} onClick={() => setField('movement', m.id)} title={m.hint}>
                        <div className="svgw"><MovementIcon id={m.id} width={110} height={68} /></div><span>{m.label}</span>
                      </button>
                    ))}</div>
                  )}
                  {tab === 'lens' && (
                    <div className="col" style={{ gap: 10 }}>
                      <div className="chips">{LENSES.map((l) => <button key={l} className={`chip ${draft.lens === l ? 'on' : ''}`} onClick={() => setField('lens', l)} title={lensFeel(l)}>{l}mm</button>)}</div>
                      <div className="small dim">{vshot.lens}mm: {lensFeel(vshot.lens)}{vshot.lens !== draft.lens && ` (lengthened from ${draft.lens}mm so the camera can stay behind the shoulder at this size)`}</div>
                      <div className="row small">
                        <span className="muted">Length</span>
                        <input type="range" min={lim.min} max={lim.max} step="1" value={draft.duration} onChange={(e) => setField('duration', Number(e.target.value))} style={{ flex: 1, accentColor: 'var(--accent)' }} />
                        <span style={{ width: 40 }}>{draft.duration}s</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="chips" style={{ gap: 5 }}>
                <span className="small muted" style={{ alignSelf: 'center' }}>The shot is about:</span>
                {Object.keys(L?.characters || {}).map((id) => {
                  const c = chars.find((x) => x.id === id); if (!c) return null;
                  const k = (draft.subjects || []).indexOf(id);
                  return <button key={id} className={`chip ${k >= 0 ? 'on' : ''}`} style={{ padding: '2px 9px', fontSize: 12, ...(k >= 0 ? { color: c.color, borderColor: c.color, background: c.color + '1a' } : {}) }}
                    onClick={() => setField('subjects', k >= 0 ? draft.subjects.filter((x) => x !== id) : [...(draft.subjects || []), id])} title="The first one is who the camera favours">{k >= 0 ? `${k + 1}. ` : ''}{titleCase(c.name)}</button>;
                })}
              </div>
              <textarea className="inp" rows={2} value={draft.action || ''} placeholder="What happens in this shot?" onChange={(e) => setField('action', e.target.value)} />
              {(draft.dialogue || []).length > 0 && (
                <div className="dlg">{draft.dialogue.map((l, i) => <div key={i} className="row" style={{ flexWrap: 'nowrap' }}><span className="grow"><b>{l.speaker}</b> {l.line}</span><Btn sm kind="ghost" icon="close" title="This shot does not carry the line (a reaction shot)" onClick={() => setField('dialogue', draft.dialogue.filter((_, j) => j !== i))} /></div>)}</div>
              )}
    </>
  );
  const commitRow = () => (
              <div className="row">
                <Btn kind="primary" icon="check" onClick={() => commit('next')}>Add shot, next moment</Btn>
                <Btn icon="plus" onClick={() => commit('stay')} title="Add it and build another angle of the same moment">Add, another angle</Btn>
                <Btn icon="camera" onClick={() => commit('3d')} title="Add it and fine-tune it in the 3D editor">Add and fine-tune in 3D</Btn>
                <div className="grow" />
                <Btn kind="ghost" icon="refresh" onClick={() => setSeedN((n) => n + 1)} title="Start this shot again from the suggestion">Reset</Btn>
              </div>
  );
  return (
    <div className="page" style={studio ? { maxWidth: 'none' } : { maxWidth: 1600 }}>
      <div className="row" style={{ marginBottom: 12 }}>
        <div className="grow">
          <h1>Direct shot by shot</h1>
          <p className="sub" style={{ margin: 0 }}>Go through the script one moment at a time: place people, pick the shot, add it. Or let the AI take over from any point. {covered}/{total} moments shot.</p>
        </div>
        <Btn kind="ghost" icon={studio ? 'focus' : 'expand'} onClick={toggleStudio} title={studio ? 'Studio layout: big camera, side panel with tabs, everything on one screen. Click for the classic long page.' : 'Switch to the studio layout: a big camera with a tabbed side panel, all on one screen'}>{studio ? 'Studio layout' : 'Classic layout'}</Btn>
        <Btn icon="shots" onClick={() => setView('shots')}>Shot list</Btn>
        <Btn icon="image" onClick={() => setView('board')}>Storyboard</Btn>
      </div>
      <div className="progress" style={{ marginBottom: 16 }}><div style={{ width: `${total ? (covered / total) * 100 : 0}%` }} /></div>
      {allDone && (
        <div className="card row" style={{ marginBottom: 16, borderColor: 'var(--good)' }}>
          <Icon name="check" style={{ color: 'var(--good)' }} />
          <div className="grow"><b>Every moment of the script has a shot.</b> <span className="muted">{project.shots.length} shots, {Math.floor(project.shots.reduce((n, s) => n + s.duration, 0) / 60)}m {project.shots.reduce((n, s) => n + s.duration, 0) % 60}s. Add more angles anywhere, or move on.</span></div>
          <Btn icon="image" kind="primary" onClick={() => setView('board')}>Next: Storyboard</Btn>
        </div>
      )}
      <div className={`director ${studio ? 'studio' : ''}`}>
        <div className="beats">
          <select className="inp" value={scene?.id} onChange={(e) => go(e.target.value, null)}>
            {project.scenes.map((s) => { const pr = progress.find((p) => p.id === s.id); return <option key={s.id} value={s.id}>{s.number}. {s.heading} ({pr?.covered || 0}/{pr?.total || 0})</option>; })}
          </select>
          <div className="small muted" style={{ margin: '2px 2px 4px' }}>{sceneProg.covered}/{sceneProg.total} moments of this scene shot</div>
          {beats.map((b, k) => {
            const sh = atBeat(cov, b.i);
            return (
              <button key={b.i} className={`beat ${beat?.i === b.i ? 'on' : ''} ${sh.length ? 'done' : ''}`} onClick={() => setBeatI(b.i)}>
                <span className="n">{sh.length ? '✓' : k + 1}</span>
                <span className="grow" style={{ minWidth: 0 }}>
                  {b.kind === 'dialogue' && <b style={{ display: 'block', fontSize: 11, letterSpacing: 0.4 }}>{b.speaker}</b>}
                  <span className="tx">{b.text}</span>
                  {sh.length > 0 && <span className="small dim">{sh.map((s) => s.number).join(' · ')}</span>}
                </span>
              </button>
            );
          })}
          {!beats.length && <p className="small dim">This scene has no action or dialogue to direct.</p>}
          {ready && beats.length > 0 && (
            <div className="col" style={{ gap: 6, marginTop: 8 }}>
              <Btn kind="ai" icon="sparkle" disabled={!!busy} onClick={aiRest} title="The AI plans shots for every moment from here to the end of this scene that has no shot yet. Your shots stay.">{busy === 'scene' ? 'Directing...' : 'AI: direct the rest of this scene'}</Btn>
              <Btn kind="ai" icon="sparkle" disabled={!!busy} onClick={aiScript} title="The same for this scene and every scene after it">{busy === 'script' ? 'Directing the script...' : 'AI: direct the rest of the script'}</Btn>
            </div>
          )}
          {!ready && <p className="small dim" style={{ marginTop: 8 }}>Set up an AI engine in Settings to get ideas or let the AI direct the rest.</p>}
        </div>

        <div className="col" style={{ gap: 14, minWidth: 0 }}>
          {beat && (
            <div className="card">
              <div className="row" style={{ marginBottom: 8 }}>
                <span className="tag">Scene {scene.number}</span>
                <span className="small muted grow">Moment {bIdx + 1} of {beats.length}{prev ? ` · after shot ${prev.number}` : ' · opens the scene'}</span>
                <Btn sm kind="ghost" icon="up" onClick={prevBeat} title="Previous moment">Back</Btn>
                <Btn sm icon="down" onClick={nextBeat} title="Go to the next moment without adding a shot">Next moment</Btn>
              </div>
              <div className="beattext">
                {beat.kind === 'dialogue'
                  ? <><div className="who">{beat.speaker}</div>{beat.paren && <div className="par">{beat.paren}</div>}<div className="line">{beat.text}</div></>
                  : <div>{beat.text}</div>}
              </div>
              {here.length > 0 && (
                <>
                  <div className="small muted" style={{ margin: '12px 0 6px' }}>Shots for this moment</div>
                  <div className="beatshots">{here.map((s) => <BeatShot key={s.id} project={project} shot={s} onOpen={() => openEditor(s.id)} />)}</div>
                </>
              )}
            </div>
          )}

          {beat && draft && vshot && (
            <div className="card col" style={{ gap: 12 }}>
              <div className="row">
                <h3 className="grow" style={{ margin: 0 }}>{here.length ? 'Another shot for this moment' : 'The shot for this moment'}</h3>
                {ready && <Btn sm kind="ai" icon="sparkle" onClick={askIdeas} disabled={ideas === 'loading'}>{ideas === 'loading' ? 'Thinking of 3 ways...' : 'AI ideas for this moment'}</Btn>}
              </div>
              {Array.isArray(ideas) && (
                <div>
                  <div className="row" style={{ marginBottom: 6 }}><span className="small muted grow">Three ways to shoot it. Pick one to load it below, then change anything.</span><Btn sm kind="ghost" icon="close" onClick={() => setIdeas(null)} /></div>
                  <div className="ideas">{ideas.map((idea, i) => <Idea key={i} project={project} scene={scene} idea={idea} prev={prev} onUse={() => useIdea(idea)} />)}</div>
                </div>
              )}

              <div>
                <Segmented value={draft.setup === 'continue' && !prev ? 'new' : draft.setup} onChange={setSetup}
                  options={['same', ...(prev ? ['continue'] : []), 'new'].map((id) => ({ id, label: SETUPS[id].label, hint: SETUPS[id].hint }))} />
                <div className="small dim" style={{ marginTop: 6 }}>{SETUPS[draft.setup === 'continue' && !prev ? 'new' : draft.setup].hint}</div>
              </div>

              <div className={`dirgrid ${studio ? 'studio' : ''}`}>
                <div className="col dirleft" style={{ gap: 8, minWidth: 0 }}>
                  <Segmented value={look3d} onChange={setLook3d} options={[{ id: 'live', label: 'Live camera', hint: 'Fly the camera in 3D and play the shot on a loop' }, { id: 'frames', label: 'Start and end frames' }]} />
                  {look3d === 'live' ? <LiveCamera project={P} shot={vshot} scene={scene} aspect={aspect} duration={draft.duration} lim={lim} onDuration={(v) => setField('duration', v)}
                    poseId={posing} focusId={selProp || sel} onPlayhead={setPlayT} seek={seek} keyTimes={sel ? [...(draft.keys?.[sel] || []), ...(draft.xkeys?.[sel] || [])].map((k) => k.t) : []} camKeyTimes={(vshot.camera.mid || []).map((k) => k.t)} painted={paintedNow} onPaint={paint} paintBusy={busy === 'paint'} canPaint={canPaint} onPose={(id, pose, at) => { if (at > 0.02) { const t = +at.toFixed(3); setPlayT(at); setDraft((dr) => ({ ...dr, keys: { ...(dr.keys || {}), [id]: [...(dr.keys?.[id] || []).filter((k) => Math.abs(k.t - t) > 0.02), { t, pose }].sort((a, b) => a.t - b.t) } })); } else editChar(id, { pose }); }} onPick={(id) => setSel(id)} onCamera={(which, k) => setCamAbs(which, k)} onPerformed={performed} onPickProp={(id) => setSelProp(id)} onDeleteProp={(id) => { editProps((ps) => ps.filter((q) => q.id !== id)); setSelProp(null); }} onPlace={(lay) => { const chs = lay.characters || {}; const moved = (lay.props || []).some((q) => { const o = (L?.props || []).find((x) => x.id === q.id); return o && (Math.abs(o.x - q.x) > 0.01 || Math.abs(o.z - q.z) > 0.01 || Math.abs((o.rot || 0) - (q.rot || 0)) > 0.01); }); if (moved) editProps(() => clone(lay.props)); for (const [id, c] of Object.entries(chs)) { const o = L?.characters?.[id]; if (o && (Math.abs(o.x - c.x) > 0.01 || Math.abs(o.z - c.z) > 0.01 || Math.abs((o.rot || 0) - (c.rot || 0)) > 0.01 || (o.free && Math.abs((o.y ?? 0) - (c.y ?? 0)) > 0.01))) editChar(id, { x: c.x, z: c.z, rot: c.rot, ...(o.free && c.y != null ? { y: c.y } : {}) }); } }} /> : <>
                  <div className="frames2">
                    <Frame args={shotFrameArgs(P, vshot, 'start', 560)} label="Start" />
                    {moving ? <Frame args={shotFrameArgs(P, vshot, t >= 1 ? 'end' : t, 560)} label={t >= 1 ? 'End' : `At ${(t * vshot.duration).toFixed(1)}s`} /> : <div className="f empty small dim">Nothing moves: add a camera move, or switch the plan to Moves and drag someone</div>}
                  </div>
                  {moving && (
                    <div className="row small" style={{ flexWrap: 'nowrap' }}>
                      <span className="muted">Scrub</span>
                      <input type="range" min="0" max="1" step="0.05" value={t} onChange={(e) => setT(Number(e.target.value))} style={{ flex: 1, accentColor: 'var(--accent)' }} />
                      <span className="dim" style={{ width: 70, textAlign: 'right' }}>{(t * vshot.duration).toFixed(1)}s / {vshot.duration}s</span>
                    </div>
                  )}
                  </>}
                  {commandBox()}
                  {studio && commitRow()}
                </div>
                <div className="col dirright" style={{ gap: 8, minWidth: 0 }}>
                  {studio && <Segmented value={side} onChange={setSide} options={[{ id: 'block', label: 'Blocking', hint: 'Where everyone is, poses, props, the camera on the plan' }, { id: 'shot', label: `Shot · ${draft.size} · ${(MOVEMENTS.find((m) => m.id === draft.movement) || {}).label}`, hint: 'Size, angle, camera move, lens, length, who it is about' }]} />}
                  {(!studio || side === 'block') && <>
                  <div className="row" style={{ gap: 8 }}>
                    <Segmented value={mode} onChange={setMode} options={[{ id: 'place', label: 'Place', hint: 'Drag people to where they start' }, { id: 'move', label: 'Moves', hint: 'Drag people to where they go during the shot' }]} />
                    <span className="small dim grow">{mode === 'place' ? 'Drag people to where they start; drag the white dot to turn them.' : 'Drag someone to where they go during the shot. Drag the end marker to adjust.'}</span>
                  </div>
                  <PlanEdit layout={L} moves={draft.moves || {}} camera={vshot.camera} characters={chars} set={planSet} aspect={aspect} mode={mode} selected={sel} onSelect={setSel}
                    onPlace={(id, p) => editChar(id, p)} onTurn={(id, rot) => editChar(id, { rot })} onMoveTo={(id, p) => editMove(id, p)} onTurnEnd={(id, rot) => editMove(id, { rot })}
                    onCamera={(which, k) => setCam(which, k)} />
                  <div className="small dim">{draft.cam ? 'Camera placed by hand. Camera moves start from here; picking a size or angle frames it automatically again.' : 'Drag the green camera to move it, and the dashed ring (where it looks) to aim it.'}</div>
                  <div className="row small" style={{ gap: 6 }}>
                    <span className="muted">Height</span>
                    <input type="range" min="0.2" max="12" step="0.1" value={above(vshot.camera.start.pos)} onChange={(e) => camHeight(Number(e.target.value))} style={{ flex: 1, minWidth: 60, accentColor: 'var(--accent)' }} />
                    <span style={{ width: 40 }}>{above(vshot.camera.start.pos).toFixed(1)} m</span>
                    <span className="muted">Aim at</span>
                    <input type="range" min="-1" max="6" step="0.1" value={Math.max(-1, Math.min(6, above(vshot.camera.start.target)))} onChange={(e) => camAim(Number(e.target.value))} style={{ flex: 1, minWidth: 60, accentColor: 'var(--accent)' }} title="Height of the point the camera looks at: lower tilts down, higher tilts up" />
                    <span style={{ width: 40 }}>{above(vshot.camera.start.target).toFixed(1)} m</span>
                    {draft.cam && <Btn sm kind="ghost" icon="refresh" onClick={() => setDraft((dr) => ({ ...dr, cam: undefined }))} title="Let the app frame the shot again from its size and angle">Auto</Btn>}
                  </div>
                  {!draft.cam?.performed && <div className="chips" style={{ gap: 4 }}>
                    <span className="small muted" style={{ alignSelf: 'center' }} title="Move the Time bar to a moment of the shot, then move the camera: that sets a camera key. The camera passes through every key.">Camera keys</span>
                    {(draft.cam?.mid || []).length ? draft.cam.mid.map((m) => <span key={m.t} className="chip" style={{ padding: '1px 4px 1px 8px', fontSize: 11.5, display: 'inline-flex', gap: 4, alignItems: 'center', borderColor: '#38bdf8' }}><button style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'inherit' }} onClick={() => setSeek({ t: m.t, n: Date.now() })} title="Go to this key">{(m.t * vshot.duration).toFixed(1)}s</button><button style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', opacity: 0.6, color: 'inherit' }} onClick={() => dropCamKey(m.t)} title="Delete this camera key">×</button></span>)
                      : <span className="small dim" style={{ alignSelf: 'center' }}>none: move the Time bar, then move the camera</span>}
                  </div>}
                  <div className="chips" style={{ gap: 5 }}>
                    <span className="small muted" style={{ alignSelf: 'center' }}>In the shot:</span>
                    {chars.filter((c) => c.role !== 'extra' || L?.characters?.[c.id]).map((c) => {
                      const on = !!L?.characters?.[c.id];
                      return <button key={c.id} className={`chip ${on ? 'on' : ''}`} style={{ padding: '2px 9px', fontSize: 12, ...(on ? { color: c.color, borderColor: c.color, background: c.color + '1a' } : {}) }} onClick={() => toggleCast(c.id)} title={on ? 'Take them out of this shot' : 'Bring them into this shot'}>{on ? '' : '+ '}{titleCase(c.name)}</button>;
                    })}
                    {newName === null
                      ? <button className="chip" style={{ padding: '2px 9px', fontSize: 12 }} onClick={() => setNewName('')} title="Add a new character or extra to the film and bring them into this shot">+ New</button>
                      : <input className="inp" autoFocus placeholder="Name, e.g. WAITER" value={newName} style={{ width: 150, padding: '2px 6px', fontSize: 12 }} onChange={(e) => setNewName(e.target.value)} onBlur={() => { if (!newName.trim()) setNewName(null); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setNewName(null); } if (e.key === 'Enter' && newName.trim()) { let nid = null; update((d) => { nid = newCharacter(d, newName); }); setNewName(null); if (nid && !L?.characters?.[nid]) toggleCast(nid); setSel(nid); toast(`${titleCase(newName.trim())} added. Click the name to rename.`, 'good'); } }} />}
                  </div>
                  <PropTools props={L?.props || []} selId={selProp} onSelect={setSelProp} onAdd={addProp} onEdit={(id, patch) => editProps((ps) => ps.map((q) => (q.id === id ? { ...q, ...patch } : q)))} onDelete={(id) => { editProps((ps) => ps.filter((q) => q.id !== id)); setSelProp(null); }} />
                  {selC && (
                    <div className="card" style={{ padding: 10, background: 'var(--panel2)' }}>
                      <div className="row small" style={{ marginBottom: 4 }}><b className="grow" style={{ color: chars.find((c) => c.id === sel)?.color, minWidth: 0 }}><NameField value={titleCase(chars.find((c) => c.id === sel)?.name || '')} title="Rename (everywhere in the film; the old name still matches the script)" onRename={(n) => update((d) => renameCharacter(d, sel, n))} /></b></div>
                      <div className="row small" style={{ gap: 4 }}>
                        <span className="muted grow">Starts</span>
                        {faceChips(selC, (rot) => editChar(sel, { rot }), false)}
                      </div>
                      <div className="chips" style={{ gap: 4, margin: '4px 0 6px' }}>{BODY_POSES.filter((p) => p.id !== 'walk' && p.id !== 'run').map((p) => <button key={p.id} className={`chip ${(typeof selC.pose === 'string' ? selC.pose : selC.pose ? '' : 'stand') === p.id ? 'on' : ''}`} style={{ padding: '1px 8px', fontSize: 11.5 }} onClick={() => { setPosing(null); if (playT > 0.02) poseHere(sel, p.id); else poseAt(sel, p.id, false); }}>{p.label}</button>)}
                        {typeof selC.pose === 'object' && <span className="chip on" style={{ padding: '1px 8px', fontSize: 11.5 }}>custom pose</span>}</div>
                      <div className="row small" style={{ gap: 6, marginBottom: 8 }}>
                        <Btn sm kind={posing === sel ? 'primary' : undefined} icon="user" onClick={() => { if (posing === sel) setPosing(null); else { setLook3d('live'); setPosing(sel); } }} title="Drag their hands, feet, head and chest in the live 3D view">{posing === sel ? 'Done posing' : 'Pose by hand'}</Btn>
                        {!selM && <Btn sm icon="play" onClick={() => { const r = selC.rot || 0; setMode('move'); editMove(sel, { x: +(selC.x + Math.sin(r) * 1.5).toFixed(2), z: +(selC.z + Math.cos(r) * 1.5).toFixed(2) }); }} title="They walk 1.5 m forward during the shot; drag the end marker on the plan to change where they go">Animate: walk</Btn>}
                      </div>
                      {(() => {
                        const now = playT > 0.02 ? layoutAt(L, vshot, playT)?.characters?.[sel] || selC : selC;
                        const g = ground(now.x, now.z);
                        const xks = draft.xkeys?.[sel] || [];
                        const keyed = playT > 0.02;
                        return (
                          <div className="col" style={{ gap: 4, marginBottom: 8 }}>
                            <div className="row small" style={{ gap: 6 }}>
                              <span className="muted" style={{ width: 44 }}>Size</span>
                              <input type="range" min="0.1" max="5" step="0.05" value={now.scale || 1} onChange={(e) => xKeyHere(sel, 'scale', Number(e.target.value))} style={{ flex: 1, minWidth: 60, accentColor: keyed ? '#facc15' : 'var(--accent)' }} title={keyed ? 'Their size at this moment (sets a size key: they grow or shrink to it)' : 'Their size in this shot (a giant, a child, a figure in the distance). Move the Time bar first to key a change of size.'} />
                              <span style={{ width: 40 }}>{(now.scale || 1).toFixed(2)}x</span>
                            </div>
                            <label className="row small" style={{ gap: 6 }} title="Off: they keep their own height instead of standing on the ground: float, fly, hang, or stand on something the set doesn't know about">
                              <input type="checkbox" checked={!selC.free} onChange={(e) => editChar(sel, e.target.checked ? { free: false } : { free: true, y: +ground(selC.x, selC.z).toFixed(3) })} />Stick to the ground
                            </label>
                            {selC.free && <div className="row small" style={{ gap: 6 }}>
                              <span className="muted" style={{ width: 44 }}>Height</span>
                              <input type="range" min="-5" max="20" step="0.05" value={+((now.y ?? g) - g).toFixed(2)} onChange={(e) => xKeyHere(sel, 'y', +(g + Number(e.target.value)).toFixed(3))} style={{ flex: 1, minWidth: 60, accentColor: keyed ? '#facc15' : 'var(--accent)' }} title={keyed ? 'Their height at this moment (sets a height key)' : 'How high above the ground they are (below 0 = in the ground). Drag the up arrow in the 3D view too.'} />
                              <span style={{ width: 40 }}>{((now.y ?? g) - g).toFixed(2)} m</span>
                            </div>}
                            {xks.length > 0 && <div className="chips" style={{ gap: 4 }}><span className="small muted" style={{ alignSelf: 'center' }}>Size / height keys</span>{xks.map((k) => <span key={k.t} className="chip" style={{ padding: '1px 4px 1px 8px', fontSize: 11.5, display: 'inline-flex', gap: 4, alignItems: 'center', borderColor: '#facc15' }}><button style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={() => setSeek({ t: k.t, n: Date.now() })} title="Go to this moment">{`${(k.t * vshot.duration).toFixed(1)}s · ${[k.scale != null ? `${k.scale.toFixed(2)}x` : '', k.y != null ? `${(k.y - ground(now.x, now.z)).toFixed(1)} m up` : ''].filter(Boolean).join(', ')}`}</button><button style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', opacity: 0.6 }} onClick={() => dropXKey(sel, k.t)} title="Remove this key">×</button></span>)}</div>}
                            {keyed && <span className="small" style={{ color: '#facc15' }}>Size{selC.free ? ' and height' : ''} set now become a key at {(playT * vshot.duration).toFixed(1)}s.</span>}
                          </div>
                        );
                      })()}
                      {(draft.keys?.[sel] || []).length > 10 && <div className="chips" style={{ gap: 4, marginBottom: 6 }}><span className="small muted" style={{ alignSelf: 'center' }}>Pose keys</span><span className="chip" style={{ padding: '1px 8px', fontSize: 11.5, borderColor: '#facc15' }} title="Poses from acting it out (yellow marks on the Time bar)">{`${draft.keys[sel].length} acted poses over ${(draft.keys[sel][draft.keys[sel].length - 1].t * vshot.duration).toFixed(1)}s`}</span><button className="chip" style={{ padding: '1px 8px', fontSize: 11.5 }} onClick={() => setDraft((dr) => { const keys = { ...(dr.keys || {}) }; delete keys[sel]; return { ...dr, keys }; })} title="Remove all these pose keys">Clear</button></div>}
                      {(draft.keys?.[sel] || []).length > 0 && draft.keys[sel].length <= 10 && <div className="chips" style={{ gap: 4, marginBottom: 6 }}><span className="small muted" style={{ alignSelf: 'center' }}>Pose keys</span>{draft.keys[sel].map((k) => <span key={k.t} className="chip" style={{ padding: '1px 4px 1px 8px', fontSize: 11.5, display: 'inline-flex', gap: 4, alignItems: 'center', borderColor: '#facc15' }}><button style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer' }} onClick={() => setSeek({ t: k.t, n: Date.now() })} title="Go to this moment">{`${(k.t * vshot.duration).toFixed(1)}s · ${typeof k.pose === 'string' ? k.pose : k.pose?.label || 'pose'}`}</button><button style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', opacity: 0.6 }} onClick={() => dropKey(sel, k.t)} title="Remove this key">×</button></span>)}</div>}
                      {playT > 0.02 && <div className="small" style={{ color: '#facc15', marginBottom: 6 }}>Playhead at {(playT * vshot.duration).toFixed(1)}s: poses you set now (chips, Pose by hand, Say it, quick fixes) become a pose key at that moment.</div>}
                      <CharTools shot={vshot} id={sel} c={{ ...selC, pose: (playT > 0.02 ? layoutAt(L, vshot, playT)?.characters?.[sel]?.pose : null) || selC.pose }} camPos={vshot.camera.start.pos} ready={ready} onChar={(patch) => { const { pose, ...rest } = patch; if ('pose' in patch) poseHere(sel, pose); if (Object.keys(rest).length) editChar(sel, rest); }} onMove={(patch) => editMove(sel, patch)} onActed={(ks) => { editChar(sel, { pose: ks[0].pose }); setDraft((dr) => ({ ...dr, keys: { ...(dr.keys || {}), [sel]: ks.filter((k) => k.t > 0.02).map((k) => ({ ...k, linear: true })) } })); }} before={prev ? layoutAt(shotLayout(project, prev), prev, 1)?.characters?.[sel] : null} />
                      {selM ? (
                        <>
                          <div className="row small" style={{ gap: 4 }}><span className="muted grow">During the shot: {selM.gait === 'run' ? 'runs' : 'walks'} {Math.hypot(selM.x - selC.x, selM.z - selC.z).toFixed(1)} m, ends</span><Btn sm kind="ghost" onClick={() => editMove(sel, { gait: selM.gait === 'run' ? 'walk' : 'run' })}>{selM.gait === 'run' ? 'Walk instead' : 'Run instead'}</Btn><Btn sm kind="ghost danger" icon="trash" onClick={() => dropMove(sel)}>Stays put</Btn></div>
                          <div className="row small" style={{ gap: 4, marginTop: 4 }}><span className="grow" />{faceChips(selM, (rot) => editMove(sel, { rot }), true)}</div>
                          <div className="chips" style={{ gap: 4, marginTop: 4 }}>{BODY_POSES.filter((p) => p.id !== 'walk' && p.id !== 'run').map((p) => <button key={p.id} className={`chip ${selM.pose === p.id ? 'on' : ''}`} style={{ padding: '1px 8px', fontSize: 11.5 }} onClick={() => poseAt(sel, p.id, true)}>{p.label}</button>)}</div>
                        </>
                      ) : <div className="small dim">Switch the plan to <b>Moves</b> and drag {titleCase(chars.find((c) => c.id === sel)?.name || '')} to make them move or change pose during the shot.</div>}
                    </div>
                  )}
                  </>}
                  {studio && side === 'shot' && shotPanel()}
                </div>
              </div>

              {!studio && shotPanel()}
              {!studio && commitRow()}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
