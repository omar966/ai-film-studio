import { useRef, useState } from 'react';
import { useStore } from '../store.js';
import { Btn } from './ui.jsx';

// Act it out: film yourself (webcam) or pick a video of someone acting; body tracking on this computer turns it into pose keys
export function ActItOut({ duration, onActed }) {
  const toast = useStore((s) => s.toast);
  const [secs, setSecs] = useState(() => Math.max(3, Math.min(12, Math.round(duration || 5))));
  const [state, setState] = useState(null); // { what, count, progress }
  const vid = useRef(null);
  const fileIn = useRef(null);
  const done = (keys, from) => {
    if (!keys?.length) return;
    const len = keys[keys.length - 1].time || 0.01;
    const k = len > duration ? duration / len : 1; // longer than the shot: squeeze it in; shorter: real speed, then hold
    onActed(keys.map((x) => ({ t: +Math.min(1, (x.time * k) / duration).toFixed(3), pose: x.pose })));
    toast(`Acted ${from}: ${keys.length} poses over ${(len * k).toFixed(1)}s. Press Play to watch.`, 'good');
  };
  const webcam = async () => {
    if (!navigator.mediaDevices?.getUserMedia) { toast('No camera found on this computer.', 'error'); return; }
    setState({ what: 'Loading body tracking...' });
    try {
      const cap = await import('../three/capture.js');
      const keys = await cap.captureWebcam({ seconds: secs,
        onStream: (st) => { if (vid.current) { vid.current.srcObject = st; if (st) vid.current.play().catch(() => {}); } },
        onCount: (n) => setState({ what: n ? `Get ready... ${n}` : 'Action!', count: n }),
        onProgress: (p) => setState({ what: 'Action!', progress: p }) });
      done(keys, 'on camera');
    } catch (e) { toast(/Permission|NotAllowed/i.test(e.name + e.message) ? 'The camera was blocked. Allow camera access and try again.' : e.message, 'error'); }
    setState(null);
  };
  const video = async (file) => {
    if (!file) return;
    setState({ what: 'Loading body tracking...' });
    try {
      const cap = await import('../three/capture.js');
      const keys = await cap.captureVideo(file, { maxSeconds: Math.max(duration * 2, 12), onProgress: (p) => setState({ what: `Reading the video... ${Math.round(p * 100)}%`, progress: p }) });
      done(keys, 'from the video');
    } catch (e) { toast(e.message, 'error'); }
    setState(null);
  };
  return (
    <div className="col" style={{ gap: 4 }}>
      <div className="row small" style={{ gap: 6, flexWrap: 'wrap' }}>
        <span className="muted" title="Act the moment yourself: your movement becomes this character's poses through the shot">Act it out</span>
        <Btn sm kind="ghost" icon="camera" disabled={!!state} onClick={webcam} title="Film yourself with this computer's camera: a 3-second countdown, then act. Stand back so the camera sees you down to the hips (or your whole body).">Webcam</Btn>
        <select className="inp" style={{ width: 70, padding: '3px 6px' }} value={secs} disabled={!!state} onChange={(e) => setSecs(Number(e.target.value))} title="How long to record">{[3, 5, 8, 12, 20].map((n) => <option key={n} value={n}>{n}s</option>)}</select>
        <Btn sm kind="ghost" icon="film" disabled={!!state} onClick={() => fileIn.current?.click()} title="Use a video of someone acting it (filmed on a phone is fine)">Use a video</Btn>
        <input ref={fileIn} type="file" accept="video/*,.mp4,.webm,.mov,.m4v" style={{ display: 'none' }} onChange={(e) => { video(e.target.files?.[0]); e.target.value = ''; }} />
        {state && <span className="small" style={{ color: 'var(--accent)' }}>{state.what}</span>}
      </div>
      <div style={{ position: 'relative', display: state && !String(state.what).startsWith('Reading') && !String(state.what).startsWith('Loading') ? 'block' : 'none', maxWidth: 260 }}>
        <video ref={vid} muted playsInline style={{ width: '100%', borderRadius: 6, transform: 'scaleX(-1)', background: '#000' }} />
        {state?.count > 0 && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 56, fontWeight: 700, color: '#fff', textShadow: '0 2px 8px #000' }}>{state.count}</div>}
        {state?.progress != null && <div style={{ position: 'absolute', left: 0, bottom: 0, height: 4, width: `${Math.round(state.progress * 100)}%`, background: '#ef4444' }} />}
      </div>
    </div>
  );
}
