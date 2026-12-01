// Pull a colour palette out of an image (small k-means in the browser).
export function extractPalette(dataUrl, k = 5) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); const S = 64;
      c.width = S; c.height = Math.max(1, Math.round((S * img.height) / img.width));
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      const px = [];
      for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2]]);
      let cents = Array.from({ length: k }, (_, i) => px[Math.floor(((i + 0.5) * px.length) / k)].slice());
      for (let it = 0; it < 10; it++) {
        const sums = cents.map(() => [0, 0, 0, 0]);
        for (const p of px) {
          let best = 0, bd = Infinity;
          cents.forEach((c2, j) => { const dd = (p[0] - c2[0]) ** 2 + (p[1] - c2[1]) ** 2 + (p[2] - c2[2]) ** 2; if (dd < bd) { bd = dd; best = j; } });
          const s = sums[best]; s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
        }
        cents = sums.map((s, j) => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : cents[j]));
        cents.counts = sums.map((s) => s[3]);
      }
      const counts = cents.counts || cents.map(() => 1);
      const hex = cents.map((c2, i) => ({ c: '#' + c2.map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''), n: counts[i] }))
        .sort((a, b) => b.n - a.n).map((x) => x.c);
      resolve(hex);
    };
    img.onerror = () => resolve([]);
    img.src = dataUrl;
  });
}

// Merge palettes from several images into one of n colours
export async function paletteFromImages(images, n = 5) {
  const all = [];
  for (const im of images) all.push(...(await extractPalette(im.dataUrl, 4)));
  if (!all.length) return [];
  // greedy pick of distinct colours
  const toRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const out = [];
  for (const c of all) {
    if (out.every((o) => { const a = toRgb(o), b = toRgb(c); return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 40; })) out.push(c);
    if (out.length >= n) break;
  }
  return out;
}
