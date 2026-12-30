// Building a location by talking: what the AI may do to the set, the ground, the light and the air of a place.
import { useStore, update } from '../store.js';
import { cleanParts, customSize, SHAPES } from '../three/shapes.js';
import { GROUNDS } from '../three/terrain.js';
import { mergeAtmo } from '../three/sky.js';
import { PROP_TYPES } from '../film/vocab.js';
import { cleanTerrain } from '../ai/setRefine.js';
import { canSee } from '../ai/run.js';
import { sketchfabReady, searchModels, downloadModel } from '../ai/sketchfab.js';
import { uid } from '../script/parse.js';
import { titleCase } from '../export/promptBuilder.js';

const r2 = (v) => Math.round(v * 100) / 100;
const num = (v, d) => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rad = (d) => +((num(d, 0) * Math.PI) / 180).toFixed(4);
const deg = (r) => Math.round(((r || 0) * 180) / Math.PI);
const hex = (v) => { const s = String(v || ''); return /^#?[0-9a-f]{6}$/i.test(s) ? (s[0] === '#' ? s : `#${s}`) : undefined; };
const TYPES = new Set(PROP_TYPES.map((x) => x.id));
const pt = (p) => (Array.isArray(p) && p.length >= 2 && p.every((v) => Number.isFinite(Number(v))) ? [r2(Number(p[0])), r2(Number(p[1]))] : null);

export const LOCATION_DOCS = `THE SPACE: metres. y is up. x runs left-right, z front-back. Actors play around the middle (0, 0): keep about 3 to 5 m there open to act in, unless told otherwise. Cameras usually stand on the +z side looking toward -z, so what is "behind" the scene is at negative z. Everything stands on the ground at its x, z by itself ("y" lifts it above the ground). facing: degrees, 0 = its front looks toward +z (the camera), 90 = toward +x, 180 = away.
A doorway is 2.1 m, a person 1.75 m, a storey 3 m: use real sizes. Build depth: something near the edge of frame, the acting area, a middle ground, and a skyline far behind (30 to 150 m).

ACTIONS
- {"do":"add","label":"...","type":T or "parts":[...],"x":0,"z":0,"y":0,"facing":0,"scale":1}  one object. Standard types T (used to stage actors on, prefer them for furniture): ${PROP_TYPES.map((x) => x.id).join(', ')}. Everything else you model yourself from parts. "copy_of":"<id or label>" instead of parts repeats an object you already built. Optional "id":"short_name" lets you refer to it right away.
- {"do":"change","id":"...", any of x, z, y, facing, scale, label, type, parts}   · {"do":"paint","id":"...","color":"#rrggbb","was":"#rrggbb"}  recolours an object's parts ("was": only the parts of that colour)
- {"do":"remove","ids":["...", ...]}  objects, scatters or lamps · {"do":"clear"}  empties the whole place (only when they ask to start over)
- {"do":"scatter","label":"...","type" or "parts" or "copy_of", "count":60,"x":0,"z":-30,"radius":25 (or "size":[w,d]),"scale":[0.8,1.3],"clear":[[x,z,r],...]}  many copies spread over an area; they keep off paths, water and other objects. Always leave the acting area clear. Use it for trees, stones, grass tufts, debris, crowds of anything: it is cheap, so use hundreds when it helps.
- {"do":"line","label":"...","type" or "parts" or "copy_of","along":[[x,z],...],"spacing":3,"side":0}  a row along a line: fences, posts, lamps, hedges, columns ("side": metres to one side of the line, for road edges)
- {"do":"ground","ground":G,"roughness":0..1}  G: ${Object.keys(GROUNDS).join(', ')} (outdoors)
- {"do":"terrain","add":[...],"change":[{"i":0,...}],"remove":[i,...]}  land features: {"type":"hill"|"dip","x","z","radius","height"}, {"type":"slope","angle": direction it rises toward (0=+z,180=-z),"grade"}, {"type":"cliff","from":[x,z],"to":[x,z],"drop","low_side_point":[x,z]}, {"type":"water","level": height of the surface, e.g. -0.6}, {"type":"path"|"road","points":[[x,z],...],"width"}. Water shows wherever the ground is lower than its level, so carve the bed with dips, a slope or a cliff.
- {"do":"sky","time":"dawn|day|dusk|night","top":"#","horizon":"#","sun":{"dir":deg,"height":deg,"color":"#","power":0..4,"size":deg},"fill":"#","ambient":0..3,"clouds":0..1,"cloudColor":"#","stars":0..1,"haze":0..10,"hazeColor":"#","words":"short phrase for the light"}  the light and air of the place; only what changes. sun.dir is where the sun (or moon) stands: 0 = +z behind the camera (flat front light), 90 = +x, 180 = behind the set (backlight, silhouettes), 135 or 225 = classic three-quarter back light. haze: 0 none, 1 light, 3 thick mist at 20 to 100 m, 6 very close fog. ambient 0.25 is moody, 0.9 open day.
- {"do":"lamp","name":"...","x","z","y": height above the ground,"color":"#","power":0..6}  a real light source (lantern, window glow, fire, street lamp, neon); same name again changes it. Also build the lamp object itself with a glowing part. At most 12.
- {"do":"room","w","d","h","wall":"#","floor":"#","ceiling":"#"}  size and colours of an indoor room (its walls are at x = ±w/2 and z = ±d/2; the camera sees through a wall from outside)
- {"do":"view","pos":[x,y,z],"target":[x,y,z]}  move the director's view (y = metres above the ground there); {"do":"show","id":"..."} glides to an object. Do this when what you built is out of sight, or to present a big change from its best angle; otherwise leave their view alone.
- {"do":"describe","text":"one sentence: how the place looks now"}  used when the film is generated; send it after big changes.

PARTS (how you model): each {"shape":S,"size":[width x,height y,depth z],"at":[x,y,z] centre of its BOTTOM relative to the object,"rot":[x,y,z] deg,"color":"#rrggbb"} with optional "rough":0..1,"metal":0..1,"glow":0..5 (gives off its own colour),"opacity":0..1 (glass, water, fog),"repeat":{"n":8,"step":[dx,dy,dz],"turn":deg} (copies in a row, or turned around the object's centre).
Shapes: ${SHAPES.join(', ')}. "roof" gable with its ridge along x; "taper" narrows to the top; "wedge" ramp, high at the back; "arch" block with a round-topped opening facing +z; "dome" half ball; "ring" standing hoop, d = thickness; "lathe" {"points":[[radius,height],...]} turned like pottery (vases, columns, bells, trunks); "extrude" {"points":[[x,y],...],"size":[0,0,depth]} an outline seen from the front (signs, boat sides, gothic windows, crooked gables, mountains); "tube" {"points":[[x,y,z],...],"size":[thickness]} pipes, ropes, branches, cables.
Model like a good set designer: a believable silhouette first, then 6 to 25 parts of telling detail (sills, beams, chimneys, planks with "repeat", worn colour variations), a restrained palette that belongs together, nothing in plain grey. Slight irregularity makes it real: tilt, lean, uneven spacing. Trees: a tapered trunk (lathe or tube) with 2 to 4 overlapping foliage shapes of slightly different greens.`;

const LOOK = 'This is how it looks now from the director\'s view.';

export function locationState(loc, project) {
  const st = loc.set || {}, ext = (loc.intExt || 'INT').startsWith('EXT');
  const scenes = project.scenes.filter((s) => s.locationId === loc.id);
  const t = st.terrain;
  const { sculpt, paint, ...terrain } = t || {};
  return {
    place: titleCase(loc.name), kind: ext ? 'exterior' : 'interior', ...(ext ? { ground: t ? { ...terrain, features: (t.features || []).map((f, i) => ({ i, ...f })), ...(sculpt ? { sculpted_by_hand: true } : {}) } : 'flat, no terrain yet (ground/terrain adds it)' } : { room: { w: st.w || 14, d: st.d || 14, h: st.h || 3.4, ...(st.surfaces || {}) } }),
    objects: (st.props || []).map((p) => ({ id: p.id, what: p.label || p.type, ...(p.label && p.type !== 'custom' ? { type: p.type } : {}), x: r2(p.x), z: r2(p.z), ...(p.y ? { y: r2(p.y) } : {}), facing: deg(p.rot), ...(p.scale && p.scale !== 1 ? { scale: r2(p.scale) } : {}), ...(p.foot ? { size_wdh: p.foot } : {}), ...(p.type === 'custom' ? { colors: [...new Set((p.parts || []).map((q) => q.color).filter(Boolean))].slice(0, 6) } : {}) })),
    ...(st.scatter?.length ? { scattered: st.scatter.map(({ parts, seed, clear, ...s }) => s) } : {}),
    ...(st.lights?.length ? { lamps: st.lights.map(({ type, ...l }) => l) } : {}),
    sky: st.atmo || `from the film's look, ${scenes[0]?.time || 'DAY'}`,
  };
}

// The actions themselves. mutate(fn) changes the location's set; ed() is the open 3D editor (or null)
export async function locationAction(a, { locationId, mutate, ed }) {
  const loc = () => useStore.getState().project.bible.locations.find((l) => l.id === locationId);
  const st = () => loc().set || {};
  const ext = (loc().intExt || 'INT').startsWith('EXT');
  const find = (list, id) => { const k = String(id ?? '').toLowerCase(); return (list || []).find((p) => String(p.id).toLowerCase() === k) || (list || []).find((p) => String(p.label || p.name || p.type || '').toLowerCase() === k); };
  // what an object is made of: a standard type, parts, or a copy of something already there
  const body = (o) => {
    if (o.copy_of) { const src = find(st().props, o.copy_of) || find(st().scatter, o.copy_of); if (!src) throw new Error(`nothing called ${o.copy_of} to copy`); return { type: src.type, ...(src.parts ? { parts: src.parts, foot: src.foot } : {}), ...(src.modelId ? { modelId: src.modelId, size: src.size } : {}), label: o.label || src.label }; }
    if (Array.isArray(o.parts) && o.parts.length) { const parts = cleanParts(o.parts); const s = customSize(parts); return { type: 'custom', parts, foot: [s.w, s.d, s.h] }; }
    const ty = String(o.type || '').toLowerCase(); if (TYPES.has(ty)) return { type: ty };
    throw new Error(`"${o.type || o.label}" is not a standard piece: model it with parts`);
  };
  const clean = (s) => { delete s.starter; return s; };
  switch (a.do) {
    case 'add': {
      const b = body(a), id = a.id && !find(st().props, a.id) ? String(a.id).replace(/[^\w-]/g, '').slice(0, 24) || uid('sp') : uid('sp');
      const p = { id, ...b, label: String(a.label || b.label || b.type).slice(0, 60), x: r2(clamp(num(a.x, 0), -400, 400)), z: r2(clamp(num(a.z, 0), -400, 400)), rot: rad(a.facing), scale: clamp(num(a.scale, 1), 0.05, 20) };
      if (num(a.y, 0)) p.y = r2(num(a.y, 0));
      if ((st().props || []).length >= 160) throw new Error('the set is full (160 objects): use scatter for many copies');
      mutate((s) => { clean(s); s.props.push(p); }); return `added ${p.label}`;
    }
    case 'change': {
      const p = find(st().props, a.id), sc = !p && find(st().scatter, a.id);
      if (!p && !sc) throw new Error(`there is no ${a.id}`);
      if (sc) { mutate((s) => { const q = s.scatter.find((y) => y.id === sc.id); scatterInto(q, { ...a }, a.parts || a.type || a.copy_of ? body(a) : null); }); return `changed ${sc.label || sc.type}`; }
      const b = a.parts || a.type || a.copy_of ? body(a) : null;
      mutate((s) => {
        const q = clean(s).props.find((y) => y.id === p.id); if (b) { delete q.parts; delete q.foot; Object.assign(q, b, { label: a.label || q.label }); }
        for (const k of ['x', 'z']) if (num(a[k]) != null) q[k] = r2(clamp(num(a[k]), -400, 400));
        if (num(a.y) != null) { if (num(a.y)) q.y = r2(num(a.y)); else delete q.y; }
        if (num(a.facing) != null) q.rot = rad(a.facing);
        if (num(a.scale) != null) { if (q.type === 'model') q.size = r2((q.size || 1.5) * clamp(num(a.scale), 0.05, 20)); else q.scale = clamp(num(a.scale), 0.05, 20); }
        if (a.label) q.label = String(a.label).slice(0, 60);
      });
      return `changed ${a.label || p.label || p.type}`;
    }
    case 'paint': {
      const p = find(st().props, a.id) || find(st().scatter, a.id), c = hex(a.color); if (!p) throw new Error(`there is no ${a.id}`); if (!c) throw new Error('no colour given');
      if (!p.parts) throw new Error(`${p.label || p.type} is a standard piece and keeps its colours: rebuild it with parts to colour it`);
      const was = hex(a.was)?.toLowerCase();
      mutate((s) => { const q = [...s.props, ...(s.scatter || [])].find((y) => y.id === p.id); for (const x of q.parts) if (!was || String(x.color || '').toLowerCase() === was) x.color = c; }); return `painted ${p.label || p.type}`;
    }
    case 'remove': {
      const ids = (Array.isArray(a.ids) ? a.ids : [a.id]).map(String), gone = [];
      mutate((s) => { clean(s); for (const k of ['props', 'scatter', 'lights']) for (const id of ids) { const x = find(s[k], id); if (x) { gone.push(x.label || x.name || x.type); s[k] = s[k].filter((y) => y !== x); } } });
      if (!gone.length) throw new Error(`there is no ${ids.join(', ')}`); return `removed ${gone.join(', ')}`;
    }
    case 'clear': mutate((s) => { clean(s); s.props = []; s.scatter = []; s.lights = []; if (s.terrain) s.terrain = { ground: s.terrain.ground, roughness: s.terrain.roughness, features: [] }; }); return 'cleared the place';
    case 'scatter': case 'line': {
      const b = body(a), q = { id: uid('sc'), seed: 1 + Math.floor(Math.random() * 9999), type: b.type, ...(b.parts ? { parts: b.parts } : {}) };
      if (b.type === 'model') throw new Error('downloaded models cannot be scattered yet');
      scatterInto(q, a, null); if (a.do === 'line' && !(q.line?.length > 1)) throw new Error('a line needs at least two points');
      q.label = String(a.label || b.label || b.type).slice(0, 60);
      if (a.do === 'scatter' && !q.clear && Math.hypot(q.at[0], q.at[1]) < (q.radius || Math.max(...(q.size || [0])) / 2) + 3) q.clear = [[0, 0, ext ? 4 : 2]]; // never on the actors
      mutate((s) => { clean(s); s.scatter = [...(s.scatter || []), q]; }); return `${q.line ? 'lined up' : `scattered ${q.count}`} ${q.label}`;
    }
    case 'ground': case 'terrain': {
      if (!ext) throw new Error('this is an indoor place: change the room instead');
      mutate((s) => {
        clean(s); const t = s.terrain || { ground: 'grass', roughness: 0.25, features: [] };
        let fs = (t.features || []).map((f) => (f.type === 'cliff' ? { ...f, from: undefined, to: undefined } : f));
        for (const c of Array.isArray(a.change) ? a.change : []) { const i = Number(c.i); if (fs[i]) { const { i: _i, ...rest } = c; fs[i] = { ...fs[i], ...rest }; } }
        const drop = new Set((Array.isArray(a.remove) ? a.remove : []).map(Number)); fs = fs.filter((_, i) => !drop.has(i));
        fs = [...fs, ...(Array.isArray(a.add) ? a.add : [])];
        const { sculpt, paint } = t;
        s.terrain = { ...cleanTerrain({ ground: a.ground || t.ground, roughness: a.roughness ?? t.roughness, features: JSON.parse(JSON.stringify(fs)) }, JSON.parse(JSON.stringify(t))), ...(sculpt ? { sculpt } : {}), ...(paint ? { paint } : {}) };
      });
      return a.do === 'ground' ? `ground: ${(GROUNDS[a.ground]?.label || 'smoother').toLowerCase()}` : `shaped the land${a.add?.length ? ` (${a.add.map((f) => f.type).join(', ')})` : ''}`;
    }
    case 'sky': {
      if (a.reset) { mutate((s) => { delete s.atmo; }); return 'sky back to the film\'s look'; }
      mutate((s) => { s.atmo = mergeAtmo(s.atmo ? JSON.parse(JSON.stringify(s.atmo)) : null, a); }); return `light: ${a.words || a.time || 'adjusted'}`;
    }
    case 'lamp': {
      const name = String(a.name || 'Lamp').slice(0, 40), had = find(st().lights, name);
      if (!had && (st().lights || []).length >= 12) throw new Error('12 lamps is the most');
      mutate((s) => {
        s.lights = s.lights || []; let l = s.lights.find((x) => x.id === had?.id); if (!l) { l = { id: uid('lp'), name, x: 0, z: 0, y: 2, color: '#ffc27a', power: 1, intensity: 1 }; s.lights.push(l); }
        for (const [k, lo, hi] of [['x', -400, 400], ['z', -400, 400], ['y', 0, 60]]) if (num(a[k]) != null) l[k] = r2(clamp(num(a[k]), lo, hi));
        if (hex(a.color)) l.color = hex(a.color); if (num(a.power) != null) l.power = l.intensity = clamp(num(a.power), 0, 10);
      }); return `light: ${name}`;
    }
    case 'room': {
      if (ext) throw new Error('this is an outdoor place, it has no room');
      mutate((s) => {
        clean(s); for (const [k, lo, hi] of [['w', 2, 80], ['d', 2, 80], ['h', 2, 30]]) if (num(a[k]) != null) s[k] = r2(clamp(num(a[k]), lo, hi));
        const sf = { ...(s.surfaces || {}) }; for (const k of ['wall', 'floor', 'ceiling']) if (a[k] === null || a[k] === 'none') delete sf[k]; else if (hex(a[k])) sf[k] = hex(a[k]); if (Object.keys(sf).length) s.surfaces = sf;
      }); return 'changed the room';
    }
    case 'view': {
      const e = ed?.(); if (!e || !Array.isArray(a.pos) || !Array.isArray(a.target)) return '';
      const g = (p) => [Number(p[0]), Number(p[1]) + e.world.groundAt(Number(p[0]), Number(p[2])), Number(p[2])]; const v = { pos: g(a.pos), target: g(a.target) };
      if ([...v.pos, ...v.target].every(Number.isFinite)) e.flyTo(v); return 'moved the view';
    }
    case 'show': { const e = ed?.(); const p = find(st().props, a.id); if (e && p) { await new Promise((r) => setTimeout(r, 120)); const v = e.viewOf(p.id); if (v) e.flyTo(v); } return p ? `showing ${p.label || p.type}` : ''; }
    case 'describe': if (a.text) { const text = String(a.text).slice(0, 400); mutate((s) => { s.words = text; }); } return 'noted how it looks';
    case 'fetch': {
      const res = await searchModels(String(a.query), { count: 4, maxFaces: 200000 }); if (!res[0]) throw new Error(`no free model of ${a.query} found`);
      const meta = await downloadModel(res[0], 'set'); await useStore.getState().loadLibrary?.();
      mutate((s) => { clean(s); s.props.push({ id: uid('sp'), type: 'model', modelId: meta.id, size: clamp(num(a.size, 2), 0.1, 80), label: String(a.label || a.query).slice(0, 60), x: r2(num(a.x, 0)), z: r2(num(a.z, 0)), rot: rad(a.facing) }); });
      return `found a model: ${res[0].name} by ${res[0].author}`;
    }
    default: throw new Error('unknown action');
  }
}
function scatterInto(q, a, b) {
  if (b) { delete q.parts; q.type = b.type; if (b.parts) q.parts = b.parts; }
  const line = (Array.isArray(a.along) ? a.along : []).map(pt).filter(Boolean);
  if (line.length > 1 || (q.line && !a.along)) {
    if (line.length > 1) q.line = line; if (num(a.spacing) != null || !q.spacing) q.spacing = clamp(num(a.spacing, 4), 0.2, 100); if (num(a.side) != null) q.side = r2(num(a.side));
  } else {
    q.at = [r2(num(a.x, q.at?.[0] ?? 0)), r2(num(a.z, q.at?.[1] ?? 0))]; q.count = Math.round(clamp(num(a.count, q.count ?? 30), 1, 800));
    if (Array.isArray(a.size)) { q.size = [clamp(num(a.size[0], 20), 0.5, 400), clamp(num(a.size[1], 20), 0.5, 400)]; delete q.radius; } else if (num(a.radius) != null || (!q.size && !q.radius)) { q.radius = clamp(num(a.radius, 20), 0.5, 300); delete q.size; }
    if (Array.isArray(a.clear)) { const c = a.clear.filter((v) => Array.isArray(v) && v.length >= 3).slice(0, 20).map((v) => v.slice(0, 3).map((n) => r2(num(n, 0)))); if (c.length) q.clear = c; }
  }
  if (Array.isArray(a.scale)) q.scale = [clamp(num(a.scale[0], 0.85), 0.05, 20), clamp(num(a.scale[1], 1.2), 0.05, 20)]; else if (num(a.scale) != null) q.scale = [num(a.scale), num(a.scale)];
  if (num(a.facing) != null) q.facing = num(a.facing);
  if (a.label) q.label = String(a.label).slice(0, 60);
}

// one undo step for everything done in one turn of the conversation
export function turnHistory() {
  let fresh = true;
  return { begin: () => { fresh = true; }, change: (fn) => { const before = useStore.getState().project; update(fn, { history: fresh }); if (useStore.getState().project !== before) fresh = false; }, undo: () => { useStore.getState().undo(); fresh = true; } };
}

export function locationTalk({ locationId, editor }) {
  const H = turnHistory();
  const loc = () => useStore.getState().project.bible.locations.find((l) => l.id === locationId);
  const mutate = (fn) => H.change((d) => {
    const l = d.bible.locations.find((x) => x.id === locationId), ext = (l.intExt || 'INT').startsWith('EXT');
    l.set = l.set || { w: ext ? 0 : 10, d: ext ? 0 : 8, h: 3, props: [] }; l.set.props = l.set.props || []; fn(l.set);
  });
  let sf = false; sketchfabReady().then((v) => { sf = v; });
  const shot = () => { const e = editor(); return canSee() && e ? [e.snapshot()] : []; };
  return {
    key: `loc:${locationId}`, title: 'Build it by talking',
    get greeting() { const l = loc(); return (l?.set?.props || []).length > 2 && !l.set.starter ? `This is ${titleCase(l.name)}. What should we change?` : `Let's build ${titleCase(l?.name || 'this place')}. What should it feel like?`; },
    hints: ['A foggy fishing village at dawn, wooden jetties, one lit window', 'Make it lonelier', 'Lower sun, long shadows coming towards us', 'Add a crooked old church on the hill', 'Give me three ideas for this place'],
    system: () => {
      const p = useStore.getState().project, l = loc(), scenes = p.scenes.filter((s) => s.locationId === locationId);
      return `YOU ARE NOW BUILDING THE LOCATION "${titleCase(l.name)}" together.${l.description ? ` In the story: ${l.description}` : ''}${l.focus ? `\nWhat matters here, says the director: ${l.focus}` : ''}
THE SCENES THAT PLAY HERE:\n${scenes.map((s) => `${s.number}. ${s.heading}\n${s.text.slice(0, 1200)}`).join('\n\n').slice(0, 5000) || '(none yet)'}
THE FILM: ${[p.direction.genres?.join(', '), p.direction.era, p.direction.notes].filter(Boolean).join('; ') || 'no notes yet'}\n\n${LOCATION_DOCS}${sf ? '\n- {"do":"fetch","query":"...","label":"...","size":2,"x","z","facing"}  download a detailed free 3D model (size = its longest side in metres): for complex organic or mechanical things that parts cannot do well (animals, statues, vehicles). Takes some seconds.' : ''}`;
    },
    context: async () => {
      const e = editor(), s = locationState(loc(), useStore.getState().project), v = e?.viewCam();
      const picked = e?.sel ? [...(loc().set?.props || []), ...(loc().set?.scatter || [])].find((x) => x.id === e.sel) : null;
      if (v) { const g = (q) => [q[0], r2(q[1] - e.world.groundAt(q[0], q[2])), q[2]].map(r2); s.director_view = { pos: g(v.pos), target: g(v.target) }; }
      if (picked) s.director_has_selected = `${picked.id} (${picked.label || picked.type}): "this", "it" probably means that one`;
      return { state: `CURRENT STATE: ${JSON.stringify(s)}${picked?.parts ? `\nPARTS OF THE SELECTED OBJECT: ${JSON.stringify(picked.parts).slice(0, 6000)}` : ''}`, images: shot().map((dataUrl) => ({ dataUrl, label: 'What the director sees now' })) };
    },
    view: () => { const e = editor(); return e ? { el: e.container, pick: (x, y) => e.pickAt(x, y), snapshot: (w) => e.snapshot(w), sig: () => e.viewSig() } : null; },
    nameOf: (h) => { const p = [...(loc().set?.props || []), ...(loc().set?.scatter || [])].find((x) => x.id === h.id); return p ? `${p.label || p.type} (id ${p.id})` : ''; },
    begin: H.begin, undo: H.undo,
    act: (a) => locationAction(a, { locationId, mutate, ed: editor }),
    look: async (a) => {
      const p = a.id && (loc().set?.props || []).find((x) => String(x.id) === String(a.id) || x.label === a.id), e = editor();
      if (p) { const v = e?.viewOf(p.id); if (v) e.goTo(v); await new Promise((r) => setTimeout(r, 150)); }
      await new Promise((r) => { const w = () => (e?.fly ? setTimeout(w, 60) : r()); w(); });
      return { text: `${LOOK}${p?.parts ? ` The parts of ${p.label}: ${JSON.stringify(p.parts).slice(0, 6000)}` : ''}`, images: shot().map((dataUrl) => ({ dataUrl, label: 'The set now' })) };
    },
  };
}

