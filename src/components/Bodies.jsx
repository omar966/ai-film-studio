// Character bodies and 3D sets: rendered previews, the body picker, and Tripo generation buttons.
import { useEffect, useState } from 'react';
import { useStore, update } from '../store.js';
import { api } from '../api.js';
import { Btn, Modal, Segmented, Icon } from './ui.jsx';
import { useFrame } from '../three/thumbs.js';
import { computeCamera } from '../film/camera.js';
import { lookById } from '../film/vocab.js';
import { BODY_TYPES, POSES, bodyType } from '../three/rig.js';
import { characterModel } from '../three/world.js';
import { tripoGenerate } from '../ai/tripo.js';
import { titleCase } from '../export/promptBuilder.js';
import { costumeFor } from '../export/promptBuilder.js';

const STUDIO = { intExt: 'INT', time: 'DAY', id: 'studio' };

// A rendered full-body preview of one character with a given model and pose
export function BodyPreview({ character, model, pose = 'stand', width = 200, size = 'FS', aspect = 3 / 4 }) {
  const project = useStore((s) => s.project);
  const c = { ...character, model: model || characterModel(character) };
  const layout = { characters: { [c.id]: { x: 0, z: 0, rot: 0.4, pose } }, props: [] };
  const cam = computeCamera({ size: pose === 'lie' ? 'WS' : size, angle: pose === 'lie' ? 'high' : 'eye', lens: 35, movement: 'static', subjects: [c.id] }, layout, aspect, { [c.id]: c.model?.height || bodyType(c.model?.body).height });
  const url = useFrame({ scene: STUDIO, layout, characters: [c], look: lookById(project.direction.look), aspect, key: cam.start, width });
  return url ? <img src={url} alt="" style={{ width: '100%', height: '100%', aspectRatio: String(aspect), objectFit: 'cover', display: 'block' }} /> : <div className="svgw"><div className="spin" /></div>;
}

export const modelLabel = (model, library) => {
  if (!model || model.kind === 'mannequin') return `Mannequin: ${bodyType(model?.body).label}`;
  const m = library.find((x) => x.id === model.modelId);
  return m ? `${m.name}${m.source === 'tripo' ? ' (Tripo)' : ''}` : 'Missing model file';
};

function refImageFor(project, character) {
  const refs = character.refs || [];
  const body = refs.find((r) => r.slot === 'full-body');
  const co = costumeFor(project, character.id, null);
  return (body || co?.refs?.[0] || refs.find((r) => r.slot === 'face-front') || refs[0])?.dataUrl || null;
}

export function characterPrompt(project, c) {
  const co = project.bible.costumes.find((x) => x.characterId === c.id);
  return `${c.description || titleCase(c.name)}${co?.description ? `, wearing ${co.description}` : ''}. Full body, standing in a neutral A-pose, arms slightly away from the body, realistic proportions, game-ready 3D character.`;
}

export function BodyPicker({ character, onClose }) {
  const project = useStore((s) => s.project);
  const library = useStore((s) => s.library);
  const loadLibrary = useStore((s) => s.loadLibrary);
  const toast = useStore((s) => s.toast);
  const cur = characterModel(character);
  const [tab, setTab] = useState(cur.kind === 'file' ? 'models' : 'mannequins');
  const [prompt, setPrompt] = useState(() => characterPrompt(project, character));
  const [hasKey, setHasKey] = useState(false);
  useEffect(() => { loadLibrary(); api.tripo?.hasKey().then(setHasKey); }, []);
  const ref = refImageFor(project, character);
  const assign = (model) => update((d) => { const c = d.bible.characters.find((x) => x.id === character.id); c.model = model; });
  const chars = library.filter((m) => m.kind === 'character');
  const upload = async () => {
    const added = await api.importModels('character');
    await loadLibrary();
    if (added?.length) { assign({ kind: 'file', modelId: added[0].id, height: bodyType(cur.body).height }); toast(`Imported ${added[0].name}`, 'good'); setTab('models'); }
  };
  const gen = async (useImage) => {
    toast('Tripo is generating the model. It can take a few minutes; progress is in the bottom bar.', 'info');
    onClose();
    try {
      const meta = await tripoGenerate({ name: titleCase(character.name), kind: 'character', rig: true, ...(useImage ? { image: ref } : { prompt }) });
      await loadLibrary();
      update((d) => { const c = d.bible.characters.find((x) => x.id === character.id); c.model = { kind: 'file', modelId: meta.id, height: bodyType(cur.body).height }; });
      toast(`${titleCase(character.name)} now has a ${meta.rigged ? 'rigged ' : ''}Tripo model`, 'good');
    } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <Modal title={`3D body for ${titleCase(character.name)}`} onClose={onClose} width={900}>
      <Segmented value={tab} onChange={setTab} options={[{ id: 'mannequins', label: 'Mannequins' }, { id: 'models', label: `My models (${chars.length})` }, { id: 'tripo', label: 'Generate with Tripo AI' }]} />
      <div style={{ marginTop: 14 }}>
        {tab === 'mannequins' && (
          <div className="gal four">
            {BODY_TYPES.map((b) => {
              const model = { kind: 'mannequin', body: b.id };
              const on = cur.kind === 'mannequin' && cur.body === b.id;
              return (
                <button key={b.id} className={`gi ${on ? 'on' : ''}`} onClick={() => assign(model)}>
                  <div style={{ aspectRatio: '3/4', background: '#000' }}><BodyPreview character={character} model={model} width={180} /></div>
                  <span>{b.label} · {b.height.toFixed(2)} m</span>
                </button>
              );
            })}
          </div>
        )}
        {tab === 'models' && (
          <div className="col">
            <div className="row">
              <span className="small muted grow">Rigged humanoids (Mixamo, Tripo, Character Creator, VRoid exports...) can be posed. GLB, glTF (embedded) or FBX.</span>
              <Btn icon="open" onClick={upload}>Upload model</Btn>
            </div>
            <div className="gal four">
              {chars.map((m) => {
                const model = { kind: 'file', modelId: m.id, height: cur.kind === 'file' ? cur.height : bodyType(cur.body).height, yaw: cur.kind === 'file' && cur.modelId === m.id ? cur.yaw : 0 };
                const on = cur.kind === 'file' && cur.modelId === m.id;
                return (
                  <button key={m.id} className={`gi ${on ? 'on' : ''}`} onClick={() => assign(model)}>
                    <div style={{ aspectRatio: '3/4', background: '#000' }}><BodyPreview character={character} model={model} width={180} /></div>
                    <span>{m.name}{m.rigged === false ? ' (no rig)' : ''}</span>
                  </button>
                );
              })}
            </div>
            {!chars.length && <p className="small dim">No character models yet. Upload one or generate one with Tripo.</p>}
          </div>
        )}
        {tab === 'tripo' && (
          <div className="col">
            {!hasKey && <div className="card small" style={{ borderColor: 'var(--accent)' }}>Add your Tripo API key first: Settings, 3D models. Get a key at platform.tripo3d.ai.</div>}
            <p className="small muted" style={{ margin: 0 }}>Tripo builds a textured 3D model, then auto-rigs it so it can be posed here. It uses your Tripo credits and takes a few minutes.</p>
            <div className="row" style={{ alignItems: 'stretch' }}>
              <div className="card" style={{ width: 260 }}>
                <h3>From reference image</h3>
                {ref ? <img src={ref} alt="" style={{ width: '100%', borderRadius: 8, maxHeight: 220, objectFit: 'cover' }} /> : <p className="small dim">Add a full-body or outfit reference in the Story bible first.</p>}
                <Btn kind="primary" icon="sparkle" disabled={!ref || !hasKey} onClick={() => gen(true)} style={{ marginTop: 10 }}>Generate from image</Btn>
              </div>
              <div className="card grow">
                <h3>From description</h3>
                <textarea className="inp" rows={6} value={prompt} onChange={(e) => setPrompt(e.target.value)} />
                <Btn kind="primary" icon="sparkle" disabled={!prompt.trim() || !hasKey} onClick={() => gen(false)} style={{ marginTop: 10 }}>Generate from text</Btn>
              </div>
            </div>
          </div>
        )}
      </div>
      {cur.kind === 'file' && (
        <div className="row" style={{ marginTop: 14 }}>
          <span className="small muted">Height</span>
          <input className="inp" type="number" step="0.01" min="0.1" max="200" style={{ width: 90 }} value={cur.height || 1.75} onChange={(e) => assign({ ...cur, height: Number(e.target.value) || 1.75 })} />
          <span className="small muted">m</span>
          <Btn sm icon="rotate" onClick={() => assign({ ...cur, yaw: ((cur.yaw || 0) + 180) % 360 })}>Model faces the wrong way</Btn>
        </div>
      )}
    </Modal>
  );
}

export function BodySection({ character }) {
  const library = useStore((s) => s.library);
  const [open, setOpen] = useState(false);
  const model = characterModel(character);
  return (
    <div className="row" style={{ alignItems: 'center', flexWrap: 'nowrap' }}>
      <div style={{ width: 60, aspectRatio: '3/4', borderRadius: 8, overflow: 'hidden', background: '#000', flex: 'none', cursor: 'pointer' }} onClick={() => setOpen(true)}>
        <BodyPreview character={character} model={model} width={120} />
      </div>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="small muted">3D body</div>
        <div style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{modelLabel(model, library)}</div>
      </div>
      <Btn sm icon="user" onClick={() => setOpen(true)}>Change</Btn>
      {open && <BodyPicker character={character} onClose={() => setOpen(false)} />}
    </div>
  );
}

// ---- location 3D set
export function SetSection({ location }) {
  const project = useStore((s) => s.project);
  const library = useStore((s) => s.library);
  const loadLibrary = useStore((s) => s.loadLibrary);
  const toast = useStore((s) => s.toast);
  const [prompt, setPrompt] = useState('');
  const sets = library.filter((m) => m.kind === 'set');
  const sm = location.setModel;
  const setModel = (v) => update((d) => { d.bible.locations.find((x) => x.id === location.id).setModel = v; });
  const ref = (location.refs || []).find((r) => r.slot === 'establishing')?.dataUrl || location.refs?.[0]?.dataUrl;
  const gen = async (useImage) => {
    toast('Tripo is generating the set. Progress is in the bottom bar.', 'info');
    try {
      const meta = await tripoGenerate({ name: titleCase(location.name), kind: 'set', ...(useImage ? { image: ref } : { prompt: prompt || `${location.description || titleCase(location.name)}, full environment diorama, 3D set` }) });
      await loadLibrary();
      setModel({ modelId: meta.id, size: location.intExt === 'EXT' ? 24 : 12, yaw: 0 });
      toast(`3D set ready for ${titleCase(location.name)}`, 'good');
    } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className="small muted">3D set</div>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <select className="inp" value={sm?.modelId || ''} onChange={(e) => setModel(e.target.value ? { modelId: e.target.value, size: sm?.size || 12, yaw: 0 } : null)}>
          <option value="">Simple room / ground (default)</option>
          {sets.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <Btn sm icon="open" title="Upload a 3D set (GLB, glTF, FBX)" onClick={async () => { const a = await api.importModels('set'); await loadLibrary(); if (a?.[0]) setModel({ modelId: a[0].id, size: 12, yaw: 0 }); }} />
      </div>
      {sm && (
        <div className="row small">
          <span className="muted">Size</span>
          <input type="range" min="2" max="80" value={sm.size || 12} onChange={(e) => setModel({ ...sm, size: Number(e.target.value) })} style={{ flex: 1, accentColor: 'var(--accent)' }} />
          <span style={{ width: 40 }}>{sm.size || 12} m</span>
          <Btn sm icon="rotate" onClick={() => setModel({ ...sm, yaw: ((sm.yaw || 0) + 90) % 360 })} />
        </div>
      )}
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <input className="inp" placeholder="Describe a set for Tripo (optional)" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        <Btn sm kind="ai" icon="sparkle" onClick={() => gen(false)} title="Generate from the description">Tripo</Btn>
        {ref && <Btn sm kind="ai" icon="image" onClick={() => gen(true)} title="Generate from the establishing reference image" />}
      </div>
    </div>
  );
}

// ---- pose gallery for the shot editor
export function PoseGallery({ character, pose, onPick }) {
  const model = characterModel(character);
  const libModel = useStore((s) => s.library).find((m) => m.id === model.modelId);
  return (
    <div className="gal four">
      {POSES.map((p) => (
        <button key={p.id} className={`gi ${pose === p.id ? 'on' : ''}`} onClick={() => onPick(p.id)} title={p.phrase}>
          <div style={{ aspectRatio: '3/4', background: '#000' }}><BodyPreview character={character} model={model} pose={p.id} width={140} /></div>
          <span>{p.label}</span>
        </button>
      ))}
      {libModel && libModel.rigged === false && <p className="small dim" style={{ gridColumn: '1 / -1' }}>This model has no rig, so poses can't bend it.</p>}
    </div>
  );
}
