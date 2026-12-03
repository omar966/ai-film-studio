// Continuity checks (local, instant), coverage suggestions and AI shot insertion, scene versions, cost estimates.
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
import { update, getProject, useStore } from '../store.js';
import { runAI } from './run.js';
import { analyzeFrame } from '../three/thumbs.js';
import { planRefs, titleCase } from '../export/promptBuilder.js';
import { normalizeShot, renumberShots, sceneCharacterIds } from '../film/breakdown.js';
import { SHOT_SIZES, ANGLES, MOVEMENTS } from '../film/vocab.js';
import { directionSummary } from './tasks.js';
import { uid } from '../script/parse.js';

export function continuity(project, profile) {
  const out = {};
  const add = (id, kind, text) => (out[id] = out[id] || []).push({ kind, text });
  const max = profile?.limits?.maxDuration, min = profile?.limits?.minDuration;
  let prev = null;
  for (const s of project.shots) {
    if (max && s.duration > max) add(s.id, 'length', `${s.duration}s is over the ${max}s limit`);
    if (min && s.duration < min) add(s.id, 'length', `${s.duration}s is under the ${min}s minimum`);
    if (profile) { const plan = planRefs(project, [s], profile); if (plan.missing.length) add(s.id, 'refs', `No reference image for ${plan.missing.map(titleCase).join(', ')}`); }
    let frame = [];
    try { frame = analyzeFrame(project, s); } catch (_) {}
    const visible = frame.filter((f) => f.visible).map((f) => f.id);
    // over the shoulder / point of view: the second subject is the shoulder we look over or the one whose eyes we use
    for (const sub of ['ots', 'pov'].includes(s.angle) ? (s.subjects || []).slice(0, 1) : s.subjects || []) if (!visible.includes(sub)) { const c = project.bible.characters.find((x) => x.id === sub); if (c) add(s.id, 'frame', `${titleCase(c.name)} is listed but not in frame`); }
    if (prev && prev.shot.sceneId === s.sceneId) {
      // 180-degree rule: two people on screen in both shots swap sides
      const both = frame.filter((f) => f.visible && prev.frame.some((g) => g.visible && g.id === f.id));
      if (both.length >= 2) {
        const [a, b] = both; const pa = prev.frame.find((g) => g.id === a.id), pb = prev.frame.find((g) => g.id === b.id);
        if (Math.sign(a.x - b.x) !== Math.sign(pa.x - pb.x) && Math.abs(a.x - b.x) > 0.2 && Math.abs(pa.x - pb.x) > 0.2)
          add(s.id, 'line', `Crosses the line: ${titleCase(a.name)} and ${titleCase(b.name)} swap sides of the frame after shot ${prev.shot.number}`);
      }
      if (prev.shot.size === s.size && prev.shot.angle === s.angle && JSON.stringify([...(prev.shot.subjects || [])].sort()) === JSON.stringify([...(s.subjects || [])].sort()) && Math.abs(prev.shot.lens - s.lens) < 10)
        add(s.id, 'jump', `Jump-cut risk: same size, angle and subject as shot ${prev.shot.number}`);
    }
    prev = { shot: s, frame };
  }
  return out;
}

const valid = (v, list, d) => (list.some((x) => x.id === v) ? v : d);
export async function aiCoverage(sceneId) {
  const p = getProject(); const scene = p.scenes.find((s) => s.id === sceneId);
  const shots = p.shots.filter((s) => s.sceneId === sceneId);
  const ids = sceneCharacterIds(p, scene); const chars = p.bible.characters.filter((c) => ids.includes(c.id));
  const prompt = `You are a script supervisor and editor reviewing coverage for one scene. Point out what an editor will miss (reaction shots, inserts of important objects, a wide to re-establish geography, close-ups at the emotional peak, cutaways to cover dialogue) and suggest at most 5 shots to add, each placed after an existing shot.

DIRECTION:
${directionSummary(p.direction)}
CHARACTERS: ${chars.map((c) => c.name).join(', ')}
SCENE ${scene.number}: ${scene.heading}
${scene.text.slice(0, 3000)}

CURRENT SHOTS:
${shots.map((s) => `${s.number}: ${s.size} ${s.angle} ${s.movement}, ${s.duration}s, on ${s.subjects.map((id) => p.bible.characters.find((c) => c.id === id)?.name).join('+') || '-'}: ${s.action}${s.dialogue?.length ? ` [lines: ${s.dialogue.map((l) => l.speaker).join(', ')}]` : ''}`).join('\n')}

Return ONLY JSON: {"summary": "one sentence on the coverage", "suggestions": [{"after": "shot number, or START", "why": "short reason", "shot": {"size": "CU", "angle": "eye", "movement": "static", "lens": 85, "duration": 3, "subjects": ["NAME"], "action": "what we see"}}]}`;
  const r = await runAI(prompt, { title: `Coverage: scene ${scene.number}`, json: true });
  return { summary: r.summary || '', suggestions: (r.suggestions || []).filter((x) => x && x.shot) };
}

export function insertShot(sceneId, afterShotId, raw) {
  let id = null;
  update((d) => {
    const sc = d.scenes.find((s) => s.id === sceneId);
    const shot = normalizeShot({ ...raw, size: valid(String(raw.size || '').toUpperCase(), SHOT_SIZES, 'MS'), angle: valid(raw.angle, ANGLES, 'eye'), movement: valid(raw.movement, MOVEMENTS, 'static') }, d, sc);
    id = shot.id;
    let i = afterShotId ? d.shots.findIndex((s) => s.id === afterShotId) + 1 : d.shots.findIndex((s) => s.sceneId === sceneId);
    if (i <= 0 && !afterShotId) i = Math.max(0, d.shots.findIndex((s) => s.sceneId === sceneId));
    d.shots.splice(i < 0 ? d.shots.length : i, 0, shot);
    renumberShots(d);
  });
  return id;
}

export async function aiInsertShot(sceneId, afterShotId, text) {
  const p = getProject(); const scene = p.scenes.find((s) => s.id === sceneId);
  const after = p.shots.find((s) => s.id === afterShotId);
  const prompt = `Design ONE shot to insert into this scene${after ? ` right after shot ${after.number} (${after.size} ${after.angle}: ${after.action})` : ' at the start'}. The director asks for: "${text}".
CHARACTERS: ${p.bible.characters.map((c) => c.name).join(', ')}
SCENE ${scene.number}: ${scene.heading}
${scene.text.slice(0, 2000)}
Sizes ${SHOT_SIZES.map((s) => s.id).join(' ')}; angles ${ANGLES.map((a) => a.id).join(' ')}; moves ${MOVEMENTS.map((m) => m.id).filter((x) => x !== 'keyframed').join(' ')}.
Return ONLY JSON: {"size": "CU", "angle": "eye", "movement": "static", "lens": 85, "duration": 3, "subjects": ["NAME"], "action": "what we see", "dialogue": [{"speaker": "NAME", "line": "..."}], "sound": ""}`;
  const r = await runAI(prompt, { title: `Insert shot in scene ${scene.number}`, json: true });
  return insertShot(sceneId, afterShotId, r);
}

// ---- scene versions
export function saveSnapshot(sceneId, name) {
  update((d) => {
    d.snapshots = d.snapshots || [];
    d.snapshots.push({ id: uid('snap'), sceneId, name: name || `Version ${d.snapshots.filter((x) => x.sceneId === sceneId).length + 1}`, createdAt: new Date().toISOString(), layout: clone(d.layouts[sceneId] || null), shots: clone(d.shots.filter((s) => s.sceneId === sceneId)) });
  });
}
export function restoreSnapshot(id) {
  update((d) => {
    const snap = d.snapshots.find((x) => x.id === id); if (!snap) return;
    // keep a copy of what is there now, so restoring is never destructive
    d.snapshots.push({ id: uid('snap'), sceneId: snap.sceneId, name: `Before restoring "${snap.name}"`, createdAt: new Date().toISOString(), layout: clone(d.layouts[snap.sceneId] || null), shots: clone(d.shots.filter((s) => s.sceneId === snap.sceneId)) });
    if (snap.layout) d.layouts[snap.sceneId] = clone(snap.layout);
    const first = d.shots.findIndex((s) => s.sceneId === snap.sceneId);
    const rest = d.shots.filter((s) => s.sceneId !== snap.sceneId);
    rest.splice(first < 0 ? rest.length : first, 0, ...clone(snap.shots));
    d.shots = rest; renumberShots(d);
  });
}
export const deleteSnapshot = (id) => update((d) => { d.snapshots = (d.snapshots || []).filter((x) => x.id !== id); });

// ---- cost
export function costOf(project, profile, shots = project.shots) {
  const per = Number(profile?.pricing?.perSecond);
  if (!per) return null;
  const secs = shots.reduce((n, s) => n + (s.duration || 0), 0);
  return { total: secs * per, perSecond: per, seconds: secs, currency: profile.pricing.currency || 'USD' };
}
