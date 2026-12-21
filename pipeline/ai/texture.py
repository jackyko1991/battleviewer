"""
Ground and surface textures from FLUX.1-schnell on this Mac (mflux), made seamless:

    pixi run ai-texture street_city            all seeds in the catalog entry (or -- --seed 3)
    pixi run ai-texture street_city -- --retile   re-make the tiles from the raw images
    pixi run ai-texture street_city -- --pick 2   publish seed 2 to app/public/textures + credit it

Entries live under "textures" in assets-src/ai/catalog.json. Each run writes
assets-src/ai/textures/<name>-s<seed>.png (raw) and <name>-s<seed>-tile.jpg (seamless); --pick copies
the tile to app/public/textures/<name>_diff_1k.jpg and writes its credits.json entry.

Seamless: the border is taken from a copy shifted by half the size, switching along minimum-error
cuts (image quilting), so joints are not ghosted. An entry's optional "saturation" scales colour.
"""

import argparse
import json
import os
import shutil
import subprocess
import sys

import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
AI = os.path.join(ROOT, 'assets-src', 'ai')
OUT = os.path.join(AI, 'textures')
PUBLIC = os.path.join(ROOT, 'app', 'public', 'textures')
CREDITS = os.path.join(ROOT, 'content', 'credits.json')
LOCAL_FLUX = 'dhairyashil/FLUX.1-schnell-mflux-4bit'
REPO = 'https://github.com/jackyko1991/battleviewer/blob/main'
SUFFIX = 'seamless tileable texture, flat even daylight, no shadows, no perspective, no objects, no text'


def _cut(cost):
    """Min-error path down a band (rows x cols): for each row, the column where the copies switch."""
    h, w = cost.shape
    acc = cost.copy()
    for y in range(1, h):
        prev = acc[y - 1]
        best = np.minimum(prev, np.minimum(np.r_[np.inf, prev[:-1]], np.r_[prev[1:], np.inf]))
        acc[y] += best
    path = np.empty(h, int)
    path[-1] = int(np.argmin(acc[-1]))
    for y in range(h - 2, -1, -1):
        x = path[y + 1]
        lo, hi = max(0, x - 1), min(w, x + 2)
        path[y] = lo + int(np.argmin(acc[y, lo:hi]))
    return path


def _phase(a):
    """The shift (about half the size) whose copy best matches the image along both axes, so a grid of
    blocks or furrows stays in step across the cuts."""
    size = a.shape[0]
    s = a[::4, ::4].mean(-1)
    s = s - s.mean()
    n = s.shape[0]
    shifts = range(n // 4, 3 * n // 4 + 1)
    best = []
    for axis in (0, 1):
        errs = [((s - np.roll(s, k, axis=axis)) ** 2).mean() for k in shifts]
        best.append(list(shifts)[int(np.argmin(errs))] * 4)
    return tuple(best)


def seamless(path_in, path_out, size=1024, band=None, saturation=1.0):
    """The image's own border is replaced by a half-shifted copy (whose border is continuous), switching
    along minimum-error cuts through the joints (image quilting) instead of a cross-fade, which ghosts."""
    img = Image.open(path_in).convert('RGB').resize((size, size), Image.LANCZOS)
    a = np.asarray(img, np.float32)
    # flatten the generated image's lighting gradient (its low frequencies), else the cuts show as steps
    low = np.asarray(img.filter(ImageFilter.GaussianBlur(size / 10)), np.float32)
    a = np.clip(a / np.maximum(low, 1) * low.reshape(-1, 3).mean(0), 0, 255)
    b = np.roll(a, _phase(a), axis=(0, 1))
    band = band or size // 8
    err = ((a - b) ** 2).sum(-1)
    inner = np.ones((size, size), np.float32)
    ys = np.arange(size)
    # left / right bands: a cut per row; top / bottom: transpose
    for flip in (False, True):
        e = err.T if flip else err
        m = inner.T if flip else inner
        left = _cut(e[:, :band])
        right = _cut(e[:, size - band:][:, ::-1])
        for y in ys:
            m[y, :left[y]] = 0
            m[y, size - right[y]:] = 0
    # feather the cut over a few pixels
    k = 3
    f = inner.copy()
    for _ in range(k):
        f = (f + np.roll(f, 1, 0) + np.roll(f, -1, 0) + np.roll(f, 1, 1) + np.roll(f, -1, 1)) / 5
    out = a * f[..., None] + b * (1 - f[..., None])
    if saturation != 1.0:
        g = out @ np.array([0.299, 0.587, 0.114], np.float32)
        out = g[..., None] + (out - g[..., None]) * saturation
    Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).save(path_out, quality=90, optimize=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('name')
    ap.add_argument('--seed', type=int, action='append')
    ap.add_argument('--pick', type=int)
    ap.add_argument('--retile', action='store_true', help='re-make the seamless tiles from the raw images')
    args = ap.parse_args()
    cat = json.load(open(os.path.join(AI, 'catalog.json')))
    t = next((x for x in cat.get('textures', []) if x['name'] == args.name), None)
    if not t:
        sys.exit(f'{args.name}: not in the catalog\'s "textures"')
    os.makedirs(OUT, exist_ok=True)

    if args.pick is not None:
        src = os.path.join(OUT, f'{args.name}-s{args.pick}-tile.jpg')
        dst = os.path.join(PUBLIC, f'{args.name}_diff_1k.jpg')
        shutil.copyfile(src, dst)
        file = os.path.relpath(dst, ROOT)
        data = json.load(open(CREDITS))
        data['assets'] = [c for c in data['assets'] if c['file'] != file] + [{
            'file': file,
            'title': {'zh': t['title']['zh'] + '（AI 生成紋理）', 'en': t['title']['en'] + ' (AI-generated texture)'},
            'holder': {'zh': 'BattleViewer 專案', 'en': 'BattleViewer project'},
            'source': f'{REPO}/assets-src/ai/catalog.json',
            'license': 'CC0 1.0',
            'changes': f'Generated with FLUX.1-schnell (Apache 2.0, 4-bit, mflux) from the catalog prompt, seed {args.pick}; made seamless by pipeline/ai/texture.py',
        }]
        with open(CREDITS, 'w') as fh:
            json.dump(data, fh, indent=2, ensure_ascii=False)
            fh.write('\n')
        print(dst)
        return

    if args.retile:
        for seed in args.seed or t.get('seeds', [1, 2]):
            raw = os.path.join(OUT, f'{args.name}-s{seed}.png')
            if os.path.exists(raw):
                tile = os.path.join(OUT, f'{args.name}-s{seed}-tile.jpg')
                seamless(raw, tile, saturation=t.get('saturation', 1.0))
                print(tile)
        return

    prompt = f"{t['prompt']}, {SUFFIX}"
    for seed in args.seed or t.get('seeds', [1, 2]):
        raw = os.path.join(OUT, f'{args.name}-s{seed}.png')
        subprocess.run(['pixi', 'run', '--manifest-path', ROOT, '-e', 'gen', 'mflux-generate',
                        '--model', LOCAL_FLUX, '--base-model', 'schnell', '--steps', '4', '--seed', str(seed),
                        '--width', '1024', '--height', '1024', '--prompt', prompt, '--output', raw], check=True)
        tile = os.path.join(OUT, f'{args.name}-s{seed}-tile.jpg')
        seamless(raw, tile, saturation=t.get('saturation', 1.0))
        print(tile)


if __name__ == '__main__':
    main()
