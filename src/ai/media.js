// Images and video: first-frame stills, character model sheets, missing references, takes, Seedance generation, "fix this shot".
import { api } from '../api.js';
import { useStore, update, getProject } from '../store.js';
import { runAI } from './run.js';
import { uid } from '../script/parse.js';
import { prepImage } from '../script/importer.js';
import { renderFrame, shotFrameArgs } from '../three/thumbs.js';
import { buildShotItem, titleCase, costumeFor } from '../export/promptBuilder.js';
import { lookById, TEXTURES, platformAspect } from '../film/vocab.js';
import { directionSummary } from './tasks.js';

export const DEFAULT_MEDIA = {
  image: { provider: 'gemini', model: '' },
  video: { base: 'https://ark.ap-southeast.bytepluses.com/api/v3', model: 'seedance-1-0-pro-250528', resolution: '1080p' },
  stt: { provider: 'windows', model: '' },
  speakReplies: false,
};
export const mediaSettings = () => {
  const m = useStore.getState().settings.media || {};
  return { image: { ...DEFAULT_MEDIA.image, ...(m.image || {}) }, video: { ...DEFAULT_MEDIA.video, ...(m.video || {}) }, stt: { ...DEFAULT_MEDIA.stt, ...(m.stt || {}) }, speakReplies: !!m.speakReplies };
};

function job(title, provider) {
  const st = useStore.getState(); const id = uid('job');
  st.addJob({ id, title, provider, status: 'running', started: Date.now() });
  return { step: (t) => useStore.getState().patchJob(id, { title: `${title}: ${t}` }), done: () => useStore.getState().removeJob(id), fail: (e) => { useStore.getState().patchJob(id, { status: 'error', error: String(e.message || e) }); setTimeout(() => useStore.getState().removeJob(id), 9000); } };
}
const dataUrlBytes = (d) => { const b = atob(d.split(',')[1]); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
async function keepImage(dataUrl, name) {
  const ext = /image\/png/.test(dataUrl) ? 'png' : 'jpg';
  const meta = await api.saveModel({ data: dataUrlBytes(dataUrl), name, ext, kind: 'image' });
  const small = await prepImage({ dataUrl, name, path: null }, 'gen');
  return { id: uid('img'), libId: meta.id, dataUrl: small.dataUrl, createdAt: new Date().toISOString() };
}
async function genImages(prompt, refs, aspect, n, title) {
  const m = mediaSettings().image;
  const j = job(title, { gemini: 'Gemini', openai: 'OpenAI', seedream: 'Seedream' }[m.provider] || m.provider);
  try { const r = await api.genImage({ provider: m.provider, model: m.model || undefined, base: m.base || undefined, prompt, refs, aspect, n }); j.done(); return r; }
  catch (e) { j.fail(e); throw e; }
}

// ---- first-frame stills
export async function generateStills(shotId, { n = 2, note = '' } = {}) {
  const p = getProject();
  const shot = p.shots.find((s) => s.id === shotId);
  const kept = await paintFrames(p, shot, { n, note });
  update((d) => { const s = d.shots.find((x) => x.id === shotId); s.stills = [...(s.stills || []), ...kept]; if (!s.selectedStill) s.selectedStill = kept[0]?.id; });
  return kept.length;
}
// Paint the first frame of a shot (also one that is still being planned) from its 3D previz and the references
export async function paintFrames(p, shot, { n = 1, note = '' } = {}) {
  const pf = useStore.getState().platforms.find((x) => x.id === p.platformId);
  const item = buildShotItem(p, shot, pf);
  const previz = renderFrame(shotFrameArgs(p, shot, 'start', 1024));
  const refs = [previz, ...item.refs.map((r) => r.image.dataUrl).filter(Boolean)].slice(0, 8);
  const refList = ['Image 1: 3D previz of this exact frame (grey mannequins): copy its camera angle, framing, lens and where everyone stands', ...item.refs.slice(0, 7).map((r, i) => `Image ${i + 2}: ${r.label}`)];
  const look = lookById(p.direction.look); const tex = TEXTURES.find((t) => t.id === p.direction.texture);
  const prompt = `Cinematic film still: the first frame of a shot. Photoreal${p.direction.realism === 'stylized' ? ', stylized' : ''}.
${refList.join('\n')}
Replace the mannequins with the real characters from the references (same faces, bodies and wardrobe). Keep the composition of image 1 exactly.

SHOT: ${item.text.replace(/@Image\d+/g, '').replace(/References:[^\n]*\n?/, '')}
LOOK: ${look.prompt}${tex ? `, ${tex.prompt}` : ''}.
${note ? `DIRECTOR NOTE: ${note}\n` : ''}No text, no captions, no borders, no split panels.`;
  const out = await genImages(prompt, refs, platformAspect(p.direction.aspect, ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']), n, `Painting shot ${shot.number || '(new)'}`);
  const kept = [];
  for (const [i, o] of out.entries()) kept.push(await keepImage(o.dataUrl, `shot ${shot.number || 'new'} still ${i + 1}`));
  return kept;
}
// Is there a key for the image model? (painting frames needs one)
export async function imageReady() {
  if (!api.hasSecret) return false;
  const k = mediaSettings().image.provider;
  return api.hasSecret(k === 'seedream' ? 'byteplus' : k).catch(() => false);
}
export async function importStills(shotId) {
  const imgs = await api.openImages(); if (!imgs?.length) return 0;
  const kept = [];
  for (const im of imgs) { const r = await prepImage(im, 'still'); kept.push({ id: uid('img'), dataUrl: r.dataUrl, path: im.path || null, createdAt: new Date().toISOString() }); }
  update((d) => { const s = d.shots.find((x) => x.id === shotId); s.stills = [...(s.stills || []), ...kept]; if (!s.selectedStill) s.selectedStill = kept[0].id; });
  return kept.length;
}
export const selectedStill = (shot) => (shot?.stills || []).find((x) => x.id === shot.selectedStill) || null;

// ---- character model sheets and missing references
export async function generateModelSheet(charId) {
  const p = getProject(); const c = p.bible.characters.find((x) => x.id === charId);
  const co = costumeFor(p, charId, null);
  const refs = (c.refs || []).filter((r) => r.slot !== 'sheet').slice(0, 4).map((r) => r.dataUrl);
  const prompt = `Character turnaround model sheet for a film: the SAME person shown three times side by side, full body, standing in a neutral pose: front view, side view (profile), back view. Plain light-grey studio background, even soft lighting, no text or labels.
CHARACTER: ${titleCase(c.name)}${c.age ? `, ${c.age}` : ''}. ${c.description || ''}
WARDROBE: ${co?.description || 'their main outfit'}.
STYLE: ${lookById(p.direction.look).prompt}. ${p.direction.realism === 'stylized' ? 'Stylized.' : 'Photoreal.'}
${refs.length ? 'Match the face and identity in the attached reference images exactly.' : ''}`;
  const out = await genImages(prompt, refs, '16:9', 1, `Model sheet: ${titleCase(c.name)}`);
  const k = await keepImage(out[0].dataUrl, `${c.name} model sheet`);
  update((d) => { const x = d.bible.characters.find((y) => y.id === charId); x.refs = (x.refs || []).filter((r) => r.slot !== 'sheet'); x.refs.push({ id: k.id, slot: 'sheet', name: 'Model sheet (AI)', dataUrl: k.dataUrl, ai: true, libId: k.libId }); });
}
const SLOT_PROMPTS = {
  'face-front': 'Close-up portrait, facing the camera straight on, neutral expression, plain background',
  'face-34': 'Close-up portrait, head turned three-quarters to the side, plain background',
  profile: 'Close-up portrait in exact side profile, plain background',
  'full-body': 'Full-body photo, standing, facing the camera, plain light background',
  outfit: 'Full-body photo showing the complete outfit, plain light background',
  establishing: 'Wide establishing shot of the place, no people',
  reverse: 'Wide shot of the same place from the opposite direction, no people',
  detail: 'Close detail of the materials and set dressing of the place, no people',
};
export async function fillMissingRefs(kind, entityId) {
  const p = getProject();
  const list = { character: 'characters', location: 'locations', costume: 'costumes' }[kind];
  const e = p.bible[list].find((x) => x.id === entityId);
  const missing = (e.refSlots || []).filter((s) => !(e.refs || []).some((r) => r.slot === s.id));
  if (!missing.length) return 0;
  const owner = kind === 'costume' ? p.bible.characters.find((c) => c.id === e.characterId) : null;
  const known = (kind === 'costume' ? owner?.refs : e.refs || [])?.slice(0, 3).map((r) => r.dataUrl) || [];
  const subject = kind === 'character' ? `${titleCase(e.name)}${e.age ? `, ${e.age}` : ''}: ${e.description || ''}. Wearing ${costumeFor(p, e.id, null)?.description || 'their main outfit'}.`
    : kind === 'costume' ? `${titleCase(owner?.name || '')} wearing: ${e.description || e.name}.` : `${titleCase(e.name)} (${e.intExt || 'INT'}): ${e.description || ''}.`;
  let n = 0;
  for (const slot of missing) {
    const prompt = `${SLOT_PROMPTS[slot.id] || slot.label}. ${subject} Style: ${lookById(p.direction.look).prompt}. ${known.length ? 'Keep the identity consistent with the reference images.' : ''} No text.`;
    const out = await genImages(prompt, known, kind === 'location' ? '16:9' : '3:4', 1, `${titleCase(e.name || e.name)}: ${slot.label}`);
    const k = await keepImage(out[0].dataUrl, `${e.name} ${slot.label}`);
    update((d) => { const x = d.bible[list].find((y) => y.id === entityId); x.refs = [...(x.refs || []), { id: k.id, slot: slot.id, name: `${slot.label} (AI)`, dataUrl: k.dataUrl, ai: true, libId: k.libId }]; });
    if (!known.length && kind !== 'location') known.push(k.dataUrl); // later slots match the first generated face
    n++;
  }
  return n;
}

// ---- takes (generated video clips)
const urls = new Map();
export async function videoUrl(id) {
  if (urls.has(id)) return urls.get(id);
  const bytes = await api.readModel(id); if (!bytes) throw new Error('Video missing from the library');
  const u = URL.createObjectURL(new Blob([bytes]));
  urls.set(id, u); return u;
}
const probe = (url) => new Promise((res) => { const v = document.createElement('video'); v.preload = 'metadata'; v.onloadedmetadata = () => res(v.duration || 0); v.onerror = () => res(0); v.src = url; });
export async function addTake(shotId, meta) {
  const dur = await probe(await videoUrl(meta.id));
  let thumb = null; try { thumb = (await sampleFrames(meta.id, 1, 320))[0]; } catch (_) {}
  const take = { id: uid('tk'), videoId: meta.id, name: meta.name, duration: +dur.toFixed(2), thumb, createdAt: new Date().toISOString(), source: meta.source || 'upload' };
  update((d) => { const s = d.shots.find((x) => x.id === shotId); s.takes = [...(s.takes || []), take]; s.selectedTake = take.id; });
  return take;
}
export async function importTakes(shotId) {
  const added = await api.importModels('video'); const out = [];
  for (const m of added || []) out.push(await addTake(shotId, m));
  return out.length;
}
export const selectedTake = (shot) => (shot?.takes || []).find((x) => x.id === shot.selectedTake) || null;

export async function sampleFrames(videoId, n = 3, width = 640) {
  const url = await videoUrl(videoId);
  const v = document.createElement('video'); v.muted = true; v.src = url; v.preload = 'auto';
  await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error('Cannot read this video')); });
  const c = document.createElement('canvas'); c.width = width; c.height = Math.round((width * v.videoHeight) / v.videoWidth) || Math.round(width / 1.78);
  const out = [];
  for (let i = 0; i < n; i++) {
    v.currentTime = Math.min(v.duration - 0.05, ((i + 0.5) / n) * v.duration);
    await new Promise((r) => (v.onseeked = r));
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); out.push(c.toDataURL('image/jpeg', 0.85));
  }
  return out;
}

// ---- generate the video directly with Seedance (BytePlus ModelArk)
export async function generateVideo(shotId) {
  const p = getProject(); const shot = p.shots.find((s) => s.id === shotId);
  const pf = useStore.getState().platforms.find((x) => x.id === p.platformId);
  const item = buildShotItem(p, shot, pf);
  const ai = p.aiPrompts?.[`${pf.id}|${item.key}`];
  const v = mediaSettings().video;
  const still = selectedStill(shot);
  const j = job(`Seedance: shot ${shot.number}`, 'BytePlus');
  try {
    j.step('submitting');
    const { id } = await api.genVideoCreate({ base: v.base, model: v.model, prompt: ai && ai.base === item.text ? ai.text : item.text, firstFrame: still?.dataUrl, refs: still ? [] : item.refs.map((r) => r.image.dataUrl), duration: Math.round(shot.duration), ratio: platformAspect(p.direction.aspect, pf.limits?.aspectRatios), resolution: v.resolution });
    const t0 = Date.now();
    while (Date.now() - t0 < 30 * 60 * 1000) {
      await new Promise((r) => setTimeout(r, 6000));
      const s = await api.genVideoPoll({ base: v.base, id });
      j.step(s.status || 'waiting');
      if (s.status === 'succeeded' && s.url) {
        j.step('downloading');
        const meta = await api.genDownload({ url: s.url, meta: { name: `shot ${shot.number} take ${(shot.takes || []).length + 1}`, ext: 'mp4', kind: 'video', source: 'seedance' } });
        await addTake(shotId, { ...meta, source: 'seedance' });
        j.done(); return;
      }
      if (['failed', 'cancelled', 'expired'].includes(s.status)) throw new Error(`Seedance ${s.status}${s.error ? `: ${s.error}` : ''}`);
    }
    throw new Error('Seedance timed out');
  } catch (e) { j.fail(e); throw e; }
}

// ---- fix this shot: compare the take with the previz and rewrite the prompt
export async function aiFixShot(shotId, takeId, note = '') {
  const p = getProject(); const shot = p.shots.find((s) => s.id === shotId);
  const take = (shot.takes || []).find((t) => t.id === takeId);
  const pf = useStore.getState().platforms.find((x) => x.id === p.platformId);
  const item = buildShotItem(p, shot, pf);
  const ai = p.aiPrompts?.[`${pf.id}|${item.key}`];
  const current = ai && ai.base === item.text ? ai.text : item.text;
  const frames = await sampleFrames(take.videoId, 3);
  const images = [
    { dataUrl: renderFrame(shotFrameArgs(p, shot, 'start', 768)), label: 'INTENDED first frame (3D previz: camera, framing, blocking)' },
    { dataUrl: renderFrame(shotFrameArgs(p, shot, 'end', 768)), label: 'INTENDED last frame (3D previz)' },
    ...frames.map((f, i) => ({ dataUrl: f, label: `GENERATED clip, frame ${i + 1} of 3` })),
    ...(selectedStill(shot) ? [{ dataUrl: selectedStill(shot).dataUrl, label: 'approved still for this shot' }] : []),
  ];
  const prompt = `You are a director reviewing an AI-generated clip against the plan. Compare the GENERATED frames with the INTENDED previz frames and the prompt that was used. List what is wrong (framing, camera move, blocking, which way people face, action, wardrobe, lighting, style, artefacts), then rewrite the prompt for "${pf.name}" so the next generation fixes it. Keep all reference tags (like @Image1) and dialogue exactly.
${note ? `\nDIRECTOR'S NOTE ON THIS TAKE: ${note}\n` : ''}
PROMPT USED:
${current}

MODEL GUIDE:
${pf.guide || ''}

DIRECTION:
${directionSummary(p.direction)}

Return ONLY JSON: {"verdict": "good" | "needs work", "problems": ["short issue"], "prompt": "the improved full prompt", "tips": "one sentence of advice (e.g. use the still as first frame, shorten the shot)"}`;
  const r = await runAI(prompt, { title: `Fix shot ${shot.number}`, json: true, images });
  if (r.prompt) update((d) => { d.aiPrompts = { ...(d.aiPrompts || {}), [`${pf.id}|${item.key}`]: { text: String(r.prompt), base: item.text } }; const s = d.shots.find((x) => x.id === shotId); const t = s.takes.find((x) => x.id === takeId); t.review = { verdict: r.verdict, problems: r.problems || [], tips: r.tips || '', at: new Date().toISOString() }; });
  return r;
}

// ---- location backdrops: an image behind the set (made from the location photos and/or a description)
export async function generateBackdrop(locationId, { prompt = '', mode = 'wall', usePhotos = true } = {}) {
  const p = getProject(); const loc = p.bible.locations.find((l) => l.id === locationId);
  const refs = usePhotos ? (loc.refs || []).slice(0, 4).map((r) => r.dataUrl) : [];
  const ext = (loc.intExt || 'INT').startsWith('EXT');
  const what = mode === '360'
    ? 'An equirectangular 360-degree panorama (2:1, seamless left-right edges, horizon exactly in the middle) of'
    : ext ? 'A wide background plate (the distant view behind the action: horizon, sky, far landscape or city, no foreground people) of' : 'A straight-on view of the far wall and everything seen behind the action in';
  const full = `${what} this film location: ${loc.name}. ${loc.description || ''} ${prompt}
Style: ${lookById(p.direction.look).prompt}. No people, no text, no borders.${refs.length ? ' Match the place in the reference photos.' : ''}`;
  const out = await genImages(full, refs, mode === '360' ? '21:9' : '16:9', 1, `Backdrop: ${titleCase(loc.name)}`);
  const k = await keepImage(out[0].dataUrl, `${loc.name} backdrop`);
  update((d) => { const l = d.bible.locations.find((x) => x.id === locationId); l.backdrop = { dataUrl: k.dataUrl, libId: k.libId, mode, source: 'ai', prompt }; });
}

// ---- paint a view of a location (for camera projection): the AI turns a grey 3D view of the set into a finished
// picture of the place, matching the location photos; the editor then projects it back onto the set from that view
export async function paintLocationView(locationId, previz, { note = '' } = {}) {
  const p = getProject(); const loc = p.bible.locations.find((l) => l.id === locationId);
  const refs = [previz, ...(loc.refs || []).slice(0, 5).map((r) => r.dataUrl)];
  const prompt = `A photoreal picture of a film location, seen from exactly the camera of image 1.
Image 1: a simple grey 3D model of the place from this camera: copy its camera angle, lens, horizon and the position, size and shape of every wall, object and slope exactly${refs.length > 1 ? `.\nImages 2-${refs.length}: photos of the real place: match its materials, colours, light and details` : ''}.
The place: ${loc.name}. ${loc.description || ''}
LOOK: ${lookById(p.direction.look).prompt}.
${note ? `NOTE: ${note}\n` : ''}No people, no text, no borders. Keep every surface where it is in image 1, so the picture can be projected back onto the 3D model.`;
  const out = await genImages(prompt, refs, '16:9', 1, `Painting a view of ${titleCase(loc.name)}`);
  const k = await keepImage(out[0].dataUrl, `${loc.name} view`);
  return k.dataUrl;
}
