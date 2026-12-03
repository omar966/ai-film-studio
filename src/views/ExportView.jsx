import { useMemo, useState } from 'react';
import { useStore, update } from '../store.js';
import { api } from '../api.js';
import { Btn, Empty, Segmented, Icon } from '../components/ui.jsx';
import { buildItems, titleCase } from '../export/promptBuilder.js';
import { renderFrame, shotFrameArgs, useFrame } from '../three/thumbs.js';
import { aiPolishPrompts, directionSummary, runSequential } from '../ai/tasks.js';
import { aiReady } from '../ai/run.js';
import { platformAspect } from '../film/vocab.js';
import { AnimaticDialog } from '../components/Animatic.jsx';
import { costOf } from '../ai/review.js';
import { creditsText } from '../ai/sketchfab.js';

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

function Thumb({ project, shotId }) {
  const shot = project.shots.find((s) => s.id === shotId);
  const url = useFrame(shot ? shotFrameArgs(project, shot, 'start', 260) : null);
  return url ? <img src={url} alt="" /> : null;
}

function refFileName(project, r) {
  if (['still', 'frame', 'style'].includes(r.kind)) return `references/${r.kind}-${slug(r.entityId === 'style' ? r.image.name || r.image.slot : project.shots.find((s) => s.id === r.entityId)?.number || r.entityId)}-${slug(r.image.id || r.image.slot)}.jpg`;
  const list = { character: 'characters', costume: 'costumes', location: 'locations' }[r.kind];
  const ent = project.bible[list]?.find((e) => e.id === r.entityId);
  const ext = (r.image.path && r.image.path.split('.').pop().toLowerCase()) || 'jpg';
  return `references/${r.kind}-${slug(ent?.name)}-${slug(r.image.slot)}.${/^(png|jpe?g|webp)$/.test(ext) ? ext : 'jpg'}`;
}

export default function ExportView() {
  const project = useStore((s) => s.project);
  const platforms = useStore((s) => s.platforms);
  const toast = useStore((s) => s.toast);
  const setView = useStore((s) => s.setView);
  const [scene, setScene] = useState('');
  const [busy, setBusy] = useState(false);
  const [animatic, setAnimatic] = useState(false);
  const profile = platforms.find((p) => p.id === project.platformId) || platforms[0];
  const mode = project.exportSettings.mode === 'group' && profile?.features?.multiShot ? 'group' : 'shot';
  const style = project.exportSettings.style;
  const items = useMemo(() => (profile ? buildItems(project, profile, mode, scene || null) : []), [project, profile, mode, scene]);
  const setEx = (k, v) => update((d) => { d.exportSettings[k] = v; });
  const textOf = (it) => (style === 'ai' && it.ai ? it.ai : it.text);
  const aspect = profile ? platformAspect(project.direction.aspect, profile.limits?.aspectRatios) : '';

  if (!profile) return <div className="page"><h1>Export</h1><Empty title="No platform profiles found">Open Settings, Video platforms.</Empty></div>;
  if (!project.shots.length) return <div className="page"><h1>Export</h1><Empty title="No shots yet"><p>Create a shot list first.</p><Btn kind="primary" onClick={() => setView('shots')}>Go to Shots</Btn></Empty></div>;

  const writeAI = async (subset) => {
    setBusy(true);
    const byScene = {};
    for (const it of subset) (byScene[it.sceneId] = byScene[it.sceneId] || []).push(it);
    const batches = [];
    for (const list of Object.values(byScene)) for (let i = 0; i < list.length; i += 8) batches.push(list.slice(i, i + 8));
    let done = 0;
    await runSequential(batches.map((b) => async () => { await aiPolishPrompts(b, profile); done += b.length; }), (e) => toast(e.message, 'error'));
    setEx('style', 'ai');
    toast(`AI wrote ${done} prompt${done === 1 ? '' : 's'}`, done ? 'good' : 'error');
    setBusy(false);
  };

  const copyAll = async () => {
    await api.copyText(items.map((it) => `### ${it.title} (${it.duration}s)\n${textOf(it)}`).join('\n\n'));
    toast(`Copied ${items.length} prompts`, 'good');
  };

  const exportFolder = async () => {
    const files = [];
    const refFiles = new Map();
    for (const it of items) for (const r of it.refs) {
      const name = refFileName(project, r);
      if (!refFiles.has(name)) { refFiles.set(name, true); files.push(r.image.path ? { name, copyFrom: r.image.path, dataUrl: r.image.dataUrl } : { name, dataUrl: r.image.dataUrl }); }
    }
    const frames = {};
    for (const s of project.shots) {
      if (scene && s.sceneId !== scene) continue;
      const url = renderFrame(shotFrameArgs(project, s, 'start', 960));
      frames[s.id] = `previz/shot-${s.number}.jpg`;
      files.push({ name: frames[s.id], dataUrl: url });
      if (JSON.stringify(s.camera.start) !== JSON.stringify(s.camera.end)) files.push({ name: `previz/shot-${s.number}-end.jpg`, dataUrl: renderFrame(shotFrameArgs(project, s, 'end', 960)) });
    }
    const json = items.map((it) => ({
      title: it.title, platform: profile.name, shots: it.shotIds.map((id) => project.shots.find((s) => s.id === id)?.number),
      duration: it.duration, aspectRatio: aspect, resolution: project.exportSettings.resolution, prompt: textOf(it),
      references: it.refs.map((r) => ({ tag: r.tag, label: r.label, file: refFileName(project, r) })),
      previz: it.shotIds.map((id) => frames[id]).filter(Boolean), warnings: it.warnings,
    }));
    const md = [`# ${project.name}: prompts for ${profile.name}`, '', `Mode: ${mode === 'group' ? 'multi-shot generations' : 'shot by shot'} · Aspect ${aspect} · ${project.exportSettings.resolution}`, '', '## Direction', '', directionSummary(project.direction), '',
      ...json.flatMap((j) => [`## ${j.title}`, '', `Duration: ${j.duration}s`, ...(j.references.length ? ['', 'Upload these references in this order:', ...j.references.map((r) => `- ${r.tag}: ${r.label} (${r.file})`)] : []), '', '```', j.prompt, '```', ...(j.warnings.length ? ['', ...j.warnings.map((w) => `> ${w}`)] : []), ''])].join('\n');
    const csvq = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const csv = ['title,duration,prompt,references', ...json.map((j) => [j.title, j.duration, j.prompt, j.references.map((r) => `${r.tag}=${r.file}`).join(' | ')].map(csvq).join(','))].join('\n');
    const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const board = `<!doctype html><meta charset="utf-8"><title>${esc(project.name)} storyboard</title>
<style>body{font:14px system-ui;background:#111;color:#eee;margin:24px}h1{font-weight:600}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:18px}.c{background:#1b1d24;border-radius:10px;overflow:hidden}.c img{width:100%;display:block}.c div{padding:10px 12px}pre{white-space:pre-wrap;font:12px/1.5 monospace;color:#cbd2e0;background:#0b0c10;padding:10px;border-radius:6px}b{color:#f5b544}</style>
<h1>${esc(project.name)}</h1><p>${esc(profile.name)} · ${aspect}</p><div class="g">${json.map((j, i) => `<div class="c">${(items[i].shotIds || []).map((id) => (frames[id] ? `<img src="${frames[id]}">` : '')).join('')}<div><b>${esc(j.title)}</b> · ${j.duration}s<pre>${esc(j.prompt)}</pre></div></div>`).join('')}</div>`;
    const credits = creditsText(project, useStore.getState().library || []);
    if (credits) files.push({ name: 'credits.txt', content: credits });
    files.push({ name: 'prompts.md', content: md }, { name: 'prompts.json', content: JSON.stringify(json, null, 2) }, { name: 'prompts.csv', content: csv }, { name: 'storyboard.html', content: board });
    const out = await api.exportFolder(files, `${project.name} - ${profile.name}`);
    if (out) toast(`Exported to ${out}`, 'good');
  };

  const warnCount = items.filter((i) => i.warnings.length).length;
  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 16 }}>
        <div className="grow">
          <h1>Export prompts</h1>
          <p className="sub" style={{ margin: 0 }}>Prompts are formatted by the platform profile. Edit or add profiles under Settings, Video platforms.</p>
        </div>
        <Btn icon="film" onClick={() => setAnimatic(true)}>Animatic video</Btn>
        <Btn icon="copy" onClick={copyAll}>Copy all</Btn>
        <Btn kind="primary" icon="folder" onClick={exportFolder}>Export folder</Btn>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row" style={{ gap: 18, alignItems: 'flex-end' }}>
          <div>
            <label className="lbl">Platform</label>
            <div className="chips">
              {platforms.map((p) => <button key={p.id} className={`chip ${p.id === profile.id ? 'on' : ''}`} onClick={() => update((d) => { d.platformId = p.id; })}>{p.name}</button>)}
              <button className="chip" onClick={() => setView('settings')} title="Add a platform">+ Add</button>
            </div>
          </div>
          <div>
            <label className="lbl">Prompts</label>
            <Segmented value={mode} onChange={(v) => setEx('mode', v)} options={[{ id: 'shot', label: 'Shot by shot' }, ...(profile.features?.multiShot ? [{ id: 'group', label: `Multi-shot (up to ${profile.limits?.maxDuration}s)` }] : [])]} />
          </div>
          <div>
            <label className="lbl">Writing</label>
            <Segmented value={style} onChange={(v) => setEx('style', v)} options={[{ id: 'rule', label: 'Instant template' }, { id: 'ai', label: 'AI-written' }]} />
          </div>
          <div>
            <label className="lbl">Resolution</label>
            <select className="inp" value={project.exportSettings.resolution} onChange={(e) => setEx('resolution', e.target.value)}>
              {(profile.limits?.resolutions || ['1080p']).map((r) => <option key={r}>{r}</option>)}
            </select>
          </div>
          <div>
            <label className="lbl">Scenes</label>
            <select className="inp" value={scene} onChange={(e) => setScene(e.target.value)}>
              <option value="">Whole script</option>
              {project.scenes.map((s) => <option key={s.id} value={s.id}>{s.number}. {s.heading}</option>)}
            </select>
          </div>
          <div className="grow" />
          <Btn kind="ai" icon="sparkle" disabled={busy || !aiReady()} onClick={() => writeAI(items)} title={!aiReady() ? 'Set up an AI engine in Settings' : 'Your AI engine rewrites the drafts following the platform guide'}>
            {busy ? 'Writing...' : `Write ${items.length} with AI`}
          </Btn>
        </div>
        <div className="small dim" style={{ marginTop: 10 }}>
          {items.length} generations · {items.reduce((n, i) => n + i.duration, 0)}s · aspect {aspect}
          {(() => { const c = costOf(project, profile, project.shots.filter((s) => items.some((it) => it.shotIds.includes(s.id)))); return c ? ` · about ${c.total.toFixed(2)} ${c.currency} per pass (${c.perSecond}/s)` : ' · set a price per second in the platform profile to see cost'; })()}
          {project.shots.filter((s) => s.selectedStill).length > 0 && ` · ${project.shots.filter((s) => s.selectedStill).length} first-frame stills attached`}
          {warnCount > 0 && <span style={{ color: 'var(--accent)' }}> · {warnCount} with warnings</span>}
        </div>
      </div>

      {animatic && <AnimaticDialog onClose={() => setAnimatic(false)} sceneId={scene || null} />}
      {items.map((it) => (
        <div key={it.key} className="expitem">
          <div className="thumbs">{it.shotIds.slice(0, 4).map((id) => <Thumb key={id} project={project} shotId={id} />)}</div>
          <div className="col" style={{ gap: 8, minWidth: 0 }}>
            <div className="row">
              <b className="grow">{it.title}</b>
              <span className="tag">{it.duration}s</span>
              {style === 'ai' && (it.ai ? <span className={`tag ${it.aiStale ? 'warn' : 'good'}`}>{it.aiStale ? 'AI version is outdated' : 'AI-written'}</span> : <span className="tag">template</span>)}
              <Btn sm kind="ghost" icon="sparkle" disabled={busy || !aiReady()} onClick={() => writeAI([it])} title="Rewrite this one with AI" />
              <Btn sm icon="copy" onClick={async () => { await api.copyText(textOf(it)); toast('Copied', 'good'); }}>Copy</Btn>
            </div>
            <div className="promptbox" style={{ maxHeight: 'none' }}>{textOf(it)}</div>
            {it.refs.length > 0 && (
              <div>
                <div className="small muted" style={{ marginBottom: 5 }}>Upload these references in this order:</div>
                <div className="reflist">{it.refs.map((r) => <span key={r.tag} className="refchip"><img src={r.image.dataUrl} alt="" /><code>{r.tag}</code>{r.label}</span>)}</div>
              </div>
            )}
            {it.warnings.map((w) => <div key={w} className="small" style={{ color: 'var(--accent)' }}>⚠ {w}</div>)}
          </div>
        </div>
      ))}
    </div>
  );
}
