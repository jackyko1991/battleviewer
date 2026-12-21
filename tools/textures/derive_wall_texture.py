"""
City-wall stone texture taken from the gatehouse model's own texture, so the wall and the gate are
built of the same dressed stone:

    pixi run wall-texture

Reads the base-colour image embedded in app/public/assets/models/tower_gate_song.glb, measures the
stone and joint colours on a clean patch of its side face (CROP, in pixels of the 1024 px atlas),
and draws a seamless tile of dressed-stone courses in running bond in those colours to
app/public/textures/wall_stone_diff_1k.jpg. Re-measure if the gate model changes.
"""

import io
import json
import os
import struct

from PIL import Image, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
GLB = os.path.join(ROOT, 'app', 'public', 'assets', 'models', 'tower_gate_song.glb')
OUT = os.path.join(ROOT, 'app', 'public', 'textures', 'wall_stone_diff_1k.jpg')
CROP = (726, 506, 830, 634)  # left, top, right, bottom: the gate platform's side face


def glb_image(path):
    data = open(path, 'rb').read()
    _, _, length = struct.unpack_from('<III', data, 0)
    off = 12
    js = binary = None
    while off < length:
        clen, ctype = struct.unpack_from('<II', data, off)
        chunk = data[off + 8: off + 8 + clen]
        if ctype == 0x4E4F534A:
            js = json.loads(chunk)
        elif ctype == 0x004E4942:
            binary = chunk
        off += 8 + clen
    view = js['bufferViews'][js['images'][0]['bufferView']]
    raw = binary[view.get('byteOffset', 0): view.get('byteOffset', 0) + view['byteLength']]
    return Image.open(io.BytesIO(raw)).convert('RGB')


def soft_noise(rng, n, cells, stretch_y=1.0):
    """Smooth value noise in 0..1, tiling: a random grid resized up with wrap-around padding."""
    import numpy as np
    gy = max(1, int(cells / stretch_y))
    g = rng.random((gy, cells))
    g = np.pad(g, ((0, 1), (0, 1)), mode='wrap')
    big = Image.fromarray((g * 255).astype(np.uint8)).resize((n + n // cells, n + n // gy), Image.BICUBIC)
    return np.asarray(big, np.float32)[:n, :n] / 255


def main():
    import numpy as np
    # the gate's stone: block colour and joint colour, measured on its side face
    patch = np.asarray(glb_image(GLB).crop(CROP), dtype=np.float32)
    lum = patch.mean(axis=2)
    stone = patch[lum > np.percentile(lum, 40)].mean(axis=0)
    joint = patch[lum < np.percentile(lum, 4)].mean(axis=0)
    rng = np.random.default_rng(7)
    N = 1024
    rows = 8  # courses per tile
    ch = N // rows
    img = np.zeros((N, N, 3), np.float32)
    edge = np.full((N, N), 99.0, np.float32)  # distance to the nearest joint, for wear
    jw = 5
    xs = np.arange(N)
    for r in range(rows):
        # running bond: blocks 1.3-2.4 courses long
        x0 = int(rng.uniform(0, ch))
        cuts = [x0]
        while True:
            nx = cuts[-1] + int(ch * rng.uniform(1.3, 2.4))
            if nx - x0 >= N - ch * 0.9:
                break
            cuts.append(nx)
        cuts = [c % N for c in cuts]
        y0, y1 = r * ch, (r + 1) * ch
        for k, a in enumerate(cuts):
            b = cuts[(k + 1) % len(cuts)]
            span = (b - a) % N or N
            # each block its own weathering: some darker, some warmer (iron, lichen), some cleaner
            tone = stone * rng.uniform(0.8, 1.06)
            tone = tone * np.array([1.0 + rng.uniform(-0.01, 0.05), 1.0 + rng.uniform(-0.01, 0.03), 1.0 - rng.uniform(0, 0.05)])
            cols = (a + np.arange(span)) % N
            img[y0:y1, cols] = tone
            # distance to the block's own edges (for worn arrises and dirt in the joints)
            dx = np.minimum(np.arange(span), span - 1 - np.arange(span))[None, :]
            dy = np.minimum(np.arange(ch), ch - 1 - np.arange(ch))[:, None]
            edge[y0:y1, cols] = np.minimum(dx, dy)
    # surface: two octaves of grain, and broad blotches of dirt and lichen
    grain = soft_noise(rng, N, 128) * 0.6 + soft_noise(rng, N, 32) * 0.4
    blotch = soft_noise(rng, N, 6)
    img *= (0.86 + 0.2 * grain)[..., None]
    img *= (0.84 + 0.22 * blotch)[..., None]
    img = img * (1 - 0.12 * (blotch < 0.35)[..., None]) + np.array([92, 98, 70], np.float32) * 0.12 * (blotch < 0.35)[..., None]
    # worn, chipped arrises: blocks darken towards their edges, with ragged chips
    chip = soft_noise(rng, N, 96)
    wear = np.clip(1 - edge / (6 + 10 * chip), 0, 1)
    img *= (1 - 0.35 * wear)[..., None]
    # mortar joints, ragged in width
    jitter = (soft_noise(rng, N, 64) * 4).astype(int)
    img[edge < (jw // 2 + jitter)] = joint * 0.9
    # rain streaks running down from the joints and the top of each course
    streak = soft_noise(rng, N, 48, stretch_y=12)
    run = np.zeros(N, np.float32)
    for r in range(rows):
        y = np.arange(ch)
        run[r * ch:(r + 1) * ch] = np.exp(-y / (ch * 0.55))
    img *= (1 - 0.22 * np.clip(streak - 0.45, 0, 1) * 2 * run[:, None])[..., None]
    out = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.7))
    out.save(OUT, quality=88, optimize=True)
    print(OUT, os.path.getsize(OUT), 'bytes; stone', stone.round(), 'joint', joint.round())


if __name__ == '__main__':
    main()
