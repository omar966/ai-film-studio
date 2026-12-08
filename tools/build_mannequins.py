#!/usr/bin/env python3
"""Build the default mannequins (rigged GLB bodies) from MakeHuman's CC0 assets.

MakeHuman's base mesh, macro targets, skeleton and skin weights were released as CC0
(https://github.com/makehumancommunity/makehuman, makehuman/data). This script:
  1. downloads the base mesh, the default skeleton + weights and the macro targets (cached in tools/.mh-cache),
  2. shapes a body per type (man, woman, child, teen, elderly, heavy, athletic, tall...) with the macro targets,
  3. relaxes the hands (a gentle finger curl baked into the rest pose),
  4. simplifies the 163-bone skeleton to a Mixamo-style one (Hips, Spine, LeftArm, LeftForeArm, ... + fingers)
     by summing weights, so every humanoid tool (and our rig-agnostic poser) understands it,
  5. splits the surface into "skin / top / bottom / shoes / hair" materials so a mannequin reads as a dressed person,
  6. writes public/mannequins/<type>.glb (metres, feet on the ground, facing +Z).

Usage: python3 tools/build_mannequins.py
"""
import json, math, os, struct, sys, urllib.request
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, 'tools', '.mh-cache')
OUT = os.path.join(ROOT, 'public', 'mannequins')
SRC = 'https://raw.githubusercontent.com/makehumancommunity/makehuman/master/makehuman/data/'

def fetch(rel):
    path = os.path.join(CACHE, rel.replace('/', '__'))
    if not os.path.exists(path):
        os.makedirs(CACHE, exist_ok=True)
        with urllib.request.urlopen(SRC + rel, timeout=60) as r:
            data = r.read()
        with open(path, 'wb') as f:
            f.write(data)
    return path

# ---------------------------------------------------------------- base mesh
def load_obj():
    V, groups, g = [], {}, None
    for line in open(fetch('3dobjs/base.obj')):
        if line.startswith('v '):
            V.append([float(x) for x in line.split()[1:4]])
        elif line.startswith('g '):
            g = line.split()[1]
            groups.setdefault(g, [])
        elif line.startswith('f '):
            groups[g].append([int(t.split('/')[0]) - 1 for t in line.split()[1:]])
    return np.array(V, dtype=np.float64), groups

_targets = {}
def target(rel):
    if rel in _targets:
        return _targets[rel]
    idx, d = [], []
    try:
        path = fetch('targets/' + rel + '.target')
    except Exception:
        _targets[rel] = None
        return None
    for line in open(path):
        if line.startswith('#') or not line.strip():
            continue
        p = line.split()
        idx.append(int(p[0])); d.append([float(p[1]), float(p[2]), float(p[3])])
    _targets[rel] = (np.array(idx, dtype=np.int64), np.array(d, dtype=np.float64)) if idx else None
    return _targets[rel]

def macro_weights(gender, age, muscle, weight, height, races=(1 / 3, 1 / 3, 1 / 3)):
    """Same blending as MakeHuman's macro modifiers (human.py)."""
    gv = {'female': 1 - gender, 'male': gender}
    if age < 0.5:
        old = 0.0; baby = max(0.0, 1 - age * 5.333); young = max(0.0, (age - 0.1875) * 3.2); child = max(0.0, min(1.0, 5.333 * age) - young)
    else:
        child = baby = 0.0; old = max(0.0, age * 2 - 1); young = 1 - old
    av = {'baby': baby, 'child': child, 'young': young, 'old': old}
    mv = {'minmuscle': max(0.0, 1 - muscle * 2), 'maxmuscle': max(0.0, muscle * 2 - 1)}; mv['averagemuscle'] = 1 - mv['minmuscle'] - mv['maxmuscle']
    wv = {'minweight': max(0.0, 1 - weight * 2), 'maxweight': max(0.0, weight * 2 - 1)}; wv['averageweight'] = 1 - wv['minweight'] - wv['maxweight']
    hv = {'minheight': max(0.0, 1 - height * 2), 'maxheight': max(0.0, height * 2 - 1)}
    rv = dict(zip(['african', 'asian', 'caucasian'], races))
    out = {}
    for g, gw in gv.items():
        for a, aw in av.items():
            if gw * aw <= 1e-6:
                continue
            for r, rw in rv.items():
                if rw > 1e-6:
                    out[f'macrodetails/{r}-{g}-{a}'] = gw * aw * rw
            for m, mw in mv.items():
                for w, ww in wv.items():
                    k = gw * aw * mw * ww
                    if k <= 1e-6:
                        continue
                    out[f'macrodetails/universal-{g}-{a}-{m}-{w}'] = k
                    for h, hw in hv.items():
                        if hw > 1e-6:
                            out[f'macrodetails/height/{g}-{a}-{m}-{w}-{h}'] = k * hw
    return out

def years_to_age(y):
    return (y - 1) / 48 if y < 25 else 0.5 + (y - 25) / 130

# type id -> (gender 0..1, age in years, muscle, weight, height, hair)
BODIES = {
    'man':           (1.0, 28, 0.56, 0.50, 0.5, 'short'),
    'woman':         (0.0, 27, 0.50, 0.48, 0.5, 'long'),
    'tall':          (1.0, 30, 0.55, 0.50, 0.68, 'short'),
    'heavy':         (1.0, 40, 0.50, 0.95, 0.5, 'short'),
    'athletic':      (1.0, 26, 0.95, 0.55, 0.55, 'short'),
    'elderly':       (1.0, 74, 0.40, 0.55, 0.45, 'short'),
    'elderly-woman': (0.0, 74, 0.40, 0.58, 0.45, 'bun'),
    'teen':          (0.5, 15, 0.50, 0.48, 0.5, 'short'),
    'child':         (0.5, 8, 0.50, 0.50, 0.5, 'short'),
    'girl':          (0.0, 9, 0.50, 0.50, 0.5, 'long'),
    'boy':           (1.0, 9, 0.50, 0.50, 0.5, 'short'),
}

# ---------------------------------------------------------------- skeleton
SIMPLE = [  # name, parent, MakeHuman bones merged into it (by prefix match on the side-less name)
    ('Hips', None, ['root', 'pelvis']),
    ('Spine', 'Hips', ['spine05', 'spine04']),
    ('Spine1', 'Spine', ['spine03']),
    ('Spine2', 'Spine1', ['spine02', 'spine01', 'breast']),
    ('Neck', 'Spine2', ['neck01', 'neck02', 'neck03']),
    ('Head', 'Neck', ['head', '*face*']),
]
for side, S in (('L', 'Left'), ('R', 'Right')):
    SIMPLE += [
        (f'{S}Shoulder', 'Spine2', [f'clavicle.{side}', f'shoulder01.{side}']),
        (f'{S}Arm', f'{S}Shoulder', [f'upperarm01.{side}', f'upperarm02.{side}']),
        (f'{S}ForeArm', f'{S}Arm', [f'lowerarm01.{side}', f'lowerarm02.{side}']),
        (f'{S}Hand', f'{S}ForeArm', [f'wrist.{side}'] + [f'metacarpal{i}.{side}' for i in range(1, 5)]),
    ]
    for fi, fname in enumerate(['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'], start=1):
        for k in (1, 2, 3):
            SIMPLE.append((f'{S}Hand{fname}{k}', f'{S}Hand' if k == 1 else f'{S}Hand{fname}{k - 1}', [f'finger{fi}-{k}.{side}']))
    SIMPLE += [
        (f'{S}UpLeg', 'Hips', [f'upperleg01.{side}', f'upperleg02.{side}']),
        (f'{S}Leg', f'{S}UpLeg', [f'lowerleg01.{side}', f'lowerleg02.{side}']),
        (f'{S}Foot', f'{S}Leg', [f'foot.{side}']),
        (f'{S}ToeBase', f'{S}Foot', [f'toe{i}-{k}.{side}' for i in range(1, 6) for k in range(1, 4)]),
    ]

def build(type_id, spec, V0, groups, skel, mhw):
    gender, years, muscle, weight, height, hair = spec
    V = V0.copy()
    for rel, k in macro_weights(gender, years_to_age(years), muscle, weight, height).items():
        t = target(rel)
        if t is not None:
            V[t[0]] += t[1] * k

    joints = {n: V[idx].mean(axis=0) for n, idx in skel['joints'].items()}
    B = skel['bones']
    head = {n: joints[b['head']] for n, b in B.items()}
    tail = {n: joints[b['tail']] for n, b in B.items()}

    # weights of the full skeleton, per vertex
    nV = len(V)
    W = {n: np.zeros(nV) for n in B}
    for n, lst in mhw.items():
        if n in W:
            for vi, w in lst:
                W[n][vi] += w

    # ---- relax the hands: curl the fingers a little (linear-blend skinning of the rest pose)
    def rot(axis, ang):
        a = axis / (np.linalg.norm(axis) + 1e-12); c, s = math.cos(ang), math.sin(ang); x, y, z = a
        return np.array([[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s],
                         [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s],
                         [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]])
    for side, sx in (('L', 1), ('R', -1)):
        wrist = head[f'wrist.{side}']
        mid = head[f'finger3-1.{side}']
        across = head[f'finger2-1.{side}'] - head[f'finger5-1.{side}']
        n = np.cross(mid - wrist, across); n /= np.linalg.norm(n)
        # the palm faces the body: flip so the normal points toward the midline
        if np.dot(n, np.array([-sx, 0, 0])) < 0:
            n = -n
        M = {}  # bone -> (R, t) world rest-pose change
        for fi in range(1, 6):
            curl = [0.18, 0.30, 0.22] if fi > 1 else [0.08, 0.12, 0.10]
            if fi > 1:
                curl = [c * (1 + 0.12 * (fi - 2)) for c in curl]  # pinky curls a bit more than the index
            prevR, prevT = np.eye(3), np.zeros(3)
            for k in (1, 2, 3):
                b = f'finger{fi}-{k}.{side}'
                d = tail[b] - head[b]
                axis = prevR @ np.cross(d, n)
                h = prevR @ head[b] + prevT  # joint position after the parent's rotation
                R = rot(axis, curl[k - 1])
                Rw = R @ prevR
                Tw = h - R @ h + R @ prevT
                M[b] = (Rw, Tw)
                prevR, prevT = Rw, Tw
        for b, (R, T) in M.items():
            w = W[b]
            sel = w > 0
            if sel.any():
                moved = (V[sel] @ R.T) + T
                V[sel] = V[sel] * (1 - w[sel, None]) + moved * w[sel, None]
            head[b] = R @ head[b] + T
            tail[b] = R @ tail[b] + T

    # ---- simplified skeleton
    names = [s[0] for s in SIMPLE]
    def under(n, anc):
        while n:
            if n == anc:
                return True
            n = B[n]['parent']
        return False
    face = {n for n in B if under(n, 'head') and n != 'head'}
    owner = {}
    for sname, parent, mh in SIMPLE:
        for m in mh:
            if m == '*face*':
                for f in face:
                    owner[f] = sname
            elif m in ('root',) or m in B:
                owner[m] = sname
            elif m == 'pelvis':
                owner['pelvis.L'] = sname; owner['pelvis.R'] = sname
            elif m == 'breast':
                owner['breast.L'] = sname; owner['breast.R'] = sname
    missing = [n for n in mhw if n not in owner]
    if missing:
        raise SystemExit(f'unmapped weighted bones: {missing}')

    def jpos(sname, mh):
        if sname == 'Hips':
            return head['root'] if 'root' in head else head['spine05']
        if sname.endswith('ToeBase'):
            side = 'L' if sname.startswith('Left') else 'R'
            return np.mean([head[f'toe{i}-1.{side}'] for i in range(2, 6)], axis=0)
        first = [m for m in mh if m in head][0]
        return head[first]
    pos = {s[0]: jpos(s[0], s[2]) for s in SIMPLE}
    # Hips at the centre between the hip joints, slightly above (like Mixamo)
    hipc = (head['upperleg01.L'] + head['upperleg01.R']) / 2
    pos['Hips'] = np.array([0.0, hipc[1] + 0.35, hipc[2]])
    # head top and finger/toe ends (bones without weights, they give the chains a length)
    headTop = np.array([0.0, V[groups_vertices(groups, 'body')][:, 1].max(), head['head'][2]])
    extra = [('HeadTop_End', 'Head', headTop)]
    for side, S in (('L', 'Left'), ('R', 'Right')):
        for fi, fname in enumerate(['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'], start=1):
            extra.append((f'{S}Hand{fname}4', f'{S}Hand{fname}3', tail[f'finger{fi}-3.{side}']))
        extra.append((f'{S}Toe_End', f'{S}ToeBase', tail[f'toe3-3.{side}']))
    allbones = [(s[0], s[1], pos[s[0]]) for s in SIMPLE] + extra
    bidx = {n: i for i, (n, _, _) in enumerate(allbones)}

    SW = np.zeros((nV, len(allbones)))
    for n, w in W.items():
        if n in owner:
            SW[:, bidx[owner[n]]] += w

    # ---- which faces we keep
    body_faces = groups['body']
    eye_faces = groups['helper-l-eye'] + groups['helper-r-eye']
    eyeIdx = groups_vertices(groups, 'helper-l-eye') + groups_vertices(groups, 'helper-r-eye')
    for vi in eyeIdx:  # eyes ride on the head bone
        SW[vi] = 0; SW[vi, bidx['Head']] = 1

    # vertex normals of the body (MakeHuman units), used to grow hair off the scalp
    def vnormals(Vx, fl):
        Nn = np.zeros_like(Vx)
        F = np.array(fl)
        for a, b, c in ((0, 1, 2), (0, 2, 3)):
            fn = np.cross(Vx[F[:, b]] - Vx[F[:, a]], Vx[F[:, c]] - Vx[F[:, a]])
            for k in (a, b, c):
                np.add.at(Nn, F[:, k], fn)
        Nn /= np.linalg.norm(Nn, axis=1)[:, None] + 1e-12
        top = int(np.argmax(np.where(np.isin(np.arange(len(Vx)), F.reshape(-1)), Vx[:, 1], -1e9)))
        return -Nn if Nn[top, 1] < 0 else Nn
    BN = vnormals(V, body_faces)

    wnames = list(W.keys())
    Wm = np.stack([W[n] for n in wnames], axis=1)
    headset = face | {'head'}
    is_head = np.array([n in headset for n in wnames])

    # ---- materials (regions): skin / top / bottom / shoes, decided per face with clean "garment" lines
    nrm = lambda v: v / (np.linalg.norm(v) + 1e-12)
    collarP = head['neck01'] + np.array([0, -0.05, 0])
    collarN = nrm(np.array([0, 1.0, 0.42]))
    waistY = head['spine04'][1] * 0.55 + head['spine05'][1] * 0.45
    wrist = {sd: (head[f'wrist.{sd}'], nrm(head[f'wrist.{sd}'] - head[f'lowerarm01.{sd}'])) for sd in 'LR'}
    ankle = {sd: (head[f'foot.{sd}'], nrm(head[f'foot.{sd}'] - head[f'lowerleg01.{sd}'])) for sd in 'LR'}
    def face_region(f):
        c = V[f].mean(axis=0)
        n = wnames[int(np.argmax(Wm[f].sum(axis=0)))]
        base, sd = n.split('.')[0], (n.split('.')[1] if '.' in n else None)
        if n in headset or base.startswith('neck'):
            return 'skin' if np.dot(c - collarP, collarN) > 0 or n in headset else 'top'
        if base in ('spine01', 'spine02', 'clavicle', 'breast', 'shoulder01'):
            return 'skin' if np.dot(c - collarP, collarN) > 0 else 'top'
        if base.startswith('finger') or base.startswith('metacarpal') or base in ('wrist', 'lowerarm02'):
            P0, d = wrist[sd]
            return 'skin' if np.dot(c - P0, d) > -0.12 else 'top'
        if base.startswith('toe') or base in ('foot', 'lowerleg02'):
            P0, d = ankle[sd]
            return 'shoes' if np.dot(c - P0, d) > -0.25 else 'bottom'
        if base.startswith('lowerleg'):
            return 'bottom'
        if base in ('root', 'pelvis', 'spine05', 'spine04', 'spine03', 'spine02') or base.startswith('upperleg'):
            return 'bottom' if c[1] < waistY else 'top'
        return 'top'
    prims = {'skin': [], 'top': [], 'bottom': [], 'shoes': [], 'hair': []}
    for f in body_faces:
        prims[face_region(f)].append(list(f))
    prims['skin'] += [list(f) for f in eye_faces]

    # ---- hair, sculpted off the scalp: a cap that thins out at the hairline, + a drape (long) or a bun
    if hair:
        eyeY = V[eyeIdx][:, 1].mean(); eyeZ = V[eyeIdx][:, 2].max()
        hv = [v for v in groups_vertices(groups, 'body') if is_head[int(np.argmax(Wm[v]))]]
        HV = V[hv]
        topY = HV[:, 1].max(); backZ = HV[:, 2].min()
        yF = eyeY + 0.52 * (topY - eyeY)          # front hairline
        earTop = eyeY + 0.08
        yB = eyeY - (0.95 if hair != 'short' else 0.8)  # nape
        def smooth(a, b, x):
            t = min(1.0, max(0.0, (x - a) / (b - a))); return t * t * (3 - 2 * t)
        def hairline(x, z):
            t = (z - backZ) / max(1e-6, eyeZ - backZ)
            if t < 0.55:
                return yB + (earTop - yB) * smooth(0.22, 0.55, t)
            return earTop + (yF - earTop) * smooth(0.55, 0.86, t)
        scalp = []
        for f in body_faces:
            if all(is_head[int(np.argmax(Wm[v]))] for v in f):
                c = V[f].mean(axis=0)
                if c[1] > hairline(c[0], c[2]):
                    scalp.append(list(f))
        # rings of distance from the edge of the scalp, to thin the cap toward the hairline
        from collections import defaultdict, deque
        ecount = defaultdict(int)
        for f in scalp:
            for i in range(len(f)):
                ecount[tuple(sorted((f[i], f[(i + 1) % len(f)])))] += 1
        edge_v = {v for e, k in ecount.items() if k == 1 for v in e}
        nbr = defaultdict(set)
        for f in scalp:
            for i in range(len(f)):
                a, b = f[i], f[(i + 1) % len(f)]; nbr[a].add(b); nbr[b].add(a)
        dist = {v: 0 for v in edge_v}
        dq = deque(edge_v)
        while dq:
            a = dq.popleft()
            for b in nbr[a]:
                if b not in dist:
                    dist[b] = dist[a] + 1; dq.append(b)
        base_t = {'short': 0.075, 'long': 0.11, 'bun': 0.085}[hair]
        sv = sorted(nbr.keys())
        new_index = {}
        extraP, extraW = [], []
        for v in sv:
            k = min(1.0, (dist.get(v, 3) + 0.25) / 3.0)
            crown = 0.035 * smooth(yF, topY, V[v, 1]) if hair != 'short' else 0.015 * smooth(yF, topY, V[v, 1])
            t = (base_t + crown) * (0.18 + 0.82 * k)
            new_index[v] = nV + len(extraP)
            extraP.append(V[v] + BN[v] * t)
            w = np.zeros(len(allbones)); w[bidx['Head']] = 1; extraW.append(w)
        hairF = [[new_index[v] for v in f] for f in scalp]
        # long hair: a drape that falls from the back of the cap to the shoulders
        if hair == 'long':
            zc = backZ + 0.5 * (eyeZ - backZ)
            loop = [v for v in edge_v if (V[v, 2] - backZ) / max(1e-6, eyeZ - backZ) < 0.62]
            loop.sort(key=lambda v: math.atan2(V[v, 0], -(V[v, 2] - zc)))
            L = 1.75 * (topY - eyeY); K = 8
            rows = [[new_index[v] for v in loop]]
            for k in range(1, K + 1):
                a = k / K
                row = []
                for v in loop:
                    p0 = extraP[new_index[v] - nV]
                    rad = nrm(np.array([p0[0], 0.0, p0[2] - zc]))
                    side = abs(math.sin(math.atan2(p0[0], -(p0[2] - zc))))
                    out = rad * (0.10 + (0.36 + 0.25 * side) * smooth(0.0, 0.7, a)) + np.array([0, -L * a, 0])
                    row.append(nV + len(extraP))
                    extraP.append(p0 + out)
                    w = np.zeros(len(allbones)); w[bidx['Head']] = 1 - 0.55 * a; w[bidx['Spine2']] = 0.55 * a; extraW.append(w)
                rows.append(row)
            for r0, r1 in zip(rows, rows[1:]):
                for i in range(len(loop) - 1):
                    a, b = loop[i], loop[i + 1]
                    if np.linalg.norm(V[a] - V[b]) > 0.6:  # don't bridge across the front
                        continue
                    hairF.append([r0[i], r1[i], r1[i + 1], r0[i + 1]])
        if hair == 'bun':
            ctr = np.array([0.0, (topY + eyeY) / 2, backZ + 0.5 * (eyeZ - backZ)])
            dirb = nrm(np.array([0.0, 0.62, -0.78]))
            pv = max(hv, key=lambda v: np.dot(V[v] - ctr, dirb))
            r = 0.42 * (topY - eyeY) / 1.15
            bc = V[pv] + dirb * r * 0.72
            # UV sphere
            seg, ring = 14, 9
            base = nV + len(extraP)
            for i in range(ring + 1):
                th = math.pi * i / ring
                for j in range(seg):
                    ph = 2 * math.pi * j / seg
                    extraP.append(bc + r * np.array([math.sin(th) * math.cos(ph), math.cos(th) * 0.85, math.sin(th) * math.sin(ph)]))
                    w = np.zeros(len(allbones)); w[bidx['Head']] = 1; extraW.append(w)
            for i in range(ring):
                for j in range(seg):
                    a = base + i * seg + j; b = base + i * seg + (j + 1) % seg
                    c2 = base + (i + 1) * seg + (j + 1) % seg; d2 = base + (i + 1) * seg + j
                    hairF.append([a, d2, c2, b])
        if extraP:
            V = np.vstack([V, np.array(extraP)])
            hc = np.array([0.0, (topY + eyeY) / 2 - 0.3, backZ + 0.5 * (eyeZ - backZ)])
            fixed = []
            for f in hairF:
                q = V[f]
                fn = np.cross(q[1] - q[0], q[2] - q[0])
                fixed.append(f if np.dot(fn, q.mean(axis=0) - hc) >= 0 else f[::-1])
            hairF = fixed
            SW = np.vstack([SW, np.array(extraW)])
            nV = len(V)
        prims['hair'] = hairF

    used = sorted(set(v for fl in prims.values() for f in fl for v in f))
    # ---- compact vertex arrays, metres, feet on the ground
    remap = {v: i for i, v in enumerate(used)}
    P = V[used] * 0.1
    ground = P[:, 1].min()
    P[:, 1] -= ground
    J = np.array([b[2] for b in allbones]) * 0.1
    J[:, 1] -= ground
    tris = {}
    for r, fl in prims.items():
        t = []
        for f in fl:
            g = [remap[v] for v in f]
            t.append([g[0], g[1], g[2]])
            if len(g) == 4:
                t.append([g[0], g[2], g[3]])
        tris[r] = np.array(t, dtype=np.uint32).reshape(-1, 3)

    # normals (area weighted, over everything so seams between materials stay smooth)
    N = np.zeros_like(P)
    for t in tris.values():
        if len(t):
            fn = np.cross(P[t[:, 1]] - P[t[:, 0]], P[t[:, 2]] - P[t[:, 0]])
            for k in range(3):
                np.add.at(N, t[:, k], fn)
    N /= np.linalg.norm(N, axis=1)[:, None] + 1e-12
    # make sure normals point out: the body's highest scalp point must point up
    bodyv = np.unique(np.concatenate([tris[r].reshape(-1) for r in ('skin', 'top', 'bottom', 'shoes') if len(tris[r])]))
    top_i = int(bodyv[np.argmax(P[bodyv, 1])])
    if N[top_i, 1] < 0:
        N = -N
        for r in tris:
            tris[r] = tris[r][:, [0, 2, 1]]

    # top-4 weights per vertex
    SWu = SW[used]
    order = np.argsort(-SWu, axis=1)[:, :4]
    wts = np.take_along_axis(SWu, order, axis=1)
    s = wts.sum(axis=1, keepdims=True)
    lonely = s[:, 0] < 1e-6
    order[lonely] = bidx['Hips']; wts[lonely] = [1, 0, 0, 0]; s[lonely] = 1
    wts = wts / s
    # 8-bit weights that sum to exactly 255
    q = np.round(wts * 255).astype(np.int32)
    q[:, 0] += 255 - q.sum(axis=1)
    return dict(P=P.astype(np.float32), N=N.astype(np.float32), JI=order.astype(np.uint8), JW=q.astype(np.uint8),
                tris=tris, bones=allbones, J=J, height=float(P[:, 1].max()))

_gv_cache = {}
def groups_vertices(groups, name):
    if name not in _gv_cache:
        _gv_cache[name] = sorted(set(v for f in groups[name] for v in f))
    return _gv_cache[name]

# ---------------------------------------------------------------- GLB writer
MATS = {'skin': [0.80, 0.72, 0.66], 'top': [0.55, 0.55, 0.58], 'bottom': [0.22, 0.24, 0.28], 'shoes': [0.09, 0.09, 0.10], 'hair': [0.16, 0.12, 0.10]}

def write_glb(path, m, type_id):
    blob = bytearray()
    views, accessors = [], []
    def add_view(data, target=None):
        while len(blob) % 4:
            blob.append(0)
        off = len(blob); blob.extend(data)
        v = {'buffer': 0, 'byteOffset': off, 'byteLength': len(data)}
        if target:
            v['target'] = target
        views.append(v)
        return len(views) - 1
    def add_acc(arr, ctype, typ, target=None, normalized=False, minmax=False):
        vi = add_view(arr.tobytes(), target)
        a = {'bufferView': vi, 'componentType': ctype, 'count': int(arr.shape[0]), 'type': typ}
        if normalized:
            a['normalized'] = True
        if minmax:
            a['min'] = [float(x) for x in arr.min(axis=0)]; a['max'] = [float(x) for x in arr.max(axis=0)]
        accessors.append(a)
        return len(accessors) - 1
    pos = add_acc(m['P'], 5126, 'VEC3', 34962, minmax=True)
    nor = add_acc(m['N'], 5126, 'VEC3', 34962)
    jnt = add_acc(m['JI'], 5121, 'VEC4', 34962)
    wgt = add_acc(m['JW'], 5121, 'VEC4', 34962, normalized=True)
    materials, prims = [], []
    for r, t in m['tris'].items():
        if not len(t):
            continue
        idx = add_acc(t.reshape(-1).astype(np.uint16 if len(m['P']) < 65536 else np.uint32), 5123 if len(m['P']) < 65536 else 5125, 'SCALAR', 34963)
        materials.append({'name': r, 'doubleSided': r == 'hair', 'pbrMetallicRoughness': {'baseColorFactor': MATS[r] + [1.0], 'metallicFactor': 0.0, 'roughnessFactor': 0.62 if r != 'hair' else 0.8}})
        prims.append({'attributes': {'POSITION': pos, 'NORMAL': nor, 'JOINTS_0': jnt, 'WEIGHTS_0': wgt}, 'indices': idx, 'material': len(materials) - 1})
    # bones: identity rotations, translations relative to the parent
    bones = m['bones']; J = m['J']
    bidx = {n: i for i, (n, _, _) in enumerate(bones)}
    nodes = []
    for i, (n, parent, _) in enumerate(bones):
        t = J[i] - (J[bidx[parent]] if parent else 0)
        nodes.append({'name': n, 'translation': [float(x) for x in t]})
    for i, (n, parent, _) in enumerate(bones):
        kids = [bidx[c] for c, p, _ in bones if p == n]
        if kids:
            nodes[i]['children'] = kids
    ibm = np.zeros((len(bones), 16), dtype=np.float32)
    for i in range(len(bones)):
        M = np.eye(4); M[:3, 3] = -J[i]
        ibm[i] = M.T.reshape(-1)  # column-major
    ibm_acc = add_acc(ibm, 5126, 'MAT4')
    mesh_node = len(nodes)
    nodes.append({'name': f'mannequin-{type_id}', 'mesh': 0, 'skin': 0})
    arm = len(nodes)
    nodes.append({'name': 'Armature', 'children': [bidx['Hips']]})
    gltf = {
        'asset': {'version': '2.0', 'generator': 'Raw Ai Director build_mannequins.py', 'copyright': 'Body from MakeHuman base mesh and targets (CC0)'},
        'scene': 0, 'scenes': [{'nodes': [arm, mesh_node]}], 'nodes': nodes,
        'meshes': [{'name': f'mannequin-{type_id}', 'primitives': prims}], 'materials': materials,
        'skins': [{'joints': list(range(len(bones))), 'inverseBindMatrices': ibm_acc, 'skeleton': bidx['Hips']}],
        'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(blob)}],
        'extras': {'height': m['height'], 'source': 'MakeHuman (CC0)'},
    }
    js = json.dumps(gltf, separators=(',', ':')).encode()
    while len(js) % 4:
        js += b' '
    while len(blob) % 4:
        blob.append(0)
    total = 12 + 8 + len(js) + 8 + len(blob)
    with open(path, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<I4s', len(js), b'JSON')); f.write(js)
        f.write(struct.pack('<I4s', len(blob), b'BIN\x00')); f.write(bytes(blob))

def main():
    only = sys.argv[1:]
    V0, groups = load_obj()
    skel = json.load(open(fetch('rigs/default.mhskel')))
    mhw = json.load(open(fetch('rigs/default_weights.mhw')))['weights']
    os.makedirs(OUT, exist_ok=True)
    for type_id, spec in BODIES.items():
        if only and type_id not in only:
            continue
        m = build(type_id, spec, V0, groups, skel, mhw)
        p = os.path.join(OUT, f'{type_id}.glb')
        write_glb(p, m, type_id)
        print(f'{type_id:14s} height {m["height"]:.2f} m  verts {len(m["P"])}  tris {sum(len(t) for t in m["tris"].values())}  {os.path.getsize(p) // 1024} KB')

if __name__ == '__main__':
    main()
