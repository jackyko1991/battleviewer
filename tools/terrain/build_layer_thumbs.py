"""
Base-map switcher thumbnails, rendered from the battle's own terrain data (like Google Maps' layer
previews), so each button shows what that layer really looks like:

    pixi run layer-thumbs                 (all battles with a DEM)
    pixi run layer-thumbs -- xiangyang

For app/public/terrain/<dem>.json/.bin, -tint.jpg, -sat.jpg and -water.png it writes
app/public/terrain/<dem>-thumb-{painted,relief,satellite}.jpg: a window around the battle's
cities (the river between them in view), at 2x the on-screen size.
"""

import json
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
TER = os.path.join(ROOT, 'app', 'public', 'terrain')
BATTLES = os.path.join(ROOT, 'content', 'battles')
W, H = 160, 160  # square, about 2x the on-screen thumbnail for sharp HiDPI display
SPAN = 70.0         # window width in world units (100 m each)
RELIEF_SPAN = 200.0


def dem(name):
    meta = json.load(open(os.path.join(TER, name + '.json')))
    q = np.fromfile(os.path.join(TER, name + '.bin'), dtype='<u2').astype(np.float32)
    m = meta['base_m'] + q.reshape(meta['rows'], meta['cols']) / 10.0
    return meta, m


def hillshade(m, cell_m, exag=3.0):
    gy, gx = np.gradient(m * exag, cell_m)
    n = np.dstack([-gx, -gy, np.ones_like(m)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    light = np.array([-1.0, -1.0, 1.25])  # from the north-west, as in the app's relief shader
    light /= np.linalg.norm(light)
    return n @ light


def window(meta, cx, cz, span=SPAN):
    """Fractions (left, top, right, bottom) of the map for a SPAN x SPAN*H/W window."""
    x0, z0 = meta['x0'], meta['z0']
    size = meta['cols'] * meta['cell']
    hw, hh = span / 2, span * H / W / 2
    cx = min(max(cx, x0 + hw), x0 + size - hw)
    cz = min(max(cz, z0 + hh), z0 + size - hh)
    return ((cx - hw - x0) / size, (cz - hh - z0) / size, (cx + hw - x0) / size, (cz + hh - z0) / size)


def crop(img, f):
    w, h = img.size
    box = (round(f[0] * w), round(f[1] * h), round(f[2] * w), round(f[3] * h))
    return img.crop(box).resize((W, H), Image.LANCZOS)


def to_img(a):
    return Image.fromarray(np.clip(a * 255, 0, 255).astype(np.uint8))


def finish(img):
    return img.filter(ImageFilter.UnsharpMask(radius=1.2, percent=60, threshold=2))


def build(name, cities):
    meta, m = dem(name)
    cx = float(np.mean([c[0] for c in cities])) if cities else 0.0
    cz = float(np.mean([c[1] for c in cities])) if cities else 0.0
    f = window(meta, cx, cz)
    fr = window(meta, cx, cz, RELIEF_SPAN)  # relief: wide enough to take in the hills

    hs = hillshade(m, meta['cell'] * 100, exag=6.0)
    hs = np.clip((hs - np.percentile(hs, 1)) / (np.percentile(hs, 99) - np.percentile(hs, 1) + 1e-6), 0, 1)
    shade_at = lambda fw: np.asarray(crop(to_img(hs), fw), dtype=np.float32)[..., None] / 255.0
    shade = shade_at(f)
    rel = m - np.percentile(m, 2)
    relc = np.asarray(crop(Image.fromarray(rel.astype(np.float32)), fr), dtype=np.float32)[..., None]

    wpath = os.path.join(TER, name + '-water.png')
    def water_at(fw):
        if not os.path.exists(wpath):
            return 0.0
        w = np.asarray(crop(Image.open(wpath).convert('L'), fw), dtype=np.float32)[..., None] / 255.0
        return np.clip((w - 0.4) / 0.2, 0, 1)
    water = water_at(f)
    lerp = lambda a, b, t: a + (b - a) * t
    sm = lambda e0, e1, x: np.clip((x - e0) / (e1 - e0), 0, 1) ** 2 * (3 - 2 * np.clip((x - e0) / (e1 - e0), 0, 1))
    out = {}

    # painted: the land-cover colour map under a gentle hillshade, period-map water
    tint_img = Image.open(os.path.join(TER, name + '-tint.jpg')).convert('RGB').filter(ImageFilter.GaussianBlur(1.2))
    tint = np.asarray(crop(tint_img, f), dtype=np.float32) / 255.0
    painted = np.clip((tint - 0.5) * 1.25 + 0.5, 0, 1) * (0.7 + 0.45 * shade)
    painted = lerp(painted, np.array([0.36, 0.62, 0.69]), water * 0.9)
    out['painted'] = painted

    # relief: hypsometric tints under a strong north-west hillshade (matches World.tsx layer 1)
    hyp = lerp(np.array([0.055, 0.17, 0.035]), np.array([0.20, 0.30, 0.06]), sm(5, 60, relc))
    hyp = lerp(hyp, np.array([0.34, 0.27, 0.14]), sm(60, 180, relc))
    hyp = lerp(hyp, np.array([0.50, 0.47, 0.42]), sm(180, 380, relc))
    relief = hyp * (0.45 + 2.6 * shade_at(fr))
    relief = lerp(relief, np.array([0.11, 0.31, 0.43]), water_at(fr) * 0.9)
    out['relief'] = relief

    # satellite: the 2016 image as it is
    sat = os.path.join(TER, name + '-sat.jpg')
    if os.path.exists(sat):
        out['satellite'] = np.asarray(crop(Image.open(sat).convert('RGB'), f), dtype=np.float32) / 255.0

    for k, a in out.items():
        p = os.path.join(TER, f'{name}-thumb-{k}.jpg')
        finish(to_img(a)).save(p, quality=86, optimize=True, progressive=True)
        print(p, os.path.getsize(p), 'bytes')


def main():
    only = sys.argv[1:]
    for bid in sorted(os.listdir(BATTLES)):
        bp = os.path.join(BATTLES, bid, 'battle.json')
        if not os.path.exists(bp) or (only and bid not in only):
            continue
        b = json.load(open(bp))
        name = (b.get('terrain') or {}).get('dem') or bid
        if not os.path.exists(os.path.join(TER, name + '.bin')):
            continue
        cities = [s['pos'] for s in b.get('structures', []) if s.get('kind') == 'city']
        build(name, cities)


if __name__ == '__main__':
    main()
