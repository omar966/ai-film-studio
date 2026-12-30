// A live conversation that changes the scene while it talks. The AI answers in lines: plain lines are spoken,
// lines starting with { are actions, and each one is carried out the moment it arrives, so you watch it build.
// Talking over it (or typing) interrupts it; what you said is taken into account and it goes on.
import { api } from '../api.js';
import { activeProvider, runAI } from '../ai/run.js';
import { describeMark, inkedPicture, kindOf } from './marks.js';
import { Ears, Mouth, transcribe, blip, talkSettings } from './voice.js';

export const PERSONA = `You are the creative partner of a film director, talking with them out loud while the two of you build a film scene in 3D inside their previsualisation app. Everything you say is spoken by a voice, and everything you do appears on their screen at once.

HOW YOU TALK: like a trusted production designer and cinematographer in the room: warm, quick, concrete, with taste. One or two short spoken sentences per turn, no lists, no markdown, no numbers or coordinates out loud, never describe your tools or JSON. Say what it will FEEL like, not what you typed. Have ideas of your own: now and then offer one specific suggestion, or one question that opens the scene up ("What if the only light is the lantern in the boat?"). Don't end every turn with a question. If they are only thinking aloud or asking something, just talk back and change nothing. Speech recognition makes mistakes: read what they most likely meant (names and places are in the state below).

HOW YOU ANSWER: a sequence of LINES, each of one kind:
- a plain line is spoken. {{FIRST}}
- a line starting with { is one action, a single complete JSON object on ONE line: {"do": "...", ...}. It is carried out as soon as the line is finished, so put the things that change the picture most first and build outward from there.
Write nothing else: no code fences, no blank commentary. After a big build you may close with one more short spoken line.
Be decisive and generous: when they describe something, do all of it, with the richness an artist would bring, not the minimum. When they ask for a small tweak, change only that. Never undo or restyle things they did not mention.
With the director's message you get the current state and usually a picture of what they see. Trust those over your memory: the director also changes things by hand.
{"do": "look"} shows you a fresh picture after your changes. Use it after building something new or complex to check your own work, then fix what looks wrong (things floating, sunk, overlapping, too dark, wrong size). Not needed for small tweaks.
{"do": "undo"} takes back your last turn's changes, when they ask for it.

SHOW AND TELL: the director can draw on the 3D view while talking. You get the picture with their red numbered marks, and for each mark what is under it, with positions. "This", "here", "from here to there", "like that" mean the marks. An arrow can mean a path to walk, a direction to move or turn something, or where light comes from: go by what they say. They can also show you something on their webcam, or a reference picture: take from it what they mean (a gesture, a pose, a sketch, a colour, a mood) and don't comment on the person or their room.
NOTES: sometimes they collect numbered notes and hand them over together, like a director's notes after a rehearsal. Do every one, in order. Right after finishing a note send {"do":"done","note":2,"text":"what you did, 3-8 words"}. If you can't do one, or need to choose, still send done, with the reason in "text" and "open":true.`;
const FIRST_SELF = 'ALWAYS start with one short spoken line (under 15 words) so the director hears you straight away, then act.';
const FIRST_DONE = 'Your quick first reaction ("Oh, I like that") is spoken for you, automatically, the moment they stop talking. So never open with a reaction, an acknowledgement or a repeat of what they asked: go straight to the actions, or straight to your answer. Then say something only when it adds something: what it now feels like, or an idea.';
// a small fast model that only reacts, so there is never a silence while the big one thinks
const REFLEX = (place) => `You are the voice of a creative partner sitting next to a film director (${place}). A slower colleague does the actual work and gives the real answers. You only give the first human reaction, spoken out loud within a second, while the colleague gets going.
Reply with ONE short spoken line, 2 to 9 words, warm and natural, that fits exactly what they just said. Vary it: never the same opening twice. Examples of the register: "Ooh, cold and empty. Yes." / "Right, lonelier." / "Hm, let me think about that." / "Okay, closer on him." / "Got it, on it."
Never say what exactly will be built or changed, never suggest, never ask, never answer a question (react with something like "Good question..."), never mention a colleague. No quotes, no emoji. The director is talking to you: whatever they say, answer only with that one line.`;

const notebook = new Map();
const memory = new Map(); // conversations by place (this session only), so closing and opening a page goes on where you were
const STOP = /^(ok(ay)?,? )?(stop|stop it|stop talking|wait|hold on|hang on|hold it|pause|quiet|be quiet|shh+|never ?mind)[.!\s]*$/i;
const GO = /^(ok(ay)?,? |alright,? |so,? )*(go|go ahead|go for it|that'?s (all|it)( for now)?|that is (all|it)|i'?m done|all done|do (it|them|them all|all of (it|them))|send (it|them|the notes|my notes)?|over to you|your turn)( now| please)?[.!\s]*$/i;
const UNDO = /^(ok(ay)?,? )?(please )?(undo|undo (that|it|this)|take that back|go back one)( please)?[.!\s]*$/i;

let current = null; // only one conversation at a time
export const quiet = () => { if (current?.phase === 'on') current.mute(true); };

export class TalkSession {
  // adapter: { key, title, greeting, system(), context(why) -> { state, images }, act(action) -> string, begin(), end(), undo(), look(action) -> { text, images }, provider? }
  constructor(adapter, onChange) {
    this.a = adapter; this.change = onChange; this.id = `talk_${Math.random().toString(36).slice(2, 9)}`;
    this.lines = memory.get(adapter.key) || []; memory.set(adapter.key, this.lines);
    this.phase = 'off'; this.error = null; this.muted = false; this.level = 0; this.owed = 0; this.turn = null; this.queue = []; this.note = '';
    this.tray = { groups: [], pics: [] }; this.notesOn = false; this.notes = notebook.get(adapter.key) || []; notebook.set(adapter.key, this.notes); this.markN = 0;
    this.mouth = new Mouth({ onState: () => this.touch(), onError: (e) => { if (!this.voiceErr) { this.voiceErr = true; this.fail(`The voice isn't working: ${e.message}`); } } });
  }
  touch() { this.change?.(); }
  fail(text) { this.error = text; this.touch(); }
  push(who, text, extra) { const l = { who, text, acts: [], ...extra }; this.lines.push(l); if (this.lines.length > 200) this.lines.shift(); this.touch(); return l; }
  // what the orb shows
  get state() {
    if (this.phase !== 'on') return this.phase;
    if (this.hearing) return 'hearing';
    if (this.writing) return 'writing';
    if (this.notesOn && !this.turn && !this.mouth.audible) return this.ears && !this.muted ? 'noting' : 'idle';
    if (this.mouth.audible) return 'speaking';
    if (this.turn) return this.turn.acted ? 'working' : 'thinking';
    return this.ears && !this.muted ? 'listening' : 'idle';
  }

  async open({ mic = true } = {}) {
    this.phase = 'starting'; this.error = null; this.touch();
    const p = activeProvider();
    this.live = !!api.talk && !!p && (p.id === 'claude' || /(^|[\\/])claude(\.\w+)?$/.test(p.cmd || ''));
    if (current && current !== this) current.close(); current = this;
    if (this.live) {
      this.unsub = api.talk.onEvent((m) => { if (m.id === this.id) this.event(m); else if (m.id === `${this.id}q`) this.reflexEvent(m); });
      const { _found, ...provider } = p;
      this.quick = talkSettings().effort !== 'off'; if (this.quick) api.talk.start({ id: `${this.id}q`, provider: { ...provider, model: 'haiku' }, system: REFLEX(this.a.title === 'Direct it by talking' ? 'you are planning a shot together' : 'you are building a place together') }).catch(() => { this.quick = false; });
      await this.connect();
    }
    if (mic) await this.listen();
    this.phase = 'on'; this.a.onOpen?.(); this.touch();
    if (!this.lines.length && this.a.greeting) { this.push('ai', this.a.greeting); this.mouth.say(this.a.greeting); }
  }
  async listen() {
    try {
      if (talkSettings().ears === 'local' || talkSettings().mouth === 'local') await api.voice?.load();
      this.ears = new Ears({
        aiTalking: () => this.mouth.audible, onLevel: (v) => { this.level = v; },
        onStart: () => { this.hearing = true; this.mouth.stop(); this.startShowing(); this.touch(); },
        onDrop: () => { this.hearing = false; this.stopShowing(true); this.touch(); },
        onPause: (pcm) => { this.early = transcribe(pcm).catch(() => null); }, onResume: () => { this.early = null; },
        onUtterance: async (pcm) => {
          const early = this.early; this.early = null;
          this.hearing = false; this.stopShowing(); this.writing = (this.writing || 0) + 1; blip(); this.touch();
          let text = ''; try { text = (early && await early) ?? await transcribe(pcm); } catch (e) { this.fail(e.message); }
          this.writing--; this.touch(); if (text) this.say(text); else this.tour = [];
        },
      });
      await this.ears.open();
    } catch (e) { this.ears?.close(); this.ears = null; this.fail(/denied|NotAllowed/i.test(`${e.name} ${e.message}`) ? 'The microphone is blocked. Allow it in Windows Settings, Privacy, Microphone. You can type meanwhile.' : `No microphone or speech recognition: ${e.message}. You can type meanwhile.`); }
  }
  connect() {
    const p = activeProvider(); const { _found, ...provider } = p;
    this.connected = true; this.owed = 0;
    return api.talk.start({ id: this.id, provider, system: this.system(), effort: talkSettings().effort });
  }
  system() {
    const past = this.lines.filter((l) => l.text).slice(-16);
    return `${PERSONA.replace('{{FIRST}}', this.quick ? FIRST_DONE : FIRST_SELF)}\n\n${this.a.system()}${past.length ? `\n\nEARLIER IN THIS CONVERSATION:\n${past.map((l) => `${l.who === 'you' ? 'DIRECTOR' : 'YOU'}: ${l.text}${l.acts.length ? ` [did: ${l.acts.length} changes]` : ''}`).join('\n')}` : ''}`;
  }
  mute(on) { this.muted = on; this.ears?.pause(on); this.hearing = false; this.touch(); }
  close() {
    if (this.phase === 'on') this.a.onClose?.();
    this.phase = 'off'; this.mouth.stop(); this.ears?.close(); this.ears = null; if (this.turn) { this.turn.dead = true; this.a.end?.(); } this.turn = null; this.queue = [];
    if (this.live) { api.talk.stop(this.id); api.talk.stop(`${this.id}q`); this.unsub?.(); } if (current === this) current = null; this.stopShowing(true); this.connected = false; this.touch();
  }

  // ---- showing while talking: marks on the view, the webcam, a picture, or just moving the view around
  marksInView() { const v = this.a.view?.(); if (!v) return []; const sig = v.sig(); return this.tray.groups.find((g) => g.sig === sig)?.strokes || []; }
  async addMark(pts) {
    const v = this.a.view?.(); if (!v) return; const sig = v.sig(), kind = kindOf(pts); this.inkAt = Date.now();
    let g = this.tray.groups.find((x) => x.sig === sig); if (!g) { g = { sig, strokes: [], words: [] }; this.tray.groups.push(g); if (this.tray.groups.length > 5) this.tray.groups.shift(); }
    const n = ++this.markN; g.strokes.push({ n, kind, pts }); g.words.push(describeMark(n, kind, pts, v, (h) => this.a.nameOf(h)));
    const shot = v.snapshot(960), w = v.el.clientWidth; g.making = inkedPicture(shot, w, v.el.clientHeight, [...g.strokes]).then((u) => { g.image = u; }).catch(() => {}); this.touch();
  }
  undoMark() { const g = this.tray.groups[this.tray.groups.length - 1]; if (!g) return; g.strokes.pop(); g.words.pop(); this.markN--; if (!g.strokes.length) this.tray.groups.pop(); else { const v = this.a.view?.(); if (v && v.sig() === g.sig) g.making = inkedPicture(v.snapshot(960), v.el.clientWidth, 0, [...g.strokes]).then((u) => { g.image = u; }); } this.touch(); }
  addPicture(dataUrl, label) { this.tray.pics.push({ dataUrl, label: label || 'A picture the director shows you' }); if (this.tray.pics.length > 6) this.tray.pics.shift(); this.touch(); }
  clearTray() { this.tray = { groups: [], pics: [] }; this.markN = 0; this.touch(); }
  get trayCount() { return this.tray.groups.reduce((n, g) => n + g.strokes.length, 0) + this.tray.pics.length; }
  startShowing() { // while they speak: the webcam when it is on, and the views they move through
    clearInterval(this.showing); this.tour = []; this.cams = []; const t0 = Date.now(), v = this.a.view?.(); let last = v?.sig(), prev = last;
    const cam = () => { const u = this.camFrame?.(); if (u) this.cams.push({ dataUrl: u, label: `The director's webcam, ${((Date.now() - t0) / 1000).toFixed(0)} s into what they said` }); };
    cam();
    this.showing = setInterval(() => {
      const w = this.a.view?.(); if (this.cams.length < 4 && Date.now() - t0 > this.cams.length * 1500) cam();
      if (!w) return; const s = w.sig(); if (s !== last && s === prev && s !== 'playing' && this.tour.length < 4) { last = s; const u = w.snapshot(640); if (u) this.tour.push({ dataUrl: u, label: `The view they moved to ${((Date.now() - t0) / 1000).toFixed(0)} s into what they said` }); } prev = s;
    }, 350);
  }
  stopShowing(drop) { clearInterval(this.showing); this.showing = null; if (drop) { this.tour = []; this.cams = []; } }
  // everything shown since the last thing that was said, as words and pictures
  async takeTray() {
    for (let i = 0; i < 80 && (this.penDown || (this.inkAt && Date.now() - this.inkAt < 900)); i++) await new Promise((r) => setTimeout(r, 100)); // still drawing: wait for the pen
    const { groups, pics } = this.tray; await Promise.all(groups.map((g) => g.making));
    if (!this.cams?.length && this.camFrame) { const u = this.camFrame(); if (u) this.cams = [{ dataUrl: u, label: 'The director\'s webcam now' }]; }
    const tour = groups.length ? [] : (this.tour || []).slice(0, -1); // the last one is the view they are in now, which is always sent
    const out = { words: groups.flatMap((g) => g.words), images: [...groups.filter((g) => g.image).map((g) => ({ dataUrl: g.image, label: `What the director marked (${g.strokes.map((s) => s.n).join(', ')})` })), ...tour, ...(this.cams || []), ...pics] };
    this.tour = []; this.cams = []; this.clearTray(); return out;
  }

  // something the director said (or typed)
  async say(text) {
    text = String(text).trim(); if (!text || this.phase !== 'on') return;
    this.error = null; this.mouth.stop();
    if (STOP.test(text)) { this.push('you', text); await this.interrupt(); return; }
    if (this.notesOn && this.notes.some((n) => n.status === 'open') && GO.test(text)) { this.sendNotes(); return; }
    if (UNDO.test(text)) { this.push('you', text); await this.interrupt(); try { await this.a.undo(); this.note += '(The director undid your last changes.)\n'; this.push('ai', 'Undone.'); this.mouth.say('Undone.'); } catch (e) { this.push('ai', 'There is nothing to take back.'); this.mouth.say('There is nothing to take back.'); } return; }
    if (this.notesOn) { const t = await this.takeTray(); this.addNote(text, t); return; }
    const line = this.push('you', text); if (!this.penDown) this.reflex(text);
    const t = await this.takeTray(); if (t.images.length || t.words.length) { line.shown = t.images.map((x) => x.dataUrl); this.touch(); }
    this.post({ text: t.words.length ? `${text}\n(${t.words.join('. ')})` : text, images: t.images });
  }
  async post(m) {
    this.queue.push(m);
    if (this.pumping) { this.interrupt(); return; }
    this.pumping = true;
    try { while (this.queue.length && this.phase === 'on') { const q = this.queue.splice(0); await this.run(q.map((x) => x.text).join('\n'), q.flatMap((x) => x.images || [])); } } finally { this.pumping = false; this.touch(); }
  }
  // ---- notes: collected while looking around, handed over together, ticked off one by one
  addNote(text, t) { const n = this.notes.reduce((m, x) => Math.max(m, x.n), 0) + 1; this.notes.push({ n, text, words: t.words, images: t.images, status: 'open' }); this.touch(); }
  setNotes(on) { this.notesOn = on; if (on && this.turn == null) this.mouth.stop(); this.touch(); }
  sendNotes(only) {
    const list = this.notes.filter((n) => (only ? n === only : n.status === 'open')); if (!list.length) return;
    this.notesOn = false; for (const n of list) { n.status = 'sent'; n.reply = ''; }
    this.push('you', only ? `Note ${only.n} again: ${only.text}` : `Here ${list.length === 1 ? 'is my note' : `are my ${list.length} notes`}.`); this.reflex(list.length === 1 ? list[0].text : `Here are my ${list.length} notes.`);
    this.post({ text: `${only ? 'This note is not right yet, look at it again' : 'MY NOTES, do them all'}:\n${list.map((n) => `NOTE ${n.n}: ${n.text}${n.words.length ? `\n  (${n.words.join('. ')})` : ''}`).join('\n')}`, images: list.flatMap((n) => n.images.slice(0, 3).map((x) => ({ ...x, label: `For note ${n.n}. ${x.label}` }))).slice(0, 14) });
  }
  dropNote(n) { const i = this.notes.indexOf(n); if (i >= 0) this.notes.splice(i, 1); this.touch(); }
  clearNotes() { this.notes.splice(0); this.touch(); }
  // ---- the first reaction
  reflex(text) { if (!this.live || !this.quick) return; this.rx = { buf: '', at: Date.now() }; api.talk.send({ id: `${this.id}q`, text: text.slice(0, 600) }); }
  reflexEvent(m) {
    if (m.type === 'closed') { this.quick = false; return; }
    const r = this.rx; if (!r) return;
    if (m.type === 'text') r.buf += m.text;
    if (m.type === 'end' || m.type === 'result') { this.rx = null; const x = r.buf.replace(/["*_]/g, '').split('\n')[0].trim(); if (x && x.length < 90 && Date.now() - r.at < 8000 && !this.hearing && !this.turn?.line) { this.push('ai', x, { quick: true }); this.mouth.say(x); } }
  }
  async interrupt() {
    const t = this.turn; if (!t || t.dead) return;
    t.dead = true; this.mouth.stop();
    this.note += `(You were interrupted while answering${t.line?.acts.length ? `; done so far: ${t.line.acts.slice(-12).map((x) => x.text).join('; ')}` : ''}. Carry on with what is still wanted.)\n`;
    if (this.live && t.sent && !t.ended) { api.talk.interrupt(this.id); await Promise.race([t.closed, new Promise((r) => setTimeout(r, 2500))]); }
    t.finish();
  }
  async run(message, shown = []) {
    const t = this.turn = { buf: '', chain: Promise.resolve(), looks: 0, want: null, line: null, dead: false };
    t.done = new Promise((r) => { t.finish = r; }); t.closed = new Promise((r) => { t.close = r; });
    this.touch(); this.a.begin?.();
    try {
      const ctx = await this.a.context(); if (t.dead) return;
      const note = this.note; this.note = '';
      await this.ask(t, `${ctx.state}\n\n${note}DIRECTOR: ${message}`, [...(ctx.images || []), ...shown]);
      while (!t.dead && t.want && t.looks < 3) {
        const want = t.want; t.want = null; t.looks++;
        await new Promise((r) => setTimeout(r, 250)); // let the 3D view catch up
        const v = await this.a.look(want); if (t.dead) break;
        await this.ask(t, `${v.text}\nIf something is wrong, fix it now (at most a few words out loud, or none). If it is good, answer with one short spoken line only.`, v.images);
      }
    } catch (e) { if (!t.dead) this.fail(e.message); }
    finally { this.a.end?.(); if (this.turn === t) this.turn = null; this.partial = ''; this.touch(); }
  }
  // send one message and work through the answer as it streams in
  async ask(t, text, images = []) {
    t.buf = ''; t.ended = false; t.line = null;
    if (this.live) {
      if (!this.connected) await this.connect();
      t.over = new Promise((r) => { t.answered = r; });
      t.sent = true;
      if (!(await api.talk.send({ id: this.id, text, images }))) throw new Error('The conversation was cut off. Say it again.');
      await Promise.race([t.over, t.done]);
    } else {
      const history = this.lines.slice(-14, -1).filter((l) => l.text).map((l) => `${l.who === 'you' ? 'DIRECTOR' : 'YOU'}: ${l.text}`).join('\n');
      const r = await Promise.race([runAI(`${PERSONA.replace('{{FIRST}}', FIRST_SELF)}\n\n${this.a.system()}\n\nTHE CONVERSATION SO FAR:\n${history || '(just started)'}\n\n${text}`, { title: 'Talking', images }), t.done]);
      if (t.dead) return; this.text(t, r); this.flush(t);
    }
    if (!t.dead) { this.flush(t); await Promise.race([t.chain, t.done]); }
    if (t.error) throw new Error(t.error);
  }
  event(m) {
    const t = this.turn;
    if (m.type === 'text') { if (t && !t.dead && !t.ended) this.text(t, m.text); return; }
    if (m.type === 'end') { if (t && !t.ended) { t.ended = true; this.owed++; t.answered?.(); } return; }
    if (m.type === 'result') {
      if (this.owed > 0) { this.owed--; return; }
      if (!t) return;
      if (m.error && !t.dead) t.error = m.error;
      t.ended = true; t.close(); t.answered?.(); return;
    }
    if (m.type === 'closed') { this.connected = false; if (t && !t.dead) { t.error = m.error; t.ended = true; t.close(); t.answered?.(); } else if (m.error) this.fail(m.error); }
  }
  text(t, s) {
    t.buf += s; let i;
    while ((i = t.buf.indexOf('\n')) >= 0) { const l = t.buf.slice(0, i); t.buf = t.buf.slice(i + 1); this.lineIn(t, l); }
    if (!/^\s*[{`]/.test(t.buf) && !t.json) {
      const m = t.buf.match(/^(.{12,}?[.!?…])\s+(?=\S)/); if (m) { t.buf = t.buf.slice(m[0].length); this.speak(t, m[1]); } // speak each sentence as soon as it is there
      this.partial = t.buf.replace(/^say:\s*/i, '');
    } else this.partial = '';
    this.touch();
  }
  flush(t) { const l = t.buf; t.buf = ''; if (l.trim()) this.lineIn(t, l); if (t.json) { t.json = ''; } this.partial = ''; }
  lineIn(t, l) {
    const s = l.trim(); if (!s || /^```/.test(s)) return;
    if (t.json || s[0] === '{') { // an action, usually on one line
      t.json = (t.json ? t.json + '\n' : '') + s;
      let a = null; try { a = JSON.parse(t.json); } catch (_) { try { a = JSON.parse(t.json.replace(/,\s*([}\]])/g, '$1')); } catch (__) { if (t.json.length > 20000) t.json = ''; return; } }
      t.json = ''; this.action(t, a); return;
    }
    this.speak(t, s);
  }
  row(t) { return t.line || (t.line = this.push('ai', '')); }
  speak(t, s) {
    const x = s.replace(/^(say|you|assistant)\s*:\s*/i, '').replace(/^["“]|["”]$/g, '').replace(/[*_`]/g, '').trim(); if (!x) return;
    const row = this.row(t); row.text = row.text ? `${row.text} ${x}` : x; this.mouth.say(x); this.touch();
  }
  action(t, a) {
    if (!a || typeof a !== 'object') return;
    if (a.do === 'look') { t.want = a; return; }
    if (a.do === 'done') { t.chain = t.chain.then(() => { const n = this.notes.find((x) => x.n === Number(a.note)); if (n) { n.status = a.open ? 'open' : 'done'; n.reply = String(a.text || '').slice(0, 160); this.touch(); } }); return; }
    const row = this.row(t); t.acted = true;
    t.chain = t.chain.then(async () => {
      if (t.dead) return;
      const x = { text: '', ok: true };
      try { x.text = (a.do === 'undo' ? (await this.a.undo(), 'took it back') : await this.a.act(a)) || ''; } catch (e) { x.ok = false; x.text = `${a.do}: ${e.message}`; this.note += `(This did not work: ${x.text})\n`; }
      if (x.text) row.acts.push(x); this.touch();
    });
  }
}
