import { useState } from 'react';
import { useStore, update } from '../store.js';
import { Btn, Chips, Segmented, Icon } from '../components/ui.jsx';
import { MovementIcon } from '../components/Diagrams.jsx';
import { LOOKS, GENRES, ASPECTS, CAMERA_STYLES, COVERAGE, PACING, LENS_FEEL, TEXTURES, lookById, aspectValue } from '../film/vocab.js';
import { computeCamera, autoBlocking } from '../film/camera.js';
import { useFrame, lookbookArgs, lightingPreviewArgs } from '../three/thumbs.js';
import { aiSuggestDirection } from '../ai/tasks.js';
import { aiReady, canSee } from '../ai/run.js';
import { api } from '../api.js';
import { prepImage, filesToImages } from '../script/importer.js';
import { paletteFromImages } from '../film/palette.js';
import { ENV_PRESETS } from '../three/lighting.js';
import { lookFromPalette } from '../film/vocab.js';
import { Icon as Ic } from '../components/ui.jsx';

const ROLES = [{ id: 'style', label: 'Style' }, { id: 'lighting', label: 'Lighting' }, { id: 'color', label: 'Color' }, { id: 'composition', label: 'Composition' }, { id: 'character', label: 'Character look' }, { id: 'location', label: 'Place' }];

function MoodBoard({ project }) {
  const d = project.direction;
  const toast = useStore((s) => s.toast);
  const [over, setOver] = useState(false);
  const refs = d.refs || [];
  const add = async (imgs) => {
    if (!imgs?.length) return;
    const prepped = (await Promise.all(imgs.map((im) => prepImage(im, 'mood')))).filter(Boolean).map((r) => ({ ...r, role: 'style', send: true }));
    const all = [...refs, ...prepped];
    const palette = await paletteFromImages(all, 5);
    update((p) => { p.direction.refs = all; p.direction.palette = palette; p.direction.answered = true; });
  };
  const remove = async (id) => {
    const all = refs.filter((r) => r.id !== id);
    const palette = await paletteFromImages(all, 5);
    update((p) => { p.direction.refs = all; p.direction.palette = palette; if (!all.length && p.direction.look === 'custom') p.direction.look = 'golden-natural'; });
  };
  const patch = (id, k, v) => update((p) => { p.direction.refs.find((r) => r.id === id)[k] = v; });
  return (
    <div className="section">
      <h2><span className="tag">0</span>Reference images <span className="small dim" style={{ fontWeight: 400 }}>(optional, but powerful)</span></h2>
      <p>Drop stills from films, photos, paintings or AI images for the style, lighting, color and composition you want. The AI studies them, the palette becomes a look for the previz, and they can be sent to the video model as style references.</p>
      <div className={`dropzone ${over ? 'over' : ''}`} style={{ padding: refs.length ? 12 : 30, textAlign: refs.length ? 'left' : 'center' }}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={async (e) => { e.preventDefault(); setOver(false); add(await filesToImages(e.dataTransfer.files, api)); }}>
        {refs.length ? (
          <div className="slots" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
            {refs.map((r) => (
              <div key={r.id} className="card" style={{ padding: 0, overflow: 'hidden' }}>
                <div style={{ position: 'relative' }}>
                  <img src={r.dataUrl} alt="" style={{ width: '100%', aspectRatio: '16/10', objectFit: 'cover', display: 'block' }} />
                  <button className="btn sm" style={{ position: 'absolute', top: 6, right: 6, padding: '2px 6px' }} onClick={() => remove(r.id)}><Ic name="close" size={12} /></button>
                </div>
                <div style={{ padding: 8 }} className="col">
                  <select className="inp" style={{ padding: '3px 6px' }} value={r.role} onChange={(e) => patch(r.id, 'role', e.target.value)}>{ROLES.map((x) => <option key={x.id} value={x.id}>{x.label} reference</option>)}</select>
                  <label className="row small"><input type="checkbox" checked={r.send !== false} onChange={(e) => patch(r.id, 'send', e.target.checked)} /> Send with video prompts</label>
                </div>
              </div>
            ))}
            <button className="slot" style={{ aspectRatio: 'auto', minHeight: 150 }} onClick={async () => add(await api.openImages())}><Ic name="plus" size={20} /><div>Add images</div></button>
          </div>
        ) : (
          <>
            <Ic name="image" size={32} />
            <div style={{ margin: '8px 0 12px' }} className="muted">Drop reference images here</div>
            <Btn icon="open" onClick={async () => add(await api.openImages())}>Choose images</Btn>
          </>
        )}
      </div>
      {d.palette?.length > 0 && (
        <div className="row" style={{ marginTop: 12 }}>
          <span className="small muted">Palette from your references</span>
          <div style={{ display: 'flex', borderRadius: 8, overflow: 'hidden', border: '1px solid var(--line2)' }}>{d.palette.map((c) => <span key={c} title={c} style={{ width: 44, height: 26, background: c }} />)}</div>
          <Btn sm kind={d.look === 'custom' ? 'primary' : ''} onClick={() => update((p) => { p.direction.look = 'custom'; })}>{d.look === 'custom' ? 'Using it as the look' : 'Use as the look'}</Btn>
          {refs.length > 0 && !canSee() && <span className="small" style={{ color: 'var(--accent)' }}>Your AI engine can't see images; Claude Code, Codex or Gemini can.</span>}
        </div>
      )}
      {d.look === 'custom' && (
        <div style={{ marginTop: 10 }}>
          <label className="lbl">Look description used in prompts (the AI writes this from your references)</label>
          <input className="inp" value={d.customLookPrompt || ''} onChange={(e) => update((p) => { p.direction.customLookPrompt = e.target.value; })} placeholder="e.g. desaturated teal shadows, warm practical highlights, soft haze, 35mm grain" />
        </div>
      )}
    </div>
  );
}

const DEMO_CHARS = [{ id: 'demo-a', name: 'A', color: '#f97362' }, { id: 'demo-b', name: 'B', color: '#5eb1ff' }];

// A representative frame: the first scene with two or more characters, or a demo set
export function useDemo(project) {
  const sc = project.scenes.find((s) => Object.keys(project.layouts[s.id]?.characters || {}).length >= 2) || null;
  if (sc) return { scene: sc, layout: project.layouts[sc.id], characters: project.bible.characters };
  return {
    scene: { intExt: 'EXT', time: 'DUSK', id: 'demo' },
    layout: { characters: autoBlocking(DEMO_CHARS.map((c) => c.id)), props: [{ id: 'p1', type: 'tree', x: -3.5, z: -4, rot: 0 }, { id: 'p2', type: 'car', x: 3.2, z: -3.5, rot: 0.5 }, { id: 'p3', type: 'lamp', x: 1.6, z: -1.4 }] },
    characters: DEMO_CHARS,
  };
}

function LookFrame({ look, close, width = 320 }) {
  const url = useFrame(lookbookArgs(look, { width, close }));
  return url ? <img src={url} alt="" /> : <div className="spin" />;
}
export function EnvFrame({ env, look, width = 220 }) {
  const url = useFrame(lightingPreviewArgs({ env, look, width }));
  return url ? <img src={url} alt="" /> : <div className="spin" />;
}
// What a look does to the light, in a few words, so the card says what you are seeing
const keyWords = (l) => { const a = l.keyAz ?? 35; return a >= 140 ? 'backlit' : a >= 105 ? 'three-quarter back light' : a >= 60 ? 'hard side light' : a >= 25 ? 'angled key' : 'frontal, even light'; };
const gradeWords = (l) => { const g = l.grade || ''; const w = []; if (/grayscale\(1\)/.test(g)) w.push('black and white'); else if (/saturate\(0\.[0-6]/.test(g)) w.push('desaturated'); else if (/saturate\(1\.[3-9]/.test(g)) w.push('saturated'); if (/contrast\(1\.[2-9]/.test(g)) w.push('high contrast'); else if (/contrast\(0\.[0-9]/.test(g)) w.push('soft contrast'); if (/sepia/.test(g)) w.push('warm'); if (/hue-rotate\(-/.test(g)) w.push('cool'); return w; };
export const lookSummary = (l) => [keyWords(l), ...gradeWords(l), (l.haze || 0) >= 0.4 ? 'hazy' : ''].filter(Boolean).join(' · ');

export function DemoFrame({ demo, look, aspect = 16 / 9, size = 'MWS', lens = 35, angle = 'eye', width = 320 }) {
  const shot = { size, lens, angle, movement: 'static', subjects: [] };
  const cam = computeCamera(shot, demo.layout, aspect);
  const url = useFrame({ scene: demo.scene, layout: demo.layout, characters: demo.characters, look, aspect, key: cam.start, width });
  return url ? <img src={url} alt="" /> : <div className="spin" />;
}

function Q({ n, title, hint, children }) {
  return (
    <div className="section">
      <h2><span className="tag">{n}</span>{title}</h2>
      {hint && <p>{hint}</p>}
      {children}
    </div>
  );
}

export default function DirectionView() {
  const project = useStore((s) => s.project);
  const setView = useStore((s) => s.setView);
  const toast = useStore((s) => s.toast);
  const d = project.direction;
  const demo = useDemo(project);
  const look = lookById(d.look);
  const aspect = aspectValue(d.aspect);
  const [busy, setBusy] = useState(false);
  const [lookOn, setLookOn] = useState('lookbook');
  const ownScene = demo.scene.id !== 'demo';
  const set = (k, v) => update((p) => { p.direction[k] = v; p.direction.answered = true; });

  const suggest = async () => {
    setBusy(true);
    try { const why = await aiSuggestDirection(); toast(why ? `Direction suggested: ${why}` : 'Direction suggested from the script', 'good'); }
    catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };

  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 18 }}>
        <div className="grow">
          <h1>Direction</h1>
          <p className="sub" style={{ margin: 0 }}>Answer by picking pictures. These choices drive the previz lighting, the shot planning and every prompt.</p>
        </div>
        <Btn kind="ai" icon="sparkle" onClick={suggest} disabled={busy || (!project.scenes.length && !(d.refs || []).length) || !aiReady()} title={!aiReady() ? 'Set up an AI engine in Settings' : ''}>
          {busy ? 'Studying...' : (d.refs || []).length ? 'Suggest from my script and references' : 'Suggest from my script'}
        </Btn>
        <Btn kind="primary" icon="bible" onClick={() => setView('bible')}>Next: Story bible</Btn>
      </div>

      <MoodBoard project={project} />

      <Q n="1" title="What kind of film is it?">
        <Chips multi options={GENRES} value={d.genres} onChange={(v) => set('genres', v)} />
      </Q>

      <Q n="2" title="Pick the look" hint="Every card is the same little scene, so you can compare: the direction of the light, the colors, the haze and the grade. It sets the previz lighting and is written into every prompt.">
        <div className="row" style={{ marginBottom: 10 }}>
          <span className="small muted">Show the looks on</span>
          <Segmented value={lookOn} onChange={setLookOn} options={[{ id: 'lookbook', label: 'Two people, wide' }, { id: 'close', label: 'Close on a face' }, ...(ownScene ? [{ id: 'mine', label: 'My first scene' }] : [])]} />
        </div>
        <div className="opts" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))' }}>
          {[...(d.palette?.length ? [lookFromPalette(d.palette, d.customLookPrompt)] : []), ...LOOKS].map((l) => (
            <button key={l.id} className={`opt ${d.look === l.id ? 'on' : ''}`} onClick={() => set('look', l.id)}>
              <div className="vis">{lookOn === 'mine' && ownScene ? <DemoFrame demo={demo} look={l} aspect={16 / 9} /> : <LookFrame look={l} close={lookOn === 'close'} />}</div>
              <div className="swatches">{l.palette.map((c) => <i key={c} style={{ background: c }} />)}</div>
              <div className="meta"><b>{l.name}</b><span style={{ color: 'var(--text)', opacity: 0.8 }}>{lookSummary(l)}</span><span style={{ display: 'block', marginTop: 2 }}>{l.prompt.split(',').slice(0, 2).join(',')}</span></div>
            </button>
          ))}
        </div>
      </Q>

      <Q n="2b" title="Lighting environment" hint="The default sky and light for every scene. The grey ball shows the light's softness and direction, the mirror ball shows what surrounds the scene. Scenes can override it in the 3D editor's Light tab.">
        <div className="opts sm" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
          {ENV_PRESETS.map((e) => (
            <button key={e.id} className={`opt ${(d.envPreset || 'look') === e.id ? 'on' : ''}`} onClick={() => set('envPreset', e.id)} title={e.phrase || e.hint}>
              <div className="vis" style={{ aspectRatio: '4 / 3' }}><EnvFrame env={e.id} look={look} /></div>
              <div className="meta"><b>{e.label}</b><span>{e.phrase || e.hint}</span></div>
            </button>
          ))}
        </div>
      </Q>

      <Q n="3" title="Frame shape">
        <div className="opts sm" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
          {ASPECTS.map((a) => (
            <button key={a.id} className={`opt ${d.aspect === a.id ? 'on' : ''}`} onClick={() => set('aspect', a.id)}>
              <div className="vis" style={{ background: '#07080b', aspectRatio: '1.3' }}>
                <div style={{ width: a.value >= 1 ? '92%' : `${92 * a.value / 1.3}%`, aspectRatio: String(a.value), overflow: 'hidden', borderRadius: 3 }}>
                  <DemoFrame demo={demo} look={look} aspect={a.value} size="FS" width={200} />
                </div>
              </div>
              <div className="meta"><b>{a.label}</b><span>{a.hint}</span></div>
            </button>
          ))}
        </div>
      </Q>

      <Q n="4" title="How should the camera feel?">
        <div className="opts" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
          {CAMERA_STYLES.map((c) => (
            <button key={c.id} className={`opt ${d.cameraStyle === c.id ? 'on' : ''}`} onClick={() => set('cameraStyle', c.id)}>
              <div className="vis" style={{ background: '#0e1118', display: 'flex', gap: 2, aspectRatio: '2.6' }}>
                {c.moves.slice(0, 3).map((m, i) => <MovementIcon key={i} id={m} width={70} height={44} />)}
              </div>
              <div className="meta"><b>{c.label}</b><span>{c.hint}</span></div>
            </button>
          ))}
        </div>
      </Q>

      <Q n="5" title="Lens feel" hint="The same framing on different lenses. Wide lenses show more world, long lenses compress and isolate.">
        <div className="opts" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', maxWidth: 900 }}>
          {LENS_FEEL.map((l) => (
            <button key={l.id} className={`opt ${d.lensFeel === l.id ? 'on' : ''}`} onClick={() => set('lensFeel', l.id)}>
              <div className="vis" style={{ aspectRatio: String(aspect) }}><DemoFrame demo={demo} look={look} aspect={aspect} size="MS" lens={l.lenses[1]} /></div>
              <div className="meta"><b>{l.label}</b><span>{l.lenses.join(' / ')} mm</span></div>
            </button>
          ))}
        </div>
      </Q>

      <div className="row" style={{ alignItems: 'flex-start', gap: 40 }}>
        <Q n="6" title="Coverage">
          <Segmented value={d.coverage} onChange={(v) => set('coverage', v)} options={COVERAGE} />
          <p className="small dim" style={{ marginTop: 6 }}>{COVERAGE.find((c) => c.id === d.coverage)?.hint}</p>
        </Q>
        <Q n="7" title="Pacing">
          <Segmented value={d.pacing} onChange={(v) => set('pacing', v)} options={PACING} />
        </Q>
        <Q n="8" title="Realism">
          <Segmented value={d.realism} onChange={(v) => set('realism', v)} options={[{ id: 'photoreal', label: 'Photoreal' }, { id: 'stylized', label: 'Stylized' }]} />
        </Q>
      </div>

      <Q n="9" title="Medium and texture">
        <Chips options={TEXTURES} value={d.texture} onChange={(v) => set('texture', v)} />
      </Q>

      <Q n="10" title="World and references" hint="Optional. Anything here is passed to the AI when planning shots and writing prompts.">
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div className="grow"><label className="lbl">Era / world</label><input className="inp" value={d.era} onChange={(e) => set('era', e.target.value)} placeholder="e.g. near-future Lagos, 2040; rain season" /></div>
          <div className="grow"><label className="lbl">Visual references</label><input className="inp" value={d.references} onChange={(e) => set('references', e.target.value)} placeholder="films, photographers, paintings, moods" /></div>
        </div>
        <div style={{ marginTop: 10 }}>
          <label className="lbl">Director's notes</label>
          <textarea className="inp" rows={3} value={d.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Tone, what the camera should feel like, what to avoid..." />
        </div>
      </Q>
      <div className="row"><div className="grow" /><Btn kind="primary" icon="bible" onClick={() => setView('bible')}>Next: Story bible</Btn></div>
    </div>
  );
}
