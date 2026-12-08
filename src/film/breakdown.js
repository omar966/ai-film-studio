// Script breakdown: story bible (characters / locations / costumes + reference needs) and shot lists.
import { guessYears } from '../three/rig.js';
import { uid } from '../script/parse.js';
import { CHARACTER_COLORS, CAMERA_STYLES, COVERAGE, LENS_FEEL, SHOT_SIZES, ANGLES, MOVEMENTS, aspectValue } from './vocab.js';
import { autoBlocking, computeCamera } from './camera.js';
import { heightsOf, withGround } from '../three/lighting.js';

const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();

export function findCharacter(project, name) {
  const n = norm(name);
  return project.bible.characters.find((c) => norm(c.name) === n || (c.aliases || []).some((a) => norm(a) === n));
}

// Which characters are in a scene (cues + names mentioned in action)
export function sceneCharacterIds(project, scene) {
  const ids = new Set();
  for (const n of scene.characterNames || []) { const c = findCharacter(project, n); if (c) ids.add(c.id); }
  const actionText = (scene.elements || []).filter((e) => e.type === 'action').map((e) => e.text).join(' ').toUpperCase();
  for (const c of project.bible.characters) {
    if (c.role === 'extra') continue;
    for (const n of [c.name, ...(c.aliases || [])]) {
      if (n && n.length > 2 && new RegExp(`\\b${n.toUpperCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(actionText)) ids.add(c.id);
    }
  }
  for (const c of project.bible.characters) if ((c.scenes || []).includes(scene.id)) ids.add(c.id);
  return [...ids];
}

export function refSlotsFor(kind, entity, stats = {}) {
  if (kind === 'character') {
    const r = entity.role;
    if (r === 'lead') return [
      { id: 'face-front', label: 'Face, front', why: 'Locks the identity of a lead who appears across many shots' },
      { id: 'face-34', label: 'Face, 3/4 angle', why: 'Keeps the face consistent when the camera is off-axis' },
      { id: 'profile', label: 'Profile', why: 'Needed for side angles and two-shots' },
      { id: 'full-body', label: 'Full body', why: 'Body shape and proportions for wide shots' },
    ];
    if (r === 'supporting') return [
      { id: 'face-front', label: 'Face, front', why: 'Recurring character, so identity must stay consistent' },
      { id: 'face-34', label: 'Face, 3/4 angle', why: 'Consistency in coverage angles' },
      { id: 'full-body', label: 'Full body', why: 'Proportions for wide shots' },
    ];
    if (r === 'minor') return [{ id: 'face-front', label: 'Face, front', why: 'One reference is enough for a small role' }];
    return [];
  }
  if (kind === 'location') {
    const big = (stats.scenes || 0) >= 2 || (stats.shots || 0) >= 4;
    return [
      { id: 'establishing', label: 'Wide establishing', why: 'Defines the space and its look' },
      ...(big || (stats.shots || 0) >= 2 ? [{ id: 'reverse', label: 'Reverse angle', why: 'The other side of the room, for reverse shots' }] : []),
      ...(big ? [{ id: 'detail', label: 'Detail / texture', why: 'Materials and set dressing for close shots' }] : []),
    ];
  }
  if (kind === 'costume') {
    return ['lead', 'supporting'].includes(stats.role) ? [{ id: 'outfit', label: 'Full outfit', why: 'Keeps wardrobe identical across shots' }] : [];
  }
  return [];
}

export function recomputeRefSlots(project) {
  const shotCount = (locId) => project.shots.filter((s) => project.scenes.find((sc) => sc.id === s.sceneId)?.locationId === locId).length;
  for (const c of project.bible.characters) c.refSlots = refSlotsFor('character', c);
  for (const l of project.bible.locations) l.refSlots = refSlotsFor('location', l, { scenes: (l.scenes || []).length, shots: shotCount(l.id) });
  for (const co of project.bible.costumes) {
    const ch = project.bible.characters.find((c) => c.id === co.characterId);
    co.refSlots = refSlotsFor('costume', co, { role: ch?.role });
  }
}

// What the script says about a character: their introduction ("NOOR (30s), weathered, in a long coat, climbs..."),
// and which pronouns follow their name ("...in her hand", "His hand trembles"). Feeds the quick breakdown.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const VERBISH = /^(?:[a-z]+[^su\s]s|is|has|was)\b/i;
export function introOf(project, name, allNames = []) {
  const re = new RegExp(`\\b${esc(name)}\\b`, 'i');
  const caps = new RegExp(`\\b${esc(name.toUpperCase())}\\b`);
  const others = allNames.filter((n) => n !== name).map((n) => new RegExp(`\\b${esc(n)}\\b`, 'i'));
  let intro = null, fem = 0, mal = 0;
  // pronouns that point back at the subject: she / he, his, herself / himself, and "her" + a noun ("her hand", not "hands her a cup")
  const count = (seg) => {
    for (const m of seg.matchAll(/\b(she|her|he|his|herself|himself)\b(\s+[\w']+)?/gi)) {
      const w = m[1].toLowerCase();
      if (w === 'her' && (!m[2] || /^\s+(a|an|the|some|to|in|on|at|up|down|away|back|off|out|over|and|but|with|from|as|that|this|into)$/i.test(m[2]))) continue;
      (w === 'she' || w === 'her' || w === 'herself') ? fem++ : mal++;
      return;
    }
  };
  // sentences, without breaking at "(V.O.)", "Mr." or "Dr."
  const DOT = '\u2024';
  const sentencesOf = (t) => (t.replace(/\([^)]*\)/g, (x) => x.replace(/\./g, DOT)).replace(/\b(Mr|Mrs|Ms|Dr|St|Jr|Sr|Prof|Capt|Sgt|Lt)\./g, `$1${DOT}`)
    .match(/[^.!?]+[.!?]*/g) || [t]).map((x) => x.replace(new RegExp(DOT, 'g'), '.'));
  for (const sc of project.scenes) {
    for (const e of sc.elements || []) {
      if (e.type !== 'action' || !e.text) continue;
      const sentences = sentencesOf(e.text);
      sentences.forEach((s, k) => {
        const at = s.search(re);
        if (at < 0) return;
        if (!intro && caps.test(s)) intro = s.slice(s.search(caps)).trim();
        let seg = s.slice(at + name.length);
        const cut = Math.min(...others.map((o) => { const i = seg.search(o); return i < 0 ? Infinity : i; }));
        if (isFinite(cut)) seg = seg.slice(0, cut);
        count(seg);
        // "Elias sets the kettle down. His hand trembles." - the next sentence opens with their pronoun
        const firstName = Math.min(at, ...others.map((o) => { const i = s.search(o); return i < 0 ? Infinity : i; }));
        const next = sentences[k + 1];
        if (firstName === at && !isFinite(cut) && next && /^\s*(she|her|he|his)\b/i.test(next)) count(next);
      });
    }
  }
  const gender = fem > mal ? 'female' : mal > fem ? 'male' : '';
  let age = '', looks = [], wears = [];
  if (intro) {
    let rest = intro.slice(name.length);
    const par = rest.match(/^\s*\(([^)]{1,24})\)/);
    if (par && /\d|teen|child|old|young|age/i.test(par[1])) { age = par[1].trim(); rest = rest.slice(par[0].length); }
    const chunks = rest.split(',').map((x) => x.trim().replace(/[.!?]+$/, '')).filter(Boolean);
    const num = chunks[0]?.match(/^(\d{1,2}|early \d0s|mid-?\d0s|late \d0s|\d0s)$/i);
    if (!age && num) { age = num[1]; chunks.shift(); }
    for (const ch of chunks) {
      if (VERBISH.test(ch) || ch.startsWith('(')) break;
      if (/^(in|wearing|dressed in|clad in)\s/i.test(ch)) wears.push(ch.replace(/^(in|wearing|dressed in|clad in)\s+(a |an |the )?/i, ''));
      else if (ch.split(' ').length <= 6 && !/^(and|but|then|as|who|while)\b/i.test(ch)) looks.push(ch.toLowerCase());
    }
  }
  const years = guessYears(age, intro || '');
  const who = years < 13 ? (gender === 'female' ? 'Girl' : gender === 'male' ? 'Boy' : 'Child')
    : years < 18 ? (gender === 'female' ? 'Teenage girl' : gender === 'male' ? 'Teenage boy' : 'Teenager')
    : gender === 'female' ? 'Woman' : gender === 'male' ? 'Man' : '';
  const ageTxt = !age ? '' : /^\d{1,2}$/.test(age) ? `${who ? ', ' : ''}${age} years old`
    : ` ${who && gender ? `in ${gender === 'female' ? 'her' : 'his'} ` : ''}${age.toLowerCase()}`;
  const description = [`${who}${ageTxt}`.trim(), ...looks].filter(Boolean).join(', ');
  return { gender, age, description: description ? description[0].toUpperCase() + description.slice(1) : '', costume: wears.join(', '), intro };
}

// Offline breakdown from the script alone
export function heuristicBible(project) {
  const stats = new Map();
  for (const sc of project.scenes) {
    for (const e of sc.elements) {
      if (e.type === 'character' && e.name) {
        const s = stats.get(e.name) || { scenes: new Set(), lines: 0 };
        s.scenes.add(sc.id); s.lines++; stats.set(e.name, s);
      }
    }
    for (const n of sc.characterNames || []) {
      const s = stats.get(n) || { scenes: new Set(), lines: 0 };
      s.scenes.add(sc.id); stats.set(n, s);
    }
  }
  const total = Math.max(1, project.scenes.length);
  const ranked = [...stats.entries()].sort((a, b) => b[1].lines - a[1].lines);
  const names = ranked.map(([n]) => n);
  const chars = ranked.map(([name, s], i) => {
    const share = s.scenes.size / total;
    const role = (i < 2 && s.lines >= 3) || (share >= 0.4 && s.lines >= 1) ? 'lead' : s.lines >= 3 || s.scenes.size >= 2 || (i < 3 && s.lines >= 2) ? 'supporting' : s.lines >= 1 ? 'minor' : 'extra';
    const io = introOf(project, name, names);
    return { name, role, description: io.description, age: io.age, gender: io.gender, aliases: [], scenes: [...s.scenes], costumes: io.costume ? [{ name: 'Main outfit', description: io.costume }] : [] };
  });
  const locs = new Map();
  for (const sc of project.scenes) {
    const key = sc.location;
    const l = locs.get(key) || { name: key, intExt: sc.intExt, description: '', scenes: [] };
    l.scenes.push(sc.id); locs.set(key, l);
  }
  return { characters: chars, locations: [...locs.values()], costumes: [] };
}

// Merge new breakdown data into the existing bible, keeping ids, colors and reference images.
export function mergeBible(project, data) {
  const bible = project.bible;
  const toSceneIds = (arr) => (arr || []).map((x) => project.scenes.find((s) => s.id === x || s.number === Number(x))?.id).filter(Boolean);
  const byName = (list, n) => list.find((x) => norm(x.name) === norm(n));
  for (const c of data.characters || []) {
    if (!c.name) continue;
    let ex = byName(bible.characters, c.name);
    if (!ex) {
      ex = { id: uid('ch'), name: norm(c.name), color: CHARACTER_COLORS[bible.characters.length % CHARACTER_COLORS.length], refs: [], scenes: [], aliases: [] };
      bible.characters.push(ex);
    }
    for (const k of ['role', 'description', 'age', 'gender']) if (c[k] && (!ex[k] || !ex._edited)) ex[k] = c[k];
    if (c.aliases) ex.aliases = [...new Set([...(ex.aliases || []), ...c.aliases.map(norm)])];
    if (c.scenes) ex.scenes = [...new Set([...(ex.scenes || []), ...toSceneIds(c.scenes)])];
    for (const co of c.costumes || []) {
      const sceneIds = toSceneIds(co.scenes);
      let ec = bible.costumes.find((x) => x.characterId === ex.id && norm(x.name) === norm(co.name));
      if (!ec) { ec = { id: uid('co'), characterId: ex.id, name: co.name, refs: [], scenes: [] }; bible.costumes.push(ec); }
      ec.description = co.description || ec.description || '';
      ec.scenes = [...new Set([...(ec.scenes || []), ...sceneIds])];
    }
  }
  for (const l of data.locations || []) {
    if (!l.name) continue;
    let ex = byName(bible.locations, l.name);
    if (!ex) { ex = { id: uid('lo'), name: norm(l.name), refs: [], scenes: [] }; bible.locations.push(ex); }
    if (l.description) ex.description = l.description;
    if (l.intExt) ex.intExt = l.intExt;
    if (l.scenes) {
      const ids = toSceneIds(l.scenes);
      ex.scenes = [...new Set([...(ex.scenes || []), ...ids])];
      // the AI says which scenes play here: that wins over matching names
      for (const sc of project.scenes) if (ids.includes(sc.id)) attach(project, sc, ex);
    }
  }
  linkSceneLocations(project);
  // costumes: each lead / supporting character gets at least a default outfit
  for (const c of bible.characters) {
    if (!['lead', 'supporting'].includes(c.role)) continue;
    if (!bible.costumes.some((co) => co.characterId === c.id)) bible.costumes.push({ id: uid('co'), characterId: c.id, name: 'Main outfit', description: '', refs: [], scenes: [] });
  }
  recomputeRefSlots(project);
  for (const sc of project.scenes) ensureLayout(project, sc);
}

function attach(project, sc, loc) {
  if (sc.locationId && sc.locationId !== loc.id) { const old = project.bible.locations.find((l) => l.id === sc.locationId); if (old) old.scenes = (old.scenes || []).filter((x) => x !== sc.id); }
  sc.locationId = loc.id;
  loc.scenes = loc.scenes || [];
  if (!loc.scenes.includes(sc.id)) loc.scenes.push(sc.id);
}

// Every scene belongs to a location, so its blocking, set and photos are the location's. Scenes without one (or
// pointing at a deleted one) are linked by: the location's own scene list, the same name, the heading starting
// with the name, the most words in common ("JOHN'S APARTMENT - KITCHEN" -> "JOHN'S KITCHEN"), or else a new
// location made from the heading. Returns true when it changed anything.
const STOP = new Set(['THE', 'AND', 'OF', 'INT', 'EXT', 'DAY', 'NIGHT', 'CONTINUOUS', 'LATER', 'MORNING', 'EVENING', 'DUSK', 'DAWN', 'SAME', 'TIME', 'MOMENTS']);
const wordsOf = (s) => norm(s).split(/[^A-Z0-9']+/).map((w) => w.replace(/'S$/, '')).filter((w) => w.length > 2 && !STOP.has(w));
export function linkSceneLocations(project) {
  const locs = project.bible.locations;
  let changed = false;
  for (const sc of project.scenes) {
    if (sc.locationId && locs.some((l) => l.id === sc.locationId)) continue;
    let loc = locs.find((l) => (l.scenes || []).includes(sc.id))
      || locs.find((l) => norm(l.name) === norm(sc.location))
      || locs.find((l) => norm(l.name) && norm(sc.location).startsWith(norm(l.name)));
    if (!loc) {
      const sw = wordsOf(sc.location);
      let best = 0;
      for (const l of locs) {
        const lw = wordsOf(l.name); if (!lw.length) continue;
        const common = lw.filter((w) => sw.includes(w)).length;
        const score = common / lw.length;
        if (common && score >= 0.5 && score > best) { best = score; loc = l; }
      }
    }
    if (!loc && sc.location) { loc = { id: uid('lo'), name: norm(sc.location), intExt: sc.intExt || 'INT', description: '', refs: [], scenes: [] }; locs.push(loc); }
    if (loc) { attach(project, sc, loc); changed = true; }
  }
  return changed;
}

export function ensureLayout(project, scene, force = false) {
  const ids = sceneCharacterIds(project, scene);
  const lay = project.layouts[scene.id];
  if (!lay || force) {
    project.layouts[scene.id] = { characters: autoBlocking(ids), props: lay?.props || [] }; // furniture comes from the location's set (starter, photos or AI)
    return;
  }
  const missing = ids.filter((id) => !lay.characters[id]);
  if (missing.length) {
    const extra = autoBlocking(missing);
    let k = 0;
    for (const id of missing) { const p = extra[id]; lay.characters[id] = { ...p, x: p.x + 1.6 + k * 0.4, z: p.z + 1.2 }; k++; }
  }
}

// ---------- shots
export function normalizeShot(raw, project, scene, index) {
  const pick = (val, list, fallback) => (list.some((x) => x.id === val) ? val : fallback);
  const subjects = (raw.subjects || []).map((n) => (project.bible.characters.find((c) => c.id === n) || findCharacter(project, n))?.id).filter(Boolean);
  const dialogue = (raw.dialogue || []).map((d) => (typeof d === 'string' ? { speaker: '', line: d } : d)).filter((d) => d && d.line).map((d) => {
    const c = findCharacter(project, d.speaker || '');
    return { speaker: c ? c.name : norm(d.speaker), charId: c?.id || null, line: String(d.line) };
  });
  const shot = {
    id: raw.id || uid('sh'),
    sceneId: scene.id,
    size: pick(String(raw.size || '').toUpperCase(), SHOT_SIZES, 'MS'),
    angle: pick(String(raw.angle || '').toLowerCase(), ANGLES, 'eye'),
    movement: pick(String(raw.movement || '').toLowerCase(), MOVEMENTS, 'static'),
    lens: Number(raw.lens) || 35,
    duration: Math.max(2, Math.min(30, Number(raw.duration) || 5)),
    subjects,
    action: raw.action || raw.description || '',
    dialogue,
    sound: raw.sound || '',
    notes: raw.notes || '',
    costumes: raw.costumes || {},
  };
  const layout = project.layouts[scene.id] || { characters: {} };
  shot.camera = computeCamera(shot, withGround(project, scene.id, layout), aspectValue(project.direction.aspect), heightsOf(project));
  shot.lens = shot.camera.start.lens;
  return shot;
}

export function renumberShots(project) {
  const byScene = {};
  for (const sh of project.shots) {
    const sc = project.scenes.find((s) => s.id === sh.sceneId);
    const n = (byScene[sh.sceneId] = (byScene[sh.sceneId] || 0) + 1);
    sh.number = `${sc ? sc.number : '?'}${String.fromCharCode(64 + Math.min(26, n))}${n > 26 ? n : ''}`;
  }
}

export function setSceneShots(project, sceneId, shots) {
  const firstIdx = project.shots.findIndex((s) => s.sceneId === sceneId);
  const rest = project.shots.filter((s) => s.sceneId !== sceneId);
  if (firstIdx < 0) {
    // keep scene order
    const order = project.scenes.map((s) => s.id);
    const myPos = order.indexOf(sceneId);
    let insertAt = rest.findIndex((s) => order.indexOf(s.sceneId) > myPos);
    if (insertAt < 0) insertAt = rest.length;
    rest.splice(insertAt, 0, ...shots);
  } else {
    const before = project.shots.slice(0, firstIdx).filter((s) => s.sceneId !== sceneId);
    rest.splice(before.length, 0, ...shots);
  }
  project.shots = rest;
  renumberShots(project);
}

export function heuristicShots(project, scene, durLimits = { min: 4, max: 15 }) {
  const d = project.direction;
  const style = CAMERA_STYLES.find((c) => c.id === d.cameraStyle) || CAMERA_STYLES[1];
  const cov = COVERAGE.find((c) => c.id === d.coverage) || COVERAGE[1];
  const lenses = (LENS_FEEL.find((l) => l.id === d.lensFeel) || LENS_FEEL[1]).lenses;
  const charIds = sceneCharacterIds(project, scene);
  const nameOf = (id) => project.bible.characters.find((c) => c.id === id)?.name;
  const beats = [];
  let speaker = null;
  for (const e of scene.elements) {
    if (e.type === 'action') {
      const mentioned = charIds.filter((id) => new RegExp(`\\b${nameOf(id)}\\b`, 'i').test(e.text));
      beats.push({ kind: 'action', text: e.text, chars: mentioned });
    } else if (e.type === 'character') speaker = e.name;
    else if (e.type === 'dialogue') beats.push({ kind: 'dialogue', speaker, text: e.text });
  }
  const firstAction = beats[0]?.kind === 'action' ? beats.shift() : null;
  const target = Math.max(1, Math.min(cov.max - 1, beats.length));
  const groups = Array.from({ length: target }, () => []);
  beats.forEach((b, i) => groups[Math.min(target - 1, Math.floor((i * target) / beats.length))].push(b));
  let mi = 0;
  const nextMove = () => style.moves[mi++ % style.moves.length];
  const clampDur = (s) => Math.max(durLimits.min, Math.min(durLimits.max, Math.round(s)));
  const raws = [];
  const isExt = scene.intExt.startsWith('EXT');
  raws.push({
    size: isExt ? 'EWS' : 'WS', angle: isExt && d.cameraStyle === 'kinetic' ? 'aerial' : isExt ? 'high' : 'eye',
    movement: d.cameraStyle === 'locked' ? 'static' : isExt && d.cameraStyle === 'kinetic' ? 'drone-flyover' : d.cameraStyle === 'handheld' ? 'handheld' : 'crane-down',
    lens: lenses[0], duration: clampDur(5), subjects: charIds.map(nameOf),
    action: firstAction?.text || `Establishing view of the ${scene.location.toLowerCase()}.`,
    notes: 'Establishing shot',
  });
  if (beats.length) {
    groups.forEach((g, gi) => {
      if (!g.length) return;
      const speakers = [...new Set(g.filter((b) => b.kind === 'dialogue').map((b) => b.speaker))];
      const words = g.reduce((n, b) => n + b.text.split(/\s+/).length, 0);
      const dialogue = g.filter((b) => b.kind === 'dialogue').map((b) => ({ speaker: b.speaker, line: b.text }));
      const action = g.filter((b) => b.kind === 'action').map((b) => b.text).join(' ');
      let raw;
      if (speakers.length === 1) {
        const sp = speakers[0];
        const other = charIds.map(nameOf).find((n) => n !== sp);
        const long = words > 30;
        raw = { size: long ? 'CU' : 'MCU', angle: other && gi % 2 === 0 ? 'ots' : 'eye', movement: long ? 'push-in' : style.id === 'handheld' ? 'handheld' : 'static',
          lens: lenses[Math.min(2, lenses.length - 1)], subjects: [sp, ...(other ? [other] : [])], dialogue, action: action || `${sp} speaks.` };
      } else if (speakers.length > 1) {
        raw = { size: 'MS', angle: 'eye', movement: nextMove(), lens: lenses[1], subjects: speakers, dialogue, action: action || 'They talk.' };
      } else {
        const chars = [...new Set(g.flatMap((b) => b.chars || []))].map(nameOf);
        const detail = /\b(hand|key|phone|letter|gun|knife|ring|photo|note|screen|button|door handle)\b/i.test(action) && cov.id !== 'minimal';
        raw = detail
          ? { size: 'INS', angle: 'high', movement: 'push-in', lens: lenses[2] || 85, subjects: chars.slice(0, 1), action }
          : { size: chars.length > 1 ? 'FS' : chars.length ? 'MS' : 'WS', angle: 'eye', movement: nextMove(), lens: lenses[1], subjects: chars, action };
      }
      raw.duration = clampDur(speakers.length ? words / 2.6 + 2 : Math.min(8, words / 5 + 3));
      raws.push(raw);
    });
  }
  return raws.map((r, i) => normalizeShot(r, project, scene, i));
}

// A character added on the spot while directing (inside update). Reuses one with that name. Returns its id.
export function newCharacter(d, name, role = 'minor') {
  const n = norm(name); if (!n) return null;
  let c = d.bible.characters.find((x) => norm(x.name) === n || (x.aliases || []).some((a) => norm(a) === n));
  if (!c) { c = { id: uid('ch'), name: n, role, color: CHARACTER_COLORS[d.bible.characters.length % CHARACTER_COLORS.length], refs: [], scenes: [], aliases: [], refSlots: [{ id: 'face-front', label: 'Face, front' }] }; d.bible.characters.push(c); }
  return c.id;
}
// Rename a character (inside update). The old name stays as an alias, so the script still finds them.
export function renameCharacter(d, id, name) {
  const c = d.bible.characters.find((x) => x.id === id); const n = norm(name);
  if (!c || !n || n === norm(c.name)) return;
  c.aliases = [...new Set([...(c.aliases || []), norm(c.name)])].filter((a) => a !== n);
  c.name = n;
}
