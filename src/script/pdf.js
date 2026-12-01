// Extract positioned text lines from a screenplay PDF (keeps indentation so we can tell cues from action).
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export async function pdfToLines(base64) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const doc = await pdfjs.getDocument({ data: bytes }).promise;
  const out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows = new Map();
    for (const it of content.items) {
      if (!('str' in it) || !it.str.trim()) continue;
      const y = Math.round(it.transform[5]);
      const x = it.transform[4];
      const key = [...rows.keys()].find((k) => Math.abs(k - y) <= 2) ?? y;
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push({ x, str: it.str, w: it.width });
    }
    const ys = [...rows.keys()].sort((a, b) => b - a);
    let prevY = null;
    const gaps = [];
    for (let i = 1; i < ys.length; i++) gaps.push(ys[i - 1] - ys[i]);
    const lineH = gaps.length ? [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : 12;
    for (const y of ys) {
      const items = rows.get(y).sort((a, b) => a.x - b.x);
      let text = '', lastEnd = null;
      for (const it of items) {
        if (lastEnd !== null && it.x - lastEnd > 2 && !text.endsWith(' ')) text += ' ';
        text += it.str; lastEnd = it.x + (it.w || 0);
      }
      out.push({ x: items[0].x, text: text.replace(/\s+/g, ' '), gapBefore: prevY !== null && prevY - y > lineH * 1.5 });
      prevY = y;
    }
    out.push({ x: 0, text: '', gapBefore: true });
  }
  return out;
}
