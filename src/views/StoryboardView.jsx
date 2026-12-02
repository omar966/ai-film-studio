import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, update } from '../store.js';
import { Btn, Empty, Icon, Modal } from '../components/ui.jsx';
import { useFrame, shotFrameArgs } from '../three/thumbs.js';
import { continuity, aiCoverage, aiInsertShot, insertShot, costOf } from '../ai/review.js';
import { aiReady } from '../ai/run.js';
import { renumberShots } from '../film/breakdown.js';
import { titleCase } from '../export/promptBuilder.js';
import { aspectValue } from '../film/vocab.js';
import { loadAudio, audioCtx, lineOffsets } from '../audio/audio.js';
import { VersionsDialog } from '../components/Versions.jsx';

export function useShotImage(project, shot, width = 480) {
  const still = (shot.stills || []).find((x) => x.id === shot.selectedStill);
  const take = (shot.takes || []).find((x) => x.id === shot.selectedTake);
  const previz = useFrame(still || take?.thumb ? null : shotFrameArgs(project, shot, 'start', width));
  return { url: still?.dataUrl || take?.thumb || previz, kind: still ? 'still' : take?.thumb ? 'take' : 'previz' };
}

function Board({ project, shot, issues, onDragStart, onDrop, onOpen }) {
  const { url, kind } = useShotImage(project, shot);
  const aspect = aspectValue(project.direction.aspect);
  const [over, setOver] = useState(false);
  return (
    <div draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; onDragStart(); }} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); onDrop(); }}
      className="card" style={{ padding: 0, overflow: 'hidden', cursor: 'grab', borderColor: over ? 'var(--accent)' : issues?.length ? '#f5b54466' : 'var(--line)' }}>
      <div style={{ position: 'relative', aspectRatio: String(aspect), background: '#000' }} onDoubleClick={onOpen}>
        {url ? <img src={url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} /> : <div className="spin" style={{ margin: 20 }} />}
        <span className="tag" style={{ position: 'absolute', left: 6, top: 6, background: '#000b', color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{shot.number}</span>
        <span className="tag" style={{ position: 'absolute', right: 6, top: 6, background: '#000b' }}>{shot.duration}s{kind !== 'previz' ? ` · ${kind}` : ''}</span>
        {issues?.length > 0 && <span className="tag warn" style={{ position: 'absolute', left: 6, bottom: 6, background: '#000c' }} title={issues.map((i) => i.text).join('\n')}>⚠ {issues.length}</span>}
      </div>
      <div style={{ padding: '7px 9px' }}>
        <div className="small" style={{ color: 'var(--muted)' }}>{shot.size} · {shot.angle} · {shot.movement}</div>
        <div style={{ fontSize: 12.5, lineHeight: 1.35, marginTop: 3, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{shot.action}</div>
        {(shot.dialogue || []).slice(0, 2).map((l, i) => <div key={i} className="small" style={{ marginTop: 3, color: '#c9d1e0' }}><b>{titleCase(l.speaker)}:</b> {l.line}</div>)}
      </div>
    </div>
  );
}

function Gap({ onInsert, disabled }) {
  const [open, setOpen] = useState(false); const [text, setText] = useState(''); const [busy, setBusy] = useState(false);
  if (!open) return <button className="addshot" style={{ minHeight: 0, height: '100%', width: 26, padding: 0 }} title="Insert a shot here" onClick={() => setOpen(true)}><Icon name="plus" size={14} /></button>;
  return (
    <div className="card col" style={{ padding: 8, width: 230, gap: 6 }}>
      <textarea className="inp" rows={3} autoFocus placeholder="e.g. 'reaction close-up on Elias'" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row"><Btn sm kind="primary" disabled={!text.trim() || busy || disabled} onClick={async () => { setBusy(true); await onInsert(text); setBusy(false); setOpen(false); setText(''); }}>{busy ? 'Adding...' : 'Add with AI'}</Btn><Btn sm onClick={() => setOpen(false)}>Cancel</Btn></div>
    </div>
  );
}

function Slideshow({ project, shots, onClose }) {
  const [i, setI] = useState(0); const [playing, setPlaying] = useState(true);
  const srcs = useRef([]);
  const shot = shots[i];
  const { url } = useShotImage(project, shot, 1280);
  useEffect(() => {
    srcs.current.forEach((s) => { try { s.stop(); } catch (_) {} }); srcs.current = [];
    if (!playing || !shot) return;
    const ac = audioCtx(); ac.resume();
    const offs = lineOffsets(shot);
    (shot.dialogue || []).forEach(async (l, k) => {
      if (!l.audio) return;
      const b = await loadAudio(l.audio.id).catch(() => null); if (!b) return;
      const s = ac.createBufferSource(); s.buffer = b; s.playbackRate.value = l.rate || 1; const g = ac.createGain(); g.gain.value = l.gain ?? 1;
      s.connect(g).connect(ac.destination); s.start(ac.currentTime + Math.max(0, offs[k] - (shot.editIn || 0))); srcs.current.push(s);
    });
    const t = setTimeout(() => (i < shots.length - 1 ? setI(i + 1) : setPlaying(false)), Math.max(1, shot.duration - (shot.editIn || 0)) * 1000);
    return () => { clearTimeout(t); srcs.current.forEach((s) => { try { s.stop(); } catch (_) {} }); };
  }, [i, playing]);
  useEffect(() => { const h = (e) => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowRight') setI((x) => Math.min(shots.length - 1, x + 1)); if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1)); if (e.key === ' ') { e.preventDefault(); setPlaying((p) => !p); } }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); });
  const line = (shot?.dialogue || []).map((l) => `${titleCase(l.speaker)}: ${l.line}`).join('   ');
  return (
    <div style={{ position: 'fixed', inset: 0, background: '#000', zIndex: 80, display: 'grid', gridTemplateRows: '1fr auto' }}>
      <div style={{ display: 'grid', placeItems: 'center', position: 'relative', minHeight: 0 }}>
        {url && <img src={url} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />}
        <span className="tag" style={{ position: 'absolute', left: 16, top: 16, background: '#000b', color: 'var(--accent)', fontSize: 14 }}>{shot?.number} · {project.scenes.find((s) => s.id === shot?.sceneId)?.heading}</span>
        {line && <div style={{ position: 'absolute', bottom: 24, left: '10%', right: '10%', textAlign: 'center' }}><span style={{ background: '#000b', padding: '4px 12px', borderRadius: 6, fontSize: 17 }}>{line}</span></div>}
      </div>
      <div className="row" style={{ padding: 12, background: '#0b0d12' }}>
        <Btn icon={playing ? 'pause' : 'play'} kind="primary" onClick={() => setPlaying(!playing)}>{playing ? 'Pause' : 'Play'}</Btn>
        <Btn onClick={() => setI(Math.max(0, i - 1))}>Previous</Btn><Btn onClick={() => setI(Math.min(shots.length - 1, i + 1))}>Next</Btn>
        <span className="small muted grow">{i + 1} / {shots.length} · {shot?.action}</span>
        <Btn kind="ghost" icon="close" onClick={onClose}>Close (Esc)</Btn>
      </div>
    </div>
  );
}

export default function StoryboardView() {
  const project = useStore((s) => s.project);
  const platforms = useStore((s) => s.platforms);
  const openEditor = useStore((s) => s.openEditor);
  const toast = useStore((s) => s.toast);
  const profile = platforms.find((p) => p.id === project.platformId);
  const [dragId, setDragId] = useState(null);
  const [show, setShow] = useState(null);
  const [cov, setCov] = useState({});
  const [busy, setBusy] = useState(null);
  const [versions, setVersions] = useState(null);
  const issues = useMemo(() => continuity(project, profile), [project, profile]);
  if (!project.shots.length) return <div className="page"><h1>Storyboard</h1><Empty title="No shots yet"><p>Create a shot list first.</p></Empty></div>;
  const cost = costOf(project, profile);
  const total = Object.values(issues).reduce((n, l) => n + l.length, 0);
  const moveTo = (targetId) => {
    if (!dragId || dragId === targetId) return;
    update((d) => {
      const a = d.shots.find((s) => s.id === dragId), b = d.shots.find((s) => s.id === targetId);
      if (!a || !b || a.sceneId !== b.sceneId) return;
      const rest = d.shots.filter((s) => s.id !== dragId); rest.splice(rest.findIndex((s) => s.id === targetId), 0, a); d.shots = rest; renumberShots(d);
    });
    setDragId(null);
  };
  const coverage = async (sceneId) => { setBusy(sceneId); try { setCov({ ...cov, [sceneId]: await aiCoverage(sceneId) }); } catch (e) { toast(e.message, 'error'); } setBusy(null); };
  return (
    <div className="page" style={{ maxWidth: 'none' }}>
      <div className="row" style={{ marginBottom: 6 }}>
        <div className="grow">
          <h1>Storyboard</h1>
          <p className="sub" style={{ margin: 0 }}>{project.shots.length} shots · {project.shots.reduce((n, s) => n + s.duration, 0)}s{cost ? ` · about ${cost.total.toFixed(2)} ${cost.currency} to generate once` : ''}. Drag to reorder within a scene, double-click a frame to open it in 3D, use + to insert a shot.</p>
        </div>
        {total > 0 && <span className="tag warn" title="Hover the ⚠ badges for details">⚠ {total} continuity note{total === 1 ? '' : 's'}</span>}
        <Btn kind="primary" icon="play" onClick={() => setShow(project.shots)}>Play storyboard</Btn>
      </div>
      {project.scenes.map((sc) => {
        const shots = project.shots.filter((s) => s.sceneId === sc.id);
        const c = cov[sc.id];
        return (
          <div key={sc.id} style={{ marginTop: 18 }}>
            <div className="scenehead">
              <span className="tag">{sc.number}</span><span className="h grow">{sc.heading}</span>
              <span className="small dim">{shots.reduce((n, s) => n + s.duration, 0)}s</span>
              <Btn sm icon="play" disabled={!shots.length} onClick={() => setShow(shots)}>Play</Btn>
              <Btn sm icon="save" onClick={() => setVersions(sc.id)}>Versions{(project.snapshots || []).filter((x) => x.sceneId === sc.id).length ? ` (${(project.snapshots || []).filter((x) => x.sceneId === sc.id).length})` : ''}</Btn>
              <Btn sm kind="ai" icon="sparkle" disabled={!!busy || !aiReady() || !shots.length} onClick={() => coverage(sc.id)}>{busy === sc.id ? 'Reviewing...' : 'Suggest coverage'}</Btn>
            </div>
            {c && (
              <div className="card" style={{ marginBottom: 10, padding: 12 }}>
                <div className="row"><b className="grow small">{c.summary}</b><Btn sm kind="ghost" icon="close" onClick={() => setCov({ ...cov, [sc.id]: null })} /></div>
                {c.suggestions.map((sg, i) => (
                  <div key={i} className="row small" style={{ marginTop: 6, flexWrap: 'nowrap' }}>
                    <span className="tag">{sg.shot.size} {sg.shot.angle}</span>
                    <span className="grow"><b>{sg.shot.action}</b> <span className="dim">after {sg.after}: {sg.why}</span></span>
                    <Btn sm onClick={() => { const after = shots.find((s) => s.number === String(sg.after)); insertShot(sc.id, after?.id || (String(sg.after).toUpperCase() === 'START' ? null : shots[shots.length - 1]?.id), sg.shot); setCov({ ...cov, [sc.id]: { ...c, suggestions: c.suggestions.filter((_, j) => j !== i) } }); toast('Shot added', 'good'); }}>Add</Btn>
                  </div>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'stretch' }}>
              <Gap disabled={!aiReady()} onInsert={async (text) => { try { await aiInsertShot(sc.id, null, text); } catch (e) { toast(e.message, 'error'); } }} />
              {shots.map((s) => (
                <div key={s.id} style={{ display: 'flex', gap: 6, alignItems: 'stretch' }}>
                  <div style={{ width: 260 }}><Board project={project} shot={s} issues={issues[s.id]} onDragStart={() => setDragId(s.id)} onDrop={() => moveTo(s.id)} onOpen={() => openEditor(s.id)} /></div>
                  <Gap disabled={!aiReady()} onInsert={async (text) => { try { await aiInsertShot(sc.id, s.id, text); } catch (e) { toast(e.message, 'error'); } }} />
                </div>
              ))}
            </div>
          </div>
        );
      })}
      {show && <Slideshow project={project} shots={show} onClose={() => setShow(null)} />}
      {versions && <VersionsDialog sceneId={versions} onClose={() => setVersions(null)} />}
    </div>
  );
}
