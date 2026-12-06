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
  .venv/bin/python -I tools/avatar/build_makehuman.py <mpfb_data_dir> <system_assets_dir> \
      public/models/student-anims.glb public/models/student-mh.glb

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
    ('clothes/male_casualsuit04/male_casualsuit04.mhclo', 'outfit'),  # split: tee / jeans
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
TINTED = ('tee', 'jeans', 'hair', 'brow')
GREY = 'format=rgba,colorchannelmixer=rr=.3:rg=.59:rb=.11:gr=.3:gg=.59:gb=.11:br=.3:bg=.59:bb=.11'
SIZE = {'skin': 1024, 'tee': 1024, 'jeans': 1024, 'shoe': 512, 'hair': 512, 'brow': 256, 'lash': 256, 'eye': 128}
ROUGH = {'skin': 0.62, 'tee': 0.95, 'jeans': 0.9, 'shoe': 0.7, 'hair': 0.7, 'brow': 0.8, 'lash': 0.8, 'eye': 0.25}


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


def main():
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    data, assets, clip_glb, out = sys.argv[1:]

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
        parts.append((meta['name'][0][0], kind, fitted, puv, pfaces, pdense, mat, mdir))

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
            expanded.append((name, 'tee', pos, uv, top, pdense, mat, mdir))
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
            m['pbrMetallicRoughness']['roughnessFactor'] = ROUGH[kind]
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
