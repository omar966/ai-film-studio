// Builds platform-formatted prompts from shots, the story bible and the art direction, using a platform profile.
import { lookById, TEXTURES, PACING, lensFeel, platformAspect } from '../film/vocab.js';
import { analyzeFrame } from '../three/thumbs.js';
import { describeMove } from '../film/camera.js';
import { motionPhrases, layoutAt } from '../film/anim.js';
import { describeLighting } from '../three/lighting.js';
import { shotLayout } from '../film/setup.js';

export const titleCase = (s) => String(s || '').toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/'S\b/g, "'s");

const fill = (tpl, vars) => tpl.replace(/\{\{(\w+)\}\}/g, (_m, k) => (vars[k] ?? '')).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));

function tidy(text) {
  return text.split('\n').map((line) => {
    const parts = line.split(/("[^"]*")/g);
    return parts.map((p, i) => (i % 2 ? p : p.replace(/\s+/g, ' ').replace(/\s+([.,;:])/g, '$1').replace(/([.,;:])(?:\s*[.,;:])+/g, '$1').replace(/\(\s*\)/g, ''))).join('')
      .replace(/^\s*[.,;:]\s*/, '').trim();
  }).filter((l) => l && !/^[.,;:]+$/.test(l)).join('\n');
}

const timePhrase = (t = '') => {
  t = t.toUpperCase();
  if (/NIGHT|MIDNIGHT/.test(t)) return 'night, lit by practical and motivated light sources';
  if (/DUSK|SUNSET|MAGIC/.test(t)) return 'dusk, low warm sun and long shadows';
  if (/DAWN|SUNRISE/.test(t)) return 'dawn, cool soft early light';
  if (/EVENING/.test(t)) return 'evening light';
  if (/MORNING/.test(t)) return 'morning light';
  return 'daylight';
};

export function costumeFor(project, charId, sceneId) {
  const list = project.bible.costumes.filter((c) => c.characterId === charId);
  return list.find((c) => (c.scenes || []).includes(sceneId)) || list[0] || null;
}

// Pick reference images for a set of shots, within the platform's limit.
export function planRefs(project, shots, profile) {
  const max = profile.limits?.maxImages ?? 4;
  const tagFmt = profile.references?.imageTag || '@Image{n}';
  const base = profile.references?.order || ['character', 'costume', 'location', 'prop'];
  const order = ['still', ...base.filter((k) => k !== 'still'), ...['character', 'costume', 'location', 'frame', 'style'].filter((k) => !base.includes(k))];
  const cands = { still: [], character: [], costume: [], location: [], prop: [], frame: [], style: [] };
  const missing = [];
  const seen = new Set();
  const addCand = (kind, entity, ref, label) => {
    const key = `${kind}:${entity.id}:${ref.id}`;
    if (seen.has(key)) return; seen.add(key);
    cands[kind].push({ kind, entityId: entity.id, refId: ref.id, label, image: ref });
  };
  for (const shot of shots) {
    const wide = ['EWS', 'WS', 'FS', 'MWS'].includes(shot.size);
    for (const cid of shot.subjects || []) {
      const ch = project.bible.characters.find((c) => c.id === cid);
      if (!ch) continue;
      const refs = ch.refs || [];
      const face = refs.find((r) => r.slot === 'face-front') || refs[0];
      if (face) addCand('character', ch, face, `${titleCase(ch.name)}`);
      else if (ch.role !== 'extra' && !missing.includes(ch.name)) missing.push(ch.name);
      const sheet = refs.find((r) => r.slot === 'sheet');
      if (sheet) addCand('character', ch, sheet, `${titleCase(ch.name)} (model sheet: front, side, back)`);
      const body = refs.find((r) => r.slot === 'full-body');
      if (wide && body && body !== face) addCand('character', ch, body, `${titleCase(ch.name)} (full body)`);
      const co = costumeFor(project, cid, shot.sceneId);
      const coRef = co?.refs?.[0];
      if (coRef) addCand('costume', co, coRef, `${titleCase(ch.name)}'s ${co.name.toLowerCase()}`);
    }
    const sc = project.scenes.find((s) => s.id === shot.sceneId);
    const loc = project.bible.locations.find((l) => l.id === sc?.locationId);
    if (loc?.refs?.length) addCand('location', loc, loc.refs.find((r) => r.slot === 'establishing') || loc.refs[0], `the ${titleCase(loc.name)}`);
    else if (loc && !missing.includes(loc.name)) missing.push(loc.name);
  }
  for (const shot of shots) { const st = (shot.stills || []).find((x) => x.id === shot.selectedStill); if (st) addCand('still', { id: shot.id }, { ...st, slot: 'still' }, shots.length > 1 ? `the first frame of shot ${shot.number}` : 'the first frame: start the video from this exact image'); }
  for (const shot of shots) if (shot.refImage) addCand('frame', { id: shot.id }, shot.refImage, 'the reference frame for the composition and lighting');
  const sendRefs = (project.direction.refs || []).filter((r) => r.send !== false);
  const roleCount = {};
  sendRefs.forEach((r) => { roleCount[r.role || 'style'] = (roleCount[r.role || 'style'] || 0) + 1; });
  const seenRole = {};
  sendRefs.forEach((r) => { const role = r.role || 'style'; seenRole[role] = (seenRole[role] || 0) + 1; addCand('style', { id: 'style' }, { ...r, slot: r.id }, `${role} reference${roleCount[role] > 1 ? ' ' + seenRole[role] : ''} (match its ${role === 'style' ? 'look and grade' : role === 'location' ? 'place' : role === 'character' ? 'character look' : role})`); });
  const ordered = order.flatMap((k) => cands[k] || []);
  const picked = ordered.slice(0, max).map((c, i) => ({ ...c, n: i + 1, tag: tagFmt.replace('{n}', i + 1) }));
  const dropped = ordered.length - picked.length;
  return { refs: picked, missing, dropped };
}

function subjectPhrase(project, shot, plan, profile, { withCostume = true, brief = false } = {}) {
  const mention = profile.references?.mention || '{name} ({tag})';
  return (shot.subjects || []).map((cid) => {
    const ch = project.bible.characters.find((c) => c.id === cid);
    if (!ch) return '';
    const name = titleCase(ch.name);
    const r = plan.refs.find((x) => x.kind === 'character' && x.entityId === cid);
    let s = r ? fill(mention, { name, tag: r.tag }) : `${name}${ch.description && !brief ? `, ${ch.description.replace(/\.$/, '')}` : ''}`;
    if (withCostume && !brief) {
      const co = costumeFor(project, cid, shot.sceneId);
      const cr = co && plan.refs.find((x) => x.kind === 'costume' && x.entityId === co.id);
      if (cr) s += `, wearing the outfit in ${cr.tag}`;
      else if (co?.description) s += `, wearing ${co.description.replace(/\.$/, '')}`;
    }
    return s;
  }).filter(Boolean).join('; ') + ((shot.subjects || []).length ? '.' : '');
}

function compositionPhrase(project, shot) {
  if (!(shot.subjects || []).length) return '';
  let info;
  try { info = analyzeFrame(project, shot); } catch (_) { return ''; }
  const parts = info.filter((i) => i.visible && shot.subjects.includes(i.id)).map((i, idx) => {
    const where = i.x < -0.33 ? 'frame left' : i.x > 0.33 ? 'frame right' : 'center frame';
    const depth = info.filter((x) => x.visible).length > 1 ? (idx === 0 ? ', foreground' : ', background') : '';
    return `${titleCase(i.name)} ${where}${depth}, ${i.pose ? i.pose + ', ' : ''}${i.facing}`;
  });
  return parts.length ? `Composition: ${parts.join('; ')}.` : '';
}

function cameraPhrase(project, shot, profile) {
  const v = profile.vocab?.movement || {};
  let move = shot.movement || describeMove(shot.camera);
  if (move === 'keyframed') move = describeMove(shot.camera);
  if (move === 'keyframed') move = 'static';
  let p = v[move] || move;
  const speed = (PACING.find((x) => x.id === project.direction.pacing) || PACING[1]).speed;
  if (/slowly/.test(p) && speed !== 'slowly') p = p.replace('slowly', speed);
  const focus = project.bible.characters.find((c) => c.id === shot.subjects?.[0]);
  if (focus && /push|orbit|track|zoom in/i.test(p)) p += /orbit/i.test(p) ? '' : ` toward ${titleCase(focus.name)}`;
  return p;
}

function motionText(project, shot) {
  try { const m = motionPhrases(project, shot, (t) => analyzeFrame(project, shot, t)); return m ? m.replace(/([^.])$/, '$1.') : ''; } catch (_) { return ''; }
}
function lightingText(project, shot, sc) {
  const own = project.bible.locations.find((l) => l.id === sc.locationId)?.set?.atmo?.words; // the light of the place, set while building it
  const base = [timePhrase(sc.time), own].filter(Boolean).join(', ');
  const L = project.layouts[shot.sceneId]?.lighting;
  if (!L) return base.replace(/^./, (c) => c.toUpperCase());
  const lay = layoutAt(shotLayout(project, shot), shot, 0);
  const f = lay?.characters?.[shot.subjects?.[0]] || Object.values(lay?.characters || {})[0];
  const d = describeLighting(L.env, L.lights, f ? [f.x, 1.4, f.z] : [0, 1.4, 0], shot.camera.start.pos);
  return [base, d].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase());
}

export function shotVars(project, shot, profile, plan, { brief = false } = {}) {
  const d = project.direction;
  const look = lookById(d.look);
  const sc = project.scenes.find((s) => s.id === shot.sceneId) || {};
  const loc = project.bible.locations.find((l) => l.id === sc.locationId);
  const locRef = loc && plan.refs.find((r) => r.kind === 'location' && r.entityId === loc.id);
  const vocab = profile.vocab || {};
  const tex = TEXTURES.find((t) => t.id === d.texture);
  const ie = (sc.intExt || '').startsWith('EXT') ? 'Exterior' : 'Interior';
  const lens = shot.camera?.start?.lens || shot.lens || 35;
  const dlg = (shot.dialogue || []).filter((x) => x.line);
  return {
    refs_header: plan.refs.length ? fill(profile.references?.header || 'References: {list}.', {
      list: plan.refs.map((r) => fill(profile.references?.listItem || '{tag} is {label}', { tag: r.tag, label: r.label })).join(', '),
    }) : '',
    size: String(vocab.size?.[shot.size] || shot.size).replace(/^./, (c) => c.toUpperCase()),
    angle: vocab.angle?.[shot.angle] || shot.angle,
    lens: `${Math.round(lens)}mm lens (${lensFeel(lens)})${lens >= 85 ? ', shallow depth of field' : ''}`,
    subjects: subjectPhrase(project, shot, plan, profile, { brief }),
    action: [(shot.action || '').trim().replace(/([^.!?])$/, '$1.'), motionText(project, shot)].filter(Boolean).join(' '),
    setting: `${ie}, ${loc ? `the ${titleCase(loc.name)}` : titleCase(sc.location || '')}${locRef ? ` (${locRef.tag})` : ''}${loc?.set?.words || loc?.description ? `, ${(loc.set?.words || loc.description).replace(/\.$/, '')}` : ''}`,
    composition: compositionPhrase(project, shot),
    camera: cameraPhrase(project, shot, profile),
    lighting: lightingText(project, shot, sc),
    style: [look.prompt, tex?.prompt, d.realism === 'stylized' ? 'stylized' : 'photorealistic, cinematic', d.genres?.length ? `${d.genres.join(' / ').toLowerCase()} tone` : '', d.era].filter(Boolean).join(', '),
    dialogue: dlg.length ? (profile.features?.dialogue
      ? dlg.map((x) => `${titleCase(x.speaker || 'Someone')} says: "${x.line}"`).join(' ')
      : `${[...new Set(dlg.map((x) => titleCase(x.speaker)))].join(' and ')} talking.`) : '',
    sound: profile.features?.nativeAudio && shot.sound ? `Sound: ${shot.sound.replace(/\.$/, '')}.` : '',
    duration: String(shot.duration || 5),
    aspect: platformAspect(d.aspect, profile.limits?.aspectRatios),
    time: (sc.time || '').toLowerCase(),
  };
}

export function buildShotItem(project, shot, profile) {
  const plan = planRefs(project, [shot], profile);
  const vars = shotVars(project, shot, profile, plan);
  const text = tidy(fill(profile.template || '{{size}} {{subjects}} {{action}}', vars));
  return finishItem(profile, { key: `shot:${shot.id}`, title: `Shot ${shot.number}`, sceneId: shot.sceneId, shotIds: [shot.id], text, plan, duration: shot.duration });
}

function finishItem(profile, item) {
  const warnings = [];
  const lim = profile.limits || {};
  if (item.plan.missing.length) warnings.push(`No reference image yet for: ${item.plan.missing.map(titleCase).join(', ')}`);
  if (item.plan.dropped > 0) warnings.push(`${item.plan.dropped} reference(s) left out (max ${lim.maxImages} per generation)`);
  if (lim.maxPromptChars && item.text.length > lim.maxPromptChars) warnings.push(`Prompt is ${item.text.length} characters (limit ${lim.maxPromptChars})`);
  if (lim.maxDuration && item.duration > lim.maxDuration) warnings.push(`${item.duration}s is longer than the ${lim.maxDuration}s maximum`);
  if (lim.minDuration && item.duration < lim.minDuration) warnings.push(`${item.duration}s is shorter than the ${lim.minDuration}s minimum`);
  return { ...item, refs: item.plan.refs, warnings };
}

// Several consecutive shots of one scene in a single generation (for multi-shot capable models)
export function buildGroupItems(project, profile) {
  const lim = profile.limits || {};
  const maxDur = lim.maxDuration || 10, maxImg = lim.maxImages ?? 4;
  const items = [];
  for (const sc of project.scenes) {
    const shots = project.shots.filter((s) => s.sceneId === sc.id);
    let group = [];
    const flush = () => {
      if (!group.length) return;
      const plan = planRefs(project, group, profile);
      const total = group.reduce((n, s) => n + (s.duration || 5), 0);
      const first = shotVars(project, group[0], profile, plan);
      const everyone = [...new Set(group.flatMap((s) => s.subjects || []))];
      const castText = subjectPhrase(project, { ...group[0], subjects: everyone }, plan, profile);
      const cast = everyone.length ? `Characters: ${castText}` : '';
      const header = fill(profile.multiShot?.header || '{{refs_header}}\n{{setting}}. {{cast}} {{style}}.', { ...first, total, cast });
      let t = 0;
      const lines = group.map((s, i) => {
        const v = shotVars(project, s, profile, plan, { brief: true });
        const line = fill(profile.multiShot?.shotLine || '[{{start}}s-{{end}}s] {{size}}: {{subjects}} {{action}} {{camera}}.', { ...v, start: t, end: t + (s.duration || 5), index: i + 1, total });
        t += s.duration || 5;
        return line;
      });
      const text = tidy([header, ...lines, profile.multiShot?.footer || ''].join('\n'));
      items.push(finishItem(profile, { key: `group:${group.map((s) => s.id).join(',')}`, title: `Scene ${sc.number}: shots ${group[0].number} to ${group[group.length - 1].number}`, sceneId: sc.id, shotIds: group.map((s) => s.id), text, plan, duration: total }));
      group = [];
    };
    for (const s of shots) {
      const tryGroup = [...group, s];
      const dur = tryGroup.reduce((n, x) => n + (x.duration || 5), 0);
      const refs = planRefs(project, tryGroup, { ...profile, limits: { ...lim, maxImages: 99 } }).refs.length;
      if (group.length && (dur > maxDur || refs > maxImg)) flush();
      group.push(s);
    }
    flush();
  }
  return items;
}

export function buildItems(project, profile, mode = 'shot', sceneFilter = null) {
  const items = mode === 'group' && profile.features?.multiShot
    ? buildGroupItems(project, profile)
    : project.shots.map((s) => buildShotItem(project, s, profile));
  const filtered = sceneFilter ? items.filter((i) => i.sceneId === sceneFilter) : items;
  // attach AI-written versions when they exist for this exact draft
  return filtered.map((it) => {
    const ai = project.aiPrompts?.[`${profile.id}|${it.key}`];
    return ai ? { ...it, ai: ai.text, aiStale: ai.base !== it.text } : it;
  });
}
