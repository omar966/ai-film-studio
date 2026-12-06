// Starter sets: every location gets a furnished set right away, from its name and description
// ("kitchen" -> counters, a table, chairs, a door and a window), so no scene plays in an empty box.
// A starter set is marked { starter: true }: the AI replaces it (from photos, or designed from the script)
// and any edit in the set editor makes it the user's own. The centre of the set (where people stand by
// default) is kept clear; furniture goes around the walls and the edges of the acting area.
import { TERRAIN_PRESETS } from '../three/terrain.js';

const R = Math.PI;
const HD = { counter: 0.33, shelf: 0.18, sofa: 0.45, bed: 1.05, desk: 0.35, tv: 0.05, door: 0.06, window: 0.05, wall: 0.08, table: 0.45, bench: 0.2, lamp: 0.2, chair: 0.25, box: 0.4, stairs: 1.1, pillar: 0.3, fence: 0.05, railing: 0.04 };
const r2 = (n) => Math.round(n * 100) / 100;

// pieces placed against a wall of a w x d room (back wall at -d/2, the open side +d/2 faces the camera)
function room(w, d, h = 2.8) {
  const props = [];
  const put = (type, x, z, rot, label) => props.push({ type, x: r2(x), z: r2(z), rot: r2(rot), label: label || '' });
  return {
    props, w, d, h,
    back: (type, x, label) => put(type, x, -d / 2 + (HD[type] ?? 0.3), 0, label),
    left: (type, z, label) => put(type, -w / 2 + (HD[type] ?? 0.3), z, R / 2, label),
    right: (type, z, label) => put(type, w / 2 - (HD[type] ?? 0.3), z, -R / 2, label),
    free: (type, x, z, rot = 0, label) => put(type, x, z, rot, label),
    // a chair at (x, z) turned toward (tx, tz)
    chairTo: (x, z, tx, tz, label) => put('chair', x, z, Math.atan2(tx - x, tz - z), label),
  };
}

const INTERIORS = [
  { re: /kitchen|galley|canteen/, build: () => { const s = room(5.5, 4.6); s.left('counter', -0.6, 'kitchen counter'); s.back('counter', -1.2, 'counter and sink'); s.back('window', -1.3, 'window'); s.back('door', 1.9, 'door'); s.right('shelf', 0.3, 'shelves'); s.free('table', 1.2, -0.9, 0, 'kitchen table'); s.chairTo(0.35, -0.9, 1.2, -0.9); s.chairTo(2.05, -0.9, 1.2, -0.9); s.free('lamp', -2.3, 1.6, 0, 'lamp'); return s; } },
  { re: /bed ?room|dorm|motel|hotel room|cabin|nursery/, build: () => { const s = room(5, 5); s.back('bed', 0.4, 'bed'); s.back('lamp', -0.85, 'bedside lamp'); s.back('window', -1.8, 'window'); s.right('door', 1.2, 'door'); s.left('desk', 0.6, 'desk'); s.chairTo(-1.55, 0.6, -2.5, 0.6); s.left('shelf', -1.5, 'wardrobe'); return s; } },
  { re: /bath ?room|toilet|restroom|washroom|shower/, build: () => { const s = room(3.6, 3.2); s.back('counter', 0.6, 'sink'); s.back('window', -1, 'small window'); s.left('box', -0.4, 'bathtub'); s.right('door', 0.6, 'door'); s.back('shelf', -0.9, 'mirror cabinet'); return s; } },
  { re: /office|study|headquarters|\bhq\b|precinct|newsroom|agency|bank/, build: () => { const s = room(6, 5); s.free('desk', 0, -1.4, 0, 'desk'); s.chairTo(0, -2, 0, 0, 'desk chair'); s.back('shelf', -1.9, 'bookcase'); s.back('window', 1.6, 'window'); s.right('door', 1.3, 'door'); s.left('box', -0.8, 'filing cabinet'); s.left('lamp', 1.4, 'lamp'); s.right('tv', -0.9, 'screen'); return s; } },
  { re: /\bbar\b|pub|tavern|saloon|club|lounge bar|nightclub/, build: () => { const s = room(9, 7); s.free('counter', 0, -2.4, 0, 'bar counter'); s.back('shelf', 0, 'bottles'); s.right('door', 2, 'door'); s.left('window', 0, 'window'); s.free('table', -3, 1.6, 0, 'table'); s.chairTo(-3.6, 1.6, -3, 1.6); s.chairTo(-2.4, 1.6, -3, 1.6); s.free('table', 3, 1.6, 0, 'table'); s.chairTo(2.4, 1.6, 3, 1.6); s.chairTo(3.6, 1.6, 3, 1.6); s.free('lamp', 0, -1.8, 0, 'pendant lamp'); return s; } },
  { re: /cafe|café|coffee|diner|restaurant|bistro|canteen|cafeteria|eatery/, build: () => { const s = room(9, 7); s.back('counter', 1.5, 'counter'); s.back('door', -3.4, 'kitchen door'); s.left('window', 0.5, 'big window'); s.right('door', 2.2, 'entrance'); for (const [x, z] of [[-3, -1.4], [-3, 1.6], [3.1, -0.2], [3.1, 2.2]]) { s.free('table', x, z, 0, 'table'); s.chairTo(x - 0.6, z, x, z); s.chairTo(x + 0.6, z, x, z); } return s; } },
  { re: /hospital|clinic|ward|infirmary|surgery|\bicu\b/, build: () => { const s = room(6, 5); s.free('bed', -1.8, -1, 0, 'hospital bed'); s.back('box', -0.6, 'monitor cart'); s.back('window', 1.3, 'window'); s.right('door', 1.2, 'door'); s.chairTo(-0.6, -0.4, -1.8, -1, 'visitor chair'); s.left('tv', 1.2, 'TV'); s.free('lamp', 2.2, -1.8, 0, 'lamp'); return s; } },
  { re: /classroom|school|lecture|university|college/, build: () => { const s = room(8, 7); s.back('tv', 0, 'blackboard'); s.free('desk', -2.6, -2, 0, "teacher's desk"); for (const x of [-2.4, 2.4]) for (const z of [0.6, 2]) { s.free('desk', x, z, R, 'school desk'); s.chairTo(x, z + 0.55, x, z); } s.right('door', -2.2, 'door'); s.left('window', 0.8, 'windows'); return s; } },
  { re: /corridor|hallway|hall\b|lobby|foyer|entrance|stairwell|elevator/, build: () => { const s = room(4, 10); s.left('door', -3, 'door'); s.right('door', -1, 'door'); s.left('door', 2.5, 'door'); s.back('stairs', 0.8, 'stairs'); s.right('bench', 2.4, 'bench'); s.left('lamp', 0, 'wall light'); return s; } },
  { re: /\bcar\b|taxi|cab\b|truck|van\b|jeep|limo|bus\b|vehicle/, build: () => { const s = room(9, 9, 3.2); s.free('car', 0, -1.6, 0, 'car'); s.back('wall', 0, 'garage wall'); return s; } },
  { re: /shop|store|market|pharmacy|bakery|boutique|bookstore|grocery/, build: () => { const s = room(8, 7); s.free('counter', 2.6, -1.4, -R / 2, 'shop counter'); for (const x of [-3, -1.4]) s.free('shelf', x, -1, R / 2, 'shelf'); s.back('shelf', 0.6, 'shelves'); s.left('window', 1.8, 'shop window'); s.right('door', 2.2, 'door'); return s; } },
  { re: /church|chapel|cathedral|temple|mosque|court ?room|courthouse|theat(er|re)|auditorium/, build: () => { const s = room(10, 12, 6); s.back('table', 0, 'altar / bench'); for (const x of [-2.8, 2.8]) for (const z of [-1.6, 0, 1.6, 3.2]) s.free('bench', x, z, R, 'pew'); for (const x of [-4, 4]) for (const z of [-3, 1]) s.free('pillar', x, z, 0, 'pillar'); s.left('window', -2, 'tall window'); s.right('window', -2, 'tall window'); return s; } },
  { re: /warehouse|garage|factory|barn|hangar|workshop|shed|basement|cellar|attic|storage/, build: () => { const s = room(12, 10, 5); for (const [x, z] of [[-4.6, -3.6], [-3.6, -3.6], [-4.1, -2.6], [4.4, 2.6]]) s.free('box', x, z, 0.2, 'crate'); s.free('pillar', -3, 0.5, 0, 'pillar'); s.free('pillar', 3, 0.5, 0, 'pillar'); s.back('shelf', 2.6, 'shelving'); s.back('door', -0.8, 'big door'); s.free('table', 3.6, -2.6, 0, 'workbench'); s.free('lamp', 0, -3.4, 0, 'work light'); return s; } },
  { re: /prison|cell\b|jail|interrogation/, build: () => { const s = room(4.5, 4); s.left('bed', -0.4, 'bunk'); s.free('table', 1.2, -1, 0, 'metal table'); s.chairTo(1.2, -1.6, 1.2, -1); s.back('window', 0, 'barred window'); s.right('door', 1.2, 'steel door'); s.free('lamp', 1.6, -1.6, 0, 'lamp'); return s; } },
  { re: /lab\b|laboratory|morgue|control room|server|bunker|spaceship|cockpit|bridge/, build: () => { const s = room(8, 6); s.back('counter', -1.6, 'workbench'); s.back('tv', 1.6, 'screens'); s.left('counter', 0, 'equipment'); s.free('desk', 2.4, -0.6, -R / 2, 'console'); s.chairTo(1.6, -0.6, 2.4, -0.6); s.right('door', 2, 'door'); s.free('lamp', -2.6, 1.8, 0, 'lamp'); return s; } },
  { re: /living|lounge|apartment|flat\b|house|home|cottage|lighthouse|parlou?r|den\b|villa|mansion|room/, build: () => { const s = room(6.5, 5.5); s.back('sofa', -0.4, 'sofa'); s.free('table', -0.4, -1.1, 0, 'coffee table'); s.back('lamp', -2, 'floor lamp'); s.back('window', 1.9, 'window'); s.right('door', 1.6, 'door'); s.left('shelf', -0.4, 'bookshelf'); s.left('tv', 1.4, 'TV'); s.chairTo(2.4, -0.6, 0, 0, 'armchair'); return s; } },
];

// exteriors: a terrain preset plus a few pieces at the edges of the acting area
const EXTERIORS = [
  { re: /street|road|avenue|alley|sidewalk|city|town|downtown|crosswalk|highway|intersection/, preset: 'street', props: [['car', -3.5, -5, R / 2, 'parked car'], ['car', 4, -3, -R / 2, 'parked car'], ['lamp', -3, 1.2, 0, 'street lamp'], ['lamp', 4, 1.2, 0, 'street lamp'], ['bench', 2, 2.2, R, 'bench'], ['wall', -11, -12, 0, 'building front', 2.6], ['wall', 0, -12.5, 0, 'building front', 2.6], ['wall', 11, -12, 0, 'building front', 2.6], ['wall', -12, 6, R / 2, 'building side', 2.6], ['wall', 12, 6, -R / 2, 'building side', 2.6]] },
  { re: /parking|car park|gas station|petrol|garage/, preset: 'street', props: [['car', -3.5, -2.5, 0, 'car'], ['car', 3.5, -2.5, 0, 'car'], ['car', 0, -6, R / 2, 'car'], ['lamp', -5, 1.5, 0, 'light pole'], ['pillar', 5, 1, 0, 'post']] },
  { re: /balcony|gallery|rooftop|roof|terrace|deck|porch|veranda|patio/, preset: 'field', props: [['railing', 0, -3, 0, 'railing'], ['railing', -3.1, 0, R / 2, 'railing'], ['railing', 3.1, 0, -R / 2, 'railing'], ['door', -1.5, 3, R, 'door inside'], ['pillar', 2.6, 2.6, 0, 'pillar']] },
  { re: /cliff|lighthouse|headland|bluff/, preset: 'cliff-sea', props: [['rock', -4, -2, 0.4, 'rocks'], ['rock', 5, 1.5, 1.1, 'rock'], ['fence', 3, -4, 0, 'old fence']] },
  { re: /beach|coast|shore|sea|ocean|harbou?r|pier|dock|seaside/, preset: 'beach', props: [['rock', -5, -3, 0.5, 'rocks'], ['rock', 6, -1, 1.2, 'rock'], ['bench', 3, 2.4, R, 'bench']] },
  { re: /village|hamlet|settlement|town square|marketplace|square/, preset: 'hills', props: [['box', -7, -6, 0.2, 'cottage', 3.2], ['box', 6, -8, -0.3, 'cottage', 3.6], ['box', -11, 1, 0.5, 'cottage', 3], ['fence', -3, -3, 0, 'fence'], ['fence', 0.1, -3, 0, 'fence'], ['tree', 4, -2.5, 0, 'tree'], ['tree', -5, 4, 0, 'tree'], ['lamp', 2, 2.5, 0, 'lantern post'], ['box', 3.2, 1.5, 0, 'barrels']] },
  { re: /forest|woods|jungle|grove|trail|clearing/, preset: 'forest', props: [['tree', -4, -3, 0, 'tree'], ['tree', 4.5, -4.5, 0, 'tree'], ['tree', -6, 2, 0, 'tree'], ['tree', 6, 1.5, 0, 'tree'], ['tree', 0.5, -8, 0, 'tree'], ['rock', 2.6, -1.8, 0.7, 'rock']] },
  { re: /desert|dunes|wasteland|badlands/, preset: 'desert', props: [['rock', -4, -3, 0.3, 'rock'], ['rock', 5, -5, 1, 'rock']] },
  { re: /mountain|snow|glacier|peak|summit/, preset: 'snow', props: [['rock', -4, -2, 0.3, 'rock'], ['tree', 5, -4, 0, 'pine'], ['tree', -6, -6, 0, 'pine']] },
  { re: /park|garden|yard|backyard|cemetery|graveyard|lawn/, preset: 'field', props: [['tree', -5, -4, 0, 'tree'], ['tree', 5, -5, 0, 'tree'], ['bench', -2.5, -2, 0, 'bench'], ['fence', 0, -7, 0, 'fence'], ['lamp', 3, -1.5, 0, 'lamp post']] },
  { re: /field|farm|meadow|countryside|prairie|valley|hill|ranch/, preset: 'hills', props: [['fence', -3, -5, 0, 'fence'], ['fence', 0.1, -5, 0, 'fence'], ['tree', 6, -6, 0, 'tree']] },
];

const hit = (re, words) => new RegExp(`\\b(?:${re.source})`).test(words);
const hash = (s) => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 100000; return h; };
export const starterKey = (loc) => `${loc.name}|${loc.intExt || ''}|${(loc.description || '').slice(0, 200)}`;

// The starter set for a location (deterministic). sceneProps: props already placed in its scenes, kept clear of.
export function starterSet(loc, sceneProps = []) {
  const words = `${loc.name} ${loc.description || ''}`.toLowerCase();
  const ext = String(loc.intExt || 'INT').startsWith('EXT');
  const clear = (p) => !sceneProps.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 1.1);
  let id = 0;
  const withIds = (props) => props.filter(clear).map((p) => ({ id: `st${++id}`, ...p, scale: p.scale || 1 }));
  if (ext) {
    const t = EXTERIORS.find((e) => hit(e.re, words)) || { preset: 'field', props: [['tree', -5, -5, 0, 'tree'], ['tree', 6, -7, 0, 'tree'], ['rock', 3, -2.5, 0.6, 'rock']] };
    const preset = TERRAIN_PRESETS.find((p) => p.id === t.preset) || TERRAIN_PRESETS[0];
    const props = t.props.map(([type, x, z, rot, label, scale = 1]) => ({ type, x, z, rot, label, scale }));
    return { w: 0, d: 0, h: 3, area: { w: 30, d: 30 }, props: withIds(props), terrain: { ...JSON.parse(JSON.stringify(preset.t)), size: 160, seed: hash(loc.name) % 1000 }, starter: true, starterKey: starterKey(loc), notes: '' };
  }
  const t = INTERIORS.find((e) => hit(e.re, words));
  const s = t ? t.build() : (() => { const r = room(6, 5); r.back('window', -1.4, 'window'); r.right('door', 1.4, 'door'); r.back('shelf', 1.4, 'shelf'); r.free('table', -1.8, -1, 0, 'table'); r.chairTo(-1.8, -0.4, -1.8, -1); r.left('lamp', 1.6, 'lamp'); return r; })();
  return { w: s.w, d: s.d, h: s.h, props: withIds(s.props), terrain: null, starter: true, starterKey: starterKey(loc), notes: '' };
}

// Give every location that has none a starter set, and refresh starter sets whose name or description changed.
// Runs inside project updates (immer draft); writes nothing when every location already has its set.
export function fillStarterSets(d) {
  for (const l of d.bible?.locations || []) {
    if (l.set && !(l.set.starter && l.set.starterKey !== starterKey(l))) continue;
    const props = (d.scenes || []).filter((s) => s.locationId === l.id).flatMap((s) => d.layouts?.[s.id]?.props || []);
    l.set = starterSet(l, props);
  }
}
