import { useState } from 'react';
import { useStore, update } from '../store.js';
import { api } from '../api.js';
import { Btn, Empty, Icon, Segmented } from '../components/ui.jsx';
import { CHARACTER_COLORS } from '../film/vocab.js';
import { aiBible, quickBible } from '../ai/tasks.js';
import { aiReady } from '../ai/run.js';
import { prepImage, filesToImages } from '../script/importer.js';
import { recomputeRefSlots, refSlotsFor } from '../film/breakdown.js';
import { uid } from '../script/parse.js';
import { titleCase } from '../export/promptBuilder.js';
import { BodySection, SetSection } from '../components/Bodies.jsx';
import { CastLineup } from '../components/CastLineup.jsx';
import { SetEditor, SetPreview } from '../components/SetEditor.jsx';
import { aiBuildSet, autoBlockLocation } from '../ai/tasks.js';
import { generateModelSheet, fillMissingRefs, mediaSettings } from '../ai/media.js';
import { useEffect } from 'react';

const LIST = { character: 'characters', location: 'locations', costume: 'costumes' };

// Photos added to a location -> (re)build its 3D set shortly after, so scenes are blocked in a place that matches.
const setTimers = {};
function scheduleSetBuild(id, name) {
  clearTimeout(setTimers[id]);
  setTimers[id] = setTimeout(async () => {
    const { toast } = useStore.getState();
    toast(`Building the 3D set for ${titleCase(name)} from its photos...`, 'info');
    try {
      const n = await aiBuildSet(id); toast(n ? `Set for ${titleCase(name)}: ${n}` : `Set ready for ${titleCase(name)}`, 'good');
      const b = await autoBlockLocation(id, { onScene: (sc) => toast(`Blocking scene ${sc.number} in the new set...`, 'info') });
      if (b) toast(`Blocked ${b} scene${b === 1 ? '' : 's'} in ${titleCase(name)}. Fine-tune it in Edit set, Blocking.`, 'good');
    } catch (e) { toast(e.message, 'error'); }
  }, 2500);
}

export function refStats(bible) {
  let need = 0, have = 0;
  for (const kind of ['character', 'location', 'costume']) for (const e of bible[LIST[kind]]) {
    for (const s of e.refSlots || []) { need++; if ((e.refs || []).some((r) => r.slot === s.id)) have++; }
  }
  return { need, have };
}

function Slot({ kind, entity, slot }) {
  const [over, setOver] = useState(false);
  const ref = (entity.refs || []).find((r) => r.slot === slot.id);
  const add = async (imgs) => {
    if (!imgs?.length) return;
    const prepped = (await Promise.all(imgs.map((im, i) => prepImage(im, i === 0 ? slot.id : `extra-${uid('x')}`)))).filter(Boolean);
    update((d) => {
      const e = d.bible[LIST[kind]].find((x) => x.id === entity.id);
      e.refs = (e.refs || []).filter((r) => r.slot !== slot.id);
      e.refs.push(...prepped);
    });
    if (kind === 'location' && aiReady()) scheduleSetBuild(entity.id, entity.name);
  };
  const remove = (ev) => {
    ev.stopPropagation();
    update((d) => { const e = d.bible[LIST[kind]].find((x) => x.id === entity.id); e.refs = e.refs.filter((r) => r.slot !== slot.id); });
  };
  return (
    <div className={`slot ${ref ? 'filled' : ''} ${over ? 'over' : ''}`} title={slot.why || ''}
      onClick={async () => add(await api.openImages())}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={async (e) => { e.preventDefault(); e.stopPropagation(); setOver(false); add(await filesToImages(e.dataTransfer.files, api)); }}>
      {ref ? (<><img src={ref.dataUrl} alt="" /><div className="cap">{slot.label}</div><button className="x" onClick={remove}><Icon name="close" size={12} /></button></>)
        : (<><Icon name="image" size={18} /><div style={{ marginTop: 4 }}>{slot.label}</div></>)}
    </div>
  );
}

function GenRefs({ kind, entity }) {
  const toast = useStore((s) => s.toast);
  const [busy, setBusy] = useState(null);
  if (!api.genImage) return null;
  const missing = (entity.refSlots || []).filter((s) => !(entity.refs || []).some((r) => r.slot === s.id)).length;
  const run = async (k, fn, msg) => { setBusy(k); try { await fn(); toast(msg, 'good'); } catch (e) { toast(e.message, 'error'); } setBusy(null); };
  return (
    <div className="row">
      {kind === 'character' && <Btn sm kind="ai" icon="user" disabled={!!busy} onClick={() => run('sheet', () => generateModelSheet(entity.id), 'Model sheet added to the references')} title="Front, side and back views of the character in costume: the strongest consistency reference">{busy === 'sheet' ? 'Painting...' : 'Model sheet'}</Btn>}
      {missing > 0 && <Btn sm kind="ai" icon="image" disabled={!!busy} onClick={() => run('fill', () => fillMissingRefs(kind, entity.id), 'Missing references generated')} title={`Generate the ${missing} missing reference image(s) with ${mediaSettings().image.provider}`}>{busy === 'fill' ? 'Generating...' : `Fill ${missing} missing`}</Btn>}
    </div>
  );
}

function RefSlots({ kind, entity }) {
  const slots = [...(entity.refSlots || [])];
  for (const r of entity.refs || []) if (!slots.some((s) => s.id === r.slot)) slots.push({ id: r.slot, label: r.slot === 'sheet' ? 'Model sheet' : r.ai ? 'AI extra' : 'Extra', why: r.slot === 'sheet' ? 'Front, side and back: the strongest consistency reference' : 'Additional reference' });
  slots.push({ id: `extra-${(entity.refs || []).length}-${slots.length}`, label: '+ Extra', why: 'Optional extra reference' });
  const needed = (entity.refSlots || []).length;
  const have = (entity.refSlots || []).filter((s) => (entity.refs || []).some((r) => r.slot === s.id)).length;
  return (
    <div>
      <div className="row small" style={{ marginBottom: 6 }}>
        <span className="muted grow">References</span>
        {needed === 0 ? <span className="tag">Text description only</span>
          : <span className={`tag ${have >= needed ? 'good' : have ? 'warn' : 'bad'}`}>{have}/{needed} needed</span>}
      </div>
      <div className="slots">{slots.map((s) => <Slot key={s.id} kind={kind} entity={entity} slot={s} />)}</div>
      <div style={{ marginTop: 8 }}><GenRefs kind={kind} entity={entity} /></div>
    </div>
  );
}

function CharacterCard({ c, project }) {
  const set = (k, v) => update((d) => { const e = d.bible.characters.find((x) => x.id === c.id); e[k] = v; e._edited = true; if (k === 'role') recomputeRefSlots(d); });
  const nScenes = project.scenes.filter((s) => (s.characterNames || []).includes(c.name) || (c.scenes || []).includes(s.id)).length;
  const nShots = project.shots.filter((s) => s.subjects.includes(c.id)).length;
  return (
    <div className="ent">
      <div className="hd">
        <span className="dot" style={{ background: c.color }} title="Change color" onClick={() => set('color', CHARACTER_COLORS[(CHARACTER_COLORS.indexOf(c.color) + 1) % CHARACTER_COLORS.length])} />
        <input className="name" value={c.name} onChange={(e) => set('name', e.target.value.toUpperCase())} />
        <select className="inp" style={{ width: 118 }} value={c.role || 'minor'} onChange={(e) => set('role', e.target.value)}>
          <option value="lead">Lead</option><option value="supporting">Supporting</option><option value="minor">Minor</option><option value="extra">Extra</option>
        </select>
        <Btn sm kind="ghost danger" icon="trash" onClick={() => window.confirm(`Delete ${c.name}?`) && update((d) => { d.bible.characters = d.bible.characters.filter((x) => x.id !== c.id); d.bible.costumes = d.bible.costumes.filter((x) => x.characterId !== c.id); for (const l of Object.values(d.layouts)) delete l.characters[c.id]; for (const s of d.shots) s.subjects = s.subjects.filter((x) => x !== c.id); })} />
      </div>
      <div className="small dim">{nScenes} scenes · {nShots} shots{c.age ? ` · ${c.age}` : ''}</div>
      <textarea className="inp" rows={3} value={c.description || ''} onChange={(e) => set('description', e.target.value)} placeholder="Look: age, build, face, hair, distinctive features" />
      <BodySection character={c} />
      <RefSlots kind="character" entity={c} />
    </div>
  );
}

function CostumeCard({ co, project }) {
  const set = (k, v) => update((d) => { const e = d.bible.costumes.find((x) => x.id === co.id); e[k] = v; if (k === 'characterId') recomputeRefSlots(d); });
  const ch = project.bible.characters.find((c) => c.id === co.characterId);
  return (
    <div className="ent">
      <div className="hd">
        <span className="dot" style={{ background: ch?.color || '#888' }} />
        <input className="name" value={co.name} onChange={(e) => set('name', e.target.value)} />
        <select className="inp" style={{ width: 140 }} value={co.characterId} onChange={(e) => set('characterId', e.target.value)}>
          {project.bible.characters.map((c) => <option key={c.id} value={c.id}>{titleCase(c.name)}</option>)}
        </select>
        <Btn sm kind="ghost danger" icon="trash" onClick={() => update((d) => { d.bible.costumes = d.bible.costumes.filter((x) => x.id !== co.id); })} />
      </div>
      <textarea className="inp" rows={2} value={co.description || ''} onChange={(e) => set('description', e.target.value)} placeholder="Garments, colors, materials, condition, accessories" />
      <div>
        <label className="lbl">Worn in scenes (none selected = all scenes)</label>
        <div className="chips">{project.scenes.filter((s) => !ch || (ch.scenes || []).includes(s.id) || (s.characterNames || []).includes(ch.name)).map((s) => {
          const on = (co.scenes || []).includes(s.id);
          return <button key={s.id} className={`chip ${on ? 'on' : ''}`} style={{ padding: '2px 9px', fontSize: 12 }} title={s.heading} onClick={() => set('scenes', on ? co.scenes.filter((x) => x !== s.id) : [...(co.scenes || []), s.id])}>{s.number}</button>;
        })}</div>
      </div>
      <RefSlots kind="costume" entity={co} />
    </div>
  );
}

function LocationSet({ l }) {
  const [open, setOpen] = useState(false);
  const toast = useStore((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const build = async () => { setBusy(true); try { const n = await aiBuildSet(l.id); toast(n || `Set built for ${titleCase(l.name)}`, 'good'); } catch (e) { toast(e.message, 'error'); } setBusy(false); };
  return (
    <div className="col" style={{ gap: 6 }}>
      <textarea className="inp" rows={2} value={l.focus || ''} placeholder="What matters here for blocking (e.g. 'the door on the right is the entrance; the stove is where she hides the key')" onChange={(e) => update((d) => { d.bible.locations.find((x) => x.id === l.id).focus = e.target.value; }, { history: false })} />
      <div className="row small"><span className="muted grow">3D set{l.refs?.length ? ' (built from the photos)' : ''}</span>
        {l.set?.starter ? <span className="tag" title="A quick set made from the location's name. Build it from your photos (or let the AI design it) for the real thing.">starter set</span> : l.set ? <span className="tag good">{l.set.props?.length || 0} pieces{l.set.w ? ` · ${l.set.w}x${l.set.d} m` : ''}</span> : <span className="tag">not built</span>}</div>
      {l.set && <div style={{ cursor: 'pointer' }} onClick={() => setOpen(true)}><SetPreview location={l} width={360} photoView /></div>}
      <div className="row">
        <Btn sm icon="map" onClick={() => setOpen(true)}>{l.set ? 'Edit set' : 'Set editor'}</Btn>
        <Btn sm kind="ai" icon="sparkle" disabled={busy || !aiReady()} onClick={build}>{busy ? (l.refs?.length ? 'Building...' : 'Designing...') : l.refs?.length ? (l.set && !l.set.starter ? 'Rebuild from photos' : 'Build from photos') : 'Design set with AI'}</Btn>
      </div>
      {open && <SetEditor location={l} onClose={() => setOpen(false)} />}
    </div>
  );
}

function LocationCard({ l, project }) {
  const set = (k, v) => update((d) => { const e = d.bible.locations.find((x) => x.id === l.id); e[k] = v; });
  const scenes = project.scenes.filter((s) => s.locationId === l.id);
  return (
    <div className="ent">
      <div className="hd">
        <Icon name="map" size={15} />
        <input className="name" value={l.name} onChange={(e) => set('name', e.target.value.toUpperCase())} />
        <select className="inp" style={{ width: 96 }} value={l.intExt || 'INT'} onChange={(e) => set('intExt', e.target.value)}><option>INT</option><option>EXT</option><option>INT/EXT</option></select>
        <Btn sm kind="ghost danger" icon="trash" onClick={() => update((d) => { d.bible.locations = d.bible.locations.filter((x) => x.id !== l.id); })} />
      </div>
      <div className="small dim">{scenes.length} scenes: {scenes.map((s) => s.number).join(', ') || '-'}</div>
      <textarea className="inp" rows={3} value={l.description || ''} onChange={(e) => set('description', e.target.value)} placeholder="Architecture, materials, set dressing, atmosphere" />
      <RefSlots kind="location" entity={l} />
      <LocationSet l={l} />
      <SetSection location={l} />
    </div>
  );
}

export default function BibleView() {
  const project = useStore((s) => s.project);
  const setView = useStore((s) => s.setView);
  const toast = useStore((s) => s.toast);
  const [tab, setTab] = useState('characters');
  const [busy, setBusy] = useState(false);
  const loadLibrary = useStore((s) => s.loadLibrary);
  useEffect(() => { loadLibrary(); }, []);
  const { bible } = project;
  const { need, have } = refStats(bible);
  const empty = !bible.characters.length && !bible.locations.length;

  const runAI = async () => {
    setBusy(true);
    try { await aiBible(); toast('Story bible updated by AI', 'good'); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const add = () => update((d) => {
    if (tab === 'characters') d.bible.characters.push({ id: uid('ch'), name: 'NEW CHARACTER', role: 'supporting', color: CHARACTER_COLORS[d.bible.characters.length % CHARACTER_COLORS.length], refs: [], scenes: [], aliases: [], refSlots: refSlotsFor('character', { role: 'supporting' }) });
    if (tab === 'locations') d.bible.locations.push({ id: uid('lo'), name: 'NEW LOCATION', intExt: 'INT', refs: [], scenes: [], refSlots: refSlotsFor('location', {}, { scenes: 1 }) });
    if (tab === 'costumes' && d.bible.characters[0]) d.bible.costumes.push({ id: uid('co'), characterId: d.bible.characters[0].id, name: 'New outfit', refs: [], scenes: [], refSlots: [{ id: 'outfit', label: 'Full outfit' }] });
  });

  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 16 }}>
        <div className="grow">
          <h1>Story bible</h1>
          <p className="sub" style={{ margin: 0 }}>Who and where. The app works out how many reference images each one needs so the AI keeps them consistent.</p>
        </div>
        <Btn icon="bolt" onClick={() => { quickBible(); toast('Quick breakdown done (offline)', 'good'); }} disabled={!project.scenes.length}>Quick breakdown</Btn>
        <Btn kind="ai" icon="sparkle" onClick={runAI} disabled={busy || !project.scenes.length || !aiReady()} title={!aiReady() ? 'Set up an AI engine in Settings' : ''}>{busy ? 'Reading the script...' : 'AI breakdown'}</Btn>
        <Btn kind="primary" icon="shots" onClick={() => setView('shots')}>Next: Shots</Btn>
      </div>
      {empty ? (
        <Empty title="No breakdown yet">
          <p>{project.scenes.length ? 'Run a breakdown to find characters, costumes and locations.' : 'Import a script first.'}</p>
          <p className="small dim"><b>AI breakdown</b> writes visual descriptions and outfits using your AI engine. <b>Quick breakdown</b> works offline from the script's character cues and scene headings.</p>
        </Empty>
      ) : (
        <>
          <div className="card row" style={{ marginBottom: 16, gap: 18 }}>
            <div style={{ minWidth: 220 }}>
              <div className="small muted">Reference readiness</div>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{have} / {need} <span className="small muted" style={{ fontWeight: 400 }}>images</span></div>
            </div>
            <div className="grow"><div className="meter"><i style={{ width: `${need ? (100 * have) / need : 100}%` }} /></div>
              <div className="small dim" style={{ marginTop: 6 }}>Leads get 4 references (front, 3/4, profile, full body), supporting roles 3, minor roles 1, extras use text only. Locations need 1 to 3 depending on how often they're used. Hover a slot to see why it's needed. Drop images onto slots or click to choose.</div>
            </div>
          </div>
          <div className="row" style={{ marginBottom: 14 }}>
            <Segmented value={tab} onChange={setTab} options={[
              { id: 'characters', label: `Characters (${bible.characters.length})` },
              { id: 'costumes', label: `Costumes (${bible.costumes.length})` },
              { id: 'locations', label: `Locations (${bible.locations.length})` },
            ]} />
            <div className="grow" />
            <Btn icon="plus" onClick={add}>Add {tab.slice(0, -1)}</Btn>
          </div>
          {tab === 'characters' && <CastLineup />}
          <div className="ents">
            {tab === 'characters' && [...bible.characters].sort((a, b) => ['lead', 'supporting', 'minor', 'extra'].indexOf(a.role) - ['lead', 'supporting', 'minor', 'extra'].indexOf(b.role)).map((c) => <CharacterCard key={c.id} c={c} project={project} />)}
            {tab === 'costumes' && bible.costumes.map((co) => <CostumeCard key={co.id} co={co} project={project} />)}
            {tab === 'locations' && bible.locations.map((l) => <LocationCard key={l.id} l={l} project={project} />)}
          </div>
        </>
      )}
    </div>
  );
}
