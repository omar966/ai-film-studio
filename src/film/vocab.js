// Film language used across the app: shot sizes, angles, camera moves, lenses, and the art direction options.

// frameH = vertical metres of the world the frame should cover at the subject; y = look-at height on a 1.75 m person
export const SHOT_SIZES = [
  { id: 'EWS', label: 'Extreme Wide', short: 'EWS', frameH: 16, y: 1.0, hint: 'World and scale; the person is tiny' },
  { id: 'WS', label: 'Wide', short: 'WS', frameH: 4.6, y: 1.0, hint: 'Whole space, the character in context' },
  { id: 'FS', label: 'Full', short: 'FS', frameH: 2.25, y: 0.95, hint: 'Head to toe' },
  { id: 'MWS', label: 'Medium Wide', short: 'MWS', frameH: 1.45, y: 1.12, hint: 'Knees up (cowboy)' },
  { id: 'MS', label: 'Medium', short: 'MS', frameH: 1.0, y: 1.3, hint: 'Waist up' },
  { id: 'MCU', label: 'Medium Close-up', short: 'MCU', frameH: 0.68, y: 1.47, hint: 'Chest up' },
  { id: 'CU', label: 'Close-up', short: 'CU', frameH: 0.42, y: 1.6, hint: 'Face fills the frame' },
  { id: 'ECU', label: 'Extreme Close-up', short: 'ECU', frameH: 0.17, y: 1.64, hint: 'Eyes, mouth, a detail' },
  { id: 'INS', label: 'Insert', short: 'INS', frameH: 0.35, y: 0.8, hint: 'An object or a hand' },
];

export const ANGLES = [
  { id: 'eye', label: 'Eye level', hint: 'Neutral, honest' },
  { id: 'low', label: 'Low angle', hint: 'Power, threat, heroism' },
  { id: 'high', label: 'High angle', hint: 'Vulnerable, observed' },
  { id: 'overhead', label: 'Overhead', hint: 'God view, pattern, isolation' },
  { id: 'dutch', label: 'Dutch tilt', hint: 'Unease, madness' },
  { id: 'ots', label: 'Over shoulder', hint: 'Conversation, connection' },
  { id: 'pov', label: 'POV', hint: "Through a character's eyes" },
  { id: 'aerial', label: 'Aerial', hint: 'Drone height, epic scale' },
];

export const MOVEMENTS = [
  { id: 'static', label: 'Static', hint: 'Locked off' },
  { id: 'push-in', label: 'Push in', hint: 'Toward the subject: tension, realisation' },
  { id: 'pull-out', label: 'Pull out', hint: 'Away from the subject: reveal, loneliness' },
  { id: 'pan-left', label: 'Pan left', hint: 'Rotate left on the spot' },
  { id: 'pan-right', label: 'Pan right', hint: 'Rotate right on the spot' },
  { id: 'tilt-up', label: 'Tilt up', hint: 'Reveal height' },
  { id: 'tilt-down', label: 'Tilt down', hint: 'Reveal below' },
  { id: 'truck-left', label: 'Truck left', hint: 'Slide sideways' },
  { id: 'truck-right', label: 'Truck right', hint: 'Slide sideways' },
  { id: 'tracking-forward', label: 'Track forward', hint: 'Follow behind or alongside' },
  { id: 'tracking-back', label: 'Lead back', hint: 'Walk backward ahead of the subject' },
  { id: 'orbit-left', label: 'Orbit left', hint: 'Circle the subject' },
  { id: 'orbit-right', label: 'Orbit right', hint: 'Circle the subject' },
  { id: 'crane-up', label: 'Crane up', hint: 'Rise for a grand reveal' },
  { id: 'crane-down', label: 'Crane down', hint: 'Descend into the scene' },
  { id: 'zoom-in', label: 'Zoom in', hint: 'Optical, flatter feel' },
  { id: 'zoom-out', label: 'Zoom out', hint: 'Optical reveal' },
  { id: 'dolly-zoom', label: 'Dolly zoom', hint: 'Vertigo effect' },
  { id: 'handheld', label: 'Handheld', hint: 'Raw, documentary energy' },
  { id: 'whip-pan', label: 'Whip pan', hint: 'Fast snap to the next subject' },
  { id: 'drone-flyover', label: 'Drone flyover', hint: 'Sweep in from above' },
  { id: 'keyframed', label: 'Keyframed', hint: 'Your own camera keyframes' },
];

export const LENSES = [14, 18, 24, 35, 50, 85, 135, 200];
export const lensFeel = (mm) => mm <= 18 ? 'ultra-wide, distorted' : mm <= 28 ? 'wide, immersive' : mm <= 40 ? 'natural wide' : mm <= 60 ? 'natural, human eye' : mm <= 100 ? 'portrait, shallow focus' : 'telephoto, compressed';

export const ASPECTS = [
  { id: '16:9', value: 16 / 9, label: '16:9', hint: 'TV and YouTube' },
  { id: '2.39:1', value: 2.39, label: '2.39:1', hint: 'Anamorphic cinema' },
  { id: '1.85:1', value: 1.85, label: '1.85:1', hint: 'Theatrical flat' },
  { id: '21:9', value: 21 / 9, label: '21:9', hint: 'Ultra-wide' },
  { id: '4:3', value: 4 / 3, label: '4:3', hint: 'Classic, intimate' },
  { id: '1:1', value: 1, label: '1:1', hint: 'Square' },
  { id: '9:16', value: 9 / 16, label: '9:16', hint: 'Vertical (Reels, TikTok)' },
];
export const aspectValue = (id) => (ASPECTS.find((a) => a.id === id) || ASPECTS[0]).value;
// the platform-side aspect ratio closest to the creative one
export const platformAspect = (id, allowed = []) => {
  if (!allowed.length || allowed.includes(id)) return id;
  const v = aspectValue(id);
  let best = allowed[0], bd = 1e9;
  for (const a of allowed) { const [w, h] = a.split(':').map(Number); const d = Math.abs(w / h - v); if (d < bd) { bd = d; best = a; } }
  return best;
};

// Art direction "looks": each drives the 3D previz lighting AND the prompt style text.
export const LOOKS = [
  { id: 'neo-noir', grade: 'contrast(1.28) saturate(1.15) brightness(0.88)', keyAz: 75, keyElev: 18, haze: 0.45, env: 'night-city', name: 'Neo-Noir Night', palette: ['#0b1d2a', '#13414f', '#e07a2e', '#f2c14e', '#0a0a0c'],
    sky: ['#06121b', '#1b3442'], key: '#ffb36b', fill: '#2f7f95', ambient: 0.25, fog: '#0d2230', ground: '#14181d',
    prompt: 'neo-noir, teal and amber color grade, deep crushed blacks, wet reflective surfaces, practical neon and sodium lights, high contrast' },
  { id: 'golden-natural', grade: 'saturate(1.12) sepia(0.14) brightness(1.04)', keyAz: 160, keyElev: 9, haze: 0.25, env: 'golden', name: 'Golden Hour Naturalism', palette: ['#f6d29b', '#e59a52', '#8d5b3a', '#5d7046', '#fff4e0'],
    sky: ['#f9c98a', '#fbe8c7'], key: '#ffcf8a', fill: '#9fb7d6', ambient: 0.55, fog: '#f3d6ae', ground: '#7c7048',
    prompt: 'naturalistic golden hour light, warm backlight, soft lens flares, gentle film grain, honest natural colors' },
  { id: 'nordic-cold', grade: 'saturate(0.5) contrast(1.06) hue-rotate(-10deg)', keyAz: 20, keyElev: 60, haze: 0.3, env: 'overcast', name: 'Cold Nordic Thriller', palette: ['#c9d3da', '#7f919e', '#3d4b55', '#1d252b', '#9aa8a3'],
    sky: ['#9fadb8', '#dfe6ea'], key: '#dfe9f3', fill: '#7c8d9c', ambient: 0.5, fog: '#b7c3cc', ground: '#5d666b',
    prompt: 'cold desaturated blue-grey palette, overcast soft light, muted skin tones, minimalist composition, quiet tension' },
  { id: 'pastel-symmetry', grade: 'saturate(0.88) brightness(1.12) contrast(0.9)', keyAz: 0, keyElev: 75, haze: 0, env: 'studio', name: 'Pastel Storybook', palette: ['#f4b8c5', '#f9e1a8', '#a8d5c8', '#c9b6e4', '#e8735a'],
    sky: ['#f7d9c8', '#fdf0dc'], key: '#fff1dc', fill: '#f4c4d0', ambient: 0.75, fog: '#f8e4d6', ground: '#d9b8a0',
    prompt: 'whimsical pastel palette, perfectly symmetrical centered framing, flat even lighting, meticulous production design, storybook feel' },
  { id: 'gritty-real', grade: 'saturate(0.6) contrast(1.14) sepia(0.2)', keyAz: 50, keyElev: 40, haze: 0.15, env: 'overcast', name: 'Gritty Handheld Realism', palette: ['#6b6656', '#3f3d35', '#9b8f73', '#2c2b27', '#b5a88a'],
    sky: ['#8a8a7d', '#c2bfae'], key: '#e8dcc0', fill: '#6f7468', ambient: 0.45, fog: '#8f8c7c', ground: '#4f4b40',
    prompt: 'gritty documentary realism, 16mm film grain, desaturated earthy tones, available light, raw and intimate' },
  { id: 'epic-fantasy', grade: 'saturate(1.22) contrast(1.08)', keyAz: 125, keyElev: 30, haze: 0.6, env: 'forest', name: 'Epic Painterly Fantasy', palette: ['#2e4a3e', '#c9a24b', '#7b3b2a', '#a9c3d6', '#efe2c2'],
    sky: ['#6f93b5', '#efd9a7'], key: '#ffe0a3', fill: '#6a8fb3', ambient: 0.5, fog: '#c9c3a5', ground: '#4e5b3a',
    prompt: 'epic painterly fantasy, volumetric god rays, atmospheric haze, rich saturated earth and gold tones, grand scale' },
  { id: 'neon-80s', grade: 'saturate(1.5) contrast(1.15)', keyAz: 95, keyElev: 14, haze: 0.5, env: 'neon', name: 'Retro Neon Synth', palette: ['#ff2a6d', '#05d9e8', '#d1f7ff', '#01012b', '#7a04eb'],
    sky: ['#120024', '#3d0b5c'], key: '#ff4fa3', fill: '#22d3ee', ambient: 0.35, fog: '#2a0845', ground: '#140021',
    prompt: 'retro 1980s neon aesthetic, magenta and cyan rim lights, haze, chrome reflections, synthwave mood' },
  { id: 'bleach-war', grade: 'saturate(0.32) contrast(1.38) brightness(0.94)', keyAz: 30, keyElev: 50, haze: 0.2, env: 'overcast', name: 'Bleach Bypass', palette: ['#9a9a8c', '#5f5f55', '#c8c4b0', '#2d2d28', '#7d6b4a'],
    sky: ['#9fa09a', '#d4d4cc'], key: '#f2efe4', fill: '#7a7c76', ambient: 0.45, fog: '#a6a69d', ground: '#56554d',
    prompt: 'bleach bypass look, low saturation, harsh contrast, metallic highlights, gritty and brutal' },
  { id: 'dreamy-romance', grade: 'saturate(0.92) brightness(1.1) contrast(0.86)', keyAz: 150, keyElev: 14, haze: 0.5, env: 'golden', name: 'Dreamy Soft Romance', palette: ['#f7cac9', '#f2e3d5', '#c3aed6', '#fbe7c6', '#b86f6f'],
    sky: ['#f6d6d8', '#fff3e6'], key: '#ffe6d5', fill: '#e8c5e0', ambient: 0.7, fog: '#f5dfe0', ground: '#cfb3a8',
    prompt: 'dreamy soft romance, diffused halation glow, creamy shallow depth of field, soft pastel warmth, gentle backlight' },
  { id: 'clean-scifi', grade: 'saturate(0.78) brightness(1.08) contrast(1.02)', keyAz: 0, keyElev: 70, haze: 0.1, env: 'studio', name: 'Clean Sci-Fi Minimal', palette: ['#e9eef2', '#b8c6d1', '#2b3a47', '#5ec8f2', '#ffffff'],
    sky: ['#cfdbe4', '#f6f9fb'], key: '#f4fbff', fill: '#9cc9e6', ambient: 0.7, fog: '#dbe6ee', ground: '#b9c3ca',
    prompt: 'clean minimalist sci-fi, cool white and pale blue palette, sleek surfaces, soft diffused light, precise geometric compositions' },
  { id: 'mono-classic', grade: 'grayscale(1) contrast(1.32)', keyAz: 80, keyElev: 25, haze: 0.2, env: 'studio', name: 'Classic Monochrome', palette: ['#111111', '#444444', '#888888', '#cccccc', '#f5f5f5'],
    sky: ['#3a3a3a', '#9a9a9a'], key: '#ffffff', fill: '#666666', ambient: 0.35, fog: '#555555', ground: '#2a2a2a', mono: true,
    prompt: 'black and white, classic high-contrast chiaroscuro lighting, deep shadows, silver halide film texture' },
  { id: 'vivid-anime', grade: 'saturate(1.5) contrast(1.06) brightness(1.05)', keyAz: 30, keyElev: 55, haze: 0, env: 'noon', name: 'Vivid Anime Style', palette: ['#ff7b7b', '#ffd36b', '#6be3ff', '#7b8cff', '#ffffff'],
    sky: ['#6fc3ff', '#d9f3ff'], key: '#fff6e0', fill: '#8fb8ff', ambient: 0.8, fog: '#cdeaff', ground: '#8fc27a',
    prompt: 'vivid anime-inspired style, cel-shaded look, saturated sky blues, crisp outlines, expressive lighting' },
];
let customLook = null; // built from the user's reference images (Direction, mood board)
export const setCustomLook = (l) => { customLook = l; };
export const lookById = (id) => (id === 'custom' && customLook) || LOOKS.find((l) => l.id === id) || LOOKS[1];

// A look derived from a reference palette
export function lookFromPalette(palette, prompt) {
  const lum = (h) => { const n = parseInt(h.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
  const sorted = [...palette].sort((a, b) => lum(a) - lum(b));
  const dark = sorted[0], light = sorted[sorted.length - 1], mid = sorted[Math.floor(sorted.length / 2)];
  const avg = palette.reduce((n, c) => n + lum(c), 0) / palette.length;
  return { id: 'custom', name: 'From your references', grade: avg < 0.35 ? 'contrast(1.15)' : 'none', keyAz: 60, keyElev: 30, haze: 0.2, palette, sky: [mid, light], key: light, fill: sorted[1] || mid, ambient: Math.min(0.85, 0.2 + avg * 0.8), fog: mid, ground: dark,
    prompt: prompt || 'color palette, lighting and mood matching the reference images' };
}

export const GENRES = ['Drama', 'Thriller', 'Horror', 'Comedy', 'Sci-Fi', 'Fantasy', 'Action', 'Romance', 'Mystery', 'Documentary-style', 'Music video', 'Commercial', 'Animation'];

export const CAMERA_STYLES = [
  { id: 'locked', label: 'Locked and composed', hint: 'Tripod, deliberate frames, few moves', moves: ['static', 'static', 'push-in', 'pan-right'] },
  { id: 'gliding', label: 'Smooth and gliding', hint: 'Dollies, slow pushes, cranes', moves: ['push-in', 'truck-right', 'pull-out', 'orbit-left', 'crane-up'] },
  { id: 'handheld', label: 'Handheld and intimate', hint: 'Close, breathing, reactive', moves: ['handheld', 'handheld', 'push-in', 'tracking-forward'] },
  { id: 'kinetic', label: 'Kinetic and bold', hint: 'Orbits, whips, tracking, drones', moves: ['orbit-right', 'tracking-back', 'whip-pan', 'crane-down', 'drone-flyover'] },
];
export const COVERAGE = [
  { id: 'minimal', label: 'Minimal', hint: '1 to 3 shots per scene, long takes', max: 3 },
  { id: 'standard', label: 'Standard', hint: 'Classic coverage', max: 8 },
  { id: 'rich', label: 'Rich', hint: 'Many angles, inserts, reactions', max: 14 },
];
export const PACING = [
  { id: 'slow', label: 'Slow and contemplative', speed: 'slowly' },
  { id: 'measured', label: 'Measured', speed: 'smoothly' },
  { id: 'fast', label: 'Fast and punchy', speed: 'quickly' },
];
export const LENS_FEEL = [
  { id: 'wide', label: 'Wide and immersive', lenses: [18, 24, 35] },
  { id: 'natural', label: 'Natural', lenses: [35, 50, 85] },
  { id: 'tele', label: 'Compressed telephoto', lenses: [50, 85, 135] },
];
export const TEXTURES = [
  { id: 'digital', label: 'Clean digital cinema', prompt: 'shot on a digital cinema camera, crisp, clean' },
  { id: '35mm', label: '35mm film', prompt: 'shot on 35mm film, natural grain, organic halation' },
  { id: '16mm', label: '16mm film', prompt: '16mm film, heavy grain, soft vintage look' },
  { id: 'vhs', label: 'VHS / home video', prompt: 'VHS tape look, scan lines, color bleed, home video feel' },
  { id: 'anamorphic', label: 'Anamorphic', prompt: 'anamorphic lens, oval bokeh, horizontal lens flares' },
  { id: '3d-anim', label: '3D animation', prompt: 'high-end 3D animated film style, stylized characters, global illumination' },
  { id: '2d-anim', label: '2D hand-drawn', prompt: '2D hand-drawn animation, painted backgrounds' },
  { id: 'clay', label: 'Stop-motion clay', prompt: 'stop-motion claymation, handcrafted miniature sets, visible fingerprints' },
];

export const CHARACTER_COLORS = ['#f97362', '#5eb1ff', '#ffd166', '#7ee081', '#c792ea', '#ff9fd2', '#4dd4c6', '#ffa94d', '#a0aec0', '#e2e8f0'];

export const PROP_TYPES = [
  { id: 'table', label: 'Table' }, { id: 'chair', label: 'Chair' }, { id: 'sofa', label: 'Sofa' }, { id: 'bed', label: 'Bed' },
  { id: 'door', label: 'Door' }, { id: 'window', label: 'Window' }, { id: 'wall', label: 'Wall' }, { id: 'box', label: 'Box' },
  { id: 'car', label: 'Car' }, { id: 'tree', label: 'Tree' }, { id: 'lamp', label: 'Lamp' }, { id: 'pillar', label: 'Pillar' },
  { id: 'counter', label: 'Counter' }, { id: 'shelf', label: 'Shelf' }, { id: 'desk', label: 'Desk' }, { id: 'bench', label: 'Bench' },
  { id: 'stairs', label: 'Stairs' }, { id: 'fence', label: 'Fence' }, { id: 'railing', label: 'Railing' }, { id: 'rock', label: 'Rock' }, { id: 'tv', label: 'Screen / TV' },
];
