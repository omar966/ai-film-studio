// Scene assistant: chat with an AI that acts on the scene through tools (blocking, animation, camera, lighting).
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store.js';
import { Btn } from './ui.jsx';
import { assistantTurn } from '../ai/tasks.js';
import { aiReady, activeProvider } from '../ai/run.js';
import { api } from '../api.js';
import { startRecording, audioCtx, encodeWav } from '../audio/audio.js';
import { mediaSettings } from '../ai/media.js';

// mic recording -> 16 kHz mono WAV -> speech to text
async function toWav16k(bytes) {
  const b = await audioCtx().decodeAudioData(bytes.buffer.slice(0));
  const off = new OfflineAudioContext(1, Math.ceil(b.duration * 16000), 16000);
  const s = off.createBufferSource(); s.buffer = b; s.connect(off.destination); s.start();
  return encodeWav(await off.startRendering());
}
async function speak(text) {
  try { const bytes = await api.ttsSpeak({ text, rate: 1.05 }); const b = await audioCtx().decodeAudioData(bytes.buffer.slice(0)); const s = audioCtx().createBufferSource(); s.buffer = b; s.connect(audioCtx().destination); s.start(); } catch (_) {}
}

const SUGGEST = [
  'Make it moodier, low key with a cold rim light',
  'At 2 seconds she stands up and walks to the window',
  'Swap their positions and have them face each other',
  'Slow orbit around him, ending on a close-up',
  'Add a sofa against the back wall and sit him on it',
  'Warmer, golden-hour light through the window',
];

export function Assistant({ shot, t }) {
  const chats = useStore((s) => s.chats);
  const undo = useStore((s) => s.undo);
  const toast = useStore((s) => s.toast);
  const key = shot.sceneId;
  const msgs = chats[key] || [];
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [rec, setRec] = useState(null);
  const [hearing, setHearing] = useState(false);
  const end = useRef(null);
  const talk = async () => {
    if (!rec) { try { setRec(await startRecording()); } catch (e) { toast(`Microphone: ${e.message}`, 'error'); } return; }
    const bytes = await rec.stop(); setRec(null); setHearing(true);
    try {
      const m = mediaSettings().stt;
      const said = (await api.transcribe({ provider: m.provider, model: m.model || undefined, wav: await toWav16k(bytes) })).trim();
      if (said) send(said); else toast("Didn't catch that. Try again.", 'info');
    } catch (e) { toast(e.message, 'error'); }
    setHearing(false);
  };
  const push = (m) => useStore.setState((s) => ({ chats: { ...s.chats, [key]: [...(s.chats[key] || []), m] } }));
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs.length, busy]);
  const send = async (message) => {
    const m = (message ?? text).trim(); if (!m || busy) return;
    setText(''); push({ role: 'user', text: m });
    setBusy(true);
    try {
      const r = await assistantTurn(shot.id, msgs, m, t);
      push({ role: 'assistant', text: r.reply || 'Done.', log: r.log, undoable: r.log.some((l) => l.startsWith('✓')) });
      if (mediaSettings().speakReplies && r.reply) speak(r.reply);
    } catch (e) { push({ role: 'assistant', text: `Something went wrong: ${e.message}`, error: true }); }
    setBusy(false);
  };
  const ready = aiReady();
  return (
    <div className="col" style={{ gap: 10, height: '100%' }}>
      <div className="small muted">Talk to your on-set assistant. It can move and pose people, keyframe animation, frame the camera, dress the set and light the scene, then tells you what it did. Undo anything with Ctrl+Z. Using {activeProvider()?.name || 'no engine'}.</div>
      <div className="col" style={{ gap: 8, minHeight: 200 }}>
        {!msgs.length && <div className="chips">{SUGGEST.map((s) => <button key={s} className="chip" style={{ fontSize: 11.5, padding: '4px 10px', textAlign: 'left' }} onClick={() => send(s)} disabled={!ready}>{s}</button>)}</div>}
        {msgs.map((m, i) => (
          <div key={i} style={{ alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start', maxWidth: '92%', background: m.role === 'user' ? '#f5b54422' : m.error ? '#f8717118' : 'var(--panel2)', border: `1px solid ${m.role === 'user' ? '#f5b54455' : 'var(--line2)'}`, borderRadius: 12, padding: '8px 11px', fontSize: 13 }}>
            <div style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div>
            {m.log?.length > 0 && <div className="small" style={{ marginTop: 6, color: 'var(--muted)', fontFamily: 'var(--mono)', fontSize: 11 }}>{m.log.map((l, j) => <div key={j} style={{ color: l.startsWith('✗') ? 'var(--bad)' : undefined }}>{l}</div>)}</div>}
            {m.undoable && i === msgs.length - 1 && <button className="btn sm ghost" style={{ marginTop: 4 }} onClick={() => { undo(); toast('Undone', 'info'); }}>Undo this</button>}
          </div>
        ))}
        {busy && <div className="row small muted"><span className="spin" /> Working on the scene...</div>}
        <div ref={end} />
      </div>
      <div style={{ position: 'sticky', bottom: -14, background: 'var(--bg2)', paddingBottom: 4 }}>
        <textarea className="inp" rows={3} value={text} disabled={!ready} onChange={(e) => setText(e.target.value)} placeholder={ready ? 'e.g. "Elias leans on the counter, she paces behind him, keep it handheld"' : 'Set up an AI engine in Settings'}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <div className="row" style={{ marginTop: 6 }}>
          <Btn kind="primary" icon="sparkle" disabled={!text.trim() || busy || !ready} onClick={() => send()}>Send</Btn>
          {api.transcribe && <Btn kind={rec ? 'danger' : ''} disabled={busy || hearing || !ready} onClick={talk} title="Talk to the assistant: click, speak, click again">{rec ? '■ Done talking' : hearing ? 'Listening...' : '🎙 Talk'}</Btn>}
          <span className="small dim grow">Enter to send, Shift+Enter for a new line. Playhead {(t * shot.duration).toFixed(1)}s.</span>
          {msgs.length > 0 && <Btn sm kind="ghost" onClick={() => useStore.setState((s) => ({ chats: { ...s.chats, [key]: [] } }))}>Clear</Btn>}
        </div>
      </div>
    </div>
  );
}
