// The scene assistant's toolbox: a compact description of the scene for the AI, and the tools it can call.
// Works like an MCP tool server, but in-app and with any AI engine: the AI answers with tool calls (JSON),
// the app executes them as one undoable change.
import { update } from '../store.js';
import { POSES } from '../three/rig.js';
import { ENV_PRESETS, LIGHT_SETUPS, LIGHT_TYPES, buildSetup, heightsOf, locationSet } from '../three/lighting.js';
import { describeTerrain } from '../three/terrain.js';
import { layoutAt, cameraKeys } from '../film/anim.js';
import { describeMove } from '../film/camera.js';
import { shotLayout, blockingOf, makeOwn, makeShared, addToCast, removeFromCast, isOwn } from '../film/setup.js';
import { frameShot } from '../film/plan.js';
import { SHOT_SIZES, ANGLES, MOVEMENTS, PROP_TYPES } from '../film/vocab.js';

const deg = (r) => Math.round(((r || 0) * 180) / Math.PI);
const r2 = (n) => Math.round(n * 100) / 100;

export const TOOL_DOCS = `TOOLS (call any number, in order). "at" is a time in seconds within the shot. "facing" is degrees (0 = toward +z / the audience, 90 = toward +x) or a character NAME to look at.
- move_character {name, x, z, facing?}            change where a character stands (whole scene blocking; or a keyframe if "at" is given)
- pose {name, pose, at?}                           set a pose (${POSES.map((p) => p.id).join(', ')}); with "at" it becomes a keyframe
- keyframe {name, at, x?, z?, facing?, pose?}      animate: a key for the character at that time (walk/run between keys travels)
- clear_animation {name}                           remove a character's keyframes
- add_character {name, x, z, facing?, pose?}       bring a character from the story bible into the scene
- remove_character {name}
- setup {mode}   "shared" = same blocking as the scene (only the camera changes), "own" = this shot gets its own blocking (new action), "continue" = own blocking that starts where the previous shot ended. Use "own"/"continue" BEFORE moving people for a new action, so other shots are not changed.
- camera {size?, angle?, movement?, lens?, subjects?: [names]}   re-frame with film language (sizes ${SHOT_SIZES.map((s) => s.id).join(' ')}; angles ${ANGLES.map((a) => a.id).join(' ')}; moves ${MOVEMENTS.filter((m) => m.id !== 'keyframed').map((m) => m.id).join(' ')})
- camera_key {at, pos: [x,y,z], target: [x,y,z], lens?}   exact camera keyframe
- clear_camera_keys {}
- shot {duration?, action?}
- add_prop {type, x, z, facing?}   types: ${PROP_TYPES.map((p) => p.id).join(', ')}
- move_prop {id, x?, z?, facing?} · remove_prop {id}
- environment {preset?, intensity?, rotation?, exposure?, background?}   presets: ${ENV_PRESETS.map((e) => e.id).join(', ')}
- lighting_setup {setup}   setups: ${LIGHT_SETUPS.map((s) => s.id).join(', ')}
- add_light {name, type, color?, intensity?, x, y, z, aim?}   types: ${LIGHT_TYPES.map((t) => t.id).join(', ')}; aim = character NAME or [x,y,z]; intensity 0-4
- edit_light {name, color?, intensity?, x?, y?, z?, aim?, angle?, softness?} · remove_light {name}
- look_light {level}   0-1.5, how much of the art direction's default light to keep`;

export function sceneState(project, shot, t = 0) {
  const scene = project.scenes.find((s) => s.id === shot.sceneId);
  const layout = shotLayout(project, shot);
  const L = layoutAt(layout, shot, t);
  const H = heightsOf(project);
  const loc = locationSet(project, shot.sceneId);
  const name = (id) => project.bible.characters.find((c) => c.id === id)?.name || id;
  const lighting = project.layouts[shot.sceneId]?.lighting || {};
  return {
    scene: `${scene.number}. ${scene.heading}`,
    room: scene.intExt.startsWith('EXT') ? `exterior${loc?.terrain ? `: ${describeTerrain(loc.terrain)}` : ' (flat open ground)'}` : `interior ${loc?.room?.w || 14} x ${loc?.room?.d || 14} m, walls at x=±${(loc?.room?.w || 14) / 2}, z=-${(loc?.room?.d || 14) / 2} (the +z side is open toward the camera)`,
    location_set: (loc?.props || []).map((p) => `${p.type} at x=${r2(p.x)} z=${r2(p.z)} facing=${deg(p.rot)}`),
    setup: isOwn(shot) ? 'own blocking (this shot has its own positions, independent of the other shots)' : 'shared (same blocking as the other shared shots of this scene; moving people here moves them in those shots too)',
    shot: { number: shot.number, duration: shot.duration, size: shot.size, angle: shot.angle, movement: shot.movement, lens: shot.lens, subjects: shot.subjects.map(name), action: shot.action, playhead_seconds: r2(t * shot.duration) },
    camera: { keys: cameraKeys(shot.camera).map((k) => ({ at: r2(k.t * shot.duration), pos: k.pos.map(r2), target: k.target.map(r2), lens: Math.round(k.lens) })) },
    characters: Object.entries(L.characters || {}).map(([id, c]) => ({
      name: name(id), height_m: r2(H[id] || 1.75), x: r2(c.x), z: r2(c.z), facing: deg(c.rot), pose: typeof c.pose === 'object' ? c.pose.ground : c.pose || 'stand',
      keys: (shot.anim?.[id] || []).map((k) => ({ at: r2(k.t * shot.duration), x: r2(k.x), z: r2(k.z), facing: deg(k.rot), pose: k.pose })),
    })),
    other_cast: project.bible.characters.filter((c) => !(id => (L.characters || {})[id])(c.id)).map((c) => c.name),
    props: (layout.props || []).map((p) => ({ id: p.id, type: p.type, x: r2(p.x), z: r2(p.z), facing: deg(p.rot) })),
    lighting: { environment: lighting.env?.preset || project.direction.envPreset || 'look', look_light: lighting.lookLights ?? 1, lights: (lighting.lights || []).map((l) => ({ name: l.name, type: l.type, color: l.color, intensity: l.intensity, x: r2(l.x), y: r2(l.y), z: r2(l.z) })) },
  };
}

// Execute tool calls as one undoable change. Returns a line of feedback per call.
export function applyTools(shotId, calls, tNow = 0) {
  const log = [];
  update((d) => {
    const s = d.shots.find((x) => x.id === shotId);
    const SceneL = d.layouts[s.sceneId] || (d.layouts[s.sceneId] = { characters: {}, props: [] });
    let Lay = blockingOf(d, s);
    const ch = (n) => d.bible.characters.find((c) => c.name.toUpperCase() === String(n || '').toUpperCase());
    const tn = (at) => Math.max(0, Math.min(1, (Number(at) || 0) / Math.max(0.1, s.duration)));
    const posOf = (id, t) => layoutAt(shotLayout(d, s), s, t).characters[id];
    const face = (f, from, t) => {
      if (f == null || f === '') return undefined;
      if (typeof f === 'number' || /^-?\d/.test(String(f))) return (Number(f) * Math.PI) / 180;
      const o = ch(f); const p = o && posOf(o.id, t);
      return p && from ? Math.atan2(p.x - from.x, p.z - from.z) : undefined;
    };
    const setLighting = () => (SceneL.lighting = SceneL.lighting || { env: { preset: d.direction.envPreset || 'look' }, lookLights: 1, lights: [] });
    const upsertKey = (id, t, patch) => {
      s.anim = s.anim || {};
      const base = Lay.characters[id] || posOf(id, 0);
      const keys = s.anim[id] || (s.anim[id] = []);
      if (!keys.length && t > 0.02) keys.push({ t: 0, x: base.x, z: base.z, rot: base.rot || 0, pose: base.pose || 'stand' });
      const cur = posOf(id, t);
      const i = keys.findIndex((k) => Math.abs(k.t - t) < 0.02);
      const k = { t: +t.toFixed(3), x: cur.x, z: cur.z, rot: cur.rot || 0, pose: typeof cur.pose === 'object' ? cur.pose.ground : cur.pose || 'stand', ...(i >= 0 ? keys[i] : {}), ...patch };
      if (i >= 0) keys[i] = k; else keys.push(k);
      keys.sort((a, b) => a.t - b.t);
    };
    let reframeNeeded = false;
    for (const call of calls || []) {
      const tool = call.tool || call.name; const a = call.args || call.arguments || call;
      try {
        switch (tool) {
          case 'move_character': case 'add_character': {
            const c = ch(a.name); if (!c) throw new Error(`no character ${a.name}`);
            const pos = { x: r2(Number(a.x) || 0), z: r2(Number(a.z) || 0) };
            if (a.at != null && tool === 'move_character') { const f = face(a.facing, pos, tn(a.at)); upsertKey(c.id, tn(a.at), { ...pos, ...(f != null ? { rot: f } : {}) }); log.push(`✓ ${c.name} keyed at ${a.at}s`); break; }
            Lay.characters[c.id] = { ...(Lay.characters[c.id] || { rot: 0, pose: 'stand' }), ...pos, ...(a.pose ? { pose: a.pose } : {}) };
            const f = face(a.facing, pos, 0); if (f != null) Lay.characters[c.id].rot = +f.toFixed(4);
            if (s.anim?.[c.id]?.length) delete s.anim[c.id];
            log.push(`✓ ${tool === 'add_character' ? 'added' : 'moved'} ${c.name}`); reframeNeeded = true; break;
          }
          case 'remove_character': { const c = ch(a.name); if (c) { removeFromCast(d, s, c.id); log.push(`✓ removed ${c.name}`); } break; }
          case 'setup': {
            if (a.mode === 'shared') makeShared(d, s); else makeOwn(d, s, a.mode === 'continue' ? 'prev' : 'scene');
            Lay = blockingOf(d, s);
            log.push(`✓ shot is now ${a.mode === 'shared' ? 'sharing the scene blocking' : a.mode === 'continue' ? 'continuing from the previous shot' : 'independent (own blocking)'}`); reframeNeeded = true; break;
          }
          case 'pose': {
            const c = ch(a.name); if (!c || !Lay.characters[c.id]) throw new Error(`${a.name} is not in the scene`);
            if (!POSES.some((p) => p.id === a.pose)) throw new Error(`unknown pose ${a.pose}`);
            if (a.at != null || s.anim?.[c.id]?.length) upsertKey(c.id, a.at != null ? tn(a.at) : tNow, { pose: a.pose }); else Lay.characters[c.id].pose = a.pose;
            log.push(`✓ ${c.name}: ${a.pose}${a.at != null ? ` at ${a.at}s` : ''}`); break;
          }
          case 'keyframe': {
            const c = ch(a.name); if (!c || !Lay.characters[c.id]) throw new Error(`${a.name} is not in the scene`);
            const t = tn(a.at); const patch = {};
            if (a.x != null) patch.x = r2(Number(a.x)); if (a.z != null) patch.z = r2(Number(a.z));
            if (a.pose) patch.pose = a.pose;
            const f = face(a.facing, { x: patch.x ?? posOf(c.id, t).x, z: patch.z ?? posOf(c.id, t).z }, t); if (f != null) patch.rot = +f.toFixed(4);
            upsertKey(c.id, t, patch); log.push(`✓ key ${c.name} at ${a.at}s`); break;
          }
          case 'clear_animation': { const c = ch(a.name); if (c && s.anim) delete s.anim[c.id]; log.push(`✓ cleared ${a.name}'s animation`); break; }
          case 'camera': {
            for (const k of ['size', 'angle', 'movement']) if (a[k]) s[k] = String(a[k]);
            if (a.lens) s.lens = Number(a.lens);
            if (Array.isArray(a.subjects)) s.subjects = a.subjects.map((n) => ch(n)?.id).filter(Boolean);
            reframeNeeded = 'force'; log.push(`✓ camera: ${s.size} ${s.angle} ${s.movement} ${s.lens}mm`); break;
          }
          case 'camera_key': {
            const t = tn(a.at); const k = { pos: a.pos.map(Number), target: a.target.map(Number), lens: Number(a.lens) || s.camera.start.lens, roll: 0 };
            if (t <= 0.02) s.camera.start = k; else if (t >= 0.98) s.camera.end = k; else { s.camera.mid = (s.camera.mid || []).filter((m) => Math.abs(m.t - t) > 0.02); s.camera.mid.push({ t, ...k }); s.camera.mid.sort((x, y) => x.t - y.t); }
            s.movement = 'keyframed'; log.push(`✓ camera key at ${a.at}s`); break;
          }
          case 'clear_camera_keys': s.camera.mid = []; s.movement = describeMove(s.camera); log.push('✓ camera keys cleared'); break;
          case 'shot': if (a.duration) s.duration = Math.max(1, Math.round(Number(a.duration))); if (a.action) s.action = String(a.action); log.push('✓ shot updated'); break;
          case 'add_prop': {
            if (a.type !== 'model' && !PROP_TYPES.some((p) => p.id === a.type)) throw new Error(`unknown prop ${a.type}`);
            const id = Math.random().toString(36).slice(2, 9);
            Lay.props.push({ id, type: a.type, ...(a.type === 'model' ? { modelId: a.modelId, size: Math.max(0.2, Number(a.size) || 1.5), label: a.label } : {}), x: r2(Number(a.x) || 0), z: r2(Number(a.z) || 0), rot: +(((Number(a.facing) || 0) * Math.PI) / 180).toFixed(4), scale: 1 });
            log.push(`✓ added ${a.type} (${id})`); break;
          }
          case 'move_prop': { const p = Lay.props.find((x) => x.id === a.id); if (!p) throw new Error(`no prop ${a.id}`); if (a.x != null) p.x = r2(Number(a.x)); if (a.z != null) p.z = r2(Number(a.z)); if (a.facing != null) p.rot = +((Number(a.facing) * Math.PI) / 180).toFixed(4); log.push(`✓ moved ${p.type}`); break; }
          case 'remove_prop': Lay.props = Lay.props.filter((x) => x.id !== a.id); log.push('✓ prop removed'); break;
          case 'environment': { const l = setLighting(); l.env = { ...(l.env || {}), ...Object.fromEntries(Object.entries({ preset: a.preset, intensity: a.intensity, rotation: a.rotation, exposure: a.exposure, background: a.background }).filter(([, v]) => v != null)) }; log.push(`✓ environment ${l.env.preset}`); break; }
          case 'lighting_setup': {
            const l = setLighting(); const L0 = layoutAt(shotLayout(d, s), s, 0);
            const f = L0.characters[s.subjects[0]] || Object.values(L0.characters)[0] || { x: 0, z: 0 };
            const b = buildSetup(a.setup, [f.x, 1.4, f.z], s.camera.start.pos); l.lights = b.lights; l.lookLights = b.lookLights; log.push(`✓ ${a.setup} lighting`); break;
          }
          case 'add_light': case 'edit_light': {
            const l = setLighting();
            let L = l.lights.find((x) => String(x.name).toLowerCase() === String(a.name || '').toLowerCase());
            if (tool === 'add_light' || !L) { L = { id: Math.random().toString(36).slice(2, 9), name: a.name || 'Light', type: LIGHT_TYPES.some((x) => x.id === a.type) ? a.type : 'spot', color: '#ffffff', intensity: 1, x: 2, y: 2.6, z: 2, tx: 0, ty: 1.3, tz: 0 }; l.lights.push(L); }
            for (const k of ['color', 'type', 'name']) if (a[k]) L[k] = a[k];
            for (const k of ['intensity', 'x', 'y', 'z', 'angle', 'softness']) if (a[k] != null) L[k] = Number(a[k]);
            if (a.aim) { const o = ch(a.aim); const p = o ? posOf(o.id, 0) : null; const v = p ? [p.x, 1.4, p.z] : Array.isArray(a.aim) ? a.aim.map(Number) : null; if (v) Object.assign(L, { tx: v[0], ty: v[1], tz: v[2] }); }
            log.push(`✓ ${tool === 'add_light' ? 'added' : 'changed'} light ${L.name}`); break;
          }
          case 'remove_light': { const l = setLighting(); l.lights = l.lights.filter((x) => String(x.name).toLowerCase() !== String(a.name).toLowerCase()); log.push(`✓ removed light ${a.name}`); break; }
          case 'look_light': setLighting().lookLights = Number(a.level); log.push('✓ look light'); break;
          default: log.push(`✗ unknown tool ${tool}`);
        }
      } catch (e) { log.push(`✗ ${tool}: ${e.message}`); }
    }
    if (reframeNeeded === 'force' || (reframeNeeded && !(s.camera.mid || []).length && s.movement !== 'keyframed' && !s.cameraByHand && !s.performed)) {
      if (reframeNeeded === 'force') { delete s.cameraByHand; delete s.performed; }
      const mid = s.camera.mid;
      frameShot(d, s);
      if (reframeNeeded !== 'force' && mid?.length) s.camera.mid = mid;
    }
  });
  return log;
}
