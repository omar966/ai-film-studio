// Interactive cast lineup: everyone side by side with a height ruler and reference objects. Drag to orbit.
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { useStore, update } from '../store.js';
import { Btn } from './ui.jsx';
import { World, makeProp, textSprite } from '../three/world.js';
import { lookById } from '../film/vocab.js';
import { BODY_TYPES, bodyType } from '../three/rig.js';
import { characterModel } from '../three/world.js';
import { heightsOf } from '../three/lighting.js';
import { aiEstimateSizes } from '../ai/tasks.js';
import { aiReady } from '../ai/run.js';
import { titleCase } from '../export/promptBuilder.js';

const ftIn = (m) => { const i = Math.round(m / 0.0254); return `${Math.floor(i / 12)}'${i % 12}"`; };

// Slider for normal sizes (0.3-3 m). For taller characters its range is fixed while you drag, so it never runs away.
function HeightSlider({ value, color, onChange }) {
  const [max, setMax] = useState(() => (value > 3 ? Math.ceil(value * 1.5) : 3));
  const dragging = useRef(false);
  useEffect(() => { if (!dragging.current) setMax(value > 3 ? Math.ceil(value * 1.5) : 3); }, [value]);
  return <input type="range" min="0.3" max={max} step="0.01" value={Math.min(value, max)} style={{ flex: 1, accentColor: color }}
    onPointerDown={() => { dragging.current = true; }} onPointerUp={() => { dragging.current = false; setMax(value > 3 ? Math.ceil(value * 1.5) : 3); }}
    onChange={(e) => onChange(Number(e.target.value))} />;
}

// Type any height (metres). Commits on Enter or when leaving the box, so typing isn't interrupted.
function HeightBox({ value, onChange }) {
  const [v, setV] = useState(value.toFixed(2));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setV(value.toFixed(2)); }, [value, editing]);
  const commit = () => { setEditing(false); const n = Number(String(v).replace(',', '.')); if (n > 0.05 && n <= 200) onChange(Math.round(n * 100) / 100); else setV(value.toFixed(2)); };
  return <input className="inp" style={{ width: 66, padding: '2px 6px', fontFamily: 'var(--mono)' }} value={v} onFocus={() => setEditing(true)} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} title="Height in metres: any value, from 0.1 to 200" />;
}

export function CastLineup() {
  const project = useStore((s) => s.project);
  const toast = useStore((s) => s.toast);
  const host = useRef(null); const st = useRef(null);
  const [refs, setRefs] = useState({ door: true, chair: true, car: false });
  const [busy, setBusy] = useState(false);
  const chars = project.bible.characters.filter((c) => c.role !== 'extra');
  const H = heightsOf(project);
  const ordered = chars; // fixed order so rows never move while you adjust them
  const tallest = Math.max(1.8, ...chars.map((c) => H[c.id] || 1.75));

  useEffect(() => {
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true;
    host.current.appendChild(renderer.domElement);
    const world = new World();
    const cam = new THREE.PerspectiveCamera(30, 2, 0.1, 2000);
    const orbit = new OrbitControls(cam, renderer.domElement);
    orbit.enableDamping = true; orbit.maxPolarAngle = Math.PI * 0.55;
    const extra = new THREE.Group(); world.scene.add(extra);
    let raf;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const w = host.current.clientWidth, h = host.current.clientHeight;
      if (renderer.domElement.width !== Math.floor(w * devicePixelRatio)) { renderer.setPixelRatio(devicePixelRatio); renderer.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); }
      orbit.update(); renderer.render(world.scene, cam);
    };
    loop();
    st.current = { renderer, world, cam, orbit, extra, framed: false };
    world.onAsset = () => st.current?.build?.();
    return () => { cancelAnimationFrame(raf); orbit.dispose(); renderer.dispose(); renderer.domElement.remove(); st.current = null; };
  }, []);

  useEffect(() => {
    const s = st.current; if (!s) return;
    const build = () => {
      const look = lookById(project.direction.look);
      s.world.setEnvironment({ look, intExt: 'INT', time: 'DAY', set: { room: { w: Math.max(30, tallest * 8), d: Math.max(12, tallest * 3), h: Math.max(6, tallest * 1.4) }, props: [] } });
      const gap = Math.max(0.95, tallest * 0.45);
      const layout = { characters: {}, props: [] };
      ordered.forEach((c, i) => { layout.characters[c.id] = { x: (i - (ordered.length - 1) / 2) * gap, z: 0, rot: 0, pose: 'stand' }; });
      s.world.setLayout(layout, project.bible.characters);
      s.extra.clear();
      const half = ((ordered.length - 1) / 2) * gap;
      // height ruler on a back board
      const top = Math.max(2.5, Math.ceil(tallest * 1.12 * 2) / 2);
      const step = top <= 3 ? 0.25 : top <= 8 ? 0.5 : top <= 20 ? 1 : top <= 50 ? 5 : 10;
      const majorEvery = step < 0.5 ? 0.5 : step * 2;
      const gapX = Math.max(0.95, tallest * 0.45);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(half * 2 + 4.5 + gapX * ordered.length * 0.5, top + 0.1), new THREE.MeshStandardMaterial({ color: '#20242c', roughness: 1 }));
      board.position.set(0.6, top / 2, -0.6); s.extra.add(board);
      for (let y = 0; y <= top + 1e-6; y += step) {
        const major = Math.abs(y / majorEvery - Math.round(y / majorEvery)) < 1e-6;
        const line = new THREE.Mesh(new THREE.PlaneGeometry(half * 2 + 4.5, major ? 0.012 : 0.005), new THREE.MeshBasicMaterial({ color: major ? '#8b93a7' : '#4a5263' }));
        line.position.set(0.6, y, -0.59); s.extra.add(line);
        if (major) { const t = textSprite(`${y.toFixed(1)} m`, '#cbd5e1'); t.layers.set(0); t.scale.multiplyScalar(0.55 * Math.max(1, top / 4)); t.position.set(-half - 1.25 * Math.max(1, top / 4), y + 0.05, -0.55); s.extra.add(t); }
      }
      ordered.forEach((c, i) => {
        const h = H[c.id] || 1.75;
        const t = textSprite(`${titleCase(c.name)}  ${h.toFixed(2)} m · ${ftIn(h)}`, c.color); t.layers.set(0); t.scale.multiplyScalar(0.5 * Math.max(1, top / 5));
        t.position.set((i - (ordered.length - 1) / 2) * gap, h + 0.2, 0.1); s.extra.add(t);
      });
      let x = half + 1.2;
      const addRef = (type, label, w) => { const o = makeProp(type, look.palette); o.position.set(x + w / 2, 0, type === 'car' ? 0.6 : 0); if (type === 'door') o.position.z = -0.55; s.extra.add(o); const t = textSprite(label, '#9aa3b5'); t.layers.set(0); t.scale.multiplyScalar(0.45); t.position.set(x + w / 2, type === 'door' ? 2.35 : type === 'car' ? 1.75 : 1.15, 0.2); s.extra.add(t); x += w + 0.4; };
      if (refs.door) addRef('door', 'Door 2.1 m', 1.0);
      if (refs.chair) addRef('chair', 'Chair', 0.6);
      if (refs.car) { x += 1.3; addRef('car', 'Car', 1.8); }
      if (!s.framed || Math.abs(Math.log(top / s.framed)) > 0.35) {
        const cx = (half + x - 0.6) / 2 - half / 2;
        const dist = Math.max(5, (x + half) * 1.25, top * 2.2);
        s.cam.position.set(cx, top * 0.55, dist); s.orbit.target.set(cx, top * 0.4, 0); s.orbit.update(); s.framed = top;
      }
    };
    s.build = build; build();
  }, [project.bible.characters, project.direction.look, refs]);

  const setModel = (c, patch) => update((d) => { const x = d.bible.characters.find((y) => y.id === c.id); const m = characterModel(x); x.model = { ...m, ...patch }; });
  const estimate = async () => { setBusy(true); try { await aiEstimateSizes(); toast('Heights and builds estimated. Adjust anything that looks wrong.', 'good'); } catch (e) { toast(e.message, 'error'); } setBusy(false); };

  if (!chars.length) return null;
  return (
    <div className="card" style={{ marginBottom: 16, padding: 0, overflow: 'hidden' }}>
      <div className="row" style={{ padding: '12px 14px' }}>
        <div className="grow"><h3 style={{ margin: 0 }}>Cast lineup</h3><div className="small muted">Check everyone's size against each other and the world before blocking. Drag to look around, scroll to zoom.</div></div>
        {['door', 'chair', 'car'].map((k) => <label key={k} className="row small"><input type="checkbox" checked={refs[k]} onChange={(e) => setRefs({ ...refs, [k]: e.target.checked })} /> {k}</label>)}
        <Btn kind="ai" icon="sparkle" disabled={busy || !aiReady()} onClick={estimate}>{busy ? 'Estimating...' : 'AI estimate sizes'}</Btn>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 330px' }}>
        <div ref={host} style={{ height: 340, background: '#000', cursor: 'grab' }} />
        <div style={{ padding: 12, overflow: 'auto', maxHeight: 340, borderLeft: '1px solid var(--line)' }} className="col">
          {ordered.map((c) => {
            const m = characterModel(c); const h = H[c.id] || 1.75;
            return (
              <div key={c.id} className="col" style={{ gap: 4, paddingBottom: 8, borderBottom: '1px solid var(--line)' }}>
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <span style={{ width: 10, height: 10, borderRadius: 5, background: c.color }} />
                  <b className="grow" style={{ fontSize: 13 }}>{titleCase(c.name)}</b>
                  {m.kind === 'mannequin' && <select className="inp" style={{ width: 110, padding: '2px 6px' }} value={m.body} onChange={(e) => setModel(c, { body: e.target.value, height: m.height || undefined })}>{BODY_TYPES.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select>}
                </div>
                <div className="row small" style={{ flexWrap: 'nowrap' }}>
                  <HeightSlider value={h} color={c.color} onChange={(v) => setModel(c, { height: v })} />
                  <HeightBox value={h} onChange={(v) => setModel(c, { height: v })} />
                  <span style={{ width: 44, textAlign: 'right', fontFamily: 'var(--mono)' }} className="dim">{ftIn(h)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
