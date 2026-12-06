// Sketchfab: free downloadable models (Creative Commons) from your own account, used as set pieces and locations.
import { api } from '../api.js';
import { useStore, update, getProject } from '../store.js';
import { uid } from '../script/parse.js';
import { PROP_TYPES } from '../film/vocab.js';

export const sketchfabReady = async () => !!(api.sketchfab && (await api.hasSecret?.('sketchfab')));
export const searchModels = (q, opts = {}) => api.sketchfab.search({ q, maxFaces: opts.maxFaces ?? 250000, count: opts.count ?? 18 });

export async function downloadModel(result, kind = 'set') {
  const st = useStore.getState();
  const jid = uid('job');
  st.addJob({ id: jid, title: `Sketchfab: ${result.name}`, provider: 'Sketchfab', status: 'running', started: Date.now() });
  try {
    const meta = await api.sketchfab.download({ uid: result.uid, name: result.name, kind, author: result.author, license: result.license, url: result.url });
    await useStore.getState().loadLibrary();
    useStore.getState().removeJob(jid);
    return meta;
  } catch (e) { useStore.getState().patchJob(jid, { status: 'error', error: e.message }); setTimeout(() => useStore.getState().removeJob(jid), 9000); throw e; }
}

// real-world size of a piece (longest side, metres) so a downloaded model replaces a block at the right scale
const SIZE = { table: 1.6, chair: 0.9, sofa: 2.1, bed: 2.1, door: 2.1, window: 1.5, wall: 4, box: 0.8, car: 4.3, tree: 6, lamp: 1.6, pillar: 3.5, counter: 2.4, shelf: 2, desk: 1.4, bench: 1.8, stairs: 2.2, fence: 3, railing: 3, rock: 1.6, tv: 1.2 };
export const pieceSize = (p) => p.size || SIZE[p.type] || 1.5;

// A connection or login problem fails the same way for every model, so callers stop at the first one
export function sketchfabFailure(e) {
  const text = String(e?.message || e).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');
  return { text, fatal: /fetch failed|network|ENOTFOUND|ECONN|ETIMEDOUT|\b40[13]\b|token|unauthori[sz]ed|forbidden/i.test(text) };
}

// Swap the simple blocks of a location's set (or a scene's props) for real models
export async function upgradePieces(locationId, { only, onStep } = {}) {
  const loc = getProject().bible.locations.find((l) => l.id === locationId);
  const pieces = (loc.set?.props || []).filter((p) => p.type !== 'model' && p.type !== 'custom' && !['wall', 'door', 'window'].includes(p.type) && (!only || only.includes(p.id))).slice(0, 10);
  let n = 0; const cache = {};
  for (const p of pieces) {
    const q = (p.label || PROP_TYPES.find((t) => t.id === p.type)?.label || p.type).replace(/\b(the|a|an)\b/gi, '').trim();
    onStep?.(q);
    try {
      const results = cache[q] || (cache[q] = await searchModels(q, { count: 6, maxFaces: 150000 }));
      const best = results[0]; if (!best) continue;
      const meta = await downloadModel(best, 'set');
      update((d) => {
        const L = d.bible.locations.find((x) => x.id === locationId);
        const q2 = L.set.props.find((x) => x.id === p.id); if (!q2) return;
        Object.assign(q2, { type: 'model', modelId: meta.id, size: pieceSize(p), label: p.label || best.name, was: p.type }); delete L.set.starter;
      });
      n++;
    } catch (e) {
      // a connection or login problem fails the same way for every piece: say it once and stop
      const f = sketchfabFailure(e);
      useStore.getState().toast(f.fatal ? `Sketchfab is not reachable (${f.text}). The set keeps its simple blocks.` : `Sketchfab "${q}": ${f.text}`, 'error');
      if (f.fatal) break;
    }
  }
  return n;
}

// Every library model the project uses, with Sketchfab credits (CC licences require attribution)
export function usedModelIds(project) {
  const ids = new Set();
  for (const c of project.bible.characters) if (c.model?.modelId) ids.add(c.model.modelId);
  for (const l of project.bible.locations) { if (l.setModel?.modelId) ids.add(l.setModel.modelId); for (const p of l.set?.props || []) if (p.modelId) ids.add(p.modelId); }
  for (const L of Object.values(project.layouts || {})) for (const p of L.props || []) if (p.modelId) ids.add(p.modelId);
  for (const s of project.shots) for (const p of s.blocking?.props || []) if (p.modelId) ids.add(p.modelId);
  return [...ids];
}
export function creditsText(project, library) {
  const used = usedModelIds(project).map((id) => library.find((m) => m.id === id)).filter((m) => m?.sketchfab);
  if (!used.length) return '';
  return ['3D models from Sketchfab used in this project (Creative Commons; keep these credits):', '', ...used.map((m) => `- "${m.name}" by ${m.sketchfab.author || 'unknown'} (${m.sketchfab.license}) ${m.sketchfab.url || ''}`)].join('\n');
}
