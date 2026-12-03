import { useState, memo } from 'react';
import { useStore, update } from '../store.js';
import { Btn, Empty, Icon } from '../components/ui.jsx';
import { TopDown } from '../components/Diagrams.jsx';
import { SHOT_SIZES, ANGLES, MOVEMENTS, LENSES, aspectValue } from '../film/vocab.js';
import { useFrame, shotFrameArgs } from '../three/thumbs.js';
import { patchShot, addShot, duplicateShot, deleteShot, moveShot } from '../film/shotOps.js';
import { aiShots, quickShots, runSequential } from '../ai/tasks.js';
import { aiReady } from '../ai/run.js';
import { titleCase } from '../export/promptBuilder.js';
import { AnimaticDialog } from '../components/Animatic.jsx';
import { continuity } from '../ai/review.js';
import { VersionsDialog } from '../components/Versions.jsx';
import { useMemo } from 'react';
import { shotLayout, isOwn } from '../film/setup.js';

function SpecSelect({ value, options, onChange, cls = '' }) {
  return (
    <select className={`spec ${cls}`} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => <option key={o.id} value={o.id}>{o.short || o.label}</option>)}
    </select>
  );
}

export const ShotCard = memo(function ShotCard({ shot, project, selected, issues }) {
  const openEditor = useStore((s) => s.openEditor);
  const select = useStore((s) => s.select);
  const previz = useFrame(shotFrameArgs(project, shot, 'start', 400));
  const still = (shot.stills || []).find((x) => x.id === shot.selectedStill);
  const url = still?.dataUrl || previz;
  const aspect = aspectValue(project.direction.aspect);
  const layout = shotLayout(project, shot);
  const sceneChars = Object.keys(layout?.characters || {});
  return (
    <div className={`shot ${selected ? 'sel' : ''}`} onMouseDown={() => select(shot.id)}>
      <div className="frames">
        <div className="frame" style={{ aspectRatio: String(Math.max(aspect, 1.2)) }} onClick={() => openEditor(shot.id)}>
          {url ? <img src={url} alt="" style={{ aspectRatio: String(aspect), objectFit: 'contain' }} /> : <div className="spin" />}
          <span className="badge">{shot.number}</span>
          {(shot.selectedStill || shot.selectedTake) && <span className="badge" style={{ left: 'auto', right: 8, color: 'var(--good)' }}>{shot.selectedTake ? `▶ ${(shot.takes || []).length} take${(shot.takes || []).length > 1 ? 's' : ''}` : '✓ still'}</span>}
          {issues?.length > 0 && <span className="badge" style={{ top: 'auto', bottom: 8, color: 'var(--accent)' }} title={issues.map((i) => i.text).join('\n')}>⚠ {issues.length}</span>}
          {(isOwn(shot) || shot.anim) && <span className="badge" style={{ top: 'auto', bottom: 8, left: 'auto', right: 8 }} title={isOwn(shot) ? (shot.blocking?.from === 'prev' ? 'Continues the action: starts where the previous shot ended' : 'Its own setup: people are placed for this shot only') : 'People move during this shot'}>{isOwn(shot) ? (shot.blocking?.from === 'prev' ? '↪ continues' : '◆ own setup') : ''}{shot.anim ? `${isOwn(shot) ? ' · ' : ''}moves` : ''}</span>}
          <div className="play"><span className="row"><Icon name="camera" /> Open in 3D editor</span></div>
        </div>
        <div className="topdown" title="Top-down plan: green = camera start, red = end"><TopDown shot={shot} layout={layout} characters={project.bible.characters} aspect={aspect} /></div>
      </div>
      <div className="body">
        <div className="specs">
          <SpecSelect value={shot.size} options={SHOT_SIZES} onChange={(v) => patchShot(shot.id, { size: v })} />
          <SpecSelect value={shot.angle} options={ANGLES} onChange={(v) => patchShot(shot.id, { angle: v })} />
          <SpecSelect cls="mv" value={shot.movement} options={MOVEMENTS} onChange={(v) => patchShot(shot.id, { movement: v })} />
          <SpecSelect value={String(Math.round(shot.lens))} options={[...new Set([...LENSES, Math.round(shot.lens)])].sort((a, b) => a - b).map((l) => ({ id: String(l), label: `${l}mm` }))} onChange={(v) => patchShot(shot.id, { lens: Number(v) })} />
          <span className="spec" title="Duration in seconds">
            <input type="number" min="1" max="30" value={shot.duration} onChange={(e) => patchShot(shot.id, { duration: Number(e.target.value) || 1 }, { recompute: false })}
              style={{ width: 34, background: 'none', border: 'none', outline: 'none', padding: 0 }} />s
          </span>
        </div>
        <div className="chips" style={{ gap: 4 }}>
          {sceneChars.map((id) => {
            const c = project.bible.characters.find((x) => x.id === id); if (!c) return null;
            const on = shot.subjects.includes(id);
            return <button key={id} className={`chip ${on ? 'on' : ''}`} style={{ padding: '1px 8px', fontSize: 11.5, ...(on ? { color: c.color, borderColor: c.color, background: c.color + '1a' } : {}) }}
              onClick={() => patchShot(shot.id, { subjects: on ? shot.subjects.filter((x) => x !== id) : [...shot.subjects, id] })}>{titleCase(c.name)}</button>;
          })}
        </div>
        <textarea className="inp" value={shot.action} placeholder="What happens in this shot?" onChange={(e) => patchShot(shot.id, { action: e.target.value }, { recompute: false })} />
        {shot.dialogue?.length > 0 && <div className="dlg">{shot.dialogue.map((l, i) => <div key={i}><b>{l.speaker}</b> {l.line}</div>)}</div>}
        <div className="foot">
          <Btn sm kind="ghost" icon="camera" onClick={() => openEditor(shot.id)}>Edit in 3D</Btn>
          <div className="grow" />
          <Btn sm kind="ghost" icon="up" title="Move earlier" onClick={() => moveShot(shot.id, -1)} />
          <Btn sm kind="ghost" icon="down" title="Move later" onClick={() => moveShot(shot.id, 1)} />
          <Btn sm kind="ghost" icon="dup" title="Duplicate" onClick={() => duplicateShot(shot.id)} />
          <Btn sm kind="ghost danger" icon="trash" title="Delete" onClick={() => deleteShot(shot.id)} />
        </div>
      </div>
    </div>
  );
});

export default function ShotsView() {
  const project = useStore((s) => s.project);
  const selected = useStore((s) => s.selectedShotId);
  const openEditor = useStore((s) => s.openEditor);
  const setView = useStore((s) => s.setView);
  const toast = useStore((s) => s.toast);
  const [busy, setBusy] = useState(null);
  const [filter, setFilter] = useState('all');
  const [animatic, setAnimatic] = useState(false);
  const [versions, setVersions] = useState(null);
  const issues = useMemo(() => continuity(project, useStore.getState().platforms.find((p) => p.id === project.platformId)), [project]);
  const ready = aiReady();

  const aiAll = async () => {
    setBusy('all');
    const ids = project.scenes.map((s) => s.id);
    let ok = 0;
    await runSequential(ids.map((id) => async () => { await aiShots(id); ok++; }), (e) => toast(e.message, 'error'));
    toast(`AI planned shots for ${ok} of ${ids.length} scenes`, ok ? 'good' : 'error');
    setBusy(null);
  };
  const aiOne = async (id) => {
    setBusy(id);
    try { await aiShots(id); toast('Shots planned', 'good'); } catch (e) { toast(e.message, 'error'); }
    setBusy(null);
  };

  if (!project.scenes.length) return <div className="page"><h1>Shots</h1><Empty title="No script yet"><p>Import a script on the Script page first.</p></Empty></div>;
  const scenes = filter === 'all' ? project.scenes : project.scenes.filter((s) => s.id === filter);
  const total = project.shots.reduce((n, s) => n + (s.duration || 0), 0);

  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 4 }}>
        <div className="grow">
          <h1>Shots</h1>
          <p className="sub" style={{ margin: 0 }}>{project.shots.length} shots · {Math.floor(total / 60)}m {total % 60}s total. Click a frame to block and frame it in 3D.</p>
        </div>
        <select className="inp" style={{ width: 240 }} value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">All scenes</option>
          {project.scenes.map((s) => <option key={s.id} value={s.id}>{s.number}. {s.heading}</option>)}
        </select>
        <Btn kind="primary" icon="direction" onClick={() => setView('director')} title="Go through the script moment by moment and build each shot yourself (the AI can help or take over)">Direct shot by shot</Btn>
        <Btn icon="bolt" onClick={() => { quickShots(); toast('Quick shot list created (offline)', 'good'); }} title="Rule-based shot list from your direction choices; no AI needed">Quick shot list</Btn>
        <Btn kind="ai" icon="sparkle" onClick={aiAll} disabled={!!busy || !ready} title={!ready ? 'Set up an AI engine in Settings' : ''}>{busy === 'all' ? 'Planning all scenes...' : 'AI plan all scenes'}</Btn>
        <Btn icon="film" onClick={() => setAnimatic(true)} disabled={!project.shots.length}>Animatic</Btn>
        <Btn icon="export" onClick={() => setView('export')}>Next: Export</Btn>
      </div>
      {versions && <VersionsDialog sceneId={versions} onClose={() => setVersions(null)} />}
      {animatic && <AnimaticDialog onClose={() => setAnimatic(false)} sceneId={filter !== 'all' ? filter : null} />}
      {scenes.map((sc) => {
        const shots = project.shots.filter((s) => s.sceneId === sc.id);
        return (
          <div key={sc.id}>
            <div className="scenehead">
              <span className="tag">{sc.number}</span>
              <span className="h grow">{sc.heading}</span>
              <span className="small dim">{shots.length} shots · {shots.reduce((n, s) => n + s.duration, 0)}s</span>
              <Btn sm icon="save" onClick={() => setVersions(sc.id)} title="Save or restore versions of this scene">Versions</Btn>
              <Btn sm icon="direction" onClick={() => { update((d) => { d.directorPos = { sceneId: sc.id, beat: null }; }, { history: false }); setView('director'); }} title="Direct this scene shot by shot">Direct</Btn>
              <Btn sm icon="bolt" onClick={() => quickShots(sc.id)}>Quick</Btn>
              <Btn sm kind="ai" icon="sparkle" disabled={!!busy || !ready} onClick={() => aiOne(sc.id)}>{busy === sc.id ? 'Planning...' : 'AI plan'}</Btn>
            </div>
            <div className="shotgrid">
              {shots.map((s) => <ShotCard key={s.id} shot={s} project={project} selected={selected === s.id} issues={issues[s.id]} />)}
              <button className="addshot" onClick={() => { const id = addShot(sc.id); openEditor(id); }}><span className="row"><Icon name="plus" /> Add shot</span></button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
