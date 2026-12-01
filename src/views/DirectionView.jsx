import { useState } from 'react';
import { useStore, update } from '../store.js';
import { Btn, Chips, Segmented, Icon } from '../components/ui.jsx';
import { MovementIcon } from '../components/Diagrams.jsx';
import { LOOKS, GENRES, ASPECTS, CAMERA_STYLES, COVERAGE, PACING, LENS_FEEL, TEXTURES, lookById, aspectValue } from '../film/vocab.js';
import { computeCamera, autoBlocking } from '../film/camera.js';
import { useFrame } from '../three/thumbs.js';
import { aiSuggestDirection } from '../ai/tasks.js';
import { aiReady } from '../ai/run.js';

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
        <Btn kind="ai" icon="sparkle" onClick={suggest} disabled={busy || !project.scenes.length || !aiReady()} title={!aiReady() ? 'Set up an AI engine in Settings' : ''}>
          {busy ? 'Reading the script...' : 'Suggest from my script'}
        </Btn>
        <Btn kind="primary" icon="bible" onClick={() => setView('bible')}>Next: Story bible</Btn>
      </div>

      <Q n="1" title="What kind of film is it?">
        <Chips multi options={GENRES} value={d.genres} onChange={(v) => set('genres', v)} />
      </Q>

      <Q n="2" title="Pick the look" hint="Each option is your own scene lit in that style. It sets the palette, lighting and grade.">
        <div className="opts">
          {LOOKS.map((l) => (
            <button key={l.id} className={`opt ${d.look === l.id ? 'on' : ''}`} onClick={() => set('look', l.id)}>
              <div className="vis"><DemoFrame demo={demo} look={l} aspect={16 / 9} /></div>
              <div className="swatches">{l.palette.map((c) => <i key={c} style={{ background: c }} />)}</div>
              <div className="meta"><b>{l.name}</b><span>{l.prompt.split(',').slice(0, 2).join(',')}</span></div>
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
