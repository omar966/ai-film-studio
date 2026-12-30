// Pointing at things: what the director draws on the 3D view while talking, turned into words and a picture for the AI.
// A tap is a pin, a closed shape is a circle around things, a line is an arrow from here to there.
const len = (p) => { let d = 0; for (let i = 1; i < p.length; i++) d += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return d; };
export const INK = '#ff3d6e';

export function kindOf(pts) {
  const L = len(pts), [a, b] = [pts[0], pts[pts.length - 1]], gap = Math.hypot(a[0] - b[0], a[1] - b[1]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  return size < 12 ? 'pin' : L > 70 && gap < 0.3 * L && gap < size * 0.75 ? 'circle' : 'arrow';
}
const inside = (poly, x, y) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
const xz = (p) => `x=${p[0].toFixed(1)}, z=${p[2].toFixed(1)}`;

// view: { pick(x, y) }, nameOf(hit) -> words
export function describeMark(n, kind, pts, view, nameOf) {
  const say = (h) => (!h ? 'outside the picture' : h.kind === 'sky' ? 'the sky' : `${h.id ? nameOf(h) || 'something' : 'the ground'} at ${xz(h.point)}${h.above > 0.15 ? `, ${h.above.toFixed(1)} m above the ground` : ''}`);
  if (kind === 'pin') return `Mark ${n}: a pin on ${say(view.pick(...pts[0]))}`;
  if (kind === 'arrow') {
    const at = (f) => { const L = len(pts) * f; let d = 0; for (let i = 1; i < pts.length; i++) { const s = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); if (d + s >= L) return pts[i]; d += s; } return pts[pts.length - 1]; };
    const via = [0.25, 0.5, 0.75].map((f) => view.pick(...at(f))).filter((h) => h?.point).map((h) => `(${h.point[0].toFixed(1)}, ${h.point[2].toFixed(1)})`);
    return `Mark ${n}: an arrow or line starting at ${say(view.pick(...pts[0]))}, ending at ${say(view.pick(...pts[pts.length - 1]))}${via.length ? `, passing over x,z ${via.join(' ')}` : ''}`;
  }
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), hits = [];
  for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) { const x = x0 + ((i + 0.5) / 9) * (x1 - x0), y = y0 + ((j + 0.5) / 9) * (y1 - y0); if (inside(pts, x, y)) { const h = view.pick(x, y); if (h) hits.push(h); } }
  const by = new Map(); for (const h of hits) if (h.id) by.set(h.id, { h, n: (by.get(h.id)?.n || 0) + 1 });
  const things = [...by.values()].sort((a, b) => b.n - a.n).filter((x) => x.n >= Math.max(1, hits.length * 0.05)).slice(0, 6).map((x) => nameOf(x.h) || 'something');
  const g = hits.filter((h) => h.kind === 'ground' && h.point), span = (k) => (g.length ? [Math.min(...g.map((h) => h.point[k])), Math.max(...g.map((h) => h.point[k]))].map((v) => v.toFixed(1)).join(' to ') : '');
  return `Mark ${n}: a circle around ${things.join(', ') || (g.length ? 'empty ground' : hits.some((h) => h.kind === 'sky') ? 'the sky' : 'nothing solid')}${g.length ? ` (ground inside it: x ${span(0)}, z ${span(2)})` : ''}`;
}

export const pathOf = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
export function headOf(pts) { // arrow head
  const b = pts[pts.length - 1]; let a = pts[0]; for (let i = pts.length - 2; i >= 0; i--) if (Math.hypot(pts[i][0] - b[0], pts[i][1] - b[1]) > 14) { a = pts[i]; break; }
  const d = Math.atan2(b[1] - a[1], b[0] - a[0]), p = (o) => [b[0] - 15 * Math.cos(d + o), b[1] - 15 * Math.sin(d + o)]; return [p(0.45), b, p(-0.45)];
}
// the picture of the view with the marks on it
export async function inkedPicture(snapshot, w, h, strokes, width = 960) {
  if (!snapshot) return null;
  const im = new Image(); im.src = snapshot; await im.decode();
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'), k = im.width / w; void h; void width;
  g.drawImage(im, 0, 0); g.scale(k, k); g.lineCap = g.lineJoin = 'round';
  for (const s of strokes) {
    const draw = (pts) => { for (const [col, lw] of [['#fff', 7], [INK, 4]]) { g.strokeStyle = col; g.lineWidth = lw; g.stroke(new Path2D(pathOf(pts))); } };
    const [x, y] = s.pts[0]; if (s.kind !== 'pin') draw(s.kind === 'circle' ? [...s.pts, s.pts[0]] : s.pts); if (s.kind === 'arrow') draw(headOf(s.pts));
    g.fillStyle = INK; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 12, 0, 7); g.fill(); g.stroke(); g.fillStyle = '#fff'; g.font = 'bold 14px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(s.n), x, y + 0.5);
  }
  return c.toDataURL('image/jpeg', 0.85);
}
