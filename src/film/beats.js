// Beats: a scene's script cut into the moments you direct one by one (each action paragraph or line of dialogue),
// which shots cover which beat, and a sensible first draft of a shot for a beat.
import { findCharacter } from './breakdown.js';
import { CAMERA_STYLES, LENS_FEEL } from './vocab.js';
import { isOwn, shotLayout } from './setup.js';

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9']+/g, ' ').trim();
const words = (s) => norm(s).split(' ').filter((w) => w.length > 2);
const tc = (s) => String(s || '').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

export function sceneBeats(scene) {
  const beats = [];
  let speaker = null, paren = '';
  (scene?.elements || []).forEach((e, i) => {
    if (e.type === 'action' && e.text?.trim()) beats.push({ i, kind: 'action', text: e.text.trim() });
    else if (e.type === 'character') { speaker = e.name || e.text; paren = ''; }
    else if (e.type === 'parenthetical') paren = e.text;
    else if (e.type === 'dialogue' && e.text?.trim()) { beats.push({ i, kind: 'dialogue', speaker, paren, text: e.text.trim() }); paren = ''; }
  });
  return beats;
}

// Which beat a shot covers: its own link, a dialogue line it carries, or (for planned shots) the action it describes
export function beatOfShot(shot, beats) {
  if (shot.beat != null && beats.some((b) => b.i === shot.beat)) return shot.beat;
  for (const l of shot.dialogue || []) { const b = beats.find((x) => x.kind === 'dialogue' && norm(x.text) === norm(l.line)); if (b) return b.i; }
  const w = new Set(words(shot.action));
  if (w.size < 3) return null;
  let best = null, score = 0;
  for (const b of beats) {
    if (b.kind !== 'action') continue;
    const bw = words(b.text);
    const s = bw.filter((x) => w.has(x)).length / Math.max(4, Math.min(bw.length, w.size));
    if (s > score) { score = s; best = b.i; }
  }
  return score >= 0.34 ? best : null;
}

// Shots of a scene in order, each with the beat it covers (shots that match nothing inherit the beat before them)
export function beatCoverage(project, scene) {
  const beats = sceneBeats(scene);
  const shots = project.shots.filter((s) => s.sceneId === scene.id);
  const byBeat = new Map(beats.map((b) => [b.i, []]));
  const order = [];
  let last = -1;
  for (const s of shots) {
    const b = beatOfShot(s, beats);
    const eff = b != null ? b : last;
    if (b != null) { byBeat.get(b)?.push(s); last = Math.max(last, b); }
    order.push({ shot: s, beat: eff });
  }
  return { beats, byBeat, order };
}

// The shot a new shot for this beat goes after (null = first in the scene)
export function shotBeforeBeat(cov, beatI) {
  let prev = null;
  for (const o of cov.order) if (o.beat <= beatI) prev = o.shot;
  return prev;
}

export function beatDuration(beat, lim = { min: 2, max: 15 }) {
  const n = words(beat.text).length + (beat.text.match(/\b\w{1,2}\b/g) || []).length;
  const s = beat.kind === 'dialogue' ? n / 2.6 + 1.2 : n / 3.2 + 1;
  return Math.max(lim.min || 2, Math.min(lim.max || 15, Math.round(s)));
}

const MOVING = /\b(walk|walks|walking|run|runs|running|enter|enters|cross|crosses|move|moves|step|steps|approach|approaches|exit|exits|leave|leaves|head|heads|follow|follows|chase|chases|rush|rushes|storm|storms|pace|paces|stride|strides|race|races|climb|climbs|jump|jumps|drive|drives)\b/i;

// A first draft for a beat: the director changes what they want and adds it
export function draftForBeat(project, scene, beat, { prev = null, first = false, lim } = {}) {
  const d = project.direction;
  const style = CAMERA_STYLES.find((c) => c.id === d.cameraStyle) || CAMERA_STYLES[1];
  const lenses = (LENS_FEEL.find((l) => l.id === d.lensFeel) || LENS_FEEL[1]).lenses;
  const here = Object.keys((prev ? shotLayout(project, prev) : project.layouts[scene.id])?.characters || {});
  const nameOf = (id) => project.bible.characters.find((c) => c.id === id)?.name || '';
  const setup = !prev ? 'same' : beat.kind === 'action' || isOwn(prev) ? 'continue' : 'same';
  const duration = beatDuration(beat, lim);
  if (beat.kind === 'dialogue') {
    const sp = findCharacter(project, beat.speaker || '')?.id;
    const others = here.filter((x) => x !== sp);
    return {
      size: 'MCU', angle: sp && others.length ? 'ots' : 'eye', movement: style.id === 'handheld' ? 'handheld' : 'static', lens: lenses[1] || 50, duration,
      subjects: [sp, others[0]].filter(Boolean), setup,
      action: `${tc(beat.speaker)} speaks${beat.paren ? ` ${beat.paren}` : ''}.`, dialogue: [{ speaker: beat.speaker || '', line: beat.text }],
    };
  }
  const mentioned = here.filter((id) => { const n = nameOf(id); return n && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(beat.text); });
  const subjects = mentioned.length ? mentioned : here.slice(0, 3);
  const ext = scene.intExt?.startsWith('EXT');
  if (first) {
    return {
      size: ext ? 'EWS' : 'WS', angle: ext ? 'high' : 'eye', lens: lenses[0] || 24, duration: Math.max(duration, lim?.min || 4), subjects: here.slice(0, 3), setup,
      movement: style.id === 'locked' ? 'static' : style.id === 'handheld' ? 'handheld' : ext && style.id === 'kinetic' ? 'drone-flyover' : 'crane-down', action: beat.text,
    };
  }
  const moving = MOVING.test(beat.text);
  return {
    size: moving ? 'FS' : subjects.length > 1 ? 'MWS' : 'MS', angle: 'eye', lens: lenses[1] || 35, duration, subjects, setup,
    movement: style.id === 'locked' ? 'static' : style.id === 'handheld' ? 'handheld' : moving ? 'tracking-back' : 'push-in', action: beat.text,
  };
}
