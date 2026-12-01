import { pdfToLines } from './pdf.js';
import { parsePdfLines, elementsToScenes, parseScriptText } from './parse.js';

export async function scenesFromFile(file) {
  if (file.ext === 'pdf') {
    const lines = await pdfToLines(file.base64);
    return elementsToScenes(parsePdfLines(lines));
  }
  if (file.ext === 'fdx') return parseScriptText(file.text, 'fdx');
  return parseScriptText(file.text, 'fountain');
}

// Images: keep a display copy (max 1024px) in the project, remember the original path for export.
export function prepImage(img, slot) {
  return new Promise((resolve) => {
    const el = new Image();
    el.onload = () => {
      const k = Math.min(1, 1024 / Math.max(el.width, el.height));
      const c = document.createElement('canvas');
      c.width = Math.round(el.width * k); c.height = Math.round(el.height * k);
      c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
      resolve({ id: Math.random().toString(36).slice(2, 9), slot, name: img.name, path: img.path || null, dataUrl: c.toDataURL('image/jpeg', 0.9) });
    };
    el.onerror = () => resolve(null);
    el.src = img.dataUrl;
  });
}

export function filesToImages(fileList, api) {
  return Promise.all([...fileList].filter((f) => f.type.startsWith('image/')).map((f) => new Promise((res) => {
    const r = new FileReader();
    r.onload = () => res({ name: f.name, path: api.pathForFile ? api.pathForFile(f) : null, dataUrl: r.result });
    r.readAsDataURL(f);
  })));
}
