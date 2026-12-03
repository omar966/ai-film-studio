import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useStore, update } from '../store.js';
import { api } from '../api.js';
import { Btn, Empty, Icon, Segmented } from '../components/ui.jsx';
import { useFrame, shotFrameArgs } from '../three/thumbs.js';
import { World, applyKey } from '../three/world.js';
import { preload, modelIdsFor } from '../three/models.js';
import { sceneLighting, locationSet } from '../three/lighting.js';
import { sampleCamera } from '../film/camera.js';
import { layoutAt } from '../film/anim.js';
import { lookById, aspectValue } from '../film/vocab.js';
import { renumberShots } from '../film/breakdown.js';
import { titleCase } from '../export/promptBuilder.js';
import { buildTimeline, loadAudio, peaks, audioCtx, generateLine, attachAudio, saveAudio, startRecording, fitShotsToDialogue, mixAudio, encodeWav, voiceFor, isStale, lineOffsets, lineDur } from '../audio/audio.js';
import { renderAnimatic } from '../export/animatic.js';
import { uid } from '../script/parse.js';
import { videoUrl } from '../ai/media.js';
import { shotLayout } from '../film/setup.js';

const fmt = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

// ---------- viewer: renders the previz at the playhead
function TakeLayer({ clip, time, playing }) {
  const v = useRef(null);
  const take = (clip?.shot.takes || []).find((t) => t.id === clip?.shot.selectedTake);
  const [url, setUrl] = useState(null);
  useEffect(() => { let a = true; setUrl(null); if (take) videoUrl(take.videoId).then((u) => a && setUrl(u)).catch(() => {}); return () => { a = false; }; }, [take?.videoId]);
  useEffect(() => {
    const el = v.current; if (!el || !url) return;
    const want = clip.in + (time - clip.start);
    if (Math.abs(el.currentTime - want) > (playing ? 0.3 : 0.02)) el.currentTime = Math.max(0, want);
    if (playing && el.paused) el.play().catch(() => {}); if (!playing && !el.paused) el.pause();
  }, [time, playing, url]);
  if (!take || !url) return null;
  return <video ref={v} src={url} muted playsInline style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', background: '#000' }} />;
}

function Viewer({ project, tl, time, playing }) {
  const host = useRef(null);
  const st = useRef(null);
  const aspect = aspectValue(project.direction.aspect);
  useEffect(() => {
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true;
    host.current.appendChild(renderer.domElement);
    renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;object-fit:contain';
    const world = new World(); const cam = new THREE.PerspectiveCamera();
    st.current = { renderer, world, cam, draw: null };
    world.onAsset = () => st.current?.draw?.();
    return () => { renderer.dispose(); renderer.domElement.remove(); st.current = null; };
  }, []);
  useEffect(() => {
    const s = st.current; if (!s) return;
    const draw = () => {
      const c = tl.clips.find((x) => time >= x.start && time < x.start + x.dur) || tl.clips[tl.clips.length - 1];
      const W = 960, H = Math.round(960 / aspect);
      s.renderer.setSize(W, H, false);
      if (!c) { s.renderer.setClearColor('#000'); s.renderer.clear(); return; }
      const shot = c.shot; const scene = project.scenes.find((x) => x.id === shot.sceneId);
      const layout = shotLayout(project, shot);
      const set = locationSet(project, shot.sceneId);
      const t = Math.min(1, (c.in + (time - c.start)) / Math.max(0.01, shot.duration));
      s.world.setEnvironment({ look: lookById(project.direction.look), intExt: scene?.intExt || 'INT', time: scene?.time || 'DAY', set });
      s.world.setLayout(layoutAt(layout, shot, t), project.bible.characters);
      s.world.setLighting(s.renderer, sceneLighting(project, shot.sceneId), draw);
      applyKey(s.cam, sampleCamera(shot.camera, t), aspect);
      s.renderer.render(s.world.scene, s.cam);
      preload(modelIdsFor({ characters: project.bible.characters, layout, set }));
    };
    s.draw = draw; draw();
  }, [project, tl, time]);
  const c = tl.clips.find((x) => time >= x.start && time < x.start + x.dur);
  const line = tl.dialogue.find((d) => time >= d.start && time < d.start + d.dur);
  return (
    <div style={{ position: 'relative', background: '#000', borderRadius: 10, overflow: 'hidden', aspectRatio: String(aspect), maxHeight: '100%', maxWidth: '100%', height: '100%', margin: '0 auto' }}>
      <div ref={host} style={{ position: 'absolute', inset: 0 }} />
      <TakeLayer clip={c} time={time} playing={playing} />
      {c && <span className="tag" style={{ position: 'absolute', left: 10, top: 10, background: '#000a', color: 'var(--accent)' }}>{c.shot.number}</span>}
      <span className="tag" style={{ position: 'absolute', right: 10, top: 10, background: '#000a', fontFamily: 'var(--mono)' }}>{fmt(time)}</span>
      {line && <div style={{ position: 'absolute', left: '10%', right: '10%', bottom: 14, textAlign: 'center' }}><span style={{ background: '#000b', padding: '3px 10px', borderRadius: 6, fontSize: 14 }}><b>{titleCase(line.line.speaker)}:</b> {line.line.line}</span></div>}
    </div>
  );
}

function Wave({ id, width, height, color, from = 0, to = 1 }) {
  const ref = useRef(null);
  useEffect(() => {
    let alive = true;
    if (!id) return;
    peaks(id, 600).then((pk) => {
      if (!alive || !ref.current) return;
      const c = ref.current; const g = c.getContext('2d'); c.width = Math.max(1, Math.floor(width)); c.height = height;
      g.clearRect(0, 0, c.width, c.height); g.fillStyle = color;
      const a = Math.floor(from * pk.length), b = Math.max(a + 1, Math.floor(to * pk.length));
      for (let x = 0; x < c.width; x++) { const v = pk[a + Math.floor((x / c.width) * (b - a))] || 0; const h = Math.max(1, v * height * 0.95); g.fillRect(x, (height - h) / 2, 1, h); }
    }).catch(() => {});
    return () => { alive = false; };
  }, [id, width, height, from, to]);
  return <canvas ref={ref} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0.85, pointerEvents: 'none' }} />;
}

function ShotThumb({ project, shot }) {
  const url = useFrame(shotFrameArgs(project, shot, 'start', 160));
  return url ? <img src={url} alt="" style={{ height: '100%', display: 'block', opacity: 0.9 }} /> : null;
}

// ---------- voices panel
function Voices({ project }) {
  const toast = useStore((s) => s.toast);
  const [sys, setSys] = useState([]); const [el, setEl] = useState(null);
  const [hasEl, setHasEl] = useState(false); const [key, setKey] = useState('');
  useEffect(() => { api.ttsVoices?.().then(setSys).catch(() => {}); api.hasSecret?.('elevenlabs').then((h) => { setHasEl(h); if (h) api.elevenVoices().then(setEl).catch((e) => toast(e.message, 'error')); }); }, []);
  const speakers = project.bible.characters.filter((c) => project.shots.some((s) => (s.dialogue || []).some((l) => l.charId === c.id || l.speaker === c.name)));
  const setV = (id, patch) => update((d) => { d.voices = d.voices || {}; d.voices[id] = { ...voiceFor(d, id), ...patch }; });
  const test = async (c) => {
    const v = voiceFor(project, c.id);
    try {
      const bytes = v.engine === 'eleven' ? await api.elevenSpeak({ text: `This is the voice of ${titleCase(c.name)}.`, voice: v.voice }) : await api.ttsSpeak({ text: `This is the voice of ${titleCase(c.name)}.`, voice: v.voice, rate: v.rate || 1 });
      const b = await audioCtx().decodeAudioData(bytes.buffer.slice(0)); const s = audioCtx().createBufferSource(); s.buffer = b; s.connect(audioCtx().destination); s.start();
    } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <div className="col" style={{ gap: 10 }}>
      {speakers.map((c) => {
        const v = voiceFor(project, c.id);
        const list = v.engine === 'eleven' ? el || [] : sys;
        return (
          <div key={c.id} className="card" style={{ padding: 10 }}>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <span style={{ width: 10, height: 10, borderRadius: 5, background: c.color, flex: 'none' }} />
              <b className="grow">{titleCase(c.name)}</b>
              <select className="inp" style={{ width: 130, padding: '3px 6px' }} value={v.engine} onChange={(e) => setV(c.id, { engine: e.target.value, voice: '' })}>
                <option value="system">Computer voice</option><option value="eleven">ElevenLabs</option><option value="record">My voice</option>
              </select>
            </div>
            {v.engine !== 'record' && (
              <div className="row" style={{ marginTop: 6, flexWrap: 'nowrap' }}>
                <select className="inp" style={{ padding: '3px 6px' }} value={v.voice} onChange={(e) => setV(c.id, { voice: e.target.value })}>
                  <option value="">{v.engine === 'eleven' ? (hasEl ? 'Choose a voice' : 'Add your ElevenLabs key below') : 'Default voice'}</option>
                  {list.map((x) => <option key={x.id} value={x.id}>{x.name}{x.gender ? ` · ${x.gender}` : ''}{x.lang ? ` · ${x.lang}` : ''}</option>)}
                </select>
                {v.engine === 'system' && <input type="range" min="0.6" max="1.6" step="0.05" value={v.rate || 1} onChange={(e) => setV(c.id, { rate: Number(e.target.value) })} title={`Speed ${v.rate || 1}x`} style={{ width: 80, accentColor: 'var(--accent)' }} />}
                <Btn sm icon="play" onClick={() => test(c)} title="Hear it" />
              </div>
            )}
            {v.engine === 'record' && <div className="small dim" style={{ marginTop: 6 }}>Record each line: select a dialogue clip, then click Record.</div>}
          </div>
        );
      })}
      {!speakers.length && <p className="small dim">No dialogue in the shots yet.</p>}
      {api.isDesktop && (
        <div className="row small" style={{ flexWrap: 'nowrap' }}>
          {hasEl ? <span className="tag good">ElevenLabs key saved</span> : <>
            <input className="inp" type="password" placeholder="ElevenLabs API key (optional)" value={key} onChange={(e) => setKey(e.target.value)} />
            <Btn sm disabled={!key} onClick={async () => { await api.setSecret('elevenlabs', key); setKey(''); setHasEl(true); api.elevenVoices().then(setEl).catch((e) => toast(e.message, 'error')); }}>Save</Btn>
          </>}
        </div>
      )}
    </div>
  );
}

// ---------- inspector for the selected clip
function Inspector({ project, sel, tl, time, setSel }) {
  const toast = useStore((s) => s.toast);
  const [rec, setRec] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!sel) return <p className="small dim">Select a clip in the timeline to edit it.</p>;
  if (sel.type === 'line') {
    const d = tl.dialogue.find((x) => x.key === sel.key); if (!d) return null;
    const l = d.line;
    const setL = (patch) => update((p) => { Object.assign(p.shots.find((s) => s.id === d.shot.id).dialogue[d.idx], patch); });
    const gen = async () => { setBusy(true); try { await generateLine(d.shot.id, d.idx); } catch (e) { toast(e.message, 'error'); } setBusy(false); };
    const recToggle = async () => {
      if (!rec) { try { setRec(await startRecording()); } catch (e) { toast(`Microphone: ${e.message}`, 'error'); } return; }
      const bytes = await rec.stop(); setRec(null);
      const meta = await saveAudio(bytes, `${d.shot.number} ${titleCase(l.speaker)} (my voice)`, 'webm');
      attachAudio(d.shot.id, d.idx, { id: meta.id, duration: meta.duration, text: l.line, engine: 'record' });
    };
    return (
      <div className="col" style={{ gap: 8 }}>
        <b>{titleCase(l.speaker)} · shot {d.shot.number}</b>
        <textarea className="inp" rows={3} value={l.line} onChange={(e) => setL({ line: e.target.value })} />
        {isStale(l) && <span className="small" style={{ color: 'var(--accent)' }}>The text changed. Regenerate or re-record.</span>}
        <div className="row">
          <Btn sm kind="primary" icon="sparkle" disabled={busy} onClick={gen}>{busy ? 'Speaking...' : l.audio ? 'Regenerate voice' : 'Generate voice'}</Btn>
          <Btn sm kind={rec ? 'danger' : ''} onClick={recToggle}>{rec ? '■ Stop recording' : '● Record my voice'}</Btn>
          {l.audio && <Btn sm kind="ghost danger" onClick={() => setL({ audio: null })}>Remove audio</Btn>}
        </div>
        <label className="row small"><span className="muted" style={{ width: 70 }}>Volume</span><input type="range" min="0" max="2" step="0.05" value={l.gain ?? 1} onChange={(e) => setL({ gain: Number(e.target.value) })} style={{ flex: 1, accentColor: 'var(--accent)' }} />{(l.gain ?? 1).toFixed(2)}</label>
        <label className="row small"><span className="muted" style={{ width: 70 }}>Speed</span><input type="range" min="0.7" max="1.5" step="0.05" value={l.rate || 1} onChange={(e) => setL({ rate: Number(e.target.value) })} style={{ flex: 1, accentColor: 'var(--accent)' }} />{(l.rate || 1).toFixed(2)}x</label>
        <label className="row small"><span className="muted" style={{ width: 70 }}>Starts at</span><input type="number" step="0.1" className="inp" style={{ width: 90 }} value={(l.offset ?? lineOffsets(d.shot)[d.idx]).toFixed(1)} onChange={(e) => setL({ offset: Number(e.target.value) })} /><span className="dim">s into the shot</span></label>
      </div>
    );
  }
  if (sel.type === 'music') {
    const m = tl.music.find((x) => x.id === sel.id); if (!m) return null;
    const setM = (patch) => update((p) => { Object.assign(p.edit.music.find((x) => x.id === m.id), patch); });
    return (
      <div className="col" style={{ gap: 8 }}>
        <b>{m.name}</b>
        <label className="row small"><span className="muted" style={{ width: 70 }}>Volume</span><input type="range" min="0" max="1.5" step="0.05" value={m.gain ?? 0.6} onChange={(e) => setM({ gain: Number(e.target.value) })} style={{ flex: 1, accentColor: 'var(--accent)' }} /></label>
        <label className="row small"><span className="muted" style={{ width: 70 }}>Fade in</span><input type="range" min="0" max="8" step="0.25" value={m.fadeIn || 0} onChange={(e) => setM({ fadeIn: Number(e.target.value) })} style={{ flex: 1, accentColor: 'var(--accent)' }} />{m.fadeIn || 0}s</label>
        <label className="row small"><span className="muted" style={{ width: 70 }}>Fade out</span><input type="range" min="0" max="8" step="0.25" value={m.fadeOut || 0} onChange={(e) => setM({ fadeOut: Number(e.target.value) })} style={{ flex: 1, accentColor: 'var(--accent)' }} />{m.fadeOut || 0}s</label>
        <div className="row"><Btn sm onClick={() => setM({ start: +time.toFixed(2) })}>Move to playhead</Btn><Btn sm kind="ghost danger" icon="trash" onClick={() => { update((p) => { p.edit.music = p.edit.music.filter((x) => x.id !== m.id); }); setSel(null); }}>Remove</Btn></div>
      </div>
    );
  }
  if (sel.type === 'shot') {
    const c = tl.clips.find((x) => x.shot.id === sel.id); if (!c) return null;
    return (
      <div className="col" style={{ gap: 8 }}>
        <b>Shot {c.shot.number}</b>
        <div className="small muted">{c.shot.action}</div>
        <label className="row small"><span className="muted" style={{ width: 70 }}>Length</span><input type="number" step="0.5" min="1" className="inp" style={{ width: 80 }} value={c.shot.duration} onChange={(e) => update((p) => { p.shots.find((s) => s.id === c.shot.id).duration = Math.max(1, Number(e.target.value) || 1); })} />s (the generated clip length)</label>
        <label className="row small"><span className="muted" style={{ width: 70 }}>Trim start</span><input type="number" step="0.1" min="0" className="inp" style={{ width: 80 }} value={c.shot.editIn || 0} onChange={(e) => update((p) => { p.shots.find((s) => s.id === c.shot.id).editIn = Math.max(0, Number(e.target.value) || 0); })} />s</label>
        <Btn sm icon="camera" onClick={() => useStore.getState().openEditor(c.shot.id)}>Open in 3D editor</Btn>
      </div>
    );
  }
  return null;
}

// ---------- main view
export default function EditView() {
  const project = useStore((s) => s.project);
  const platforms = useStore((s) => s.platforms);
  const toast = useStore((s) => s.toast);
  const tl = useMemo(() => buildTimeline(project), [project]);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pps, setPps] = useState(40);
  const [sel, setSel] = useState(null);
  const [drag, setDrag] = useState(null);
  const [busy, setBusy] = useState(null);
  const [side, setSide] = useState('clip');
  const play = useRef({ srcs: [], raf: 0 });
  const profile = platforms.find((p) => p.id === project.platformId);

  const stop = () => { cancelAnimationFrame(play.current.raf); play.current.srcs.forEach((s) => { try { s.stop(); } catch (_) {} }); play.current.srcs = []; setPlaying(false); };
  const start = async () => {
    const ac = audioCtx(); await ac.resume();
    const from = time >= tl.end - 0.05 ? 0 : time;
    const t0 = ac.currentTime + 0.08;
    const sched = async (id, at, inn, dur, gain = 1, rate = 1, fi = 0, fo = 0) => {
      if (!id || at + dur <= from) return;
      const b = await loadAudio(id).catch(() => null); if (!b) return;
      const src = ac.createBufferSource(); src.buffer = b; src.playbackRate.value = rate;
      const g = ac.createGain(); g.gain.value = gain; src.connect(g).connect(ac.destination);
      const delay = Math.max(0, at - from), skip = Math.max(0, from - at);
      const when = t0 + delay;
      if (fi) { g.gain.setValueAtTime(skip < fi ? gain * (skip / fi) : gain, when); if (skip < fi) g.gain.linearRampToValueAtTime(gain, when + fi - skip); }
      if (fo) { const fs = when + dur - skip - fo; g.gain.setValueAtTime(gain, Math.max(when, fs)); g.gain.linearRampToValueAtTime(0, when + dur - skip); }
      src.start(when, inn + skip * rate, Math.max(0.01, (dur - skip) * rate));
      play.current.srcs.push(src);
    };
    for (const d of tl.dialogue) await sched(d.line.audio?.id, d.start, 0, d.dur, d.line.gain ?? 1, d.line.rate || 1);
    for (const m of tl.music) await sched(m.audioId, m.start, m.in || 0, m.dur, m.gain ?? 0.6, 1, m.fadeIn || 0, m.fadeOut || 0);
    setPlaying(true);
    const tick = () => { const now = from + (ac.currentTime - t0); if (now >= tl.end) { setTime(tl.end); stop(); return; } setTime(Math.max(from, now)); play.current.raf = requestAnimationFrame(tick); };
    tick();
  };
  useEffect(() => () => stop(), []);
  useEffect(() => {
    const h = (e) => { if (e.key === ' ' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) { e.preventDefault(); playing ? stop() : start(); } };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  });

  if (!project.shots.length) return <div className="page"><h1>Edit</h1><Empty title="No shots yet"><p>Create a shot list first.</p></Empty></div>;

  // ---- drag handling (move / trim) with live preview, committed on release
  const beginDrag = (e, d) => {
    e.stopPropagation(); e.preventDefault(); stop();
    const x0 = e.clientX;
    let cur = { ...d, dx: 0 };
    setDrag(cur);
    const move = (ev) => { cur = { ...cur, dx: (ev.clientX - x0) / pps, x: ev.clientX }; setDrag(cur); };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); commit(cur); setDrag(null); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const commit = (d) => {
    if (Math.abs(d.dx) < 0.02 && d.kind !== 'reorder') { return; }
    update((p) => {
      if (d.type === 'shot') {
        const s = p.shots.find((x) => x.id === d.id);
        if (d.kind === 'end') s.duration = +Math.max(1, s.duration + d.dx).toFixed(2);
        if (d.kind === 'start') s.editIn = +Math.max(0, Math.min(s.duration - 0.5, (s.editIn || 0) + d.dx)).toFixed(2);
        if (d.kind === 'move') {
          const clip = tl.clips.find((c) => c.shot.id === d.id);
          const center = clip.start + clip.dur / 2 + d.dx;
          const others = tl.clips.filter((c) => c.shot.id !== d.id);
          let idx = others.findIndex((c) => center < c.start + c.dur / 2 - (c.start > clip.start ? clip.dur : 0));
          if (idx < 0) idx = others.length;
          const ids = others.map((c) => c.shot.id); ids.splice(idx, 0, d.id);
          p.shots.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
          renumberShots(p);
        }
      }
      if (d.type === 'line') {
        const [sid, i] = d.key.split(':'); const s = p.shots.find((x) => x.id === sid);
        const offs = lineOffsets(s); s.dialogue[+i].offset = +Math.max(0, offs[+i] + d.dx).toFixed(2);
      }
      if (d.type === 'music') {
        const m = p.edit.music.find((x) => x.id === d.id);
        if (d.kind === 'move') m.start = +Math.max(0, m.start + d.dx).toFixed(2);
        if (d.kind === 'start') { const dd = Math.max(-(m.in || 0), Math.min(d.dx, (m.out - (m.in || 0)) - 0.2)); m.in = +((m.in || 0) + dd).toFixed(2); m.start = +(m.start + dd).toFixed(2); }
        if (d.kind === 'end') m.out = +Math.max((m.in || 0) + 0.2, Math.min(m.length || 9999, m.out + d.dx)).toFixed(2);
      }
    });
  };
  const dx = (type, id, kind) => (drag && drag.type === type && (drag.id === id || drag.key === id) && drag.kind === kind ? drag.dx : 0);

  const addMusic = async () => {
    const added = await api.importModels('audio'); if (!added?.length) return;
    const list = [];
    for (const m of added) { const b = await loadAudio(m.id).catch(() => null); if (b) list.push({ id: uid('mu'), audioId: m.id, name: m.name, start: +time.toFixed(2), in: 0, out: +b.duration.toFixed(2), length: b.duration, gain: 0.6, fadeIn: 1, fadeOut: 2 }); }
    update((p) => { p.edit = p.edit || {}; p.edit.music = [...(p.edit.music || []), ...list]; });
    toast(`Added ${list.length} music clip${list.length === 1 ? '' : 's'}`, 'good');
  };
  const genAll = async () => {
    setBusy('voices');
    let n = 0, fail = 0;
    for (const d of tl.dialogue) {
      if (d.line.audio && !isStale(d.line)) continue;
      const v = voiceFor(project, d.line.charId || project.bible.characters.find((c) => c.name === d.line.speaker)?.id);
      if (v.engine === 'record') continue;
      try { await generateLine(d.shot.id, d.idx); n++; } catch (e) { fail++; if (fail === 1) toast(e.message, 'error'); }
    }
    toast(`Voiced ${n} line${n === 1 ? '' : 's'}${fail ? `, ${fail} failed` : ''}`, n ? 'good' : 'info');
    setBusy(null);
  };
  const fit = () => {
    const over = fitShotsToDialogue(profile?.limits);
    toast(over ? `Shots fitted to dialogue; ${over} need more than ${profile?.limits?.maxDuration}s (split them or speed the lines up)` : 'Shot lengths now follow the dialogue', over ? 'info' : 'good');
  };
  const exportVideo = async () => {
    setBusy('video');
    try {
      const { buffer } = await mixAudio(project);
      const takes = {};
      for (const c of tl.clips) { const t = (c.shot.takes || []).find((x) => x.id === c.shot.selectedTake); if (t) takes[c.shot.id] = await videoUrl(t.videoId); }
      const r = await renderAnimatic(project, tl.clips.map((c) => c.shot), { clips: tl.clips.map((c) => ({ shot: c.shot, in: c.in, dur: c.dur })), takes, audio: buffer, height: 720, fps: 24, burnIn: true, subtitles: true }, (f) => setBusy(`video ${Math.round(f * 100)}%`));
      const path = await api.saveBinary({ data: new Uint8Array(r.data), defaultName: `${project.name} edit.${r.ext}`, filters: [{ name: 'Video', extensions: [r.ext] }] });
      if (path) toast(`Edit exported${r.audio ? ' with sound' : ' (this computer could not encode audio)'}`, 'good');
    } catch (e) { toast(`Export failed: ${e.message}`, 'error'); }
    setBusy(null);
  };
  const exportWav = async () => {
    setBusy('audio');
    try { const { buffer } = await mixAudio(project); await api.saveBinary({ data: encodeWav(buffer), defaultName: `${project.name} mix.wav`, filters: [{ name: 'WAV audio', extensions: ['wav'] }] }); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(null);
  };

  const W = Math.max(800, (tl.end + 10) * pps);
  const rowH = { video: 58, line: 40, music: 40 };
  const lane = (label, h, children, extra) => (
    <div style={{ display: 'flex', borderBottom: '1px solid var(--line)' }}>
      <div style={{ width: 92, flex: 'none', height: h, display: 'flex', alignItems: 'center', gap: 6, padding: '0 8px', fontSize: 12, color: 'var(--muted)', position: 'sticky', left: 0, background: 'var(--bg2)', zIndex: 2, borderRight: '1px solid var(--line)' }}>{label}{extra}</div>
      <div style={{ position: 'relative', height: h, width: W }}>{children}</div>
    </div>
  );
  const handle = (side2, onDown) => <span onPointerDown={onDown} style={{ position: 'absolute', top: 0, bottom: 0, [side2]: 0, width: 7, cursor: 'ew-resize', background: '#ffffff22', zIndex: 2 }} />;
  const voiced = tl.dialogue.filter((d) => d.line.audio && !isStale(d.line)).length;

  return (
    <div style={{ display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr) auto', gridTemplateColumns: 'minmax(0, 1fr)', height: '100%', width: '100%', overflow: 'hidden' }}>
      <div className="row" style={{ padding: '14px 20px 10px' }}>
        <div className="grow"><h1 style={{ margin: 0, fontSize: 20 }}>Edit</h1><div className="small muted">{tl.clips.length} shots · {fmt(tl.total)} · {voiced}/{tl.dialogue.length} lines voiced</div></div>
        <Btn kind="ai" icon="sparkle" disabled={!!busy || !tl.dialogue.length} onClick={genAll}>{busy === 'voices' ? 'Voicing...' : 'Voice all lines'}</Btn>
        <Btn icon="bolt" disabled={!tl.dialogue.length} onClick={fit} title="Set each shot's length from its spoken dialogue">Fit shots to dialogue</Btn>
        <Btn icon="plus" onClick={addMusic}>Music</Btn>
        <Btn icon="file" disabled={!!busy} onClick={exportWav}>{busy === 'audio' ? 'Mixing...' : 'Export audio'}</Btn>
        <Btn kind="primary" icon="film" disabled={!!busy} onClick={exportVideo}>{String(busy).startsWith('video') ? `Exporting ${busy.slice(6)}` : 'Export video'}</Btn>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 340px', gap: 14, padding: '0 20px', minHeight: 0 }}>
        <div style={{ minHeight: 0, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Viewer project={project} tl={tl} time={time} playing={playing} /></div>
        <div className="card" style={{ overflow: 'auto', padding: 12 }}>
          <Segmented value={side} onChange={setSide} options={[{ id: 'clip', label: 'Clip' }, { id: 'voices', label: 'Voices' }]} />
          <div style={{ marginTop: 12 }}>{side === 'clip' ? <Inspector project={project} sel={sel} tl={tl} time={time} setSel={setSel} /> : <Voices project={project} />}</div>
        </div>
      </div>
      <div style={{ borderTop: '1px solid var(--line)', marginTop: 12, background: 'var(--bg2)', minWidth: 0 }}>
        <div className="row" style={{ padding: '6px 12px' }}>
          <Btn sm kind="primary" icon={playing ? 'pause' : 'play'} onClick={() => (playing ? stop() : start())}>{playing ? 'Pause' : 'Play'}</Btn>
          <span className="small" style={{ fontFamily: 'var(--mono)', width: 110 }}>{fmt(time)} / {fmt(tl.end)}</span>
          <span className="small dim grow">Drag shots to reorder, drag their edges to trim or extend. Drag lines to re-time speech. Space plays.</span>
          <span className="small muted">Zoom</span><input type="range" min="10" max="160" value={pps} onChange={(e) => setPps(Number(e.target.value))} style={{ width: 120, accentColor: 'var(--accent)' }} />
        </div>
        <div style={{ overflowX: 'auto', position: 'relative' }} onPointerDown={(e) => { if (e.target.dataset.ruler) { const r = e.currentTarget.getBoundingClientRect(); setTime(Math.max(0, (e.clientX - r.left + e.currentTarget.scrollLeft - 92) / pps)); stop(); } }}>
          <div style={{ width: W + 92, position: 'relative' }}>
            {lane('', 20, <>
              <div data-ruler="1" style={{ position: 'absolute', inset: 0, cursor: 'pointer' }} />
              {Array.from({ length: Math.ceil(tl.end + 10) }, (_, i) => i % (pps < 25 ? 5 : 1) === 0 && <span key={i} style={{ position: 'absolute', left: i * pps, top: 2, fontSize: 10, color: 'var(--dim)', pointerEvents: 'none', borderLeft: '1px solid var(--line2)', paddingLeft: 3 }}>{fmt(i).replace(/\.0$/, '')}</span>)}
              {tl.clips.filter((c, i) => i === 0 || tl.clips[i - 1].shot.sceneId !== c.shot.sceneId).map((c) => <span key={c.shot.id} style={{ position: 'absolute', left: c.start * pps, top: 0, fontSize: 9.5, color: 'var(--accent)', pointerEvents: 'none', transform: 'translateY(10px)' }}>SC {project.scenes.find((s) => s.id === c.shot.sceneId)?.number}</span>)}
            </>)}
            {lane(<><Icon name="film" size={13} /> Picture</>, rowH.video, tl.clips.map((c) => {
              const ext = dx('shot', c.shot.id, 'end'), tr = dx('shot', c.shot.id, 'start'), mv = dx('shot', c.shot.id, 'move');
              const left = (c.start + tr + mv) * pps, width = Math.max(10, (c.dur + ext - tr) * pps);
              const on = sel?.type === 'shot' && sel.id === c.shot.id;
              const over = profile?.limits?.maxDuration && c.shot.duration + ext > profile.limits.maxDuration;
              return (
                <div key={c.shot.id} onPointerDown={(e) => { setSel({ type: 'shot', id: c.shot.id }); setSide('clip'); beginDrag(e, { type: 'shot', id: c.shot.id, kind: 'move' }); }}
                  style={{ position: 'absolute', left, top: 3, width: width - 2, height: rowH.video - 6, background: '#1d2433', border: `1.5px solid ${on ? 'var(--accent)' : over ? 'var(--bad)' : '#34405a'}`, borderRadius: 6, overflow: 'hidden', cursor: 'grab', zIndex: mv ? 5 : 1, opacity: mv ? 0.85 : 1 }} title={`${c.shot.number}: ${c.shot.action}`}>
                  <div style={{ display: 'flex', height: '100%', pointerEvents: 'none' }}>{(c.shot.takes || []).find((t) => t.id === c.shot.selectedTake)?.thumb ? <img src={(c.shot.takes || []).find((t) => t.id === c.shot.selectedTake).thumb} alt="" style={{ height: '100%' }} /> : <ShotThumb project={project} shot={c.shot} />}</div>
                  <span style={{ position: 'absolute', left: 6, bottom: 3, fontSize: 11, fontWeight: 700, background: '#000a', padding: '0 5px', borderRadius: 4, pointerEvents: 'none' }}>{c.shot.number} · {(c.dur + ext - tr).toFixed(1)}s</span>
                  {handle('left', (e) => beginDrag(e, { type: 'shot', id: c.shot.id, kind: 'start' }))}
                  {handle('right', (e) => beginDrag(e, { type: 'shot', id: c.shot.id, kind: 'end' }))}
                </div>
              );
            }))}
            {lane(<><Icon name="user" size={13} /> Dialogue</>, rowH.line, tl.dialogue.map((d) => {
              const ch = project.bible.characters.find((c) => c.id === d.line.charId || c.name === d.line.speaker);
              const mv = dx('line', d.key, 'move');
              const on = sel?.type === 'line' && sel.key === d.key;
              const color = ch?.color || '#9aa3b5';
              return (
                <div key={d.key} onPointerDown={(e) => { setSel({ type: 'line', key: d.key }); setSide('clip'); beginDrag(e, { type: 'line', key: d.key, kind: 'move' }); }}
                  style={{ position: 'absolute', left: (d.start + mv) * pps, top: 4, width: Math.max(6, d.dur * pps - 1), height: rowH.line - 8, background: color + (d.line.audio ? '33' : '14'), border: `1.5px ${d.line.audio && !isStale(d.line) ? 'solid' : 'dashed'} ${on ? '#fff' : color}`, borderRadius: 5, overflow: 'hidden', cursor: 'grab' }}
                  title={`${titleCase(d.line.speaker)}: ${d.line.line}${d.line.audio ? '' : ' (not voiced yet: estimated length)'}`}>
                  {d.line.audio && <Wave id={d.line.audio.id} width={Math.max(6, d.dur * pps)} height={rowH.line - 8} color={color} />}
                  <span style={{ position: 'relative', fontSize: 10.5, padding: '0 4px', whiteSpace: 'nowrap', pointerEvents: 'none' }}>{titleCase(d.line.speaker)}: {d.line.line}</span>
                </div>
              );
            }))}
            {lane(<><Icon name="play" size={13} /> Music</>, rowH.music, tl.music.map((m) => {
              const mv = dx('music', m.id, 'move'), tr = dx('music', m.id, 'start'), ex = dx('music', m.id, 'end');
              const on = sel?.type === 'music' && sel.id === m.id;
              const len = m.length || m.out;
              return (
                <div key={m.id} onPointerDown={(e) => { setSel({ type: 'music', id: m.id }); setSide('clip'); beginDrag(e, { type: 'music', id: m.id, kind: 'move' }); }}
                  style={{ position: 'absolute', left: (m.start + mv + tr) * pps, top: 4, width: Math.max(8, (m.dur - tr + ex) * pps - 1), height: rowH.music - 8, background: '#7c3aed33', border: `1.5px solid ${on ? '#fff' : '#8b5cf6'}`, borderRadius: 5, overflow: 'hidden', cursor: 'grab' }}>
                  <Wave id={m.audioId} width={Math.max(8, (m.dur - tr + ex) * pps)} height={rowH.music - 8} color="#a78bfa" from={((m.in || 0) + tr) / len} to={(m.out + ex) / len} />
                  <span style={{ position: 'relative', fontSize: 10.5, padding: '0 4px', pointerEvents: 'none' }}>♪ {m.name}</span>
                  {handle('left', (e) => beginDrag(e, { type: 'music', id: m.id, kind: 'start' }))}
                  {handle('right', (e) => beginDrag(e, { type: 'music', id: m.id, kind: 'end' }))}
                </div>
              );
            }), null)}
            <div style={{ position: 'absolute', top: 0, bottom: 0, left: 92 + time * pps, width: 2, background: 'var(--accent)', pointerEvents: 'none', zIndex: 6 }} />
          </div>
        </div>
      </div>
    </div>
  );
}
