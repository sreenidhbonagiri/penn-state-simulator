#!/usr/bin/env python3
"""Build a clothed, rigged student GLB from MakeHuman CC0 data files.

Reads data only (no MakeHuman or Blender code is run):
  - MPFB 2 extension data/ (base mesh hm08, macro targets, game_engine rig and
    weights; the data is CC0 per MakeHuman's 2020 relicensing)
  - MakeHuman system assets pack (CC0): skin, clothes, shoes, hair, brows,
    eyes, lashes

The game_engine rig uses the same bone names as the Quaternius animation
library, so the student's existing clips can drive it unchanged. For that to
work, each bone's rest orientation is the clip rig's rest orientation turned
(shortest arc) onto the MakeHuman bone's own direction: a clip rotation then
puts each bone where the clip rig would, whatever the rest pose of the mesh.

Usage (from the repo root; needs numpy, sips and ffmpeg):
  .venv/bin/python -I tools/avatar/build_makehuman.py [--female] <mpfb_data_dir> <system_assets_dir> \
      public/models/student-anims.glb public/models/student-mh.glb

  --female builds public/models/student-mh-f.glb: the same outfit on a female body.

  <mpfb_data_dir>      data/ of add-on-mpfb-v2.0.18.zip (extensions.blender.org)
  <system_assets_dir>  unzipped makehuman_system_assets_cc0.zip
"""
import gzip
import json
import os
import struct
import subprocess
import sys
import tempfile

import numpy as np

SKIN = 'skins/young_caucasian_male/young_caucasian_male.mhmat'
PARTS = [
    # (mhclo, material kind)
    ('clothes/male_casualsuit04/male_casualsuit04.mhclo', 'outfit'),  # jeans (its tee is not used)
    # Fitted long-sleeve top, worn as the hoodie body; its own jeans are dropped.
    ('clothes/male_casualsuit02/male_casualsuit02.mhclo', 'hoodie'),
    ('clothes/shoes05/shoes05.mhclo', 'shoe'),
    ('hair/short02/short02.mhclo', 'hair'),
    ('eyebrows/eyebrow001/eyebrow001.mhclo', 'brow'),
    ('eyelashes/eyelashes01/eyelashes01.mhclo', 'lash'),
    ('eyes/low-poly/low-poly.mhclo', 'eye'),
]
# Macro shape: young adult male, average muscle and weight, mixed ancestry
# (MakeHuman's defaults).
TARGETS = [
    ('macrodetails/universal-male-young-averagemuscle-averageweight.target.gz', 1.0),
    ('macrodetails/caucasian-male-young.target.gz', 1 / 3),
    ('macrodetails/african-male-young.target.gz', 1 / 3),
    ('macrodetails/asian-male-young.target.gz', 1 / 3),
]
# --female: the same outfit (hoodie top, jeans, sneakers) on a young adult
# female body, with her own skin, a ponytail, finer brows and longer lashes.
FEMALE_SKIN = 'skins/young_caucasian_female/young_caucasian_female.mhmat'
FEMALE_SWAP = {
    'hair/short02/short02.mhclo': 'hair/ponytail01/ponytail01.mhclo',
    'eyebrows/eyebrow001/eyebrow001.mhclo': 'eyebrows/eyebrow010/eyebrow010.mhclo',
    'eyelashes/eyelashes01/eyelashes01.mhclo': 'eyelashes/eyelashes02/eyelashes02.mhclo',
}
FEMALE_TARGETS = [
    ('macrodetails/universal-female-young-averagemuscle-averageweight.target.gz', 1.0),
    ('macrodetails/caucasian-female-young.target.gz', 1 / 3),
    ('macrodetails/african-female-young.target.gz', 1 / 3),
    ('macrodetails/asian-female-young.target.gz', 1 / 3),
]
UNIT = 0.1  # MakeHuman decimetres -> metres
# The tee's chest print is the MakeHuman logo: cover it with plain jersey
# copied from the back panel at the same height (2048 px texture):
# (src_x, src_y, width, height, dst_x, dst_y).
LOGO_PATCH = {'male_casualsuit04': (180, 175, 280, 290, 1005, 175)}
FFMPEG = os.environ.get('FFMPEG', '/opt/homebrew/bin/ffmpeg')
# The outfit texture holds the tee above this image height (fraction from the
# top) and the jeans below it.
TEE_SPLIT = 0.42
# Regions (2048 px outfit texture) that sample plain tee and plain denim.
TEE_SAMPLE = 'crop=400:400:150:250'
JEANS_SAMPLE = 'crop=300:600:150:1150'
# Tinted in game from the Customize swatches: greyscale textures plus a gain
# so the average fabric lands on the swatch colour.
TINTED = ('tee', 'jeans', 'hair', 'brow', 'hoodie', 'rib')
GREY = 'format=rgba,colorchannelmixer=rr=.3:rg=.59:rb=.11:gr=.3:gg=.59:gb=.11:br=.3:bg=.59:bb=.11'
SIZE = {'skin': 1024, 'tee': 1024, 'jeans': 1024, 'shoe': 512, 'hair': 512, 'brow': 256, 'lash': 256, 'eye': 128,
        'hoodie': 512, 'rib': 64}
ROUGH = {'skin': 0.62, 'tee': 0.95, 'jeans': 0.9, 'shoe': 0.7, 'hair': 0.7, 'brow': 0.8, 'lash': 0.8, 'eye': 0.25,
         'hoodie': 0.96, 'rib': 0.95, 'letters': 0.9, 'pack': 0.82, 'packpocket': 0.85, 'strap': 0.8, 'cord': 0.85}
# Plain knit on the top's back panel (2048 px texture), mirror-tiled into a
# seamless fleece swatch; the hoodie's UVs repeat it at the original scale.
HOODIE_FABRIC = 'crop=480:480:140:200'
HOODIE_UV_REPEAT = 2048 / (2 * 480)
HOODIE_LOFT = 0.04  # dm pushed out along the normals: fleece over a fitted top
# Hood lying down on the upper back (dm): half width, length and fold thickness.
HOOD_HALF_WIDTH, HOOD_DROP, HOOD_THICK = 1.05, 1.9, 0.5
PACK_BELOW_SHOULDER = 0.9  # dm from the shoulder joints to the pack's top
# Untextured parts (sRGB): backpack shell, its front pocket, straps, cords.
FLAT = {'pack': '#2b2e34', 'packpocket': '#363a42', 'strap': '#1c1e22', 'cord': '#e6e3dc', 'letters': '#ffffff'}


def ff(args, capture=False):
    r = subprocess.run([FFMPEG, '-loglevel', 'error', '-y'] + args, check=True, capture_output=True)
    return r.stdout if capture else None


def pixels(src, vf=None, n=64):
    """(n, n, 4) RGBA in 0..1, optionally after a filter such as a crop."""
    chain = (vf + ',' if vf else '') + f'scale={n}:{n},format=rgba'
    raw = ff(['-i', src, '-vf', chain, '-f', 'rawvideo', '-'], capture=True)
    return np.frombuffer(raw, np.uint8).reshape(n, n, 4) / 255.0


def to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def tint_gain(src, vf=None):
    """1 / mean linear grey of the (alpha-weighted) region."""
    px = pixels(src, vf)
    grey = to_linear(px[..., 0] * 0.3 + px[..., 1] * 0.59 + px[..., 2] * 0.11)
    a = px[..., 3]
    return float(a.sum() / max(1e-6, (grey * a).sum()))


def fleece(src, tmp):
    """Seamless plain-knit swatch (mirror tiled) from the top's back panel."""
    out = os.path.join(tmp, 'fleece.png')
    if not os.path.exists(out):
        ff(['-i', src, '-filter_complex',
            f'[0]{HOODIE_FABRIC},scale=256:256,{GREY}[p];[p]split[a][b];[b]hflip[c];[a][c]hstack[r];'
            '[r]split[d][e];[e]vflip[f];[d][f]vstack', out])
    return out


def rib_texture(tmp):
    """Knit rib: soft vertical ridges, four per tile."""
    out = os.path.join(tmp, 'rib.png')
    if not os.path.exists(out):
        ff(['-f', 'lavfi', '-i', 'color=c=gray:s=64x64:d=1', '-frames:v', '1', '-vf',
            "format=gray,geq=lum='118+38*sin(2*PI*X/16)',format=rgba", out])
    return out


GENERATED = ('cuffs', 'hood', 'drawstrings', 'pocket', 'print', 'backpack', 'straps')


def patch_logo(src, box, tmp):
    sx, sy, w, h, dx, dy = box
    out = os.path.join(tmp, 'patched_' + os.path.basename(src))
    subprocess.run([FFMPEG, '-loglevel', 'error', '-y', '-i', src, '-filter_complex',
                    f'[0]crop={w}:{h}:{sx}:{sy}[p];[0][p]overlay={dx}:{dy}', out],
                   check=True, capture_output=True)
    return out
RENAME = {'Root': 'root', 'head': 'Head'}


# ---------------------------------------------------------------- reading


def load_obj(path):
    v, vt, faces = [], [], []
    for line in open(path, encoding='utf-8', errors='replace'):
        p = line.split()
        if not p:
            continue
        if p[0] == 'v':
            v.append([float(x) for x in p[1:4]])
        elif p[0] == 'vt':
            vt.append([float(x) for x in p[1:3]])
        elif p[0] == 'f':
            face = []
            for c in p[1:]:
                s = c.split('/')
                face.append((int(s[0]) - 1, int(s[1]) - 1 if len(s) > 1 and s[1] else -1))
            faces.append(face)
    return np.array(v, float), np.array(vt, float), faces


def load_target(path):
    idx, d = [], []
    with gzip.open(path, 'rt') as f:
        for line in f:
            p = line.split()
            if len(p) == 4 and not line.startswith('#'):
                idx.append(int(p[0]))
                d.append([float(x) for x in p[1:]])
    return np.array(idx, int), np.array(d, float)


def parse_ranges(tokens):
    out, i = [], 0
    while i < len(tokens):
        if i + 2 < len(tokens) and tokens[i + 1] == '-':
            out.extend(range(int(tokens[i]), int(tokens[i + 2]) + 1))
            i += 3
        else:
            out.append(int(tokens[i]))
            i += 1
    return out


def load_mhclo(path):
    meta, refs, deletes, section = {}, [], [], None
    for line in open(path, encoding='utf-8', errors='replace'):
        if line.startswith('#'):
            continue
        p = line.split()
        if not p:
            continue
        if p[0] == 'verts':
            section = 'verts'
            continue
        if p[0] == 'delete_verts':
            section = 'delete'
            continue
        if section == 'verts' and len(p) in (1, 9):
            if len(p) == 1:
                refs.append(([int(p[0])] * 3, [1.0, 0.0, 0.0], [0.0, 0.0, 0.0]))
            else:
                refs.append(([int(x) for x in p[:3]], [float(x) for x in p[3:6]], [float(x) for x in p[6:9]]))
            continue
        if section == 'delete':
            deletes.extend(parse_ranges(p))
            continue
        meta.setdefault(p[0], []).append(p[1:])
    return meta, refs, deletes


def load_mhmat(path):
    m = {}
    for line in open(path, encoding='utf-8', errors='replace'):
        p = line.split(None, 1)
        if len(p) == 2 and not line.startswith('#'):
            m[p[0]] = p[1].strip()
    return m


# ---------------------------------------------------------------- math


def quat_to_mat(q):
    x, y, z, w = q
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def mat_to_quat(m):
    t = np.trace(m)
    if t > 0:
        s = np.sqrt(t + 1.0) * 2
        q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, 0.25 * s]
    elif m[0, 0] > m[1, 1] and m[0, 0] > m[2, 2]:
        s = np.sqrt(1.0 + m[0, 0] - m[1, 1] - m[2, 2]) * 2
        q = [0.25 * s, (m[0, 1] + m[1, 0]) / s, (m[0, 2] + m[2, 0]) / s, (m[2, 1] - m[1, 2]) / s]
    elif m[1, 1] > m[2, 2]:
        s = np.sqrt(1.0 + m[1, 1] - m[0, 0] - m[2, 2]) * 2
        q = [(m[0, 1] + m[1, 0]) / s, 0.25 * s, (m[1, 2] + m[2, 1]) / s, (m[0, 2] - m[2, 0]) / s]
    else:
        s = np.sqrt(1.0 + m[2, 2] - m[0, 0] - m[1, 1]) * 2
        q = [(m[0, 2] + m[2, 0]) / s, (m[1, 2] + m[2, 1]) / s, 0.25 * s, (m[1, 0] - m[0, 1]) / s]
    q = np.array(q)
    return q / np.linalg.norm(q)


def arc(a, b):
    """Rotation matrix taking unit vector a onto unit vector b (shortest arc)."""
    a = a / np.linalg.norm(a)
    b = b / np.linalg.norm(b)
    v = np.cross(a, b)
    c = float(np.dot(a, b))
    if c < -0.9999:
        axis = np.cross(a, [1, 0, 0])
        if np.linalg.norm(axis) < 1e-6:
            axis = np.cross(a, [0, 1, 0])
        axis /= np.linalg.norm(axis)
        return 2 * np.outer(axis, axis) - np.eye(3)
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k / (1 + c)


# ---------------------------------------------------------------- glb io


def read_glb_json(path):
    d = open(path, 'rb').read()
    jl = struct.unpack('<I', d[12:16])[0]
    return json.loads(d[20:20 + jl])


def clip_rig_rest(path):
    """World rest rotation (3x3) of every named node in the clip rig."""
    doc = read_glb_json(path)
    nodes = doc['nodes']
    parent = {c: i for i, n in enumerate(nodes) for c in n.get('children', [])}
    cache = {}

    def world(i):
        if i in cache:
            return cache[i]
        n = nodes[i]
        r = quat_to_mat(n.get('rotation', [0, 0, 0, 1]))
        t = np.array(n.get('translation', [0, 0, 0]), float)
        m = np.eye(4)
        m[:3, :3] = r
        m[:3, 3] = t
        if i in parent:
            m = world(parent[i]) @ m
        cache[i] = m
        return m

    return {n.get('name'): world(i) for i, n in enumerate(nodes)}


class Glb:
    def __init__(self):
        self.doc = {'asset': {'version': '2.0', 'generator': 'build_makehuman.py'}, 'scene': 0,
                    'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [], 'materials': [],
                    'textures': [], 'images': [], 'samplers': [{'magFilter': 9729, 'minFilter': 9987}],
                    'accessors': [], 'bufferViews': [], 'skins': []}
        self.bin = bytearray()

    def view(self, data, target=None):
        while len(self.bin) % 4:
            self.bin.append(0)
        bv = {'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': len(data)}
        if target:
            bv['target'] = target
        self.bin.extend(data)
        self.doc['bufferViews'].append(bv)
        return len(self.doc['bufferViews']) - 1

    def accessor(self, arr, kind, ctype, target=None, minmax=False):
        arr = np.ascontiguousarray(arr)
        bv = self.view(arr.tobytes(), target)
        a = {'bufferView': bv, 'componentType': ctype, 'count': int(arr.shape[0]), 'type': kind}
        if minmax:
            a['min'] = arr.min(0).tolist()
            a['max'] = arr.max(0).tolist()
        self.doc['accessors'].append(a)
        return len(self.doc['accessors']) - 1

    def image(self, path, size, fmt, tmp):
        out = os.path.join(tmp, f"img{len(self.doc['images'])}.{fmt}")
        args = ['sips', '-Z', str(size), '-s', 'format', 'jpeg' if fmt == 'jpg' else 'png']
        if fmt == 'jpg':
            args += ['-s', 'formatOptions', '84']
        subprocess.run(args + [path, '--out', out], check=True, capture_output=True)
        bv = self.view(open(out, 'rb').read())
        self.doc['images'].append({'bufferView': bv, 'mimeType': 'image/jpeg' if fmt == 'jpg' else 'image/png'})
        self.doc['textures'].append({'sampler': 0, 'source': len(self.doc['images']) - 1})
        return len(self.doc['textures']) - 1

    def write(self, path):
        while len(self.bin) % 4:
            self.bin.append(0)
        self.doc['buffers'] = [{'byteLength': len(self.bin)}]
        j = json.dumps(self.doc, separators=(',', ':')).encode()
        j += b' ' * ((4 - len(j) % 4) % 4)
        total = 12 + 8 + len(j) + 8 + len(self.bin)
        with open(path, 'wb') as f:
            f.write(b'glTF' + struct.pack('<II', 2, total))
            f.write(struct.pack('<I', len(j)) + b'JSON' + j)
            f.write(struct.pack('<I', len(self.bin)) + b'BIN\x00' + bytes(self.bin))


# ---------------------------------------------------------------- build


def smooth_normals(pos, faces):
    n = np.zeros_like(pos)
    for f in faces:
        idx = [c[0] for c in f]
        for k in range(1, len(idx) - 1):
            a, b, c = pos[idx[0]], pos[idx[k]], pos[idx[k + 1]]
            fn = np.cross(b - a, c - a)
            for i in (idx[0], idx[k], idx[k + 1]):
                n[i] += fn
    ln = np.linalg.norm(n, axis=1, keepdims=True)
    ln[ln == 0] = 1
    return n / ln


def split_mesh(pos, uv, faces, weights):
    """Unique (vertex, uv) pairs -> flat arrays plus triangle indices."""
    key, verts, tris = {}, [], []
    normals = smooth_normals(pos, faces)
    for f in faces:
        ids = []
        for vi, ti in f:
            k = (vi, ti)
            if k not in key:
                key[k] = len(verts)
                verts.append(k)
            ids.append(key[k])
        for k in range(1, len(ids) - 1):
            tris.append([ids[0], ids[k], ids[k + 1]])
    vi = np.array([k[0] for k in verts])
    ti = np.array([k[1] for k in verts])
    out_uv = uv[ti].copy() if len(uv) else np.zeros((len(vi), 2))
    out_uv[:, 1] = 1 - out_uv[:, 1]
    return pos[vi], normals[vi], out_uv, weights[0][vi], weights[1][vi], np.array(tris, np.uint32)


def top4(dense):
    """dense (n, bones) -> joints (n,4) u16, weights (n,4) f32, normalised."""
    order = np.argsort(-dense, axis=1)[:, :4]
    w = np.take_along_axis(dense, order, 1)
    s = w.sum(1, keepdims=True)
    s[s == 0] = 1
    return order.astype(np.uint16), (w / s).astype(np.float32)


# ---------------------------------------------------------------- hoodie and backpack
# Everything here is in MakeHuman units (decimetres), +y up, +z forward.
# Generated parts copy skin weights from the hoodie surface under them, so
# they move with the body, the backpack included (it bends with the spine).


def components(faces):
    """Faces grouped into vertex-connected pieces."""
    par = {}

    def find(a):
        par.setdefault(a, a)
        while par[a] != a:
            par[a] = par[par[a]]
            a = par[a]
        return a

    for f in faces:
        for c in f[1:]:
            a, b = find(f[0][0]), find(c[0])
            if a != b:
                par[a] = b
    out = {}
    for f in faces:
        out.setdefault(find(f[0][0]), []).append(f)
    return list(out.values())


def srgb_linear(hexstr):
    c = np.array([int(hexstr[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    return to_linear(c).tolist()


def fan(faces):
    return np.array([[f[0][0], f[k][0], f[k + 1][0]] for f in faces for k in range(1, len(f) - 1)], int)


def boundary_loops(faces):
    """Ordered vertex loops along edges used by one face only."""
    count = {}
    for f in faces:
        ids = [c[0] for c in f]
        for a, b in zip(ids, ids[1:] + ids[:1]):
            k = (min(a, b), max(a, b))
            count[k] = count.get(k, 0) + 1
    nbr = {}
    for (a, b), n in count.items():
        if n == 1:
            nbr.setdefault(a, []).append(b)
            nbr.setdefault(b, []).append(a)
    loops, seen = [], set()
    for start in nbr:
        if start in seen:
            continue
        loop, prev, cur = [start], None, start
        seen.add(start)
        while True:
            nxt = [v for v in nbr[cur] if v != prev and (v not in seen or v == start)]
            if not nxt or nxt[0] == start:
                break
            prev, cur = cur, nxt[0]
            loop.append(cur)
            seen.add(cur)
        loops.append(np.array(loop))
    return loops


class Surface:
    """A skinned triangle surface to place generated parts on."""

    def __init__(self, P, tris, W):
        self.P, self.tris, self.W = P, tris, W
        a, b, c = (P[tris[:, i]] for i in range(3))
        self.fn = np.cross(b - a, c - a)
        vn = np.zeros_like(P)
        for i in range(3):
            np.add.at(vn, tris[:, i], self.fn)
        self.N = vn / np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-9)

    def project(self, xy, front):
        """Hit points along z: the outermost surface on the front (+1) or back (-1)."""
        P, t = self.P, self.tris
        keep = np.where(self.fn[:, 2] * front > 0)[0]
        a, b, c = (P[t[keep, i]] for i in range(3))
        out_p, out_n, out_w = [], [], []
        for x, y in xy:
            hit, shrink = [], 1.0
            while not len(hit) and shrink > 0.5:
                # Past the silhouette (a shoulder's slope): pull in toward the middle.
                hit, u, v = self._hits(a, b, c, x * shrink, y)
                shrink -= 0.02
            if not len(hit):
                raise ValueError(f'no hoodie surface at {x:.2f}, {y:.2f}')
            z = a[hit, 2] + u[hit] * (b[hit, 2] - a[hit, 2]) + v[hit] * (c[hit, 2] - a[hit, 2])
            k = hit[np.argmax(z * front)]
            bary = np.array([1 - u[k] - v[k], u[k], v[k]])
            ids = t[keep[k]]
            out_p.append(bary @ P[ids])
            n = bary @ self.N[ids]
            out_n.append(n / np.linalg.norm(n))
            out_w.append(bary @ self.W[ids])
        return np.array(out_p), np.array(out_n), np.array(out_w)

    @staticmethod
    def _hits(a, b, c, x, y):
        v0, v1 = b[:, :2] - a[:, :2], c[:, :2] - a[:, :2]
        v2 = np.array([x, y]) - a[:, :2]
        den = v0[:, 0] * v1[:, 1] - v1[:, 0] * v0[:, 1]
        den[np.abs(den) < 1e-12] = 1e-12
        u = (v2[:, 0] * v1[:, 1] - v1[:, 0] * v2[:, 1]) / den
        v = (v0[:, 0] * v2[:, 1] - v2[:, 0] * v0[:, 1]) / den
        return np.where((u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6))[0], u, v

    def slice(self, normal, d, keep_tri):
        """Points where the plane normal . p = d crosses the kept triangles."""
        s = self.P @ normal - d
        pts, nrm, wts = [], [], []
        for ti in np.where(keep_tri)[0]:
            ids = self.tris[ti]
            for i, j in ((0, 1), (1, 2), (2, 0)):
                a, b = ids[i], ids[j]
                if s[a] * s[b] < 0:
                    f = s[a] / (s[a] - s[b])
                    pts.append(self.P[a] + f * (self.P[b] - self.P[a]))
                    n = self.N[a] + f * (self.N[b] - self.N[a])
                    nrm.append(n / np.linalg.norm(n))
                    wts.append(self.W[a] + f * (self.W[b] - self.W[a]))
        return np.array(pts), np.array(nrm), np.array(wts)

    def nearest_weights(self, pts):
        d = ((pts[:, None, :] - self.P[None, :, :]) ** 2).sum(-1)
        return self.W[np.argmin(d, axis=1)]


def resample(pts, extra, step, smooth=2):
    """Even spacing along a polyline; `extra` arrays are interpolated alongside."""
    for _ in range(smooth):
        pts = np.vstack([pts[:1], (pts[:-2] + 2 * pts[1:-1] + pts[2:]) / 4, pts[-1:]])
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    n = max(2, int(round(s[-1] / step)) + 1)
    t = np.linspace(0, s[-1], n)
    interp = lambda a: np.stack([np.interp(t, s, a[:, k]) for k in range(a.shape[1])], 1)
    return interp(pts), [interp(e) for e in extra], t


class MeshOut:
    """Collects one generated part: positions, uvs, polygon faces, weights."""

    def __init__(self, nbones):
        self.P, self.UV, self.W, self.F = [], [], [], []
        self.nb = nbones

    def add(self, p, uv, w):
        self.P.append(np.asarray(p, float))
        self.UV.append(np.asarray(uv, float))
        self.W.append(np.asarray(w, float))
        return len(self.P) - 1

    def grid(self, rows, closed_u=False, flip=False):
        """Quads between consecutive rows of vertex ids."""
        for r0, r1 in zip(rows, rows[1:]):
            m = len(r0)
            for i in range(m if closed_u else m - 1):
                j = (i + 1) % m
                q = [r0[i], r0[j], r1[j], r1[i]]
                self.F.append(q[::-1] if flip else q)

    def part(self):
        P = np.array(self.P)
        return P, np.array(self.UV), [[(v, v) for v in f] for f in self.F], np.array(self.W)


def band(out, surf, loop_p, loop_n, axis, height, lip=0.03, puff=0.065, ribs=0.12):
    """Ribbed cuff / waistband: a short tube from the opening back up the garment."""
    seg = np.linalg.norm(np.diff(np.vstack([loop_p, loop_p[:1]]), axis=0), axis=1)
    u = np.concatenate([[0], np.cumsum(seg)[:-1]]) / ribs
    # (distance along the axis from the opening, distance out from the garment)
    profile = [(0.0, -0.02), (-0.03, lip), (0.0, puff), (height * 0.5, puff), (height, puff * 0.85), (height + 0.04, 0.0)]
    rows = []
    for k, (t, off) in enumerate(profile):
        pts = loop_p + axis * t + loop_n * off
        w = surf.nearest_weights(loop_p + axis * max(t, 0))
        rows.append([out.add(pts[i], (u[i], k / (len(profile) - 1)), w[i]) for i in range(len(pts))])
    out.grid(rows, closed_u=True)


def ribbon(out, pts, nrm, w, width, thick, off, v0=0.0):
    """A flat strap (closed rectangular section) lying on the surface."""
    tan = np.gradient(pts, axis=0)
    tan /= np.linalg.norm(tan, axis=1, keepdims=True)
    side = np.cross(tan, nrm)
    side /= np.linalg.norm(side, axis=1, keepdims=True)
    up = np.cross(side, tan)
    corners = [(-1, 0), (1, 0), (1, 1), (-1, 1)]
    rows = []
    length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    for i in range(len(pts)):
        rows.append([out.add(pts[i] + up[i] * (off + thick * b) + side[i] * (width / 2) * a,
                             (k / 4, v0 + length[i]), w[i]) for k, (a, b) in enumerate(corners)])
    out.grid(rows, closed_u=True, flip=True)
    for row, rev in ((rows[0], False), (rows[-1], True)):
        out.F.append(row[::-1] if rev else row)


def rounded_box(out, center, half, r, w, n=6, bulge=0.0, fwd=1.0):
    """Rounded box (radius r) with an optional outward bulge of the back face."""
    faces = []
    for axis in range(3):
        for sgn in (-1, 1):
            rows = []
            for i in range(n + 1):
                row = []
                for j in range(n + 1):
                    q = np.zeros(3)
                    a, b = [k for k in range(3) if k != axis]
                    q[axis] = sgn
                    q[a] = -1 + 2 * i / n
                    q[b] = -1 + 2 * j / n
                    inner = np.clip(q * half, -(half - r), half - r)
                    dirn = q * half - inner
                    dirn /= np.linalg.norm(dirn)
                    p = inner + dirn * r
                    if bulge and p[2] * -fwd > 0:
                        p[2] -= fwd * bulge * (1 - (p[0] / half[0]) ** 2) * (1 - (p[1] / half[1]) ** 2)
                    row.append(out.add(center + p, (i / n, j / n), w))
                rows.append(row)
            faces.append((rows, sgn * (1 if axis != 1 else -1) < 0))
    for rows, flip in faces:
        out.grid(rows, flip=flip)


def hoodie_parts(hv, faces, hw, bones, head, fwd):
    """Hood, cuffs, waistband, pocket, lettering decal and backpack for the top."""
    nb = hw.shape[1]
    bi = {n: i for i, n in enumerate(bones)}
    tris = fan(faces)
    surf = Surface(hv, tris, hw)
    arm = np.array([any(k in n for k in ('arm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky')) for n in bones])
    torso_tri = ~(arm[np.argmax(hw[tris].sum(1), axis=1)])

    def no_arms(w):
        w = w * ~arm
        return w / np.maximum(w.sum(-1, keepdims=True), 1e-9)

    sh_y = head['upperarm_l'][1]
    rigid = np.zeros(nb)
    rigid[bi['spine_03']] = 1
    loops = sorted(boundary_loops(faces), key=lambda l: hv[l, 1].mean())
    hem, neck = loops[0], loops[-1]
    wrists = sorted(loops[1:-1], key=lambda l: -abs(hv[l, 0].mean()))[:2]
    parts = []

    def axis_into(loop):
        c = hv[loop].mean(0)
        _, _, vt = np.linalg.svd(hv[loop] - c)
        a = vt[2]
        near = hv[np.linalg.norm(hv - c, axis=1) < 1.0].mean(0)
        return a if np.dot(near - c, a) > 0 else -a

    # ---- ribbed cuffs and waistband
    rib = MeshOut(nb)
    for loop in wrists:
        band(rib, surf, hv[loop], surf.N[loop], axis_into(loop), 0.55)
    band(rib, surf, hv[hem], surf.N[hem], np.array([0, 1.0, 0]), 0.6, puff=0.07)
    parts.append(('cuffs', 'rib', rib))

    # ---- hood, down: a roll round the collar that deepens over the upper back
    hood = MeshOut(nb)
    c = hv[neck].mean(0)
    up = np.array([0, 1.0, 0])
    # A soft roll round the collar where the hood joins it...
    m = 10
    ring = []
    for i in neck:
        radial = hv[i] - c
        radial[1] = 0
        radial /= np.linalg.norm(radial)
        centre = hv[i] + radial * 0.1 - up * 0.02
        ring.append([centre + radial * 0.13 * np.cos(th) + up * 0.15 * np.sin(th) for th in np.linspace(0, 2 * np.pi, m, endpoint=False)])
    ring = np.array(ring)
    seg = np.linalg.norm(np.diff(np.vstack([hv[neck], hv[neck][:1]]), axis=0), axis=1)
    u = np.concatenate([[0], np.cumsum(seg)[:-1]])
    ids = []
    for j in range(m):
        w = surf.nearest_weights(ring[:, j])
        ids.append([hood.add(ring[i, j], (u[i] * 0.5, j / m), w[i]) for i in range(len(neck))])
    hood.grid(ids + ids[:1], closed_u=True, flip=True)
    # ...and the hood itself lying flat over the upper back: a padded U-shaped
    # flap, thickest along its folded top edge, thinning out at its rim.
    back_top = hv[neck][np.argmin(fwd * hv[neck, 2])][1] - 0.05
    S, T = 14, 9
    pts, thick = [], []
    for t in range(T + 1):
        tt = t / T
        half = HOOD_HALF_WIDTH * np.sqrt(max(1 - tt ** 2, 0.0)) + 0.05
        for sI in range(S + 1):
            x = (-1 + 2 * sI / S) * half
            pts.append((x, back_top - HOOD_DROP * tt))
            edge = 1 - (x / half) ** 2
            # Rolled over at the collar, full just below, flattening toward the rim.
            thick.append(HOOD_THICK * max(edge, 0.0) ** 0.5 * (1 - tt ** 1.5) * min(1.0, 0.5 + 4 * tt))
    p, n, w = surf.project(pts, -fwd)
    thick = np.array(thick)
    rows_o = [[hood.add(p[t * (S + 1) + sI] + n[t * (S + 1) + sI] * (0.015 + thick[t * (S + 1) + sI]),
                        (sI / S, t / T), w[t * (S + 1) + sI]) for sI in range(S + 1)] for t in range(T + 1)]
    hood.grid(rows_o)
    # Its rim and centre seam, in the deeper rib shade, so it reads as a hood.
    P_h, idx = np.array(hood.P), np.array(rows_o)
    W_h = np.array(hood.W)
    rim = list(idx[:, 0]) + list(idx[::-1, S])
    seam = list(idx[: int(T * 0.85), S // 2])
    for path, width in ((rim, 0.14), (seam, 0.05)):
        pp = P_h[path]
        nn = np.array([p_ - c for p_ in pp])
        nn[:, 1] = 0
        nn = nn / np.linalg.norm(nn, axis=1, keepdims=True)
        ribbon(rib, pp, nn, W_h[path], width, 0.025, -0.005)
    parts.append(('hood', 'hoodie', hood))

    # Drawstrings: two cords from the collar front down the chest.
    front = hv[neck][np.argmax(fwd * hv[neck, 2])]
    cord = MeshOut(nb)
    for sx in (-1, 1):
        ys = np.linspace(front[1] - 0.12, front[1] - 1.25, 12)
        p, n, w = surf.project([(sx * 0.32 + 0.02 * sx * (front[1] - y), y) for y in ys], fwd)
        ribbon(cord, p, n, w, 0.06, 0.05, 0.03)
    parts.append(('drawstrings', 'cord', cord))

    # ---- kangaroo pocket: a padded patch with slanted side openings
    y0 = hv[hem, 1].mean() + 0.68
    h = 1.65
    pocket = MeshOut(nb)
    S, T = 13, 7
    grid = [[((-1 + 2 * s / S) * (1.25 - 0.32 * t / T) , y0 + h * t / T) for s in range(S + 1)] for t in range(T + 1)]
    flat = [q for row in grid for q in row]
    p, n, w = surf.project(flat, fwd)
    p, n, w = p.reshape(T + 1, S + 1, 3), n.reshape(T + 1, S + 1, 3), w.reshape(T + 1, S + 1, -1)
    lift = 0.07
    top = [[pocket.add(p[t, s] + n[t, s] * lift, (s / S * 2, t / T), w[t, s]) for s in range(S + 1)] for t in range(T + 1)]
    pocket.grid(top, flip=fwd < 0)
    edge = [(0, s) for s in range(S + 1)] + [(t, S) for t in range(1, T + 1)] + \
           [(T, s) for s in range(S - 1, -1, -1)] + [(t, 0) for t in range(T - 1, 0, -1)]
    inner = [pocket.add(p[t, s] - n[t, s] * 0.01, (k / len(edge), 0), w[t, s]) for k, (t, s) in enumerate(edge)]
    outer = [top[t][s] for t, s in edge]
    pocket.grid([inner, outer], closed_u=True, flip=fwd > 0)
    parts.append(('pocket', 'hoodie', pocket))

    # ---- "PENN STATE" decal (the texture is drawn in game)
    letters = MeshOut(nb)
    cy, lw = sh_y - 0.95, 0.85
    lh = lw * 2 / 3.2
    S, T = 16, 5
    # Text runs left to right as seen from the front (+x is the body's left).
    pts = [((-1 + 2 * s / S) * lw * fwd, cy - lh + 2 * lh * t / T) for t in range(T + 1) for s in range(S + 1)]
    p, n, w = surf.project(pts, fwd)
    ids = np.arange(len(pts)).reshape(T + 1, S + 1)
    rows = [[letters.add(p[ids[t, s]] + n[ids[t, s]] * 0.025, (s / S, 1 - t / T), w[ids[t, s]]) for s in range(S + 1)] for t in range(T + 1)]
    letters.grid(rows, flip=fwd < 0)
    parts.append(('print', 'letters', letters))

    # ---- backpack: a soft pack whose front panel follows the back's curve and
    # whose skin weights follow the spine under it (so it bends with the back).
    pack = MeshOut(nb)
    W2, H2, D2 = 1.45, 1.8, 0.62
    top_y = sh_y - PACK_BELOW_SHOULDER
    cy = top_y - H2
    back_pts = [(x, y) for x in (-1.0, 0.0, 1.0) for y in np.linspace(top_y, top_y - 2 * H2, 9)]
    bz = surf.project(back_pts, -fwd)[0][:, 2]
    front_z = (bz.min() if fwd > 0 else bz.max()) - fwd * 0.15
    centre = np.array([0, cy, front_z - fwd * D2])
    rounded_box(pack, centre, np.array([W2, H2, D2]), 0.38, rigid, n=8, bulge=0.18, fwd=fwd)
    arc = np.array([[0.32 * np.cos(a), top_y + 0.2 * np.sin(a), centre[2] + fwd * 0.25] for a in np.linspace(0, np.pi, 9)])
    ribbon(pack, arc, np.tile([0, 0, fwd * 1.0], (len(arc), 1)), np.tile(rigid, (len(arc), 1)), 0.16, 0.04, -0.02)
    pocketp = MeshOut(nb)
    rounded_box(pocketp, centre + np.array([0, -0.75, -fwd * (D2 + 0.12)]), np.array([1.12, 0.85, 0.26]), 0.18, rigid, n=6)
    for mo in (pack, pocketp):
        P = np.array(mo.P)
        # Contour from the back under each point; weights from the spine line
        # only, so the shell bends evenly instead of twisting across its width.
        xy = [(float(np.clip(x, -1.1, 1.1)), float(np.clip(y, cy - H2 + 0.1, top_y - 0.4))) for x, y, _ in P]
        bp = surf.project(xy, -fwd)[0]
        bw = surf.project([(0.0, y_) for _, y_ in xy], -fwd)[2]
        rel = np.clip(fwd * (P[:, 2] - centre[2]) / D2, -1, 1)
        reach = np.clip(0.4 + 0.6 * rel, 0, 1)
        shift = (bp[:, 2] - fwd * 0.15) - front_z
        P[:, 2] += shift * reach
        mo.P = list(P)
        mo.W = list(no_arms(bw))
    parts.append(('backpack', 'pack', pack))
    parts.append(('backpack', 'packpocket', pocketp))

    # ---- shoulder straps: over the shoulder, down the chest, then under the arm
    straps = MeshOut(nb)
    top_ref = sh_y + 0.5
    k = 0.22
    centre_y = sh_y - 1.2
    for sx in (-1, 1):
        # Plane through the strap's front line x = sx * (x0 + k * (top_ref - y)).
        n_pl = np.array([sx * 1.0, k, 0.0])
        n_pl /= np.linalg.norm(n_pl)
        d_pl = (1.0 + k * top_ref) / np.linalg.norm([1.0, k])
        pts, nrm, wts = surf.slice(n_pl, d_pl, torso_tri)
        front_end = sh_y - 1.55
        back_end = top_y - 0.35
        fz = fwd * (pts[:, 2] - c[2])
        sel = ((fz >= 0) & (pts[:, 1] >= front_end)) | ((fz < 0) & (pts[:, 1] >= back_end))
        pts, nrm, wts = pts[sel], nrm[sel], wts[sel]
        ang = np.arctan2(fz[sel], pts[:, 1] - centre_y)
        o = np.argsort(ang)
        p, (n, w), _ = resample(pts[o], [nrm[o], wts[o]], 0.1)
        n /= np.linalg.norm(n, axis=1, keepdims=True)
        w = no_arms(w)
        ribbon(straps, p, n, w, 0.5, 0.1, 0.07)
        # Lower strap: from the chest end round the ribs to the pack's lower corner.
        F = p[-1]
        Bk = np.array([sx * 1.2, cy - H2 + 0.6, front_z])
        n2 = np.cross(np.array([1.0, 0, 0]), Bk - F)
        n2 /= np.linalg.norm(n2)
        pts, nrm, wts = surf.slice(n2, np.dot(n2, F), torso_tri)
        side = sx * pts[:, 0] > 0.3
        pts, nrm, wts = pts[side], nrm[side], wts[side]
        rel = pts - np.array([0, 0, c[2]])
        ang = np.arctan2(fwd * rel[:, 2], sx * rel[:, 0])
        a_f = np.arctan2(fwd * (F[2] - c[2]), sx * F[0])
        a_b = np.arctan2(fwd * (Bk[2] - c[2]), sx * Bk[0])
        sel = (ang <= a_f) & (ang >= a_b)
        o = np.argsort(-ang[sel])
        p2, (n2s, w2), _ = resample(pts[sel][o], [nrm[sel][o], wts[sel][o]], 0.1)
        n2s /= np.linalg.norm(n2s, axis=1, keepdims=True)
        w2 = no_arms(w2)
        ribbon(straps, p2, n2s, w2, 0.32, 0.06, 0.06)
    parts.append(('straps', 'strap', straps))
    return parts


def main():
    global SKIN, PARTS, TARGETS
    args = sys.argv[1:]
    if args[:1] == ['--female']:
        args = args[1:]
        SKIN = FEMALE_SKIN
        PARTS = [(FEMALE_SWAP.get(rel, rel), kind) for rel, kind in PARTS]
        TARGETS = FEMALE_TARGETS
    if len(args) != 4:
        sys.exit(__doc__)
    data, assets, clip_glb, out = args

    base, base_uv, base_faces = load_obj(os.path.join(data, '3dobjs/base.obj'))
    for rel, w in TARGETS:
        idx, d = load_target(os.path.join(data, 'targets', rel))
        if len(idx):  # the all-average target is empty: the base mesh is that body
            base[idx] += w * d

    groups = json.load(open(os.path.join(data, 'mesh_metadata/basemesh_vertex_groups.json')))

    def group(name):
        return np.array([i for a, b in groups[name] for i in range(a, b + 1)], int)

    # ---- skeleton (MakeHuman coordinates, decimetres)
    rig = json.load(open(os.path.join(data, 'rigs/standard/rig.game_engine.json')))

    def point(spec):
        if spec['strategy'] == 'CUBE':
            return base[group(spec['cube_name'])].mean(0)
        return base[spec['vertex_indices']].mean(0)

    names = list(rig)
    # Parents before children.
    ordered = []
    while len(ordered) < len(names):
        for n in names:
            p = rig[n]['parent']
            if n not in ordered and (not p or p in ordered):
                ordered.append(n)
    head = {n: point(rig[n]['head']) for n in ordered}
    tail = {n: point(rig[n]['tail']) for n in ordered}

    # ---- body weights (dense over the base mesh)
    wdata = json.load(open(os.path.join(data, 'rigs/standard/weights.game_engine.json')))['weights']
    bidx = {n: i for i, n in enumerate(ordered)}
    dense = np.zeros((len(base), len(ordered)), np.float32)
    for bone, pairs in wdata.items():
        if bone in bidx:
            for vi, w in pairs:
                dense[vi, bidx[bone]] += w

    # ---- parts fitted to the morphed base mesh
    hidden = set()
    parts = []
    for rel, kind in PARTS:
        path = os.path.join(assets, rel)
        meta, refs, deletes = load_mhclo(path)
        hidden.update(deletes)
        obj = os.path.join(os.path.dirname(path), meta['obj_file'][0][0])
        pv, puv, pfaces = load_obj(obj)
        scale = []
        for ax, key in enumerate(('x_scale', 'y_scale', 'z_scale')):
            a, b, s = meta[key][0]
            scale.append(abs(base[int(a), ax] - base[int(b), ax]) / float(s))
        scale = np.array(scale)
        ri = np.array([r[0] for r in refs])
        rw = np.array([r[1] for r in refs])
        ro = np.array([r[2] for r in refs])
        fitted = (base[ri] * rw[..., None]).sum(1) + ro * scale
        pdense = (dense[ri] * rw[..., None]).sum(1)
        mat = load_mhmat(os.path.join(os.path.dirname(path), meta['material'][0][0]))
        mdir = os.path.dirname(os.path.join(os.path.dirname(path), meta['material'][0][0]))
        if kind == 'hoodie':
            # The top is the upper piece; push it out a little so it reads as fleece.
            pfaces = max(components(pfaces), key=lambda fs: fitted[[c[0] for f in fs for c in f], 1].mean())
            fitted = fitted + smooth_normals(fitted, pfaces) * HOODIE_LOFT
            puv = puv * HOODIE_UV_REPEAT
        parts.append((meta['name'][0][0], kind, fitted, puv, pfaces, pdense, mat, mdir))

    # Hood, cuffs, waistband, pocket, print and backpack on the fitted top.
    top = next(p for p in parts if p[1] == 'hoodie')
    eye = next(p for p in parts if p[1] == 'eye')
    fwd = 1.0 if eye[2][:, 2].mean() > top[2][:, 2].mean() else -1.0
    used = sorted({c[0] for f in top[4] for c in f})
    remap = {v: i for i, v in enumerate(used)}
    hv, hw = top[2][used], top[5][used]
    hfaces = [[(remap[c[0]], c[1]) for c in f] for f in top[4]]
    for name, kind, out_ in hoodie_parts(hv, hfaces, hw, ordered, head, fwd):
        P, UV, F, Wd = out_.part()
        mat = top[6] if kind in ('hoodie', 'rib') else {}
        parts.append((name, kind, P, UV, F, Wd, mat, top[7]))

    body_ids = set(group('body').tolist())
    body_faces = [f for f in base_faces
                  if all(c[0] in body_ids for c in f) and not any(c[0] in hidden for c in f)]
    skin_mat = load_mhmat(os.path.join(assets, SKIN))
    parts.insert(0, ('body', 'skin', base, base_uv, body_faces, dense, skin_mat,
                     os.path.dirname(os.path.join(assets, SKIN))))

    # Ground: lowest point of the shoes.
    floor = min(p[2][[c[0] for f in p[4] for c in f]][:, 1].min() for p in parts if p[0].startswith('shoes'))
    lift = np.array([0, -floor, 0])

    # ---- bone frames aligned to the clip rig
    clip = clip_rig_rest(clip_glb)
    world = {}
    for n in ordered:
        name = RENAME.get(n, n)
        u = clip[name][:3, :3] if name in clip else np.eye(3)
        if n == 'Root':
            r = u
            pos = np.zeros(3)
        else:
            d_mh = tail[n] - head[n]
            d_clip = u @ np.array([0, 1, 0])
            r = arc(d_clip, d_mh) @ u
            pos = (head[n] + lift) * UNIT
        m = np.eye(4)
        m[:3, :3] = r
        m[:3, 3] = pos
        world[n] = m

    g = Glb()
    nodes = g.doc['nodes']
    node_of = {}
    for n in ordered:
        p = rig[n]['parent']
        local = np.linalg.inv(world[p]) @ world[n] if p else world[n]
        q = mat_to_quat(local[:3, :3])
        nodes.append({'name': RENAME.get(n, n), 'translation': local[:3, 3].tolist(), 'rotation': q.tolist()})
        node_of[n] = len(nodes) - 1
        if p:
            nodes[node_of[p]].setdefault('children', []).append(node_of[n])
    ibm = np.stack([np.linalg.inv(world[n]).T for n in ordered]).astype(np.float32)
    skin = {'joints': [node_of[n] for n in ordered], 'skeleton': node_of['Root'],
            'inverseBindMatrices': g.accessor(ibm.reshape(-1, 16), 'MAT4', 5126)}
    g.doc['skins'].append(skin)

    with tempfile.TemporaryDirectory() as tmp:
        prims = []
        expanded = []
        for name, kind, pos, uv, faces, pdense, mat, mdir in parts:
            if kind != 'outfit':
                expanded.append((name, kind, pos, uv, faces, pdense, mat, mdir))
                continue
            top = [f for f in faces if np.mean([1 - uv[c[1]][1] for c in f]) < TEE_SPLIT]
            low = [f for f in faces if np.mean([1 - uv[c[1]][1] for c in f]) >= TEE_SPLIT]
            expanded.append((name, 'jeans', pos, uv, low, pdense, mat, mdir))
        images = {}
        gains = {}
        for name, kind, pos, uv, faces, pdense, mat, mdir in expanded:
            j, w = top4(pdense)
            P, N, UV, J, W, T = split_mesh((pos + lift) * UNIT, uv, faces, (j, w))
            attrs = {
                'POSITION': g.accessor(P.astype(np.float32), 'VEC3', 5126, 34962, True),
                'NORMAL': g.accessor(N.astype(np.float32), 'VEC3', 5126, 34962),
                'TEXCOORD_0': g.accessor(UV.astype(np.float32), 'VEC2', 5126, 34962),
                'JOINTS_0': g.accessor(J, 'VEC4', 5123, 34962),
                'WEIGHTS_0': g.accessor(W, 'VEC4', 5126, 34962),
            }
            m = {'name': f'mh_{kind}_{name}', 'pbrMetallicRoughness': {'metallicFactor': 0.0}}
            tex = mat.get('diffuseTexture')
            if tex:
                src = os.path.join(mdir, tex)
                if name in LOGO_PATCH:
                    src = patch_logo(src, LOGO_PATCH[name], tmp)
                if kind == 'hoodie':
                    src = fleece(src, tmp)
                elif kind == 'rib':
                    src = rib_texture(tmp)
                if kind == 'tee':
                    gains[kind] = tint_gain(src, TEE_SAMPLE)
                elif kind == 'jeans':
                    gains[kind] = tint_gain(src, JEANS_SAMPLE)
                elif kind in TINTED:
                    gains[kind] = tint_gain(src)
                elif kind == 'skin':
                    px = pixels(src, 'crop=iw/4:ih/4:iw*3/8:ih*3/8')[..., :3].reshape(-1, 3).mean(0)
                    gains['skinRef'] = '#%02x%02x%02x' % tuple(int(round(c * 255)) for c in px)
                if kind in TINTED:
                    grey = os.path.join(tmp, f'grey_{kind}_' + os.path.basename(src).rsplit('.', 1)[0] + '.png')
                    if not os.path.exists(grey):
                        ff(['-i', src, '-vf', GREY, grey])
                    src = grey
                fmt = 'png' if kind in ('hair', 'brow', 'lash') else 'jpg'
                key = (src, SIZE[kind], fmt)
                if key not in images:
                    images[key] = g.image(src, SIZE[kind], fmt, tmp)
                m['pbrMetallicRoughness']['baseColorTexture'] = {'index': images[key]}
            nrm = mat.get('normalmapTexture')
            if nrm and kind in ('tee', 'jeans', 'shoe'):
                key = (os.path.join(mdir, nrm), 512, 'jpg')
                if key not in images:
                    images[key] = g.image(key[0], 512, 'jpg', tmp)
                m['normalTexture'] = {'index': images[key]}
            if kind in FLAT:
                m['pbrMetallicRoughness']['baseColorFactor'] = srgb_linear(FLAT[kind]) + [1.0]
            m['pbrMetallicRoughness']['roughnessFactor'] = ROUGH[kind]
            if name in GENERATED:
                m['doubleSided'] = True
            if kind == 'letters':
                m['alphaMode'] = 'BLEND'
            if kind in ('hair', 'brow', 'lash'):
                m['alphaMode'] = 'MASK' if kind == 'hair' else 'BLEND'
                m['alphaCutoff'] = 0.45
                m['doubleSided'] = True
            g.doc['materials'].append(m)
            prims.append({'attributes': attrs, 'indices': g.accessor(T.reshape(-1), 'SCALAR', 5125, 34963),
                          'material': len(g.doc['materials']) - 1})
            print(f'{kind:6s} {name:20s} verts {len(P):6d} tris {len(T):6d}')
        g.doc['meshes'].append({'name': 'mh_student', 'primitives': prims})
        nodes.append({'name': 'mh_student', 'mesh': 0, 'skin': 0})
        mesh_node = len(nodes) - 1
        nodes.append({'name': 'Armature', 'children': [node_of['Root'], mesh_node]})
        g.doc['scenes'][0]['nodes'] = [len(nodes) - 1]
        allp = np.concatenate([(p[2][[c[0] for f in p[4] for c in f]] + lift) * UNIT for p in parts])
        height = float(allp[:, 1].max())
        g.doc['asset']['extras'] = {'source': 'MakeHuman CC0 (hm08, game_engine rig, system assets)',
                                    'height': round(height, 3),
                                    'tint': {k: (round(v, 3) if isinstance(v, float) else v) for k, v in gains.items()}}
        g.write(out)
    print('height', round(height, 3), 'm; written', out, os.path.getsize(out), 'bytes')


if __name__ == '__main__':
    main()
