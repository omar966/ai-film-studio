// High-level AI tasks. Each builds a prompt, runs the user's chosen CLI, and merges the result into the project.
import { runAI } from './run.js';
import { useStore, update, getProject } from '../store.js';
import { LOOKS, CAMERA_STYLES, COVERAGE, PACING, LENS_FEEL, TEXTURES, ASPECTS, GENRES, SHOT_SIZES, ANGLES, MOVEMENTS, lookById } from '../film/vocab.js';
import { POSES } from '../three/rig.js';
import { ENV_PRESETS, LIGHT_SETUPS, buildSetup, heightsOf, locationSet } from '../three/lighting.js';
import { scatterWords } from '../three/scatter.js';
import { describeTerrain, TERRAIN_FEATURES, GROUNDS } from '../three/terrain.js';
import { TOOL_DOCS, sceneState, applyTools } from './sceneTools.js';
import { PROP_TYPES } from '../film/vocab.js';
import { BODY_TYPES, SEGMENTS, dirsOf, toCustom, poseLabel, cleanTwist, twistOf } from '../three/rig.js';
import { HAND_PROPS } from '../three/handProps.js';
import { renderFrame } from '../three/thumbs.js';
import { characterModel } from '../three/world.js';
import { computeCamera as camFor } from '../film/camera.js';
import { photoToPlan } from '../film/photoPlan.js';
import { aiRefineSet } from './setRefine.js';
import { sketchfabReady, searchModels, downloadModel, sketchfabFailure } from './sketchfab.js';
import { generateBackdrop, mediaSettings } from './media.js';
import { canSee } from './run.js';
import { api } from '../api.js';
import { layoutAt } from '../film/anim.js';
import { shotLayout, blockingOf, makeOwn, isOwn } from '../film/setup.js';
import { describeMove } from '../film/camera.js';
import { reframe } from '../film/shotOps.js';
import { mergeBible, heuristicBible, heuristicShots, normalizeShot, setSceneShots, sceneCharacterIds, ensureLayout, recomputeRefSlots } from '../film/breakdown.js';
import { sceneBeats, beatCoverage, shotBeforeBeat } from '../film/beats.js';
import { planFromAI, addPlannedShot, frameShot } from '../film/plan.js';

const scriptBlock = (project, maxChars = 120000) => {
  let out = '';
  for (const s of project.scenes) {
    const block = `\n\n### SCENE ${s.number}: ${s.heading}\n${s.text}`;
    if (out.length + block.length > maxChars) { out += '\n\n[... script truncated ...]'; break; }
    out += block;
  }
  return out.trim();
};

export function directionSummary(d) {
  const look = lookById(d.look);
  return [
    d.genres?.length ? `Genre: ${d.genres.join(', ')}` : '',
    `Look: ${look.name} (${look.prompt})`,
    `Medium/texture: ${(TEXTURES.find((t) => t.id === d.texture) || {}).label || d.texture}; ${d.realism === 'stylized' ? 'stylized' : 'photoreal'}`,
    `Aspect ratio: ${d.aspect}`,
    `Camera personality: ${(CAMERA_STYLES.find((c) => c.id === d.cameraStyle) || {}).label}`,
    `Coverage: ${(COVERAGE.find((c) => c.id === d.coverage) || {}).label} (${(COVERAGE.find((c) => c.id === d.coverage) || {}).hint})`,
    `Pacing: ${(PACING.find((p) => p.id === d.pacing) || {}).label}`,
    `Lens feel: ${(LENS_FEEL.find((l) => l.id === d.lensFeel) || {}).label}`,
    d.era ? `Era / world: ${d.era}` : '',
    d.references ? `Visual references: ${d.references}` : '',
    d.notes ? `Director's notes: ${d.notes}` : '',
  ].filter(Boolean).join('\n');
}

// 1) Suggest a direction from the script
export const moodImages = (p) => (p.direction.refs || []).map((r) => ({ dataUrl: r.dataUrl, label: `${r.role || 'style'} reference` }));

export async function aiSuggestDirection() {
  const p = getProject();
  const imgs = moodImages(p);
  const prompt = `You are an award-winning film director and production designer. ${p.scenes.length ? 'Read this screenplay' : 'Study the reference images'} and propose the overall direction for an AI-generated film.${imgs.length ? `

The director attached ${imgs.length} reference image(s) (style, lighting, color or composition references). Treat them as the strongest guide: match their look, lighting, palette and texture. If none of the preset looks fits them, use "custom" and describe the look in "lookPrompt".` : ''}

Return ONLY a JSON object, no prose, with exactly these keys:
{
  "genres": [up to 3 of: ${GENRES.map((g) => JSON.stringify(g)).join(', ')}],
  "look": one of ${LOOKS.map((l) => `"${l.id}" (${l.name})`).join(', ')}${imgs.length ? ', or "custom"' : ''},
  "lookPrompt": "${imgs.length ? 'prompt keywords describing the visual style, lighting and grade of the references' : 'leave empty'}",
  "envPreset": one of ${ENV_PRESETS.map((e) => `"${e.id}"`).join(', ')} (the lighting environment that best matches),
  "aspect": one of ${ASPECTS.map((a) => `"${a.id}"`).join(', ')},
  "cameraStyle": one of ${CAMERA_STYLES.map((c) => `"${c.id}" (${c.label})`).join(', ')},
  "coverage": one of ${COVERAGE.map((c) => `"${c.id}"`).join(', ')},
  "pacing": one of ${PACING.map((c) => `"${c.id}"`).join(', ')},
  "lensFeel": one of ${LENS_FEEL.map((c) => `"${c.id}"`).join(', ')},
  "texture": one of ${TEXTURES.map((c) => `"${c.id}"`).join(', ')},
  "realism": "photoreal" or "stylized",
  "era": "short description of period and world",
  "references": "2-4 visual reference ideas (films, photographers, painters) described in words",
  "notes": "3-5 sentences of directing intent: tone, how the camera should feel, color, sound",
  "why": "one sentence explaining the choice"
}

SCREENPLAY:
${scriptBlock(p, 60000)}`;
  const r = await runAI(prompt, { title: imgs.length ? 'Direction from your references' : 'Suggest direction', json: true, images: imgs });
  update((d) => {
    const dir = d.direction;
    const valid = (v, list) => list.some((x) => (x.id || x) === v);
    if (r.look === 'custom' && dir.palette?.length) dir.look = 'custom';
    if (r.lookPrompt) dir.customLookPrompt = String(r.lookPrompt);
    if (ENV_PRESETS.some((e) => e.id === r.envPreset)) dir.envPreset = r.envPreset;
    if (Array.isArray(r.genres)) dir.genres = r.genres.filter((g) => GENRES.includes(g));
    for (const [k, list] of [['look', LOOKS], ['aspect', ASPECTS], ['cameraStyle', CAMERA_STYLES], ['coverage', COVERAGE], ['pacing', PACING], ['lensFeel', LENS_FEEL], ['texture', TEXTURES]]) if (valid(r[k], list)) dir[k] = r[k];
    if (r.realism === 'stylized' || r.realism === 'photoreal') dir.realism = r.realism;
    for (const k of ['era', 'references', 'notes']) if (r[k]) dir[k] = String(r[k]);
    dir.answered = true;
  });
  return r.why || '';
}

// 2) Story bible
export function quickBible() {
  update((d) => { mergeBible(d, heuristicBible(d)); });
}

export async function aiBible() {
  const p = getProject();
  const prompt = `You are a script supervisor and costume designer doing a pre-production breakdown for an AI-generated film.

Read the screenplay and list every character, every location and each character's costumes (outfit changes).
Return ONLY JSON, no prose:
{
  "characters": [{
    "name": "NAME exactly as written in the character cues, uppercase",
    "aliases": ["other names used for them"],
    "role": "lead" | "supporting" | "minor" | "extra",
    "age": "e.g. early 30s",
    "gender": "female" | "male" | "" (only if the script makes it clear),
    "description": "visual description for consistent AI generation: age, ethnicity if stated, build, face, hair, distinctive features. No clothing.",
    "scenes": [scene numbers where they appear],
    "costumes": [{"name": "short outfit name", "description": "garments, colors, materials, condition, accessories", "scenes": [scene numbers]}]
  }],
  "locations": [{
    "name": "LOCATION exactly as in the scene headings (without INT/EXT and time of day)",
    "intExt": "INT" | "EXT",
    "description": "visual description: architecture, materials, set dressing, atmosphere",
    "scenes": [scene numbers]
  }]
}
Invent tasteful, specific visual details that fit this direction when the script does not state them:
${directionSummary(p.direction)}

SCREENPLAY:
${scriptBlock(p)}`;
  const r = await runAI(prompt, { title: 'Story bible: characters, locations, costumes', json: true });
  update((d) => { mergeBible(d, heuristicBible(d)); mergeBible(d, r); });
}

// 3) Shot lists
const platformLimits = () => {
  const st = useStore.getState();
  const pf = st.platforms.find((x) => x.id === st.project.platformId);
  return { min: pf?.limits?.minDuration || 4, max: pf?.limits?.maxDuration || 15, name: pf?.name || 'the video model' };
};

export function quickShots(sceneId) {
  const lim = platformLimits();
  update((d) => {
    if (!d.bible.characters.length && !d.bible.locations.length) mergeBible(d, heuristicBible(d));
    const scenes = sceneId ? d.scenes.filter((s) => s.id === sceneId) : d.scenes;
    for (const sc of scenes) { ensureLayout(d, sc); setSceneShots(d, sc.id, heuristicShots(d, sc, lim)); }
    recomputeRefSlots(d);
  });
}

// Shot planning with blocking: every shot says whether it is the same moment from a new angle, continues the action,
// or is a new setup, where people start and where they move. That is what lets shots carry real action.
const PLAN_JSON = `"beat": 0, "setup": "same", "size": "MS", "angle": "eye", "movement": "static", "lens": 35, "duration": 5, "subjects": ["NAME"], "action": "what visibly happens, present tense, concrete and filmable", "dialogue": [{"speaker": "NAME", "line": "exact line"}], "blocking": [], "moves": [], "sound": "ambience and effects", "notes": "the directing intent"`;
function planRules(p, scene) {
  return `SETUP of each shot (this is what makes real action possible, not only new camera angles):
- "same": the same moment seen from another camera angle (coverage). People stay where the scene blocking has them.
- "continue": the action moves on: people start where they were at the end of the previous shot.
- "new": a different moment: give everyone who is in the shot their START position in "blocking".
Whenever people move, enter, leave, sit down, stand up, fight, run or change place, use "continue" or "new" and describe it with "moves".
WORLD: metres seen from above; x to the right, y up, z toward the audience. ${roomText(p, scene)} Heights: ${p.bible.characters.map((c) => `${c.name} ${(heightsOf(p)[c.id] || 1.75).toFixed(2)} m`).join(', ')}.
FACING: degrees (0 = toward +z, 90 = toward +x, -90 = toward -x, 180 = toward -z) or the NAME of the person they look at.
POSES: ${POSES.map((x) => x.id).join(', ')}
"blocking": [{"name": "NAME", "x": 0, "z": 0, "facing": 0, "pose": "stand"}] start positions ("new": everyone in the shot; "continue": only who enters or changes; "same": leave it empty, except in the first shot of the scene, where it places everyone).
"moves": [{"name": "NAME", "x": 1.5, "z": -2, "facing": "OTHER NAME", "pose": "sit", "gait": "walk"}] who moves or changes pose DURING the shot, where they end up and the pose they end in ("gait": walk or run).
Allowed: size ${SHOT_SIZES.map((x) => x.id).join(' ')} · angle ${ANGLES.map((x) => x.id).join(' ')} · movement ${MOVEMENTS.map((x) => x.id).join(' ')} · lens 14-200 mm. Subjects: the character the shot is about first (for "ots": the one we look at, then the shoulder we look over).`;
}
const poseName = (c) => (typeof c.pose === 'object' ? c.pose?.ground || 'custom' : c.pose || 'stand');
function blockingNow(p, scene) {
  const L = p.layouts[scene.id] || { characters: {} };
  return Object.entries(L.characters || {}).map(([id, c]) => {
    const ch = p.bible.characters.find((x) => x.id === id);
    return ch ? `${ch.name} at x=${(+c.x).toFixed(1)} z=${(+c.z).toFixed(1)} facing=${Math.round(((c.rot || 0) * 180) / Math.PI)} pose=${poseName(c)}` : null;
  }).filter(Boolean).join('; ') || 'nobody placed yet';
}
const setupName = (s) => (isOwn(s) ? (s.blocking?.from === 'prev' ? 'continue' : 'new') : 'same');
const shotsText = (shots) => shots.map((s) => `${s.number} [${setupName(s)}] ${s.size} ${s.angle} ${s.movement} ${s.lens}mm ${s.duration}s: ${s.action || ''}${(s.dialogue || []).length ? ` (lines: ${s.dialogue.map((l) => `${l.speaker}: ${l.line}`).join(' / ')})` : ''}`).join('\n') || 'none yet';
const beatsText = (beats, cov) => beats.map((b) => `[${b.i}] ${b.kind === 'dialogue' ? `${b.speaker}${b.paren ? ` ${b.paren}` : ''}: "${b.text}"` : b.text}${cov ? `  -> ${(cov.byBeat.get(b.i) || []).map((s) => s.number).join(', ') || 'NOT COVERED YET'}` : ''}`).join('\n');
function castText(p, scene) {
  const ids = sceneCharacterIds(p, scene);
  return p.bible.characters.filter((c) => ids.includes(c.id) || c.role === 'lead').map((c) => `- ${c.name} (${c.role || 'role unknown'}): ${c.description || 'no description'}`).join('\n') || '- none known';
}

// Plans from the AI into the scene: each shot after the one before it, so "continue" picks up where that one ends
function addPlans(d, sc, list) {
  const real = new Set(sceneBeats(sc).map((x) => x.i));
  let prev = null;
  for (const raw of list) {
    // a beat number the scene does not have is dropped: the shot just follows the one before it
    const b = raw.beat == null || raw.beat === '' ? NaN : Number(raw.beat);
    const ok = real.has(b);
    if (ok) prev = shotBeforeBeat(beatCoverage(d, sc), b);
    const { beat: _beat, ...rest } = raw;
    const plan = planFromAI(d, sc, ok ? raw : rest, prev);
    if (ok) plan.beat = b;
    prev = addPlannedShot(d, sc, plan, prev?.id || null);
  }
}

export async function aiShots(sceneId) {
  await ensureLocationSets([sceneId]);
  const p = getProject();
  const scene = p.scenes.find((s) => s.id === sceneId);
  const lim = platformLimits();
  const cov = COVERAGE.find((c) => c.id === p.direction.coverage) || COVERAGE[1];
  const beats = sceneBeats(scene);
  const prompt = `You are a film director and cinematographer planning the shots of one scene of an AI-generated film. Each shot will be generated as a separate ${lim.min}-${lim.max} second clip by ${lim.name}.

DIRECTION
${directionSummary(p.direction)}
${focusText(p, scene)}
CHARACTERS
${castText(p, scene)}

Plan up to ${cov.max} shots that cover the scene in story order. Every line of dialogue must appear in exactly one shot. Use cinematic grammar: establish, then move closer as tension rises, motivate camera moves, use reaction shots and inserts when meaningful. Let the action play: people move, enter, sit, cross the room; do not film everything as one frozen moment.

${planRules(p, scene)}
SCENE BLOCKING NOW: ${blockingNow(p, scene)}

THE SCENE, cut into beats (the number in brackets is the beat each shot covers):
${beatsText(beats)}

Return ONLY JSON:
{"shots": [{${PLAN_JSON}}]}

SCENE ${scene.number}: ${scene.heading}
${scene.text}`;
  const r = await runAI(prompt, { title: `Shot list: scene ${scene.number}`, json: true, images: blockingImages(p, sceneId, null).slice(0, 2) });
  const list = Array.isArray(r) ? r : r.shots || [];
  if (!list.length) throw new Error('The AI returned no shots.');
  update((d) => {
    const sc = d.scenes.find((s) => s.id === sceneId);
    ensureLayout(d, sc);
    setSceneShots(d, sceneId, []);
    addPlans(d, sc, list);
    recomputeRefSlots(d);
  });
}

// Shot-by-shot directing: three different ways to shoot one beat (the director picks one and changes what they like)
export async function aiBeatIdeas(sceneId, beatI, prevShotId = null) {
  await ensureLocationSets([sceneId]);
  const p = getProject();
  const scene = p.scenes.find((s) => s.id === sceneId);
  const beats = sceneBeats(scene);
  const beat = beats.find((b) => b.i === beatI);
  if (!beat) throw new Error('That moment is not in the scene any more.');
  const prev = prevShotId ? p.shots.find((s) => s.id === prevShotId) : null;
  const lim = platformLimits();
  const prompt = `You are a film director helping another director cover ONE moment (beat) of a scene of an AI-generated film. Each shot becomes a ${lim.min}-${lim.max} second clip made by ${lim.name}.

DIRECTION
${directionSummary(p.direction)}
${focusText(p, scene)}
CHARACTERS
${castText(p, scene)}

SCENE ${scene.number}: ${scene.heading}
${beatsText(beats, beatCoverage(p, scene))}

SHOTS ALREADY IN THIS SCENE:
${shotsText(p.shots.filter((s) => s.sceneId === sceneId))}

THE BEAT TO COVER NOW: [${beat.i}] ${beat.kind === 'dialogue' ? `${beat.speaker}${beat.paren ? ` ${beat.paren}` : ''}: "${beat.text}"` : beat.text}
THE NEW SHOT COMES RIGHT AFTER: ${prev ? `shot ${prev.number} (${prev.size} ${prev.angle} ${prev.movement}: ${prev.action || ''})` : 'nothing: it opens the scene'}
SCENE BLOCKING NOW: ${blockingNow(p, scene)}

${planRules(p, scene)}

Give 3 clearly different ways to shoot this beat as ONE shot each (for example a fluid take with movement, classic coverage, a bold choice). Keep continuity with the shot before it.${beat.kind === 'dialogue' ? ' Each must carry the line of dialogue exactly.' : ''}
Return ONLY JSON: {"ideas": [{"title": "3-6 word name", ${PLAN_JSON}}]}`;
  const r = await runAI(prompt, { title: `Ideas: scene ${scene.number}, beat ${beats.indexOf(beat) + 1}`, json: true, images: blockingImages(p, sceneId, null).slice(0, 2) });
  const list = Array.isArray(r) ? r : r.ideas || [];
  if (!list.length) throw new Error('The AI returned no ideas.');
  return list.slice(0, 4).map((raw) => ({ title: raw.title || '', notes: raw.notes || '', plan: { ...planFromAI(p, scene, raw, prev), beat: beatI } }));
}

// Shot-by-shot directing: the AI covers the beats that have no shot yet (from a beat on), keeping your shots as they are
export async function aiDirectRemaining(sceneId, { fromBeat = -1 } = {}) {
  await ensureLocationSets([sceneId]);
  const p = getProject();
  const scene = p.scenes.find((s) => s.id === sceneId);
  const cov = beatCoverage(p, scene);
  const todo = cov.beats.filter((b) => b.i >= fromBeat && !(cov.byBeat.get(b.i) || []).length);
  if (!todo.length) return 0;
  const lim = platformLimits();
  const prompt = `You are a film director finishing the shot plan of one scene of an AI-generated film. The director has shot some beats already; plan shots for the beats marked NOT COVERED YET (one or more shots each), matching the style and continuity of the existing shots. Each shot becomes a ${lim.min}-${lim.max} second clip made by ${lim.name}.

DIRECTION
${directionSummary(p.direction)}
${focusText(p, scene)}
CHARACTERS
${castText(p, scene)}

SCENE ${scene.number}: ${scene.heading}, cut into beats (-> the shots that cover each one):
${beatsText(cov.beats, cov)}

EXISTING SHOTS, in order:
${shotsText(p.shots.filter((s) => s.sceneId === sceneId))}

SCENE BLOCKING NOW: ${blockingNow(p, scene)}

${planRules(p, scene)}

Plan shots ONLY for these beats: ${todo.map((b) => b.i).join(', ')}. Every line of dialogue in them must appear in exactly one shot. Give each shot the "beat" it covers, in story order.
Return ONLY JSON: {"shots": [{${PLAN_JSON}}]}`;
  const r = await runAI(prompt, { title: `Direct the rest of scene ${scene.number}`, json: true, images: blockingImages(p, sceneId, null).slice(0, 2) });
  const list = (Array.isArray(r) ? r : r.shots || []).filter((x) => todo.some((b) => b.i === Number(x.beat)));
  if (!list.length) throw new Error('The AI returned no shots for the open beats.');
  list.sort((a, b) => Number(a.beat) - Number(b.beat));
  update((d) => {
    const sc = d.scenes.find((s) => s.id === sceneId);
    ensureLayout(d, sc);
    addPlans(d, sc, list);
    recomputeRefSlots(d);
  });
  return list.length;
}

// 4) AI-written final prompts for a batch of items (rule-based drafts are the input)
export async function aiPolishPrompts(items, profile) {
  const p = getProject();
  const prompt = `You write prompts for the AI video model "${profile.name}". Rewrite each draft below into the best possible final prompt for this model.

MODEL GUIDE
${profile.guide || ''}

RULES
- Keep every reference tag (like ${profile.references?.imageTag?.replace('{n}', '1') || '@Image1'}) exactly as written and attached to the same character, outfit or place.
- Keep all dialogue lines word-for-word.
- Keep the shot size, angle, lens and camera movement. Make the action vivid, concrete and filmable.
- Stay under ${profile.limits?.maxPromptChars || 2000} characters per prompt.
- Overall direction of the film:
${directionSummary(p.direction)}

Return ONLY JSON: {"prompts": [{"key": "same key as the draft", "prompt": "final prompt text"}]}

DRAFTS
${items.map((it) => `--- key: ${it.key}\n${it.text}`).join('\n\n')}`;
  const r = await runAI(prompt, { title: `Write ${items.length} prompt(s) for ${profile.name}`, json: true });
  const out = {};
  for (const x of r.prompts || []) {
    const src = items.find((it) => it.key === x?.key);
    if (src && x.prompt) out[`${profile.id}|${src.key}`] = { text: String(x.prompt).trim(), base: src.text };
  }
  update((d) => { d.aiPrompts = { ...(d.aiPrompts || {}), ...out }; });
  return out;
}

// 5) Create or update a platform profile (the platform "skill")
export async function aiPlatformProfile({ name, base, mode }) {
  const prompt = `You maintain prompt-format profiles for AI video generation models inside a film pre-production app.
${mode === 'update'
    ? `Update this profile for "${base.name}" so it matches the model's CURRENT capabilities and the official prompting guide. If you can search the web, check the official documentation first. Keep the same "id".`
    : `Create a new profile for the AI video model "${name}". If you can search the web, read its official documentation and prompting guide first. Use a short lowercase "id" with no spaces.`}

The profile is JSON with this exact shape (the example is the current ${base.name} profile):
${JSON.stringify(stripMeta(base), null, 2)}

Field meanings:
- limits: real duration options in seconds, max reference images/videos/audio per generation, max prompt characters, supported aspect ratios and resolutions.
- features: what the model supports (multiShot = several shots in one generation, nativeAudio = generates sound and dialogue).
- references.imageTag: the exact syntax the model uses to refer to uploaded reference images in the prompt; {n} is the number. If the model has no tag syntax, use a plain phrase like "reference image {n}".
- template / multiShot: prompt layout. Placeholders available: {{refs_header}} {{cast}} (multiShot header only) {{size}} {{angle}} {{lens}} {{subjects}} {{action}} {{setting}} {{composition}} {{camera}} {{lighting}} {{style}} {{dialogue}} {{sound}} {{duration}} {{aspect}} {{time}}; multiShot also has {{start}} {{end}} {{index}} {{total}}.
- vocab: the camera wording this model understands best for each shot size, angle and movement id (keep all the ids).
- guide: markdown best-practice notes for writing prompts for this model.

Return ONLY the complete JSON profile, with "updatedAt" set to today's date.`;
  const r = await runAI(prompt, { title: mode === 'update' ? `Update profile: ${base.name}` : `Create profile: ${name}`, json: true });
  if (!r.id || !r.name || !r.template) throw new Error('The AI returned an incomplete profile.');
  r.id = String(r.id).toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
  return r;
}

const stripMeta = (p) => { const { _source, _builtin, ...rest } = p; return rest; };

// Run a list of async tasks one after another, reporting errors without stopping.
// Prepare my film: the story bible, then a first-draft shot plan for every scene (sets are built on the way),
// in the background with a progress line in the status bar. The director then refines shot by shot.
export async function prepareFilm() {
  const st = useStore.getState();
  if (st.preparing) return 0;
  const id = `job_prep_${Date.now()}`;
  useStore.setState({ preparing: true });
  st.addJob({ id, title: 'Preparing your film', provider: 'AI', status: 'running', started: Date.now() });
  const step = (t) => useStore.getState().patchJob(id, { title: `Preparing your film: ${t}` });
  const before = getProject().shots.length;
  try {
    const p0 = getProject();
    if (!p0.bible.characters.length || !p0.bible.locations.length) { step('reading the story'); await aiBible(); }
    const scenes = getProject().scenes;
    for (const [k, sc] of scenes.entries()) {
      step(`scene ${k + 1} of ${scenes.length} (sets, blocking and shots)`);
      try { await aiDirectRemaining(sc.id); } catch (e) { if (/not installed|No AI engine|Cancelled|usage limit|log in/i.test(e.message)) throw e; useStore.getState().toast(`Scene ${sc.number}: ${e.message}`, 'error'); }
    }
    useStore.getState().removeJob(id);
    return getProject().shots.length - before;
  } catch (e) {
    useStore.getState().patchJob(id, { status: 'error', error: e.message }); setTimeout(() => useStore.getState().removeJob(id), 9000);
    throw e;
  } finally { useStore.setState({ preparing: false }); }
}

export async function runSequential(tasks, onError) {
  for (const t of tasks) {
    try { await t(); } catch (e) { onError?.(e); if (/not installed|No AI engine|Cancelled/.test(e.message)) break; }
  }
}

// 6) AI blocking: place characters (with poses) and props for a scene
export async function aiBlocking(sceneId, library = [], shotId = null) {
  await ensureLocationSets([sceneId]);
  const sfOk = await sketchfabReady();
  const p = getProject();
  const images = blockingImages(p, sceneId, shotId);
  const scene = p.scenes.find((s) => s.id === sceneId);
  const ids = sceneCharacterIds(p, scene);
  const chars = p.bible.characters.filter((c) => ids.includes(c.id));
  const loc = p.bible.locations.find((l) => l.id === scene.locationId);
  const sets = library.filter((m) => m.kind === 'set');
  const prompt = `You are a film director blocking a scene on a 3D set for previsualisation.

Coordinates are metres seen from above: x goes to the right, z comes toward the audience/main camera. ${roomText(p, scene)}
Facing: "facing" is the direction a person or prop faces in degrees, 0 = toward +z (the audience), 90 = toward +x, -90 = toward -x, 180 = toward -z. Instead of a number you may give the NAME of the character they look at.

Characters in this scene:
${chars.map((c) => `- ${c.name}${c.description ? `: ${c.description}` : ''}`).join('\n') || '- none'}
Location: ${scene.heading}${loc?.description ? ` - ${loc.description}` : ''}
Poses available: ${POSES.map((x) => x.id).join(', ')}
Prop types available: table, chair, sofa, bed, door, window, wall, box, car, tree, lamp, pillar${sets.length ? `, and these 3D models (use type "model" with "model": name): ${sets.map((m) => `"${m.name}"`).join(', ')}` : ''}

${focusText(p, scene)}${images.length ? `Reference images are attached (location photos and/or a reference frame). Match the layout of the place in them: where walls, doors, furniture and windows are, and where people stand in the reference frame.

` : ''}${sfOk ? 'If the action needs a specific object that is not in the set (a rowing boat, a wood stove, a motorbike), you may add it as {"type": "sketchfab", "query": "rowing boat", "x": 0, "z": 0, "facing": 0, "size": longest side in metres}: the app fetches a free 3D model for it. At most 3.\n\n' : ''}Block the scene at its key moment: place every character with a pose that fits the action, and add the props and set dressing the action needs (furniture people sit at, doors they enter through, cars they lean on). Keep people at least 0.6 m apart unless touching.

Return ONLY JSON:
{"characters": [{"name": "NAME", "x": 0, "z": 0, "facing": 0, "pose": "stand"}], "props": [{"type": "table", "x": 0, "z": 0, "facing": 0, "model": null}], "notes": "one sentence about the staging"}

SCENE ${scene.number}: ${scene.heading}
${scene.text}`;
  const r = await runAI(prompt, { title: `Blocking: scene ${scene.number}`, json: true, images });
  // fetch requested Sketchfab models before placing them
  const fetched = [];
  if (sfOk) for (const pr of (r.props || []).filter((x) => x.type === 'sketchfab' && x.query).slice(0, 3)) {
    try { const res = await searchModels(String(pr.query), { count: 4, maxFaces: 150000 }); if (res[0]) { const meta = await downloadModel(res[0], 'set'); fetched.push({ ...pr, modelId: meta.id, label: res[0].name }); } }
    catch (e) { const f = sketchfabFailure(e); useStore.getState().toast(f.fatal ? `Sketchfab is not reachable (${f.text}). Using simple blocks.` : `Sketchfab "${pr.query}": ${f.text}`, 'error'); if (f.fatal) break; }
  }
  update((d) => {
    const sc = d.scenes.find((s) => s.id === sceneId);
    ensureLayout(d, sc);
    const L = d.layouts[sceneId];
    const placed = {};
    for (const c of r.characters || []) {
      const ch = d.bible.characters.find((x) => x.name.toUpperCase() === String(c.name || '').toUpperCase());
      if (!ch) continue;
      placed[ch.id] = { x: +Number(c.x || 0).toFixed(2), z: +Number(c.z || 0).toFixed(2), face: c.facing, pose: POSES.some((x) => x.id === c.pose) ? c.pose : 'stand' };
    }
    for (const [id, c] of Object.entries(placed)) {
      let rot = 0;
      if (typeof c.face === 'number' || /^-?\d/.test(String(c.face))) rot = (Number(c.face) * Math.PI) / 180;
      else {
        const tgt = Object.entries(placed).find(([oid]) => d.bible.characters.find((x) => x.id === oid)?.name.toUpperCase() === String(c.face).toUpperCase());
        if (tgt) rot = Math.atan2(tgt[1].x - c.x, tgt[1].z - c.z);
      }
      L.characters[id] = { x: c.x, z: c.z, rot: +rot.toFixed(4), pose: c.pose };
    }
    if (Array.isArray(r.props)) {
      const types = ['table', 'chair', 'sofa', 'bed', 'door', 'window', 'wall', 'box', 'car', 'tree', 'lamp', 'pillar'];
      L.props = (L.props || []).filter((x) => x.type === 'model' && !x.ai);
      for (const pr of r.props) {
        const rot = +((Number(pr.facing) || 0) * Math.PI / 180).toFixed(4);
        const base = { id: Math.random().toString(36).slice(2, 9), x: +Number(pr.x || 0).toFixed(2), z: +Number(pr.z || 0).toFixed(2), rot, scale: 1, ai: true };
        if (pr.type === 'model') { const m = sets.find((x) => x.name === pr.model); if (m) L.props.push({ ...base, type: 'model', modelId: m.id, size: 1.5 }); }
        else if (pr.type === 'sketchfab') { const f = fetched.find((x) => x.query === pr.query && x.x === pr.x); if (f) L.props.push({ ...base, type: 'model', modelId: f.modelId, size: Math.max(0.2, Number(pr.size) || 1.5), label: f.label }); }
        else if (types.includes(pr.type)) L.props.push({ ...base, type: pr.type });
      }
    }
    L.blockedBy = 'ai';
    for (const s of d.shots.filter((x) => x.sceneId === sceneId)) reframe(d, s);
  });
  return r.notes || '';
}

function focusText(p, scene) {
  const loc = p.bible.locations.find((l) => l.id === scene.locationId);
  const notes = [loc?.focus && `About this location: ${loc.focus}`, p.layouts[scene.id]?.notes && `For this scene: ${p.layouts[scene.id].notes}`].filter(Boolean);
  return notes.length ? `\nWHAT THE DIRECTOR SAYS MATTERS (top priority, follow it):\n${notes.join('\n')}\n` : '';
}

function roomText(p, scene) {
  const set = locationSet(p, scene.id);
  const fixed = (set?.props || []).map((x) => `${x.type === 'custom' ? `${x.label || 'structure'} (${x.foot ? `${x.foot[0]} x ${x.foot[1]} m` : 'built'}${x.foot?.[2] ? `, ${x.foot[2]} m tall` : ''})` : x.label ? `${x.label} (${x.type})` : x.type} at x=${x.x} z=${x.z}`).join('; ');
  const room = scene.intExt.startsWith('EXT') ? `This is an exterior; keep the action within about 15 m of the origin.${set?.scatter?.length ? ` Scattered there: ${set.scatter.map(scatterWords).join('; ')}.` : ''}${set?.terrain ? ` Terrain: ${describeTerrain(set.terrain)}. Keep people on dry, walkable ground (never in water or over a cliff edge unless the scene says so).` : ''}`
    : `This is an interior room ${set?.room?.w || 14} m wide x ${set?.room?.d || 14} m deep centred on the origin (walls at x = ±${(set?.room?.w || 14) / 2} and z = -${(set?.room?.d || 14) / 2}); keep the action inside it.`;
  return `${room}${fixed ? ` The location's built set (fixed, do not add these again): ${fixed}.` : ''}`;
}

function blockingImages(p, sceneId, shotId) {
  const scene = p.scenes.find((s) => s.id === sceneId);
  const loc = p.bible.locations.find((l) => l.id === scene?.locationId);
  const imgs = (loc?.refs || []).slice(0, 3).map((r) => ({ dataUrl: r.dataUrl, label: `location reference: ${loc.name}` }));
  const shot = p.shots.find((s) => s.id === shotId);
  if (shot?.refImage) imgs.unshift({ dataUrl: shot.refImage.dataUrl, label: 'reference frame for this shot: match its framing, blocking and lighting' });
  return imgs;
}

// 7) Direct a shot with words: blocking, character animation, camera and lighting from a description
export async function aiDirectShot(shotId, text, library = []) {
  const p0 = getProject();
  await ensureLocationSets([p0.shots.find((s) => s.id === shotId)?.sceneId]);
  const p = getProject();
  const shot = p.shots.find((s) => s.id === shotId);
  const scene = p.scenes.find((s) => s.id === shot.sceneId);
  const layout = shotLayout(p, shot);
  const L0 = layoutAt(layout, shot, 0);
  const chars = Object.entries(L0.characters || {}).map(([id, c]) => ({ ...c, ch: p.bible.characters.find((x) => x.id === id) })).filter((c) => c.ch);
  const others = p.bible.characters.filter((c) => !chars.some((x) => x.ch.id === c.id));
  const images = [...blockingImages(p, scene.id, shotId), ...moodImages(p).slice(0, 2)];
  const pf = useStore.getState().platforms.find((x) => x.id === p.platformId);
  const prompt = `You are a film director and cinematographer working in a 3D previsualisation tool. Turn the director's description into blocking, character animation, camera and lighting for ONE shot.

DIRECTOR SAYS: "${text}"
${focusText(p, scene)}

WORLD: metres seen from above; x to the right, y up, z toward the audience. ${roomText(p, scene)} Character heights: ${p.bible.characters.map((c) => `${c.name} ${(heightsOf(p)[c.id] || 1.75).toFixed(2)} m`).join(', ')}.
Facing in degrees: 0 = toward +z, 90 = toward +x, -90 = toward -x, 180 = toward -z, or the NAME of who they look at.
Scene ${scene.number}: ${scene.heading}
${scene.text.slice(0, 2500)}

CURRENT SHOT ${shot.number}: ${shot.size} ${shot.angle} ${shot.movement} ${shot.lens}mm, ${shot.duration}s. Action: ${shot.action || '-'}
SETUP: ${isOwn(shot) ? 'this shot has its OWN blocking' : 'this shot SHARES the scene blocking with other shots'}. If the description is a new action (people somewhere else or doing something else), answer "setup": "own" (or "continue" to start from where the previous shot ended) so the other shots keep their blocking; answer "shared" only for a new camera angle on the same moment.
CHARACTERS PLACED: ${chars.map((c) => `${c.ch.name} at x=${c.x.toFixed(1)} z=${c.z.toFixed(1)} facing=${Math.round((c.rot * 180) / Math.PI)} pose=${typeof c.pose === 'object' ? c.pose.ground : c.pose || 'stand'}`).join('; ') || 'none'}
OTHER CHARACTERS (can be added): ${others.map((c) => c.name).join(', ') || 'none'}
PROPS: ${(layout.props || []).map((x) => `${x.type}${x.modelId ? '(' + (library.find((m) => m.id === x.modelId)?.name || 'model') + ')' : ''} at x=${x.x} z=${x.z}`).join('; ') || 'none'}
POSES: ${POSES.map((x) => x.id).join(', ')} (use "walk" or "run" while a character travels between keys)
SHOT SIZES: EWS WS FS MWS MS MCU CU ECU INS · ANGLES: eye low high overhead dutch ots pov aerial · MOVES: static push-in pull-out pan-left pan-right tilt-up tilt-down truck-left truck-right tracking-forward tracking-back orbit-left orbit-right crane-up crane-down zoom-in zoom-out dolly-zoom handheld whip-pan drone-flyover
LIGHT SETUPS: ${LIGHT_SETUPS.map((x) => x.id).join(', ')} · ENVIRONMENTS: ${ENV_PRESETS.map((x) => x.id).join(', ')}
DURATION: ${pf?.limits?.minDuration || 2}-${pf?.limits?.maxDuration || 15} seconds
${images.length ? 'Reference images are attached; match them where relevant.\n' : ''}
Time "t" is normalised: 0 = start of the shot, 1 = end. Give each moving character keys at the start and the end, and extra keys where they stop, turn or change pose. Use camera_keys only for moves the presets can't express (otherwise leave it empty and pick size/angle/movement).

Return ONLY JSON:
{
  "setup": "shared" | "own" | "continue",
  "shot": {"size": "MS", "angle": "eye", "movement": "push-in", "lens": 35, "duration": 6, "subjects": ["NAME"], "action": "what happens, present tense"},
  "characters": [{"name": "NAME", "keys": [{"t": 0, "x": 0, "z": 0, "facing": 0, "pose": "walk"}, {"t": 1, "x": 1, "z": 0, "facing": "OTHER", "pose": "sit"}]}],
  "camera_keys": [{"t": 0, "pos": [0, 1.6, 4], "target": [0, 1.4, 0], "lens": 35}],
  "props": [{"type": "chair", "x": 0, "z": 0, "facing": 0}],
  "lighting": {"setup": "three-point", "environment": "look"},
  "notes": "one sentence"
}`;
  const r = await runAI(prompt, { title: `Direct shot ${shot.number}`, json: true, images });
  const faceOf = (k, keysByName) => {
    if (typeof k.facing === 'number' || /^-?\d/.test(String(k.facing))) return (Number(k.facing) * Math.PI) / 180;
    const other = keysByName[String(k.facing || '').toUpperCase()];
    if (other) return Math.atan2(other.x - k.x, other.z - k.z);
    return null;
  };
  update((d) => {
    const s = d.shots.find((x) => x.id === shotId);
    const sc = d.scenes.find((x) => x.id === s.sceneId);
    if (r.setup === 'own' || r.setup === 'continue') makeOwn(d, s, r.setup === 'continue' ? 'prev' : 'scene');
    const SceneL = d.layouts[sc.id] || (d.layouts[sc.id] = { characters: {}, props: [] });
    const Lay = blockingOf(d, s);
    const sh = r.shot || {};
    for (const k of ['size', 'angle', 'movement', 'action']) if (sh[k]) s[k] = sh[k];
    if (Number(sh.lens)) s.lens = Number(sh.lens);
    if (Number(sh.duration)) s.duration = Math.round(Number(sh.duration));
    // characters and their keys
    const byName = {};
    for (const c of r.characters || []) { const k0 = (c.keys || [])[0]; if (k0) byName[String(c.name).toUpperCase()] = k0; }
    s.anim = s.anim || {};
    for (const c of r.characters || []) {
      const ch = d.bible.characters.find((x) => x.name.toUpperCase() === String(c.name || '').toUpperCase());
      if (!ch || !Array.isArray(c.keys) || !c.keys.length) continue;
      const keys = c.keys.map((k) => {
        const rot = faceOf(k, byName);
        return { t: Math.max(0, Math.min(1, Number(k.t) || 0)), x: +Number(k.x || 0).toFixed(2), z: +Number(k.z || 0).toFixed(2), rot: rot == null ? 0 : +rot.toFixed(4), pose: POSES.some((x) => x.id === k.pose) ? k.pose : 'stand' };
      }).sort((a, b) => a.t - b.t);
      if (!Lay.characters[ch.id]) Lay.characters[ch.id] = { x: keys[0].x, z: keys[0].z, rot: keys[0].rot, pose: keys[0].pose };
      if (keys.length === 1) { Lay.characters[ch.id] = { ...Lay.characters[ch.id], ...keys[0] }; delete Lay.characters[ch.id].t; delete s.anim[ch.id]; }
      else s.anim[ch.id] = keys;
    }
    if (Array.isArray(sh.subjects)) s.subjects = sh.subjects.map((n) => d.bible.characters.find((c) => c.name.toUpperCase() === String(n).toUpperCase())?.id).filter(Boolean);
    for (const pr of r.props || []) {
      const types = ['table', 'chair', 'sofa', 'bed', 'door', 'window', 'wall', 'box', 'car', 'tree', 'lamp', 'pillar'];
      if (types.includes(pr.type)) Lay.props.push({ id: Math.random().toString(36).slice(2, 9), type: pr.type, x: +Number(pr.x || 0).toFixed(2), z: +Number(pr.z || 0).toFixed(2), rot: +((Number(pr.facing) || 0) * Math.PI / 180).toFixed(4), scale: 1 });
    }
    // camera
    const L0 = layoutAt(shotLayout(d, s), s, 0);
    const ck = (r.camera_keys || []).filter((k) => Array.isArray(k.pos) && Array.isArray(k.target)).map((k) => ({ t: Math.max(0, Math.min(1, Number(k.t) || 0)), pos: k.pos.map(Number), target: k.target.map(Number), lens: Number(k.lens) || s.lens, roll: 0 })).sort((a, b) => a.t - b.t);
    if (ck.length >= 2) {
      const { t: _a, ...first } = ck[0]; const { t: _b, ...last } = ck[ck.length - 1];
      s.camera = { start: first, end: last, mid: ck.slice(1, -1), handheld: s.movement === 'handheld' ? 1 : 0, easing: 'smooth' };
      s.movement = describeMove(s.camera);
    } else {
      frameShot(d, s);
    }
    // lighting
    if (r.lighting) {
      SceneL.lighting = SceneL.lighting || { env: { preset: 'look' }, lookLights: 1, lights: [] };
      if (ENV_PRESETS.some((e) => e.id === r.lighting.environment)) SceneL.lighting.env = { ...(SceneL.lighting.env || {}), preset: r.lighting.environment };
      if (LIGHT_SETUPS.some((x) => x.id === r.lighting.setup)) {
        const focus = L0.characters[s.subjects[0]] || Object.values(L0.characters)[0] || { x: 0, z: 0 };
        const setup = buildSetup(r.lighting.setup, [focus.x, 1.4, focus.z], s.camera.start.pos);
        SceneL.lighting.lights = setup.lights; SceneL.lighting.lookLights = setup.lookLights;
      }
    }
  });
  return r.notes || '';
}

// 8) Build a location's 3D set from its reference photos (room size, walls, doors, windows, furniture)
export async function aiBuildSet(locationId) {
  setBuildPhase(locationId, 'Reading the photo...');
  try { return await buildSet(locationId); } finally { setBuildPhase(locationId, null); }
}
// what the AI is doing to a location's set right now (cards and the set editor show it over the preview)
export function setBuildPhase(locationId, text) {
  useStore.setState((s) => { const b = { ...(s.setBuilds || {}) }; if (text) b[locationId] = text; else delete b[locationId]; return { setBuilds: b }; });
}
async function buildSet(locationId) {
  const p = getProject();
  const loc = p.bible.locations.find((l) => l.id === locationId);
  const refs = [...(loc.refs || [])].sort((x, y) => (x.slot === 'establishing' ? -1 : y.slot === 'establishing' ? 1 : 0));
  const images = refs.slice(0, 4).map((r, i) => ({ dataUrl: r.dataUrl, label: i === 0 ? `MAIN PHOTO of ${loc.name}: describe THIS one` : `extra photo of ${loc.name} (${r.slot})` }));
  const scenes = p.scenes.filter((s) => s.locationId === locationId);
  const ext = (loc.intExt || scenes[0]?.intExt || 'INT').startsWith('EXT');
  const prompt = `You are a production designer. ${images.length ? 'Look carefully at the MAIN PHOTO and describe the place exactly as it appears in it, so a 3D set can be rebuilt to match the photo.' : 'There are no photos: design a plausible set for these scenes and describe it as if it were a photo taken from the front.'}
Do NOT invent metre coordinates. For each important item only say WHERE IT IS IN THE PHOTO:
- image_x: horizontal position of the item's centre in the photo, 0 = left edge, 0.5 = centre, 1 = right edge
- depth: how far from the camera, 0 = right in front of the camera, 0.5 = middle of the room, 1 = against the far wall
- wall: "back" (the wall facing the camera), "left", "right", "front" (behind the camera) if it stands against a wall, else "none"
- facing (free-standing items only): "camera", "away", "left" or "right" as seen in the photo
Also say where the photo was taken from, relative to the main acting space ("front" unless it is clearly a side or reverse view), its lens ("wide", "normal" or "tele") and the camera height in metres. Estimate the room size as seen in the photo: width_across = left to right, depth_into = from the camera to the far wall${ext ? ' (for an exterior, the size of the visible acting area)' : ''}.
${loc.focus ? `\nTHE DIRECTOR SAYS WHAT MATTERS HERE (top priority, make sure these are present and placed right): ${loc.focus}\n` : ''}
LOCATION: ${loc.name} (${ext ? 'exterior' : 'interior'})${loc.description ? ` - ${loc.description}` : ''}
SCENES HERE: ${scenes.map((s) => `${s.number}. ${s.heading}: ${s.text.slice(0, 350).replace(/\n+/g, ' ')}`).join('\n') || 'none'}

Item types you can use: ${PROP_TYPES.map((x) => x.id).join(', ')} ("wall" = a partition, "box" = any other box-like object, "pillar" = column or post). Include doors, windows, the big furniture and anything the scenes' action uses. Give each a short "label" of what it really is ("wood-burning stove", "fishing nets").

${ext ? `This is an EXTERIOR: also describe the GROUND in "terrain", in the same photo-relative way:
- "ground": one of ${Object.keys(GROUNDS).join(', ')}; "roughness": 0 (smooth, paved) to 1 (very rough)
- features (only what you really see): {"type": "hill" or "dip", "image_x", "depth", "size": width in m, "height": m}; {"type": "slope", "rises_toward": "away" | "camera" | "left" | "right", "grade": 0.05 gentle to 0.4 steep}; {"type": "cliff_edge", "image_x", "depth", "image_x2", "depth2" (two points along the edge), "drop": m, "drops_toward": "away" | "camera" | "left" | "right"}; {"type": "water", "level_below": m below the ground where the action is}; {"type": "path" or "road", "points": [{"image_x", "depth"}, ...], "width": m}
- depth can go past 1 for things beyond the acting area (distant hills: 1.3 to 1.6).
` : ''}
Return ONLY JSON:
{"room": {"width_across": 6, "depth_into": 5, "height": 2.7}, "photo": {"from": "front", "lens": "normal", "camera_height": 1.5},${ext ? `
 "terrain": {"ground": "grass", "roughness": 0.4, "features": [{"type": "cliff_edge", "image_x": 0.1, "depth": 0.7, "image_x2": 0.9, "depth2": 0.75, "drop": 15, "drops_toward": "away"}, {"type": "water", "level_below": 14}]},` : ''}
 "items": [{"type": "counter", "label": "stone counter", "wall": "left", "image_x": 0.1, "depth": 0.5}, {"type": "table", "label": "kitchen table", "wall": "none", "image_x": 0.5, "depth": 0.45, "facing": "camera"}],
 "description": "one-sentence visual description of the place for prompts", "notes": "one sentence: what the photo shows and how you read it"}`;
  const r = await runAI(prompt, { title: `Build set: ${loc.name}`, json: true, images });
  const plan = photoToPlan(r, PROP_TYPES.map((x) => x.id));
  // never swap a furnished set for an empty one: say what the AI answered instead
  if (!plan.props.length && !plan.terrain) {
    const said = String(r.notes || r.description || r.raw || '').slice(0, 220);
    throw new Error(`The AI's answer had no furniture or walls the app could place${said ? ` (it said: "${said}")` : ''}. The current set is kept; try again${images.length && !canSee() ? ' with an engine that can see images' : ''}.`);
  }
  update((d) => {
    const L = d.bible.locations.find((x) => x.id === locationId);
    const keepPj = (L.set?.projectors || []).map((pj) => (pj.label === 'Location photo' && images.length && plan.photoCam ? { ...pj, cam: plan.photoCam } : pj)); // projected pictures stay (the photo's own follows its new camera)
    L.set = { w: ext ? 0 : plan.w, d: ext ? 0 : plan.d, h: plan.h, area: ext ? { w: plan.w, d: plan.d } : undefined, props: plan.props, terrain: ext ? plan.terrain || { ground: 'grass', roughness: 0.3, features: [] } : null, photoCam: images.length ? plan.photoCam : null, photoRef: images.length ? refs[0].id : null, builtFrom: images.length, notes: r.notes || '', seen: images.length > 0 && canSee(), ...(keepPj.length ? { projectors: keepPj } : {}) };
    if (r.description && !L.description) L.description = r.description;
  });
  // then look-and-fix: compare a render of the set with the photo and correct it
  let notes = r.notes || '';
  if (images.length && canSee()) {
    const rounds = ext ? REFINE_ROUNDS_EXT : REFINE_ROUNDS;
    for (let i = 1; i <= rounds; i++) {
      setBuildPhase(locationId, `Draft built. Matching it to the photo${rounds > 1 ? ` (round ${i} of ${rounds})` : ''}, 1-3 min per round...`);
      try { notes = (await aiRefineSet(locationId, { round: i, of: rounds })) || notes; } catch (e) { useStore.getState().toast(`${loc.name}: round ${i} could not finish (${e.message}). Keeping the set so far.`, 'error'); break; }
    }
  }
  return notes;
}
// outdoor places need more correcting than rooms; more with "Match photo again" (each round is 1-3 minutes)
const REFINE_ROUNDS = 1, REFINE_ROUNDS_EXT = 2;

// Build real sets for the locations of these scenes (runs before shot planning, blocking and directing)
export async function ensureLocationSets(sceneIds) {
  const p = getProject();
  const locIds = [...new Set(p.scenes.filter((s) => !sceneIds || sceneIds.includes(s.id)).map((s) => s.locationId).filter(Boolean))];
  for (const id of locIds) {
    const l = getProject().bible.locations.find((x) => x.id === id);
    // a location with photos is read from them; one without is designed from the script. A starter set
    // (made from the location's name) is replaced; a set the user built or edited is kept.
    if (!l || (l.set && !l.set.starter)) continue;
    try { await aiBuildSet(id); } catch (e) { useStore.getState().toast(`Could not build the set for ${l.name}: ${e.message}. Using the starter set.`, 'error'); }
  }
}

// 9) Character sizes: heights and body types from descriptions, ages and reference images
export async function aiEstimateSizes() {
  const p = getProject();
  const chars = p.bible.characters.filter((c) => c.role !== 'extra' || c.description);
  const images = chars.flatMap((c) => (c.refs || []).filter((r) => r.slot === 'full-body').slice(0, 1).map((r) => ({ dataUrl: r.dataUrl, label: `full body of ${c.name}` }))).slice(0, 6);
  const prompt = `You are a casting director. Estimate each character's real height in metres (any value: children, giants, creatures and robots are fine) and pick the closest body type, so a 3D previsualisation has the right proportions between them.
Body types: ${BODY_TYPES.map((b) => `${b.id} (${b.label}, about ${b.height} m)`).join(', ')}.
${images.length ? 'Full-body reference images are attached for some characters.\n' : ''}
CHARACTERS:
${chars.map((c) => `- ${c.name}${c.age ? `, ${c.age}` : ''}: ${c.description || 'no description'}`).join('\n')}

SCRIPT EXCERPT:
${p.scenes.slice(0, 6).map((s) => s.text.slice(0, 600)).join('\n\n')}

Return ONLY JSON: {"characters": [{"name": "NAME", "height": 1.72, "body": "woman", "why": "short reason"}]}`;
  const r = await runAI(prompt, { title: 'Estimate character sizes', json: true, images });
  update((d) => {
    for (const x of r.characters || []) {
      const c = d.bible.characters.find((y) => y.name.toUpperCase() === String(x.name || '').toUpperCase());
      if (!c) continue;
      const h = Math.max(0.1, Math.min(200, Number(x.height) || 1.75));
      if (c.model?.kind === 'file') c.model = { ...c.model, height: h };
      else c.model = { kind: 'mannequin', body: BODY_TYPES.some((b) => b.id === x.body) ? x.body : c.model?.body || 'man', height: h };
    }
  });
}

// 10) The scene assistant: a conversation that acts on the scene through tools
export async function assistantTurn(shotId, history, message, tNow = 0) {
  const p = getProject();
  const shot = p.shots.find((s) => s.id === shotId);
  const scene = p.scenes.find((s) => s.id === shot.sceneId);
  const images = [];
  if (shot.refImage) images.push({ dataUrl: shot.refImage.dataUrl, label: 'reference frame for this shot' });
  const sfOk = await sketchfabReady();
  const imgOk = !!api.genImage && !!scene.locationId && (await api.hasSecret?.({ gemini: 'gemini', openai: 'openai', seedream: 'byteplus' }[mediaSettings().image.provider] || 'gemini'));
  const prompt = `You are the on-set assistant inside a 3D previsualisation tool: part director, cinematographer and gaffer. You change the scene by calling tools. Be decisive and do what the director asks; ask a short question only if the request is truly ambiguous.

${TOOL_DOCS}${sfOk ? '\n- sketchfab_prop {query, x, z, facing?, size}   fetch a free 3D model from Sketchfab and place it (size = longest side in metres)' : ''}${imgOk ? '\n- background {prompt, mode}   paint a new image behind the set with the image model (ChatGPT/OpenAI, Gemini or Seedream); mode wall | screen | 360. Use when asked for a background, a view, a sky or a backdrop.' : ''}

SCENE TEXT:
${scene.text.slice(0, 2000)}
${focusText(p, scene)}

CURRENT STATE (JSON):
${JSON.stringify(sceneState(p, shot, tNow))}

CONVERSATION SO FAR:
${history.slice(-10).map((m) => `${m.role === 'user' ? 'DIRECTOR' : 'ASSISTANT'}: ${m.text}`).join('\n') || '(none)'}

DIRECTOR: ${message}

Reply with ONLY JSON: {"reply": "one or two sentences: what you did, or your question", "tools": [{"tool": "pose", "args": {"name": "NOOR", "pose": "sit"}}]}`;
  const r = await runAI(prompt, { title: 'Scene assistant', json: true, images });
  const sync = []; const asyncLog = [];
  for (const c of Array.isArray(r.tools) ? r.tools : []) {
    const tool = c.tool || c.name; const a = c.args || c.arguments || c;
    if (tool === 'sketchfab_prop') {
      try { const res = await searchModels(String(a.query), { count: 4, maxFaces: 150000 }); if (!res[0]) throw new Error('nothing found'); const meta = await downloadModel(res[0], 'set'); sync.push({ tool: 'add_prop', args: { type: 'model', modelId: meta.id, size: a.size, x: a.x, z: a.z, facing: a.facing, label: res[0].name } }); asyncLog.push(`✓ fetched "${res[0].name}" by ${res[0].author} from Sketchfab (${res[0].license})`); }
      catch (e) { asyncLog.push(`✗ sketchfab "${a.query}": ${e.message}`); }
    } else if (tool === 'background') {
      try { await generateBackdrop(scene.locationId, { prompt: String(a.prompt || ''), mode: ['wall', 'screen', '360'].includes(a.mode) ? a.mode : 'wall' }); asyncLog.push('✓ new background image behind the set'); }
      catch (e) { asyncLog.push(`✗ background: ${e.message}`); }
    } else sync.push(c);
  }
  const log = [...asyncLog, ...(sync.length ? applyTools(shotId, sync, tNow) : [])];
  return { reply: String(r.reply || (log.length ? 'Done.' : '')), log };
}

// Block every scene at a location (skips scenes you blocked by hand)
export async function autoBlockLocation(locationId, { force = false, onScene } = {}) {
  const p = getProject();
  const scenes = p.scenes.filter((s) => s.locationId === locationId && (force || p.layouts[s.id]?.blockedBy !== 'user'));
  const library = useStore.getState().library || [];
  let n = 0;
  for (const sc of scenes) {
    if (!sceneCharacterIds(getProject(), sc).length) continue;
    onScene?.(sc);
    await aiBlocking(sc.id, library);
    n++;
  }
  return n;
}

// 11) Poses: enhance a pose, make one from words, and AI in-betweens between key poses
const v3a = (v) => (v ? [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)] : [0, 1, 0]);
const poseJSON = (pose) => { const d = dirsOf(pose); return Object.fromEntries(SEGMENTS.map((k) => [k, v3a(d[k])])); };
export const POSE_RULES = () => `POSE FORMAT: limb DIRECTIONS (unit vectors) in the character's own body space: x = the character's own LEFT, y = up, z = forward (the way the character faces).
Segments: spine (hips to neck), head (neck to top of head), upperArmL/upperArmR (shoulder to elbow), lowerArmL/lowerArmR (elbow to wrist), upperLegL/upperLegR (hip to knee), lowerLegL/lowerLegR (knee to ankle). L = the character's own left side.
Feet are put on the ground automatically, so a kneeling or sitting pose just needs the leg directions.
Optional "twist": degrees a segment turns around its own length. Use it for the head turning: {"head": 40} = looks to their own left, {"head": -40} = to their own right. "spine": 25 twists the chest to their own left. Tilt the head up/down/sideways with the head direction instead.
Examples: standing ${JSON.stringify(poseJSON('stand'))}
sitting on a chair ${JSON.stringify(poseJSON('sit'))}
pointing with the right arm ${JSON.stringify(poseJSON('point'))}
"ground" = the closest preset for framing: ${POSES.map((p) => p.id).join(', ')}.`;

function validDirs(raw, fallback) {
  const out = {}; const fb = dirsOf(fallback);
  for (const k of SEGMENTS) {
    const a = raw?.[k];
    out[k] = Array.isArray(a) && a.length === 3 && a.every((n) => Number.isFinite(Number(n))) && Math.hypot(...a.map(Number)) > 0.05 ? a.map(Number) : v3a(fb[k]);
  }
  return out;
}
function poseImage(project, charId, pose) {
  const ch = project.bible.characters.find((c) => c.id === charId);
  const c = { ...ch, model: characterModel(ch) };
  const layout = { characters: { [charId]: { x: 0, z: 0, rot: 0.55, pose } }, props: [] };
  const cam = camFor({ size: 'FS', angle: 'eye', lens: 35, movement: 'static', subjects: [charId] }, layout, 3 / 4, heightsOf(project));
  return renderFrame({ scene: { intExt: 'INT', time: 'DAY', id: 'studio' }, layout, characters: [c], look: { id: 'pose', palette: ['#999', '#777', '#888', '#aaa', '#ccc'], sky: ['#3b4150', '#5b6272'], key: '#ffffff', fill: '#cdd6e6', ambient: 0.7, fog: '#555', ground: '#5d636e', prompt: '' }, aspect: 3 / 4, key: cam.start, width: 360 });
}

export async function aiPose(shotId, charId, tNow, { mode = 'enhance', note = '' } = {}) {
  const p = getProject(); const shot = p.shots.find((s) => s.id === shotId);
  const ch = p.bible.characters.find((c) => c.id === charId);
  const cur = layoutAt(shotLayout(p, shot), shot, tNow).characters[charId]?.pose || 'stand';
  const images = canSee() ? [{ dataUrl: poseImage(p, charId, cur), label: `${ch.name}'s current pose (three-quarter view, the character faces the viewer's left)` }] : [];
  const prompt = `You are an animator posing a 3D mannequin for a film previsualisation.
${mode === 'enhance'
    ? `Make ${ch.name}'s current pose more natural, expressive and specific to the moment: weight shift, a slight head tilt, asymmetry between left and right, relaxed elbows and knees, a gesture that tells the story. Keep the same overall action (if they sit, they still sit) unless the director's note asks otherwise.`
    : `Create this pose for ${ch.name}: "${note}".`}
MOMENT: ${shot.action || '-'}${(shot.dialogue || []).length ? ` · dialogue: ${shot.dialogue.map((l) => `${l.speaker}: ${l.line}`).join(' / ')}` : ''}
${mode === 'enhance' && note ? `DIRECTOR'S NOTE: ${note}\n` : ''}CURRENT POSE: ${JSON.stringify(poseJSON(cur))}

${POSE_RULES()}

Return ONLY JSON: {"label": "3-6 word description of the pose", "ground": "stand", "dirs": {"spine": [0, 1, 0], "head": [...], "upperArmL": [...], "lowerArmL": [...], "upperArmR": [...], "lowerArmR": [...], "upperLegL": [...], "lowerLegL": [...], "upperLegR": [...], "lowerLegR": [...]}}`;
  const r = await runAI(prompt, { title: `${mode === 'enhance' ? 'Enhance' : 'Make'} pose: ${ch.name}`, json: true, images });
  const ground = POSES.some((x) => x.id === r.ground) ? r.ground : typeof cur === 'string' ? cur : 'stand';
  return { custom: validDirs(r.dirs, cur), ground, label: String(r.label || note || 'custom pose').slice(0, 60) };
}

// Pose or animate someone from a plain description, for the shot being planned. Returns { pose, end?, hold? }:
// end = { pose, forward, left, turn, gait } (metres in their own forward/left, turn in degrees to their own left)
export async function aiPoseFromWords(shot, charId, cur, text, { animate = false } = {}) {
  const p = getProject();
  const ch = p.bible.characters.find((c) => c.id === charId);
  const images = canSee() ? [{ dataUrl: poseImage(p, charId, cur || 'stand'), label: `${ch.name}'s current pose (three-quarter view, the character faces the viewer's left)` }] : [];
  const poseShape = '{"label": "3-6 words", "ground": "stand", "dirs": {"spine": [x, y, z], "head": [...], "upperArmL": [...], "lowerArmL": [...], "upperArmR": [...], "lowerArmR": [...], "upperLegL": [...], "lowerLegL": [...], "upperLegR": [...], "lowerLegR": [...]}, "twist": {"head": 0}}';
  const prompt = `You are an animator posing a 3D mannequin for a film previsualisation.
The director says about ${ch.name}: "${text}"
${animate ? `This describes an ACTION during the shot (${shot.duration || 5} seconds): give the pose they START in and the pose they END in, and how far they move.` : `Give the pose that matches. If it fixes the current pose ("lower the left arm", "look at the camera"), keep everything else the same.`}
MOMENT: ${shot.action || '-'}
CURRENT POSE: ${JSON.stringify({ dirs: poseJSON(cur || 'stand'), twist: twistOf(cur) || {} })}

${POSE_RULES()}
Make it natural: weight on one leg, relaxed elbows and knees, a little asymmetry.
Things they can hold in a hand: ${HAND_PROPS.map((h) => h.id).join(', ')}. Only if the description mentions holding one, add "hold": {"R": "phone"} (R = their right hand, L = left).

Return ONLY JSON: ${animate ? `{"start": ${poseShape}, "end": ${poseShape.slice(0, -1)}, "forward": 0, "left": 0, "turn": 0, "gait": "none"}, "hold": {}}
end.forward / end.left: metres they travel (own forward and own left; negative = backwards / to their right), end.turn: degrees they turn to their own left (negative = right), end.gait: "walk", "run" or "none" (they stay in place).` : `${poseShape.slice(0, -1)}, "hold": {}}`}`;
  const r = await runAI(prompt, { title: `${animate ? 'Animate' : 'Pose'}: ${ch.name}`, json: true, images });
  const hold = holdFrom(r.hold);
  if (!animate) return { pose: poseFrom(r, cur || 'stand', text) || cur, hold };
  const start = poseFrom(r.start, cur || 'stand', text) || cur;
  return { pose: start, hold, end: endFrom(r.end, start, text) };
}
// a pose from the AI's JSON ({ label, ground, dirs, twist }), missing limbs taken from fb
export function poseFrom(x, fb, text) {
  if (!x || typeof x !== 'object' || !x.dirs) return null;
  const ground = POSES.some((q) => q.id === x.ground) ? x.ground : typeof fb === 'string' ? fb : fb?.ground || 'stand';
  const out = { custom: validDirs(x.dirs, fb), ground, label: String(x.label || text).slice(0, 60) };
  const tw = cleanTwist(x.twist); if (tw) out.twist = tw;
  return out;
}
export function holdFrom(h) {
  const hold = {};
  for (const side of ['R', 'L']) { const id = String(h?.[side] || '').toLowerCase(); if (HAND_PROPS.some((x) => x.id === id)) hold[side] = { item: id }; }
  return hold;
}
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || 0));
function endFrom(e, start, text) {
  e = e || {};
  return { pose: poseFrom(e, start, text) || start, forward: clampN(e.forward, -15, 15), left: clampN(e.left, -15, 15), turn: clampN(e.turn, -180, 180), gait: ['walk', 'run'].includes(e.gait) ? e.gait : 'none' };
}

// One command for the whole shot: "low angle close-up on Noor as she turns to the window, slow push in".
// Returns { shot: { size, angle, movement, lens, duration, subjects: [ids] }, people: { id: { pose, hold, end } }, summary }:
// only what the sentence asks for is set, everything else stays as it is.
export async function aiShotCommand(shot, text, { people = [], prev = null, lim = { min: 4, max: 15 } } = {}) {
  const poseShape = '{"label": "3-6 words", "ground": "stand", "dirs": {"spine": [x, y, z], "head": [...], "upperArmL": [...], "lowerArmL": [...], "upperArmR": [...], "lowerArmR": [...], "upperLegL": [...], "lowerLegL": [...], "upperLegR": [...], "lowerLegR": [...]}, "twist": {"head": 0}}';
  const prompt = `You are the director's assistant on a film previsualisation. The director gives ONE instruction for the shot they are building; turn it into settings.
INSTRUCTION: "${text}"
THE MOMENT IN THE SCRIPT: ${shot.action || '-'}${(shot.dialogue || []).length ? `\nDIALOGUE: ${shot.dialogue.map((l) => `${l.speaker}: ${l.line}`).join(' / ')}` : ''}
THE SHOT NOW: size ${shot.size}, angle ${shot.angle}, camera ${shot.movement}, lens ${shot.lens}mm, ${shot.duration}s, about ${(shot.subjects || []).map((id) => people.find((x) => x.id === id)?.name).filter(Boolean).join(', ') || 'nobody in particular'}.${prev ? `\nTHE SHOT BEFORE: ${prev.size} ${prev.angle} ${prev.movement}: ${prev.action || ''}` : ''}
PEOPLE IN THE SET: ${people.map((x) => `${x.name}${x.inShot ? '' : ' (not in this shot yet)'}, now ${x.poseLabel}`).join('; ') || 'nobody'}.

Shot sizes: ${SHOT_SIZES.map((x) => `${x.id} (${x.label})`).join(', ')}.
Angles: ${ANGLES.map((x) => `${x.id} (${x.label})`).join(', ')}.
Camera moves: ${MOVEMENTS.filter((x) => x.id !== 'keyframed').map((x) => x.id).join(', ')}.
Lenses (mm): 14, 18, 24, 35, 50, 85, 135, 200. Length: ${lim.min} to ${lim.max} seconds.

${POSE_RULES()}
Things they can hold: ${HAND_PROPS.map((h) => h.id).join(', ')} ("hold": {"R": "phone"}, R = their right hand, L = left).

Only fill in what the instruction asks for or clearly implies (a "close-up" sets the size, "from below" the angle, "slowly moves in" a push-in, "she turns to the window" a pose or an action for her). Leave everything else out (null), so it stays as it is.
For a person: "pose" when they hold one position; "start" and "end" when they DO something during the shot (end.forward / end.left: metres they travel in their own forward / left, negative = back / right; end.turn: degrees to their own left, negative = right; end.gait "walk", "run" or "none"; end.to: the NAME of a person they end up next to, when the instruction says so: the app works out the distance, so then leave forward/left at 0).
"subjects": who the shot is about, most important first (names as written above), only if the instruction says so.

Return ONLY JSON:
{"shot": {"size": null, "angle": null, "movement": null, "lens": null, "duration": null, "subjects": null},
 "people": [{"name": "NAME", "pose": null, "start": null, "end": null, "hold": null}],
 "summary": "one short line saying what you set"}
A pose is ${poseShape}; "end" is a pose plus "forward", "left", "turn" and "gait".`;
  const r = await runAI(prompt, { title: 'Direct the shot', json: true });
  const sh = r.shot || {};
  const out = { shot: {}, people: {}, summary: String(r.summary || '').slice(0, 160) };
  if (SHOT_SIZES.some((x) => x.id === sh.size)) out.shot.size = sh.size;
  if (ANGLES.some((x) => x.id === sh.angle)) out.shot.angle = sh.angle;
  if (MOVEMENTS.some((x) => x.id === sh.movement && x.id !== 'keyframed')) out.shot.movement = sh.movement;
  const LENS = [14, 18, 24, 35, 50, 85, 135, 200];
  if (Number(sh.lens) > 0) out.shot.lens = LENS.reduce((a, b) => (Math.abs(b - sh.lens) < Math.abs(a - sh.lens) ? b : a));
  if (Number(sh.duration) > 0) out.shot.duration = Math.round(clampN(sh.duration, lim.min, lim.max));
  const byName = (n) => { const k = String(n || '').trim().toLowerCase(); return people.find((x) => x.name.toLowerCase() === k) || people.find((x) => k && (x.name.toLowerCase().includes(k) || k.includes(x.name.toLowerCase()))); };
  if (Array.isArray(sh.subjects) && sh.subjects.length) { const ids = sh.subjects.map((n) => byName(n)?.id).filter(Boolean); if (ids.length) out.shot.subjects = [...new Set(ids)]; }
  for (const pp of Array.isArray(r.people) ? r.people : []) {
    const who = byName(pp?.name); if (!who) continue;
    const cur = who.pose || 'stand';
    const o = {};
    const start = poseFrom(pp.start, cur, text) || poseFrom(pp.pose, cur, text);
    if (start) o.pose = start;
    if (pp.end && typeof pp.end === 'object') { o.end = endFrom(pp.end, start || cur, text); const to = byName(pp.end.to); if (to && to.id !== who.id) o.end.to = to.id; }
    const hold = holdFrom(pp.hold); if (Object.keys(hold).length) o.hold = hold;
    if (Object.keys(o).length) out.people[who.id] = o;
  }
  return out;
}

export async function aiInbetweens(shotId, charId, { note = '' } = {}) {
  const p = getProject(); const shot = p.shots.find((s) => s.id === shotId);
  const ch = p.bible.characters.find((c) => c.id === charId);
  const keys = (shot.anim?.[charId] || []).slice().sort((a, b) => a.t - b.t);
  if (keys.length < 2) throw new Error('Set at least two key poses first (turn on Animate and pose the character at two moments).');
  const D = shot.duration;
  const prompt = `You are a character animator. ${ch.name} has these KEY POSES in a ${D}-second shot. Add BREAKDOWN poses between each pair of consecutive keys so the motion looks natural: anticipation before big moves, the body leading and limbs following (overlap), arcs, weight shifts, settling at the end. 1 breakdown for short gaps, 2-3 for long ones. Times must be strictly between the two keys.
ACTION: ${shot.action || '-'}${note ? `\nDIRECTOR'S NOTE: ${note}` : ''}
KEYS: ${JSON.stringify(keys.map((k) => ({ at: +(k.t * D).toFixed(2), x: k.x, z: k.z, pose: poseJSON(k.pose || 'stand'), label: poseLabel(k.pose || 'stand') })))}

${POSE_RULES()}

Return ONLY JSON: {"inbetweens": [{"at": 1.2, "label": "short description", "ground": "stand", "dirs": {...all 10 segments...}}]}`;
  const r = await runAI(prompt, { title: `In-betweens: ${ch.name}`, json: true });
  const list = (r.inbetweens || []).map((b) => ({ t: Math.max(0.01, Math.min(0.99, Number(b.at) / D)), pose: { custom: validDirs(b.dirs, 'stand'), ground: POSES.some((x) => x.id === b.ground) ? b.ground : 'stand', label: String(b.label || 'breakdown').slice(0, 60) } }))
    .filter((b) => keys.every((k) => Math.abs(k.t - b.t) > 0.015));
  update((d) => {
    const s = d.shots.find((x) => x.id === shotId);
    const base = shotLayout(d, s).characters[charId];
    for (const b of list) {
      const st = layoutAt(shotLayout(d, s), s, b.t).characters[charId] || base;
      s.anim[charId].push({ t: +b.t.toFixed(3), x: +(+st.x).toFixed(3), z: +(+st.z).toFixed(3), rot: +(+(st.rot || 0)).toFixed(4), pose: b.pose });
    }
    s.anim[charId].sort((a, b) => a.t - b.t);
  });
  return list.length;
}
