// Shot editor "Frames" tab: first-frame stills, video takes, direct Seedance generation, and "fix this shot".
import { useEffect, useState } from 'react';
import { useStore, update } from '../store.js';
import { api } from '../api.js';
import { Btn } from './ui.jsx';
import { generateStills, importStills, importTakes, generateVideo, aiFixShot, videoUrl, mediaSettings } from '../ai/media.js';
import { aiReady, canSee } from '../ai/run.js';

function TakePlayer({ take }) {
  const [url, setUrl] = useState(null);
  useEffect(() => { let a = true; videoUrl(take.videoId).then((u) => a && setUrl(u)).catch(() => {}); return () => { a = false; }; }, [take.videoId]);
  return url ? <video src={url} controls muted loop style={{ width: '100%', borderRadius: 6, display: 'block', background: '#000' }} /> : <div className="svgw" style={{ aspectRatio: '16/9' }}><div className="spin" /></div>;
}

export function FramesPanel({ shot }) {
  const toast = useStore((s) => s.toast);
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState('');
  const [fixNote, setFixNote] = useState('');
  const [fix, setFix] = useState(null);
  const [keys, setKeys] = useState({});
  const m = mediaSettings();
  useEffect(() => { if (api.hasSecret) Promise.all(['gemini', 'openai', 'byteplus'].map((k) => api.hasSecret(k))).then(([g, o, b]) => setKeys({ gemini: g, openai: o, seedream: b, byteplus: b })); }, []);
  const imgReady = !!keys[m.image.provider];
  const run = async (k, fn, ok) => { setBusy(k); try { const r = await fn(); if (ok) toast(typeof ok === 'function' ? ok(r) : ok, 'good'); return r; } catch (e) { toast(e.message, 'error'); } finally { setBusy(null); } };
  const take = (shot.takes || []).find((t) => t.id === shot.selectedTake);
  return (
    <div className="col" style={{ gap: 16 }}>
      <div>
        <h4>First-frame stills</h4>
        <p className="small dim" style={{ margin: '0 0 8px' }}>An image model paints the first frame from the previz layout and your references. Approve a still, and it's sent to Seedance as the start frame: far more control than prompting alone.</p>
        <input className="inp" placeholder="Optional note, e.g. 'rain on the window, she looks tired'" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="row" style={{ marginTop: 8 }}>
          <Btn kind="primary" icon="image" disabled={!!busy || !imgReady} onClick={() => run('stills', () => generateStills(shot.id, { n: 2, note }), (n) => `${n} still${n === 1 ? '' : 's'} ready`)}>{busy === 'stills' ? 'Painting...' : 'Generate 2 stills'}</Btn>
          <Btn icon="open" onClick={() => run('import', () => importStills(shot.id))}>Use my own image</Btn>
        </div>
        {!imgReady && api.isDesktop && <p className="small" style={{ color: 'var(--accent)' }}>Add a key for the image model in Settings, Generation.</p>}
        <div className="gal" style={{ gridTemplateColumns: 'repeat(2, 1fr)', marginTop: 8 }}>
          {(shot.stills || []).map((st) => (
            <div key={st.id} className={`gi ${shot.selectedStill === st.id ? 'on' : ''}`} style={{ position: 'relative' }} onClick={() => update((d) => { d.shots.find((x) => x.id === shot.id).selectedStill = st.id; })}>
              <img src={st.dataUrl} alt="" style={{ aspectRatio: 'auto' }} />
              <span>{shot.selectedStill === st.id ? '✓ First frame' : 'Use as first frame'}</span>
              <button className="btn sm" style={{ position: 'absolute', top: 4, right: 4, padding: '1px 6px' }} onClick={(e) => { e.stopPropagation(); update((d) => { const s = d.shots.find((x) => x.id === shot.id); s.stills = s.stills.filter((x) => x.id !== st.id); if (s.selectedStill === st.id) s.selectedStill = s.stills[0]?.id || null; }); }}>×</button>
            </div>
          ))}
        </div>
        {shot.selectedStill && <Btn sm kind="ghost" onClick={() => update((d) => { d.shots.find((x) => x.id === shot.id).selectedStill = null; })}>Don't use a first frame</Btn>}
      </div>
      <div>
        <h4>Takes</h4>
        <p className="small dim" style={{ margin: '0 0 8px' }}>Bring generated clips back. Keep several takes, pick the best, and the Edit cut uses it.</p>
        <div className="row">
          <Btn icon="open" disabled={!!busy} onClick={() => run('takes', () => importTakes(shot.id), (n) => `${n} take${n === 1 ? '' : 's'} added`)}>Import clip(s)</Btn>
          <Btn kind="ai" icon="film" disabled={!!busy || !keys.byteplus} onClick={() => run('gen', () => generateVideo(shot.id), 'New take from Seedance')} title={keys.byteplus ? `Model ${m.video.model}` : 'Add a BytePlus ModelArk key in Settings, Generation'}>{busy === 'gen' ? 'Generating...' : 'Generate with Seedance'}</Btn>
        </div>
        <div className="col" style={{ gap: 10, marginTop: 10 }}>
          {(shot.takes || []).map((t, i) => (
            <div key={t.id} className="card" style={{ padding: 8, borderColor: shot.selectedTake === t.id ? 'var(--accent)' : 'var(--line)' }}>
              <TakePlayer take={t} />
              <div className="row" style={{ marginTop: 6, flexWrap: 'nowrap' }}>
                <b className="small grow">Take {i + 1} · {t.duration}s{t.source === 'seedance' ? ' · Seedance' : ''}</b>
                {shot.selectedTake === t.id ? <span className="tag good">Best take</span> : <Btn sm onClick={() => update((d) => { d.shots.find((x) => x.id === shot.id).selectedTake = t.id; })}>Use this</Btn>}
                <Btn sm kind="ghost danger" icon="trash" onClick={() => update((d) => { const s = d.shots.find((x) => x.id === shot.id); s.takes = s.takes.filter((x) => x.id !== t.id); if (s.selectedTake === t.id) s.selectedTake = s.takes[0]?.id || null; })} />
              </div>
              {t.review && <div className="small" style={{ marginTop: 4 }}><b style={{ color: t.review.verdict === 'good' ? 'var(--good)' : 'var(--accent)' }}>{t.review.verdict}</b>{t.review.problems?.length ? `: ${t.review.problems.join('; ')}` : ''}</div>}
            </div>
          ))}
        </div>
        {(shot.takes || []).some((t) => t.source === 'upload' && t.duration && Math.abs(t.duration - shot.duration) > 0.6) && <p className="small dim">A take's length differs from the shot's planned length. Trim it in Edit.</p>}
      </div>
      {take && (
        <div>
          <h4>Fix this shot</h4>
          <p className="small dim" style={{ margin: '0 0 8px' }}>The AI compares the chosen take with the previz and your plan, lists what went wrong, and rewrites the prompt for the next generation.</p>
          <input className="inp" placeholder="What bothers you? e.g. 'she should face him, too bright'" value={fixNote} onChange={(e) => setFixNote(e.target.value)} />
          <div className="row" style={{ marginTop: 8 }}>
            <Btn kind="ai" icon="wand" disabled={!!busy || !aiReady()} onClick={async () => { const r = await run('fix', () => aiFixShot(shot.id, take.id, fixNote)); if (r) setFix(r); }}>{busy === 'fix' ? 'Reviewing...' : 'Review take and fix prompt'}</Btn>
            {!canSee() && <span className="small" style={{ color: 'var(--accent)' }}>Needs an AI engine that can see images.</span>}
          </div>
          {fix && (
            <div className="card" style={{ marginTop: 8, padding: 10 }}>
              {(fix.problems || []).map((p2, i) => <div key={i} className="small">• {p2}</div>)}
              {fix.tips && <div className="small dim" style={{ marginTop: 4 }}>{fix.tips}</div>}
              <div className="promptbox" style={{ marginTop: 8 }}>{fix.prompt}</div>
              <div className="row" style={{ marginTop: 6 }}><Btn sm icon="copy" onClick={async () => { await api.copyText(fix.prompt); toast('Copied', 'good'); }}>Copy</Btn><span className="small dim">Saved as this shot's AI-written prompt (see Export).</span></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
