// The talk panel: one orb to start talking, live captions, what is being done to the scene, and a box to type instead.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store.js';
import { api } from '../api.js';
import { Btn, Icon } from './ui.jsx';
import { TalkInk } from './TalkInk.jsx';
import { TalkSession, quiet } from '../talk/session.js';
import { VOICES, Mouth, saveTalkSettings, talkSettings } from '../talk/voice.js';
import { aiReady, activeProvider } from '../ai/run.js';

const WORDS = { off: 'Talk', starting: 'Getting ready...', listening: 'Listening', noting: 'Taking notes', hearing: 'I hear you', writing: 'Got it...', thinking: 'Thinking', working: 'Working on it', speaking: 'Talking (just talk over me)', idle: 'Type to me' };

function VoiceSettings({ onClose }) {
  useStore((s) => s.settings);
  const t = talkSettings(), [keys, setKeys] = useState({}), [eleven, setEleven] = useState([]), [sys, setSys] = useState([]), [trying, setTrying] = useState(false);
  const toast = useStore((s) => s.toast);
  useEffect(() => { (async () => { const k = { openai: await api.hasSecret?.('openai'), eleven: await api.hasSecret?.('elevenlabs') }; setKeys(k); if (k.eleven) api.elevenVoices?.().then(setEleven).catch(() => {}); api.ttsVoices?.().then(setSys).catch(() => {}); })(); }, []);
  const list = t.mouth === 'eleven' ? eleven.map((v) => [v.id, v.name]) : t.mouth === 'system' ? sys.map((v) => [v.id, v.name]) : VOICES[t.mouth] || [];
  const test = () => { setTrying(true); const m = new Mouth({ onState: (on) => { if (!on) setTrying(false); }, onError: (e) => { setTrying(false); toast(e.message, 'error'); } }); m.say("Hey. Picture it: one lantern, thick fog, and somebody we can't quite see."); };
  return (
    <div className="talkset col" style={{ gap: 8 }}>
      <div className="row"><b className="grow">Voice</b><Btn sm kind="ghost" icon="close" onClick={onClose} title="Close" /></div>
      <label className="small muted">It speaks with</label>
      <select className="inp" value={t.mouth} onChange={(e) => saveTalkSettings({ mouth: e.target.value })}>
        {api.voice && <option value="local">Natural voice on this computer (free, private)</option>}
        <option value="openai" disabled={!keys.openai}>OpenAI voices{keys.openai ? '' : ' (add a key in Settings)'}</option>
        <option value="eleven" disabled={!keys.eleven}>ElevenLabs voices{keys.eleven ? '' : ' (add a key in Settings)'}</option>
        <option value="system">The computer's own voice (robotic)</option>
        <option value="off">No voice, only text</option>
      </select>
      {t.mouth !== 'off' && <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <select className="inp grow" style={{ minWidth: 0 }} value={t.voice[t.mouth] || list[0]?.[0] || ''} onChange={(e) => saveTalkSettings({ voice: { ...t.voice, [t.mouth]: e.target.value } })}>{list.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        <Btn sm icon="play" disabled={trying} onClick={test}>Hear it</Btn>
      </div>}
      {['local', 'system'].includes(t.mouth) && <><label className="small muted">Speed: {t.speed.toFixed(2)}x</label><input type="range" min="0.8" max="1.4" step="0.05" value={t.speed} onChange={(e) => saveTalkSettings({ speed: Number(e.target.value) })} /></>}
      <label className="small muted">It listens with</label>
      <select className="inp" value={t.ears} onChange={(e) => saveTalkSettings({ ears: e.target.value })}>
        {api.voice && <option value="local">Speech recognition on this computer (free, private)</option>}
        <option value="openai" disabled={!keys.openai}>OpenAI transcription (most accurate)</option>
        <option value="eleven" disabled={!keys.eleven}>ElevenLabs Scribe</option>
        <option value="windows">Windows speech recognition</option>
      </select>
      <label className="small muted">How it thinks</label>
      <select className="inp" value={t.effort} onChange={(e) => saveTalkSettings({ effort: e.target.value })}>
        <option value="low">Quick: answers right away</option><option value="medium">Balanced</option><option value="high">Careful: better builds, slower answers</option>
      </select>
      <span className="small dim">Changes here apply the next time you start talking.</span>
    </div>
  );
}

export function TalkDock({ adapter, className = '' }) {
  const [, redraw] = useState(0);
  const sess = useRef(null), orb = useRef(null), log = useRef(null);
  const [text, setText] = useState(''), [set, setSet] = useState(false), [small, setSmall] = useState(false), [voice, setVoice] = useState(null);
  const ready = aiReady();
  const providers = useStore((s) => s.providerStatus); void providers;
  if (!sess.current || sess.current.a !== adapter) { sess.current?.close(); sess.current = new TalkSession(adapter, () => redraw((n) => n + 1)); }
  const s = sess.current, st = s.state, on = s.phase !== 'off';
  useEffect(() => { window.__afsTalk = sess.current; }); // for debugging from devtools
  useEffect(() => { quiet(); return () => { sess.current?.close(); camStop.current?.(); }; }, []); // a panel that opens on top hushes the one below
  // tools for showing: the pen, collecting notes, the webcam, pictures
  const [pen, setPen] = useState(false), [cam, setCam] = useState(null), vid = useRef(null), camStop = useRef(null), pic = useRef(null);
  const toast = useStore((x) => x.toast);
  const camera = async () => {
    if (cam) { camStop.current?.(); return; }
    try {
      const m = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } }); setCam(m);
      camStop.current = () => { m.getTracks().forEach((x) => x.stop()); setCam(null); s.camFrame = null; camStop.current = null; };
      s.camFrame = () => { const v = vid.current; if (!v?.videoWidth) return null; const c = document.createElement('canvas'); c.width = 512; c.height = Math.round((512 * v.videoHeight) / v.videoWidth); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.8); };
    } catch (e) { toast(/denied|NotAllowed/i.test(`${e.name}${e.message}`) ? 'The camera is blocked. Allow it in Windows Settings, Privacy, Camera.' : 'No camera found on this computer.', 'error'); }
  };
  useEffect(() => { if (vid.current && cam) { vid.current.srcObject = cam; vid.current.play().catch(() => {}); } }, [cam, small]);
  const addFile = (f) => { if (!f || !f.type.startsWith('image/')) return; const u = URL.createObjectURL(f), im = new Image(); im.onload = () => { const k = Math.min(1, 1024 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = im.width * k; c.height = im.height * k; c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); sess.current.addPicture(c.toDataURL('image/jpeg', 0.85), 'A reference picture from the director'); }; im.src = u; };
  useEffect(() => { if (!api.voice) return undefined; api.voice.state().then(setVoice); return api.voice.onState(setVoice); }, []);
  useEffect(() => { // the orb breathes with your voice and with its own
    if (!on) return undefined; let id;
    const tick = () => { id = requestAnimationFrame(tick); const v = s.mouth.audible ? s.mouth.level : s.level; orb.current?.style.setProperty('--lv', (0.75 * Number(orb.current.style.getPropertyValue('--lv') || 0) + 0.25 * v).toFixed(3)); };
    tick(); return () => cancelAnimationFrame(id);
  }, [on, s]);
  const n = s.lines.length, last = s.lines[n - 1];
  useEffect(() => { if (log.current) log.current.scrollTop = 1e9; }, [n, last?.text, last?.acts.length, s.partial]);
  const start = (mic) => s.open({ mic });
  const endTalk = () => { camStop.current?.(); setPen(false); s.close(); };
  const open = s.notes.filter((x) => x.status === 'open').length, marks = s.trayCount;
  const send = async (m) => { const t = (m ?? text).trim() || (m == null && marks ? 'Look at what I marked.' : ''); if (!t) return; setText(''); if (!on) await s.open({ mic: false }); s.say(t); };
  const needs = voice && !voice.installed && (talkSettings().ears === 'local' || talkSettings().mouth === 'local');
  const loading = st === 'starting' && voice && ['downloading', 'loading'].includes(voice.status);

  return (
    <div onPaste={(e) => { const f = [...(e.clipboardData?.files || [])].filter((x) => x.type.startsWith('image/')); if (f.length && on) { e.preventDefault(); f.forEach(addFile); } }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (on) [...e.dataTransfer.files].forEach(addFile); }} className={`talk ${on ? 'on' : ''} ${small ? 'small' : ''} ${className}`} onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      {set && <VoiceSettings onClose={() => setSet(false)} />}
      {on && !small && adapter.banner?.() && <div className="talkbanner"><span className="small dim">{adapter.banner().head}</span><div>{adapter.banner().text}</div></div>}
      {on && !small && <div className="talklog" ref={log}>
        {!n && <div className="small dim">Just say it, the way you would to a person: a mood, a memory, a picture in your head. Change your mind any time, even while I'm working.</div>}
        {s.lines.slice(-40).map((l, i) => (
          <div key={i} className={`tl ${l.who}`}>
            {l.text && <div>{l.text}</div>}
            {l.shown?.length > 0 && <div className="shown">{l.shown.map((u, j) => <img key={j} src={u} alt="What you showed" />)}</div>}
            {l.acts.length > 0 && <div className="acts">{l.acts.map((a, j) => <span key={j} className={a.ok ? '' : 'bad'} title={a.text}>{a.ok ? '✓' : '✗'} {a.text}</span>)}</div>}
          </div>
        ))}
        {s.partial && <div className="tl ai partial"><div>{s.partial}</div></div>}
        {n > 0 && !s.turn && adapter.hints && n < 3 && <div className="chips" style={{ gap: 4 }}>{adapter.hints.map((h) => <button key={h} className="chip" style={{ fontSize: 11.5, padding: '3px 9px', textAlign: 'left' }} onClick={() => send(h)}>{h}</button>)}</div>}
      </div>}
      {on && !small && s.notes.length > 0 && <div className="talknotes">
        <div className="row small" style={{ gap: 6 }}><b className="grow">Your notes</b>{open > 0 && <Btn sm kind="primary" icon="check" onClick={() => s.sendNotes()} title='Hand them all over (or just say "go ahead")'>Do {open === 1 ? 'it' : `all ${open}`}</Btn>}<Btn sm kind="ghost" onClick={() => s.clearNotes()} title="Clear all notes">Clear</Btn></div>
        {s.notes.map((x) => <div key={x.n} className={`tn ${x.status}`}>
          <span className="n">{x.status === 'done' ? '✓' : x.n}</span>
          {x.images[0] && <img src={x.images[0].dataUrl} alt="" />}
          <div className="grow" style={{ minWidth: 0 }}>{x.status === 'open' ? <textarea rows={Math.min(4, Math.ceil(x.text.length / 34))} value={x.text} onChange={(e) => { x.text = e.target.value; s.touch(); }} aria-label={`Note ${x.n}`} /> : <div>{x.text}</div>}{x.reply && <div className="small dim">{x.reply}</div>}{x.status === 'sent' && s.turn && <div className="small dim">Working on it...</div>}</div>
          {x.status === 'done' || (x.status === 'sent' && !s.turn) ? <button className="talkico" onClick={() => s.sendNotes(x)} title="Not right yet: do this note again"><Icon name="refresh" size={13} /></button> : null}
          {x.status !== 'sent' && <button className="talkico" onClick={() => s.dropNote(x)} title="Remove this note"><Icon name="close" size={13} /></button>}
        </div>)}
      </div>}
      {cam && <div className="talkcam"><video ref={vid} muted playsInline /><span className="small">It sees you while you talk</span><button className="talkico" onClick={() => camStop.current?.()} title="Turn the camera off"><Icon name="close" size={14} /></button></div>}
      {on && <TalkInk session={s} on={pen} />}
      {on && <div className="talktools">
        <button className={pen ? 'on' : ''} onClick={() => setPen((v) => !v)} title="Draw on the 3D view while you talk: circle a thing, tap a spot, draw an arrow for a path. Right-drag and wheel still move the view."><Icon name="pencil" size={13} />Point</button>
        <button className={s.notesOn ? 'on' : ''} onClick={() => s.setNotes(!s.notesOn)} title='Collect notes: look around, talk and draw. Each thing you say becomes a numbered note. Then press Do all, or say "go ahead".'><Icon name="direction" size={13} />Notes</button>
        <button className={cam ? 'on' : ''} onClick={camera} title="Show it something on your webcam while you talk: a gesture, a pose, a sketch"><Icon name="camera" size={13} />Camera</button>
        <button onClick={() => pic.current?.click()} title="Show it a reference picture (or paste one here)"><Icon name="image" size={13} />Picture</button>
        <input ref={pic} type="file" accept="image/*" multiple hidden onChange={(e) => { [...e.target.files].forEach(addFile); e.target.value = ''; }} />
        {marks > 0 && <span className="pend">{marks} to show<button onClick={() => (s.tray.groups.length ? s.undoMark() : s.clearTray())} title="Take the last one back"><Icon name="undo" size={12} /></button></span>}
      </div>}
      {on && !small && adapter.buttons && <div className="row" style={{ gap: 6 }}>{adapter.buttons.map((b, i) => <Btn key={i} sm kind={i ? 'ghost' : 'primary'} icon={b.icon} disabled={!!s.turn} onClick={b.run}>{b.label}</Btn>)}</div>}
      {s.error && <div className="talkerr small">{s.error}</div>}
      <div className="talkbar">
        <button ref={orb} className={`orb ${st}`} disabled={!ready || st === 'starting'} onClick={() => (!on ? start(true) : st === 'speaking' || st === 'thinking' || st === 'working' ? s.interrupt() : s.ears ? s.mute(!s.muted) : s.listen().then(() => redraw((k) => k + 1)))}
          title={!ready ? 'Connect an AI engine in Settings first' : !on ? 'Start talking' : st === 'listening' ? 'Click to mute the microphone' : s.muted ? 'Click to listen again' : 'Click to interrupt'}><span /></button>
        <div className="talkmain">
          {!on ? <><b>{adapter.title}</b><span className="small dim">{!ready ? 'Connect an AI engine in Settings first' : needs ? 'Click the orb. The first time it downloads its voice (about 180 MB, once).' : `Click the orb and just talk. With ${activeProvider()?.name || 'your AI'}.`}</span></>
            : loading ? <><b>{voice.status === 'downloading' ? `Downloading its voice, once: ${Math.round(voice.progress * 100)}%` : 'Waking up...'}</b><div className="talkprog"><i style={{ width: `${Math.round((voice.progress || 0) * 100)}%` }} /></div></>
              : <><b>{s.muted && st === 'idle' ? 'Microphone off' : WORDS[st]}</b>
                <input className="inp" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } }} placeholder={s.notesOn ? 'say or type a note' : marks ? 'say what you mean, or press Enter' : 'or type here'} aria-label="Type to the assistant" /></>}
        </div>
        {!on && ready && <Btn sm kind="ghost" onClick={() => start(false)} title="Talk by typing, without the microphone">Type</Btn>}
        <button className="talkico" onClick={() => setSet((v) => !v)} title="Voice settings"><Icon name="settings" size={15} /></button>
        {on && <button className="talkico" onClick={() => setSmall((v) => !v)} title={small ? 'Show the conversation' : 'Hide the conversation'}><Icon name={small ? 'up' : 'down'} size={15} /></button>}
        {on && <button className="talkico" onClick={endTalk} title="End the conversation"><Icon name="close" size={15} /></button>}
      </div>
    </div>
  );
}
