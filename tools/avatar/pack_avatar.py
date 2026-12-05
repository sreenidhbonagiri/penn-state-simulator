#!/usr/bin/env python3
"""Pack the CC0 Quaternius student avatar into small web GLBs.

Inputs (unzipped, CC0 1.0, by Quaternius):
  - Universal Base Characters [Standard]  (body + eyes + brows, hairstyles)
  - Universal Animation Library [Standard] (UAL1_Standard.glb, in-place clips;
    UAL1_Standard_RM.glb only used to measure each loop's native ground speed)

Outputs in public/models/:
  student.glb        body, eyes, brows; textures downsized and embedded
  student-hair.glb   short parted hairstyle rigged to the head bone
  student-anims.glb  only the locomotion clips (no mesh)
  student-anims.json native forward speed (m/s) of each loop clip

Usage: python3 -I tools/avatar/pack_avatar.py <ubc_dir> <ual_dir> <out_dir>
"""
import json
import os
import struct
import subprocess
import sys
import tempfile

KEEP_CLIPS = [
    'Idle_Loop',
    'Walk_Loop',
    'Jog_Fwd_Loop',
    'Sprint_Loop',
    'Jump_Start',
    'Jump_Loop',
    'Jump_Land',
]


def read_glb(path):
    data = open(path, 'rb').read()
    assert data[:4] == b'glTF'
    jlen = struct.unpack('<I', data[12:16])[0]
    doc = json.loads(data[20:20 + jlen])
    off = 20 + jlen
    blen = struct.unpack('<I', data[off:off + 4])[0]
    return doc, data[off + 8:off + 8 + blen]


def pad4(b, fill=b'\x00'):
    return b + fill * ((4 - len(b) % 4) % 4)


def write_glb(path, doc, binary):
    binary = pad4(binary)
    doc['buffers'] = [{'byteLength': len(binary)}]
    j = pad4(json.dumps(doc, separators=(',', ':')).encode(), b' ')
    total = 12 + 8 + len(j) + 8 + len(binary)
    with open(path, 'wb') as f:
        f.write(b'glTF' + struct.pack('<II', 2, total))
        f.write(struct.pack('<I', len(j)) + b'JSON' + j)
        f.write(struct.pack('<I', len(binary)) + b'BIN\x00' + binary)


def resize(src, size, fmt, tmp):
    out = os.path.join(tmp, os.path.basename(src) + '.' + fmt)
    args = ['sips', '-Z', str(size), '-s', 'format', 'jpeg' if fmt == 'jpg' else 'png']
    if fmt == 'jpg':
        args += ['-s', 'formatOptions', '82']
    subprocess.run(args + [src, '--out', out], check=True, capture_output=True)
    return out


def gltf_to_glb(gltf_path, out_path, texture_rule):
    """Embed buffer + images; texture_rule(uri) -> (size, 'jpg'|'png')."""
    base = os.path.dirname(gltf_path)
    doc = json.load(open(gltf_path))
    assert len(doc['buffers']) == 1
    binary = bytearray(open(os.path.join(base, doc['buffers'][0]['uri']), 'rb').read())
    with tempfile.TemporaryDirectory() as tmp:
        for img in doc.get('images', []):
            src = os.path.join(base, img.pop('uri'))
            if not os.path.exists(src):
                # Some exports reference 'X_png.png' but ship 'X.png'.
                alt = src.replace('_png.png', '.png')
                assert os.path.exists(alt), src
                src = alt
            size, fmt = texture_rule(os.path.basename(src))
            data = open(resize(src, size, fmt, tmp), 'rb').read()
            binary = bytearray(pad4(bytes(binary)))
            doc['bufferViews'].append({'buffer': 0, 'byteOffset': len(binary), 'byteLength': len(data)})
            img['bufferView'] = len(doc['bufferViews']) - 1
            img['mimeType'] = 'image/jpeg' if fmt == 'jpg' else 'image/png'
            binary += data
    write_glb(out_path, doc, bytes(binary))


def prune_animations(glb_in, out_path, keep):
    doc, binary = read_glb(glb_in)
    anims = [a for a in doc['animations'] if a['name'] in keep]
    missing = set(keep) - {a['name'] for a in anims}
    assert not missing, missing
    used = sorted({s[k] for a in anims for s in a['samplers'] for k in ('input', 'output')})
    acc_map = {old: new for new, old in enumerate(used)}
    new_bin = bytearray()
    views, accessors = [], []
    for old in used:
        acc = dict(doc['accessors'][old])
        view = doc['bufferViews'][acc['bufferView']]
        start = view.get('byteOffset', 0) + acc.get('byteOffset', 0)
        comps = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[acc['type']]
        size = {5126: 4, 5123: 2, 5121: 1, 5125: 4}[acc['componentType']]
        stride = view.get('byteStride', comps * size)
        if stride != comps * size:
            chunk = b''.join(binary[start + i * stride:start + i * stride + comps * size] for i in range(acc['count']))
        else:
            chunk = binary[start:start + acc['count'] * comps * size]
        new_bin = bytearray(pad4(bytes(new_bin)))
        views.append({'buffer': 0, 'byteOffset': len(new_bin), 'byteLength': len(chunk)})
        new_bin += chunk
        acc['bufferView'] = len(views) - 1
        acc.pop('byteOffset', None)
        accessors.append(acc)
    for a in anims:
        for s in a['samplers']:
            s['input'] = acc_map[s['input']]
            s['output'] = acc_map[s['output']]
    nodes = []
    for n in doc['nodes']:
        n = {k: v for k, v in n.items() if k not in ('mesh', 'skin')}
        nodes.append(n)
    out = {
        'asset': {'version': '2.0', 'generator': 'pack_avatar.py (from Quaternius UAL, CC0)'},
        'scene': 0,
        'scenes': doc['scenes'],
        'nodes': nodes,
        'animations': anims,
        'accessors': accessors,
        'bufferViews': views,
    }
    write_glb(out_path, out, bytes(new_bin))


def native_speeds(rm_glb, clips):
    """Average forward ground speed of each loop from the root-motion export."""
    doc, binary = read_glb(rm_glb)
    names = {i: n['name'] for i, n in enumerate(doc['nodes'])}
    speeds = {}
    for a in doc['animations']:
        if a['name'] not in clips:
            continue
        for ch in a['channels']:
            if ch['target']['path'] != 'translation' or names[ch['target']['node']] != 'root':
                continue
            s = a['samplers'][ch['sampler']]
            ti, to = doc['accessors'][s['input']], doc['accessors'][s['output']]

            def vec(acc, i, n):
                v = doc['bufferViews'][acc['bufferView']]
                o = v.get('byteOffset', 0) + acc.get('byteOffset', 0) + i * 4 * n
                return struct.unpack('<' + 'f' * n, binary[o:o + 4 * n])

            t0, t1 = vec(ti, 0, 1)[0], vec(ti, ti['count'] - 1, 1)[0]
            p0, p1 = vec(to, 0, 3), vec(to, to['count'] - 1, 3)
            dist = ((p1[0] - p0[0]) ** 2 + (p1[2] - p0[2]) ** 2) ** 0.5
            speeds[a['name']] = round(dist / max(1e-6, t1 - t0), 3)
    return speeds


def main():
    ubc, ual, out = sys.argv[1:4]
    os.makedirs(out, exist_ok=True)
    body_dir = os.path.join(ubc, 'Base Characters', 'Godot - UE')

    def body_rule(name):
        if 'Normal' in name:
            # Mostly under painted clothing; small on screen at play distance.
            return (512, 'png')
        if 'Roughness' in name:
            return (512, 'jpg')
        if 'Eye' in name:
            return (256, 'png')
        return (1024, 'jpg')

    gltf_to_glb(os.path.join(body_dir, 'Superhero_Male_FullBody.gltf'), os.path.join(out, 'student.glb'), body_rule)
    hair_dir = os.path.join(ubc, 'Hairstyles', 'Rigged to Head Bone', 'glTF (Godot -Unreal)')
    gltf_to_glb(
        os.path.join(hair_dir, 'Hair_SimpleParted.gltf'),
        os.path.join(out, 'student-hair.glb'),
        lambda name: (512, 'png') if 'Normal' in name else (512, 'jpg'),
    )
    anim_dir = os.path.join(ual, 'Unreal-Godot')
    prune_animations(os.path.join(anim_dir, 'UAL1_Standard.glb'), os.path.join(out, 'student-anims.glb'), KEEP_CLIPS)
    speeds = native_speeds(os.path.join(anim_dir, 'UAL1_Standard_RM.glb'), KEEP_CLIPS)
    json.dump({'source': 'Quaternius Universal Animation Library (CC0)', 'nativeSpeed': speeds},
              open(os.path.join(out, 'student-anims.json'), 'w'), indent=2)
    for f in sorted(os.listdir(out)):
        if f.startswith('student'):
            print(f, os.path.getsize(os.path.join(out, f)))
    print(speeds)


if __name__ == '__main__':
    main()
