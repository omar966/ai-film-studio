// Screenplay parsing: Fountain / plain text / Final Draft (.fdx) / PDF lines -> elements -> scenes
export const uid = (p = 'id') => `${p}_${Math.random().toString(36).slice(2, 9)}`;

const HEADING_RE = /^(?:\d+[A-Z]?\s*[.)]?\s+)?(INT\.?\s*\/\s*EXT|EXT\.?\s*\/\s*INT|I\/E|INT|EXT|EST)[.\s]/i;
const TRANSITION_RE = /^(?:[A-Z\s]+TO:|FADE (?:IN|OUT)[.:]?|CUT TO BLACK\.?|SMASH CUT\.?|DISSOLVE TO:?|FADE TO BLACK\.?|THE END\.?)$/;
const EXT_RE = /\s*\((?:V\.O\.|O\.S\.|O\.C\.|CONT'D|CONT’D|CONT\.|VO|OS|PRE-LAP|INTO PHONE|ON PHONE|FILTERED|SUBTITLED)\)\s*/gi;

export const cleanCharName = (s) => s.replace(EXT_RE, ' ').replace(/\^$/, '').replace(/\s+/g, ' ').trim();

function isCharacterCue(line) {
  const t = line.trim();
  if (!t || t.length > 45) return false;
  if (t.startsWith('@')) return true;
  if (HEADING_RE.test(t) || TRANSITION_RE.test(t)) return false;
  const core = t.replace(/\(.*?\)/g, '').trim();
  if (!core || !/[A-Z]/.test(core)) return false;
  if (core !== core.toUpperCase()) return false;
  if (/[.!?:]$/.test(core) && !/\b(?:DR|MR|MRS|MS|ST)\.$/.test(core)) return false;
  return /^[A-Z0-9 .'\-#&À-Ý]+$/.test(core);
}

// Fountain-flavoured parser. Also handles plain-text screenplays.
export function parseFountain(text) {
  let src = text.replace(/\r\n?/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\[\[[\s\S]*?\]\]/g, '');
  // strip title page (key: value block at the very top)
  const lines0 = src.split('\n');
  if (/^(Title|Credit|Author|Authors|Source|Draft date|Contact|Copyright):/i.test(lines0[0] || '')) {
    const i = src.indexOf('\n\n'); src = i >= 0 ? src.slice(i + 2) : '';
  }
  const lines = src.split('\n');
  const els = [];
  let i = 0;
  const push = (type, t) => {
    const last = els[els.length - 1];
    if (type === 'action' && last && last.type === 'action' && !last._closed) last.text += '\n' + t;
    else els.push({ type, text: t });
  };
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) { if (els.length) els[els.length - 1]._closed = true; i++; continue; }
    if (/^#+\s/.test(line) || /^=\s/.test(line) || line === '===') { i++; continue; } // sections/synopses/page breaks
    const prevBlank = i === 0 || !lines[i - 1].trim();
    const nextLine = (lines[i + 1] || '').trim();
    if ((line.startsWith('.') && !line.startsWith('..') && line.length > 1) || HEADING_RE.test(line)) {
      els.push({ type: 'heading', text: line.replace(/^\./, '').replace(/\s*#[^#]+#\s*$/, '').replace(/^\d+[A-Z]?\s*[.)]?\s+/, '').replace(/\s+\d+[A-Z]?\.?$/, '').trim() });
      i++; continue;
    }
    if ((line.startsWith('>') && !line.endsWith('<')) || (TRANSITION_RE.test(line) && prevBlank)) {
      els.push({ type: 'transition', text: line.replace(/^>\s*/, '') }); i++; continue;
    }
    if (line.startsWith('>') && line.endsWith('<')) { push('action', line.slice(1, -1).trim()); i++; continue; }
    if (prevBlank && nextLine && isCharacterCue(line)) {
      const name = line.replace(/^@/, '');
      els.push({ type: 'character', text: name, name: cleanCharName(name) });
      i++;
      while (i < lines.length && lines[i].trim()) {
        const l = lines[i].trim();
        if (/^\(.*\)$/.test(l)) els.push({ type: 'parenthetical', text: l });
        else {
          const last = els[els.length - 1];
          if (last.type === 'dialogue') last.text += ' ' + l; else els.push({ type: 'dialogue', text: l });
        }
        i++;
      }
      continue;
    }
    push('action', line.replace(/^!/, ''));
    i++;
  }
  return els.map(({ _closed, ...e }) => e);
}

// Final Draft XML
export function parseFDX(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const paras = [...doc.querySelectorAll('Content > Paragraph')];
  const map = { 'Scene Heading': 'heading', Action: 'action', Character: 'character', Dialogue: 'dialogue', Parenthetical: 'parenthetical', Transition: 'transition', Shot: 'action', General: 'action' };
  const els = [];
  for (const p of paras) {
    const type = map[p.getAttribute('Type')] || 'action';
    const text = [...p.querySelectorAll('Text')].map((t) => t.textContent).join('').trim();
    if (!text) continue;
    const el = { type, text };
    if (type === 'character') el.name = cleanCharName(text);
    els.push(el);
  }
  return els;
}

// PDF: lines carry indentation (pt from the left-most text). Classify by screenplay layout conventions.
export function parsePdfLines(lines) {
  const xs = lines.filter((l) => l.text.trim()).map((l) => l.x);
  if (!xs.length) return [];
  const sorted = [...xs].sort((a, b) => a - b);
  const left = sorted[Math.floor(sorted.length * 0.05)];
  const spreadOK = sorted[Math.floor(sorted.length * 0.95)] - left > 100;
  if (!spreadOK) return parseFountain(lines.map((l) => (l.gapBefore ? '\n' : '') + l.text).join('\n'));
  const els = [];
  let mode = null, cueInd = 0;
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k];
    const t = l.text.trim();
    if (!t) continue;
    const next = lines.slice(k + 1).find((x) => x.text.trim());
    if (/^\d+\.?$/.test(t) || /^\(MORE\)$/i.test(t) || /^(CONTINUED:?|\(CONTINUED\))$/i.test(t)) continue;
    const ind = l.x - left;
    if (HEADING_RE.test(t) && ind < 40) { els.push({ type: 'heading', text: t.replace(/^\d+[A-Z]?\s*[.)]?\s+/, '').replace(/\s+\d+[A-Z]?\.?$/, '').trim() }); mode = null; continue; }
    if (ind > 200 && (TRANSITION_RE.test(t) || /TO:$/.test(t))) { els.push({ type: 'transition', text: t }); mode = null; continue; }
    // a cue is an indented all-caps line followed by a less-indented (dialogue or parenthetical) line
    const nextInd = next ? next.x - left : 0;
    if (ind > 70 && ind < 300 && isCharacterCue(t) && next && !next.gapBefore && nextInd > 15 && nextInd < ind) {
      els.push({ type: 'character', text: t, name: cleanCharName(t) }); mode = 'dialogue'; cueInd = ind; continue;
    }
    if (mode === 'dialogue' && ind > 15 && ind < cueInd && !(l.gapBefore && !/^\(/.test(t) && ind < 25)) {
      if (/^\(/.test(t)) { els.push({ type: 'parenthetical', text: t }); continue; }
      const last = els[els.length - 1];
      if (last.type === 'dialogue' && !l.gapBefore) last.text += ' ' + t; else els.push({ type: 'dialogue', text: t });
      continue;
    }
    if (l.gapBefore || ind < 15) mode = null;
    const last = els[els.length - 1];
    if (last && last.type === 'action' && !l.gapBefore) last.text += ' ' + t; else els.push({ type: 'action', text: t });
  }
  return els;
}

export function parseHeading(h) {
  const m = h.match(/^(INT\.?\s*\/\s*EXT|EXT\.?\s*\/\s*INT|I\/E|INT|EXT|EST)[.\s]+(.*)$/i);
  let intExt = '', rest = h;
  if (m) { intExt = m[1].toUpperCase().replace(/\s|\./g, ''); rest = m[2]; }
  if (intExt === 'I/E' || intExt === 'EXT/INT') intExt = 'INT/EXT';
  if (intExt === 'EST') intExt = 'EXT';
  const parts = rest.split(/\s+[-–—]\s+/);
  let time = '';
  if (parts.length > 1) time = parts.pop().trim().toUpperCase();
  return { intExt: intExt || 'INT', location: parts.join(' - ').trim().toUpperCase() || 'UNKNOWN', time: time || 'DAY' };
}

export function sceneText(els) {
  return els.map((e) => {
    if (e.type === 'character') return `\n${e.text}`;
    if (e.type === 'dialogue') return `  ${e.text}`;
    if (e.type === 'parenthetical') return `  ${e.text}`;
    if (e.type === 'heading') return e.text;
    return `\n${e.text}`;
  }).join('\n').trim();
}

export function elementsToScenes(els, startNumber = 1) {
  const scenes = [];
  let cur = null;
  const open = (heading) => {
    const h = parseHeading(heading);
    cur = { id: uid('sc'), number: startNumber + scenes.length, heading, ...h, elements: [] };
    scenes.push(cur);
  };
  for (const e of els) {
    if (e.type === 'heading') { open(e.text); continue; }
    if (!cur) {
      if (e.type === 'transition') continue;
      open('INT. UNTITLED - DAY');
    }
    cur.elements.push(e);
  }
  for (const s of scenes) finalizeScene(s);
  return scenes.filter((s) => s.elements.length || s.heading);
}

export function finalizeScene(s) {
  const names = new Set();
  for (const e of s.elements) if (e.type === 'character' && e.name) names.add(e.name);
  // characters introduced in action lines: "MARA (30s)" convention
  for (const e of s.elements) if (e.type === 'action') for (const m of e.text.matchAll(/\b([A-Z][A-Z'\-]{1,}(?: [A-Z][A-Z'\-]{1,})?)\s*\((?:\d|late|early|mid)/g)) names.add(m[1]);
  s.characterNames = [...names];
  s.text = sceneText(s.elements);
  return s;
}

export function parseScriptText(text, ext = 'fountain') {
  if (ext === 'fdx') return elementsToScenes(parseFDX(text));
  return elementsToScenes(parseFountain(text));
}

// Pasting a single scene that may not have a heading
export function parsePastedScene(text, fallbackHeading, startNumber) {
  const els = parseFountain(text);
  if (!els.some((e) => e.type === 'heading')) els.unshift({ type: 'heading', text: fallbackHeading });
  return elementsToScenes(els, startNumber);
}
