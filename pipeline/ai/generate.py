"""
AI-assisted model generation through free Hugging Face Spaces (first stage of the asset pipeline):

    pixi run ai-concept tower_gate_song          concept image from the catalog prompt (FLUX.1-schnell)
    pixi run ai-model tower_gate_song            image -> 3D model (TRELLIS.2, or --tool sf3d)
    pixi run ai-model tower_gate_song -- --seed 7 --tool sf3d
    pixi run ai-model tower_gate_song -- --tool silicon   TRELLIS.2 on this Mac (trellis-silicon; no quota)
                                                 (default --tool auto: cloud while the free quota lasts, then local)
    pixi run ai-concept tower_gate_song -- --local        same, on this Mac (mflux; no Hugging Face quota)
    pixi run ai-concept tower_gate_song -- --turnaround   4-view orthographic sheet, cut into views
    pixi run ai-model tower_gate_song -- --turnaround     TRELLIS multi-image from those views
    pixi run ai-promote tower_gate_song trellis2-s0   pick a result: copy to assets-src/raw + credit it
    pixi run assets -- --only tower_gate_song    normalise it into the app (existing Blender stage)

Each asset lives in assets-src/ai/<name>/:
    ref.png / ref.jpg     optional input image you supply (public domain or your own photo only)
    concept-s<seed>.png   generated concept images (used when there is no ref)
    <tool>-s<seed>.glb    generated models, one per tool and seed, so several can be compared
    log.json              what was generated, when, with which tool, seed and input

Models from Tripo3D, Meshy, Modly or any other tool can be dropped into the same folder by hand as
<tool>-<anything>.glb (e.g. tripo-1.glb) and promoted the same way.

HF_TOKEN (a Hugging Face read token, set in your shell) is optional: without it the Spaces run on
the small anonymous ZeroGPU quota. The token is read from the environment only, never stored.
"""

import argparse
import datetime
import json
import os
import shutil
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
AI = os.path.join(ROOT, 'assets-src', 'ai')

# 4-bit FLUX.1-schnell for mflux (Apache 2.0; community quantisation of black-forest-labs/FLUX.1-schnell)
LOCAL_FLUX = 'dhairyashil/FLUX.1-schnell-mflux-4bit'

SPACES = {
    'flux': 'black-forest-labs/FLUX.1-schnell',
    'trellis': 'trellis-community/TRELLIS',  # TRELLIS v1 (MIT); fits the free ZeroGPU time limit
    'trellis2': 'microsoft/TRELLIS.2',        # asks for 6 GPU minutes: needs Hugging Face PRO
    'sf3d': 'stabilityai/stable-fast-3d',
    'silicon': 'local: TRELLIS.2-4B via trellis-silicon (MIT, Apple Silicon MPS)',
}

# trellis-silicon checkout (github.com/sanchez-kim/trellis-silicon), set up with its setup.sh
SILICON = os.environ.get('TRELLIS_SILICON', os.path.expanduser('~/Projects/trellis-silicon'))


def catalog():
    with open(os.path.join(AI, 'catalog.json')) as fh:
        return json.load(fh)


def entry(cat, name):
    for a in cat['assets']:
        if a['name'] == name:
            return a
    sys.exit(f'{name}: not in assets-src/ai/catalog.json')


def client(space):
    try:
        from gradio_client import Client
    except ImportError:
        sys.exit('gradio_client is missing: run through pixi (pixi run ai-model ...)')
    return Client(space, token=os.environ.get('HF_TOKEN') or None, verbose=False)


def path_of(result):
    """Gradio returns a file either as a local path or as a FileData dict."""
    if isinstance(result, (list, tuple)):
        for r in result:
            p = path_of(r)
            if p:
                return p
        return None
    if isinstance(result, dict):
        return result.get('path') or result.get('value') and path_of(result['value'])
    if isinstance(result, str) and os.path.exists(result):
        return result
    return None


def log(folder, record):
    p = os.path.join(folder, 'log.json')
    rows = json.load(open(p)) if os.path.exists(p) else []
    rows.append({'at': datetime.datetime.now().isoformat(timespec='seconds'), **record})
    with open(p, 'w') as fh:
        json.dump(rows, fh, indent=2, ensure_ascii=False)


def input_image(folder, explicit):
    if explicit:
        return os.path.abspath(explicit)
    for f in ('ref.png', 'ref.jpg', 'ref.jpeg', 'ref.webp'):
        if os.path.exists(os.path.join(folder, f)):
            return os.path.join(folder, f)
    concepts = sorted(
        (f for f in os.listdir(folder) if f.startswith('concept-')),
        key=lambda f: os.path.getmtime(os.path.join(folder, f)),
    )
    if concepts:
        return os.path.join(folder, concepts[-1])
    sys.exit(f'no input image in {folder}: add ref.png or run ai-concept first')


FIGURES = ('infantry', 'cavalry', 'hero')
TURNAROUND = (
    'orthographic 4-view turnaround sheet of the same {what}, four views side by side in one row, '
    'equally spaced and the same size: front view, left side view, back view, right side view{pose}, '
    'neutral flat lighting, solid white background, no perspective distortion, no text, no labels. '
)


def concept(cat, a, folder, seed, turnaround=False, local=False):
    if turnaround:
        pose = ', A-pose' if a['name'].split('_')[0] in FIGURES else ''
        prompt = TURNAROUND.format(what=a['title']['en'], pose=pose) + a['prompt'] + '. ' + cat['style'].replace(
            'three-quarter view from slightly above, ', '')
        size = (2048, 512)
    else:
        prompt = f"{a['prompt']}. {a.get('style', cat['style'])}"
        size = (1024, 1024)
    kind = 'turnaround' if turnaround else 'concept'
    if local:
        # FLUX.1-schnell on this Mac (mflux, MLX), in the separate pixi "gen" environment
        out = os.path.join(folder, f'{kind}-s{seed}.png')
        cmd = ['pixi', 'run', '--manifest-path', ROOT, '-e', 'gen', 'mflux-generate',
               '--model', LOCAL_FLUX, '--base-model', 'schnell', '--steps', '4', '--seed', str(seed),
               '--width', str(size[0]), '--height', str(size[1]), '--prompt', prompt, '--output', out]
        subprocess.run(cmd, check=True)
        source = {'tool': 'flux-local', 'model': LOCAL_FLUX}
    else:
        c = client(SPACES['flux'])
        res = c.predict(
            prompt=prompt, seed=seed, randomize_seed=False, width=size[0], height=size[1],
            num_inference_steps=4, api_name='/infer',
        )
        src = path_of(res)
        if not src:
            sys.exit(f'FLUX returned no image: {res!r}')
        out = os.path.join(folder, f'{kind}-s{seed}{os.path.splitext(src)[1] or ".png"}')
        shutil.copyfile(src, out)
        source = {'tool': 'flux', 'space': SPACES['flux']}
    record = {'step': kind, **source, 'seed': seed, 'prompt': prompt, 'out': os.path.basename(out)}
    if turnaround:
        record['views'] = split_views(out)
    log(folder, record)
    return out


def split_views(sheet, n=4):
    """Cut a turnaround sheet into its n views: each object cropped to its content, centred on a
    white square with a margin (what the image-to-3D models expect)."""
    import numpy as np
    from PIL import Image
    im = Image.open(sheet).convert('RGB')
    a = np.asarray(im, dtype=np.int16)
    ink = (255 * 3 - a.sum(axis=2)) > 60  # not near-white
    cols = ink.any(axis=0)
    # runs of columns with content; merge small gaps, keep the n widest
    runs, start = [], None
    for x, c in enumerate(list(cols) + [False]):
        if c and start is None:
            start = x
        elif not c and start is not None:
            runs.append([start, x])
            start = None
    merged = []
    for r in runs:
        if merged and r[0] - merged[-1][1] < im.width * 0.02:
            merged[-1][1] = r[1]
        else:
            merged.append(r)
    if len(merged) < n:  # objects touching: fall back to equal columns
        merged = [[round(i * im.width / n), round((i + 1) * im.width / n)] for i in range(n)]
    merged = sorted(sorted(merged, key=lambda r: r[1] - r[0])[-n:])
    names = []
    base = os.path.splitext(sheet)[0]
    for i, (x0, x1) in enumerate(merged):
        rows = np.where(ink[:, x0:x1].any(axis=1))[0]
        y0, y1 = (rows[0], rows[-1] + 1) if len(rows) else (0, im.height)
        crop = im.crop((x0, y0, x1, y1))
        side = int(max(crop.size) * 1.15)
        sq = Image.new('RGB', (side, side), 'white')
        sq.paste(crop, ((side - crop.width) // 2, (side - crop.height) // 2))
        name = f'{base}-v{i + 1}.png'
        sq.resize((518, 518), Image.LANCZOS).save(name)
        names.append(os.path.basename(name))
    return names


def model_trellis2(image, seed, args):
    from gradio_client import handle_file
    c = client(SPACES['trellis2'])
    c.predict(api_name='/start_session')
    pre = path_of(c.predict(handle_file(image), api_name='/preprocess_image')) or image
    res = c.predict(
        image=handle_file(pre), seed=seed, resolution=str(args.resolution),
        decimation_target=args.faces or 100000, texture_size=args.texture,
        api_name='/generate_glb',
    )
    return path_of(res), res


def glb_of(res):
    items = res if isinstance(res, (list, tuple)) else [res]
    for r in items:
        p = path_of(r)
        if p and p.lower().endswith(('.glb', '.gltf')):
            return p
    return None


def model_trellis(image, seed, args):
    from gradio_client import handle_file
    c = client(SPACES['trellis'])
    c.predict(api_name='/start_session')
    pre = path_of(c.predict(handle_file(image), api_name='/preprocess_image')) or image
    views = []
    if args.views:
        # the Space's "multiple images" tab sets a session flag (/lambda_1); then its gallery is used
        c.predict(api_name='/lambda_1')
        gallery = c.predict([{'image': handle_file(v), 'caption': None} for v in args.views], api_name='/preprocess_images')
        views = [{'image': handle_file(path_of(g.get('image') if isinstance(g, dict) else g)), 'caption': None} for g in gallery]
    res = c.predict(
        image=handle_file(pre), multiimages=views, seed=seed,
        multiimage_algo=args.algo, mesh_simplify=0.95, texture_size=args.texture,
        api_name='/generate_and_extract_glb',
    )
    return glb_of(res), res


def model_sf3d(image, seed, args):
    from gradio_client import handle_file
    c = client(SPACES['sf3d'])
    # requires_bg_remove: removes the background and fills the session state run_button reads
    c.predict(handle_file(image), 0.85, api_name='/requires_bg_remove')
    res = c.predict(handle_file(image), 0.85, 'Triangle', args.faces or -1, min(args.texture, 2048), api_name='/run_button')
    return path_of(res), res


def model_silicon(image, seed, args):
    """TRELLIS.2 on this Mac: the trellis-silicon CLI in its own venv. HF_TOKEN (gated DINOv3) comes
    from the environment; the weights (~15 GB) are cached by Hugging Face on the first run."""
    exe = os.path.join(SILICON, '.venv', 'bin', 'trellis-silicon')
    if not os.path.exists(exe):
        sys.exit(f'trellis-silicon not set up at {SILICON} (set TRELLIS_SILICON, run its setup.sh)')
    out = os.path.join(SILICON, 'outputs', f'bv-{os.getpid()}')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    pipe = {512: '512', 1024: '1024_cascade', 1536: '1024_cascade'}[args.resolution]
    cmd = [exe, os.path.abspath(image), '--seed', str(seed), '--output', out,
           '--pipeline-type', pipe, '--texture-size', str(min(args.texture, 2048))]
    env = dict(os.environ)
    if args.faces:
        env['BAKE_MAX_FACES'] = str(args.faces)
    subprocess.run(cmd, check=True, cwd=SILICON, env=env)
    return out + '.glb', cmd


def latest_views(folder):
    sheets = sorted(
        (f for f in os.listdir(folder) if f.startswith('turnaround-') and '-v' not in f),
        key=lambda f: os.path.getmtime(os.path.join(folder, f)),
    )
    if not sheets:
        sys.exit(f'no turnaround sheet in {folder}: run ai-concept <name> -- --turnaround first')
    base = os.path.splitext(sheets[-1])[0]
    return sorted(os.path.join(folder, f) for f in os.listdir(folder) if f.startswith(base + '-v'))


def quota_error(e):
    m = str(e)
    return 'ZeroGPU quota' in m or 'exceeded your' in m or 'GPU duration' in m


def model(a, folder, seed, args):
    """--tool auto (the default): the free cloud TRELLIS while the Hugging Face ZeroGPU quota lasts, then
    TRELLIS.2 on this Mac (trellis-silicon) when the quota is spent or there is no token."""
    if args.tool == 'auto':
        if os.environ.get('HF_TOKEN'):
            try:
                args.tool = 'trellis'
                return model(a, folder, seed, args)
            except Exception as e:  # noqa: BLE001 - gradio_client raises AppError / ValueError
                if not quota_error(e):
                    raise
                print(f'cloud quota spent ({str(e)[:80]}...): running TRELLIS.2 locally', file=sys.stderr)
        args.tool = 'silicon'
        return model(a, folder, seed, args)
    args.views = latest_views(folder) if args.turnaround else []
    if args.views and args.tool != 'trellis':
        if args.tool == 'silicon':
            args.views = []  # trellis-silicon is single-image: use the image instead
        else:
            sys.exit('multi-view input needs --tool trellis')
    image = args.views[0] if args.views and not args.image else input_image(folder, args.image)
    fn = {'trellis': model_trellis, 'trellis2': model_trellis2, 'sf3d': model_sf3d, 'silicon': model_silicon}[args.tool]
    src, raw = fn(image, seed, args)
    if not src or not src.lower().endswith(('.glb', '.gltf')):
        sys.exit(f'{args.tool} returned no model: {raw!r}')
    out = os.path.join(folder, f'{args.tool}{"-mv" if args.views else ""}-s{seed}.glb')
    shutil.copyfile(src, out)
    log(folder, {
        'step': 'model', 'tool': args.tool, 'space': SPACES[args.tool], 'seed': seed,
        'input': [os.path.basename(v) for v in args.views] or (os.path.relpath(image, folder) if image.startswith(folder) else image),
        'faces': args.faces, 'texture': args.texture, 'out': os.path.basename(out),
        'bytes': os.path.getsize(out),
    })
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('step', choices=['concept', 'model'])
    ap.add_argument('name')
    ap.add_argument('--seed', type=int, default=0)
    ap.add_argument('--tool', choices=['auto', 'trellis', 'trellis2', 'sf3d', 'silicon'], default='auto', help='auto: cloud TRELLIS while the free quota lasts, else TRELLIS.2 locally (silicon)')
    ap.add_argument('--image', help='input image instead of ref.* / the latest concept')
    ap.add_argument('--faces', type=int, default=None, help='face target asked of the generator (TRELLIS.2 min 100000, SF3D -1 = auto; the app budget is applied later)')
    ap.add_argument('--texture', type=int, default=1024)
    ap.add_argument('--local', action='store_true', help='concept: run FLUX.1-schnell on this Mac (mflux) instead of the Hugging Face Space')
    ap.add_argument('--turnaround', action='store_true', help='concept: a 4-view orthographic sheet; model: use its views (TRELLIS multi-image)')
    ap.add_argument('--algo', choices=['stochastic', 'multidiffusion'], default='stochastic', help='TRELLIS multi-image algorithm')
    ap.add_argument('--resolution', type=int, default=1024, choices=[512, 1024, 1536])
    args = ap.parse_args()

    cat = catalog()
    a = entry(cat, args.name)
    folder = os.path.join(AI, args.name)
    os.makedirs(folder, exist_ok=True)
    if args.step == 'concept':
        print(concept(cat, a, folder, args.seed, args.turnaround, args.local))
    else:
        print(model(a, folder, args.seed, args))


if __name__ == '__main__':
    main()
