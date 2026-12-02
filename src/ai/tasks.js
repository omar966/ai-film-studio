// High-level AI tasks. Each builds a prompt, runs the user's chosen CLI, and merges the result into the project.
import { runAI } from './run.js';
import { useStore, update, getProject } from '../store.js';
import { LOOKS, CAMERA_STYLES, COVERAGE, PACING, LENS_FEEL, TEXTURES, ASPECTS, GENRES, SHOT_SIZES, ANGLES, MOVEMENTS, lookById } from '../film/vocab.js';
import { POSES } from '../three/rig.js';
import { ENV_PRESETS, LIGHT_SETUPS, buildSetup, heightsOf, locationSet } from '../three/lighting.js';
import { TOOL_DOCS, sceneState, applyTools } from './sceneTools.js';
import { PROP_TYPES } from '../film/vocab.js';
import { BODY_TYPES } from '../three/rig.js';
import { photoToPlan } from '../film/photoPlan.js';
import { canSee } from './run.js';
import { layoutAt, framingLayout } from '../film/anim.js';
import { computeCamera, describeMove } from '../film/camera.js';
import { aspectValue } from '../film/vocab.js';
import { reframe } from '../film/shotOps.js';
import { mergeBible, heuristicBible, heuristicShots, normalizeShot, setSceneShots, sceneCharacterIds, ensureLayout, recomputeRefSlots } from '../film/breakdown.js';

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

export async function aiShots(sceneId) {
  await ensureLocationSets([sceneId]);
  const p = getProject();
  const scene = p.scenes.find((s) => s.id === sceneId);
  const lim = platformLimits();
  const cov = COVERAGE.find((c) => c.id === p.direction.coverage) || COVERAGE[1];
  const ids = sceneCharacterIds(p, scene);
  const chars = p.bible.characters.filter((c) => ids.includes(c.id) || c.role === 'lead');
  const prompt = `You are a film director and cinematographer planning coverage for one scene of an AI-generated film. Each shot will be generated as a separate ${lim.min}-${lim.max} second clip by ${lim.name}.

DIRECTION
${directionSummary(p.direction)}

CHARACTERS
${chars.map((c) => `- ${c.name} (${c.role || 'role unknown'}): ${c.description || 'no description'}`).join('\n') || '- none known'}

Plan up to ${cov.max} shots that cover the scene in story order. Every line of dialogue must appear in exactly one shot. Use cinematic grammar: establish, then move closer as tension rises, motivate camera moves, use reaction shots and inserts when meaningful.

Allowed values:
- size: ${SHOT_SIZES.map((s) => `${s.id} (${s.label})`).join(', ')}
- angle: ${ANGLES.map((a) => a.id).join(', ')}
- movement: ${MOVEMENTS.map((m) => m.id).join(', ')}
- lens: focal length in mm (14-200)
- duration: whole seconds between ${lim.min} and ${lim.max}
- subjects: character names from the list above; put the character the shot focuses on first (for "ots" the first is the one we look at, the second is the shoulder we look over)

Return ONLY JSON:
{"shots": [{"size": "WS", "angle": "eye", "movement": "push-in", "lens": 35, "duration": 6, "subjects": ["NAME"], "action": "what is visibly happening in this shot, present tense, concrete and filmable", "dialogue": [{"speaker": "NAME", "line": "exact line"}], "sound": "ambience and sound effects", "notes": "the directing intent of this shot"}]}

SCENE ${scene.number}: ${scene.heading}
${scene.text}`;
  const r = await runAI(prompt, { title: `Shot list: scene ${scene.number}`, json: true });
  const list = Array.isArray(r) ? r : r.shots || [];
  if (!list.length) throw new Error('The AI returned no shots.');
  update((d) => {
    const sc = d.scenes.find((s) => s.id === sceneId);
    ensureLayout(d, sc);
    setSceneShots(d, sceneId, list.map((raw, i) => normalizeShot(raw, d, sc, i)));
    recomputeRefSlots(d);
  });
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
export async function runSequential(tasks, onError) {
  for (const t of tasks) {
    try { await t(); } catch (e) { onError?.(e); if (/not installed|No AI engine|Cancelled/.test(e.message)) break; }
  }
}

// 6) AI blocking: place characters (with poses) and props for a scene
export async function aiBlocking(sceneId, library = [], shotId = null) {
  await ensureLocationSets([sceneId]);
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

` : ''}Block the scene at its key moment: place every character with a pose that fits the action, and add the props and set dressing the action needs (furniture people sit at, doors they enter through, cars they lean on). Keep people at least 0.6 m apart unless touching.

Return ONLY JSON:
{"characters": [{"name": "NAME", "x": 0, "z": 0, "facing": 0, "pose": "stand"}], "props": [{"type": "table", "x": 0, "z": 0, "facing": 0, "model": null}], "notes": "one sentence about the staging"}

SCENE ${scene.number}: ${scene.heading}
${scene.text}`;
  const r = await runAI(prompt, { title: `Blocking: scene ${scene.number}`, json: true, images });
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
  const fixed = (set?.props || []).map((x) => `${x.label ? `${x.label} (${x.type})` : x.type} at x=${x.x} z=${x.z}`).join('; ');
  const room = scene.intExt.startsWith('EXT') ? 'This is an exterior; keep the action within about 10 m of the origin.'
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
  const layout = p.layouts[scene.id] || { characters: {}, props: [] };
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
    const Lay = d.layouts[sc.id] || (d.layouts[sc.id] = { characters: {}, props: [] });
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
    const L0 = layoutAt(Lay, s, 0);
    const ck = (r.camera_keys || []).filter((k) => Array.isArray(k.pos) && Array.isArray(k.target)).map((k) => ({ t: Math.max(0, Math.min(1, Number(k.t) || 0)), pos: k.pos.map(Number), target: k.target.map(Number), lens: Number(k.lens) || s.lens, roll: 0 })).sort((a, b) => a.t - b.t);
    if (ck.length >= 2) {
      const { t: _a, ...first } = ck[0]; const { t: _b, ...last } = ck[ck.length - 1];
      s.camera = { start: first, end: last, mid: ck.slice(1, -1), handheld: s.movement === 'handheld' ? 1 : 0, easing: 'smooth' };
      s.movement = describeMove(s.camera);
    } else {
      const f = framingLayout(Lay, s);
      s.camera = computeCamera(f.shot, f.layout, aspectValue(d.direction.aspect), heightsOf(d));
    }
    // lighting
    if (r.lighting) {
      Lay.lighting = Lay.lighting || { env: { preset: 'look' }, lookLights: 1, lights: [] };
      if (ENV_PRESETS.some((e) => e.id === r.lighting.environment)) Lay.lighting.env = { ...(Lay.lighting.env || {}), preset: r.lighting.environment };
      if (LIGHT_SETUPS.some((x) => x.id === r.lighting.setup)) {
        const focus = L0.characters[s.subjects[0]] || Object.values(L0.characters)[0] || { x: 0, z: 0 };
        const setup = buildSetup(r.lighting.setup, [focus.x, 1.4, focus.z], s.camera.start.pos);
        Lay.lighting.lights = setup.lights; Lay.lighting.lookLights = setup.lookLights;
      }
    }
  });
  return r.notes || '';
}

// 8) Build a location's 3D set from its reference photos (room size, walls, doors, windows, furniture)
export async function aiBuildSet(locationId) {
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

Return ONLY JSON:
{"room": {"width_across": 6, "depth_into": 5, "height": 2.7}, "photo": {"from": "front", "lens": "normal", "camera_height": 1.5},
 "items": [{"type": "counter", "label": "stone counter", "wall": "left", "image_x": 0.1, "depth": 0.5}, {"type": "table", "label": "kitchen table", "wall": "none", "image_x": 0.5, "depth": 0.45, "facing": "camera"}],
 "description": "one-sentence visual description of the place for prompts", "notes": "one sentence: what the photo shows and how you read it"}`;
  const r = await runAI(prompt, { title: `Build set: ${loc.name}`, json: true, images });
  const plan = photoToPlan(r, PROP_TYPES.map((x) => x.id));
  update((d) => {
    const L = d.bible.locations.find((x) => x.id === locationId);
    L.set = { w: ext ? 0 : plan.w, d: ext ? 0 : plan.d, h: plan.h, area: ext ? { w: plan.w, d: plan.d } : undefined, props: plan.props, photoCam: images.length ? plan.photoCam : null, photoRef: images.length ? refs[0].id : null, builtFrom: images.length, notes: r.notes || '', seen: images.length > 0 && canSee() };
    if (r.description && !L.description) L.description = r.description;
  });
  return r.notes || '';
}

// Build sets for every location that has photos but no set yet (runs before shot planning and blocking)
export async function ensureLocationSets(sceneIds) {
  const p = getProject();
  const locIds = [...new Set(p.scenes.filter((s) => !sceneIds || sceneIds.includes(s.id)).map((s) => s.locationId).filter(Boolean))];
  for (const id of locIds) {
    const l = getProject().bible.locations.find((x) => x.id === id);
    if (l?.refs?.length && !l.set) await aiBuildSet(id);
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
  const prompt = `You are the on-set assistant inside a 3D previsualisation tool: part director, cinematographer and gaffer. You change the scene by calling tools. Be decisive and do what the director asks; ask a short question only if the request is truly ambiguous.

${TOOL_DOCS}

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
  const log = Array.isArray(r.tools) && r.tools.length ? applyTools(shotId, r.tools, tNow) : [];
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
