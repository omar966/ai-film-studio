// High-level AI tasks. Each builds a prompt, runs the user's chosen CLI, and merges the result into the project.
import { runAI } from './run.js';
import { useStore, update, getProject } from '../store.js';
import { LOOKS, CAMERA_STYLES, COVERAGE, PACING, LENS_FEEL, TEXTURES, ASPECTS, GENRES, SHOT_SIZES, ANGLES, MOVEMENTS, lookById } from '../film/vocab.js';
import { POSES } from '../three/rig.js';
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
export async function aiSuggestDirection() {
  const p = getProject();
  const prompt = `You are an award-winning film director and production designer. Read this screenplay and propose the overall direction for an AI-generated film.

Return ONLY a JSON object, no prose, with exactly these keys:
{
  "genres": [up to 3 of: ${GENRES.map((g) => JSON.stringify(g)).join(', ')}],
  "look": one of ${LOOKS.map((l) => `"${l.id}" (${l.name})`).join(', ')},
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
  const r = await runAI(prompt, { title: 'Suggest direction', json: true });
  update((d) => {
    const dir = d.direction;
    const valid = (v, list) => list.some((x) => (x.id || x) === v);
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
export async function aiBlocking(sceneId, library = []) {
  const p = getProject();
  const scene = p.scenes.find((s) => s.id === sceneId);
  const ids = sceneCharacterIds(p, scene);
  const chars = p.bible.characters.filter((c) => ids.includes(c.id));
  const loc = p.bible.locations.find((l) => l.id === scene.locationId);
  const sets = library.filter((m) => m.kind === 'set');
  const prompt = `You are a film director blocking a scene on a 3D set for previsualisation.

Coordinates are metres seen from above: x goes to the right, z comes toward the audience/main camera. ${scene.intExt.startsWith('EXT') ? 'This is an exterior; keep the action within about 10 m of the origin.' : 'This is an interior room 14 m x 14 m centred on the origin (walls at x = -7, x = 7 and z = -7); keep the action inside it.'}
Facing: "facing" is the direction a person or prop faces in degrees, 0 = toward +z (the audience), 90 = toward +x, -90 = toward -x, 180 = toward -z. Instead of a number you may give the NAME of the character they look at.

Characters in this scene:
${chars.map((c) => `- ${c.name}${c.description ? `: ${c.description}` : ''}`).join('\n') || '- none'}
Location: ${scene.heading}${loc?.description ? ` - ${loc.description}` : ''}
Poses available: ${POSES.map((x) => x.id).join(', ')}
Prop types available: table, chair, sofa, bed, door, window, wall, box, car, tree, lamp, pillar${sets.length ? `, and these 3D models (use type "model" with "model": name): ${sets.map((m) => `"${m.name}"`).join(', ')}` : ''}

Block the scene at its key moment: place every character with a pose that fits the action, and add the props and set dressing the action needs (furniture people sit at, doors they enter through, cars they lean on). Keep people at least 0.6 m apart unless touching.

Return ONLY JSON:
{"characters": [{"name": "NAME", "x": 0, "z": 0, "facing": 0, "pose": "stand"}], "props": [{"type": "table", "x": 0, "z": 0, "facing": 0, "model": null}], "notes": "one sentence about the staging"}

SCENE ${scene.number}: ${scene.heading}
${scene.text}`;
  const r = await runAI(prompt, { title: `Blocking: scene ${scene.number}`, json: true });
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
    for (const s of d.shots.filter((x) => x.sceneId === sceneId)) reframe(d, s);
  });
  return r.notes || '';
}
