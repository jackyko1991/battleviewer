"""Ground materials for the battlefield shader, packed for two texture arrays (app/src/scene/groundTextures.ts).

For each material it writes three 1K JPGs into app/public/textures/ground/ (a JPG has no alpha, so the
app joins them when it loads):
  <name>_diff.jpg   colour
  <name>_nrm.jpg    R, G = normal x, y (OpenGL, y up), B = roughness
  <name>_ha.jpg     R = height (0..1), G = ambient occlusion
Slow brightness swings, and strong spots of colour in the generated tiles, are taken out of the colour, since those are what shows as a grid from afar.
Sources: a Poly Haven CC0 set in data/raw/polyhaven (height from its displacement map if it is there,
else integrated from the normal map), or a generated tile in assets-src/ai/textures (height from its
brightness, normal from the height). Swap a material by changing its line in SETS.
Run: pixi run ground-textures
"""

import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parents[2]
POLY = ROOT / "data/raw/polyhaven"
AI = ROOT / "assets-src/ai/textures"
OUT = ROOT / "app/public/textures/ground"
CREDITS = ROOT / "content/credits.json"
N = 1024
# name: (source, set or generated tile, relief strength, mean roughness of a generated tile)
SETS = {
    "lush": ("poly", "grass_ground", 1.0, None),
    "dry": ("ai", "ground_dry-s1", 3.0, 0.93),
    "forest": ("ai", "ground_forest-s1", 3.5, 0.92),
    "mud": ("ai", "ground_mud-s1", 1.6, 0.62),
    "earth": ("ai", "ground_earth-s1", 2.6, 0.95),
    "cliff": ("poly", "aerial_ground_rock", 1.0, None),
}


def read(p, mode="RGB"):
    return np.asarray(Image.open(p).convert(mode).resize((N, N), Image.LANCZOS), np.float32) / 255


def blur(a, s):
    return gaussian_filter(a, s, mode="wrap")


def stretch(h):
    lo, hi = np.percentile(h, (1, 99))
    return np.clip((h - lo) / (hi - lo), 0, 1)


def integrate(nx, ny):
    """Height whose slopes best match a tiling normal map (Frankot-Chellappa)."""
    fx, fy = np.meshgrid(np.fft.fftfreq(N) * 2 * np.pi, np.fft.fftfreq(N) * 2 * np.pi)
    p, q = np.fft.fft2(-nx), np.fft.fft2(ny)  # image rows run down, the normal's y up
    d = fx**2 + fy**2
    d[0, 0] = 1
    h = np.real(np.fft.ifft2((-1j * fx * p - 1j * fy * q) / d))
    return h - blur(h, N / 16)


def flatten(c):
    """Even out brightness over scales that would show as a repeat, keeping the mean colour."""
    lum = c @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    k = lum.mean() / np.maximum(blur(lum, N / 12), 1e-3)
    return np.clip(c * k[..., None], 0, 1)


def quiet(c, chroma=0.4, contrast=0.24):
    """Calm a generated tile: spots of strong colour and hard contrast read as dots once it repeats."""
    lum = c @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    mean = c.reshape(-1, 3).mean(0)
    k = lum / lum.mean()
    c = (mean * k[..., None]) * (1 - chroma) + c * chroma
    f = min(1.0, contrast / max(float(k.std()), 1e-3))
    return np.clip(mean + (c - mean) * f, 0, 1)


def material(src, name, strength, rough):
    if src == "poly":
        c = read(POLY / f"{name}_diff_1k.jpg")
        n = read(POLY / f"{name}_nor_gl_1k.jpg") * 2 - 1
        r = read(POLY / f"{name}_rough_1k.jpg", "L")
        disp = POLY / f"{name}_disp_1k.jpg"
        nz = np.maximum(n[..., 2], 0.2)
        h = read(disp, "L") if disp.exists() else integrate(n[..., 0] / nz, n[..., 1] / nz)
        h, nx, ny = stretch(h), n[..., 0], n[..., 1]
    else:
        c = read(AI / f"{name}-tile.jpg")
        lum = c.mean(-1)
        h = stretch(0.65 * (blur(lum, 1.2) - blur(lum, 24)) + 0.35 * (blur(lum, 5) - blur(lum, 60)))
        s = blur(h, 0.8) * strength * 4
        gx = (np.roll(s, -1, 1) - np.roll(s, 1, 1)) / 2
        gy = (np.roll(s, -1, 0) - np.roll(s, 1, 0)) / 2
        nz = 1 / np.sqrt(gx**2 + gy**2 + 1)
        nx, ny = -gx * nz, gy * nz
        r = np.clip(rough + (h - 0.5) * 0.16, 0, 1)
    ao = np.clip(1 - 1.6 * np.maximum(blur(h, 6) - h, 0) - 0.8 * np.maximum(blur(h, 20) - h, 0), 0.35, 1)
    c = flatten(c)
    return (quiet(c) if src == "ai" else c), nx, ny, r, h, ao


def save(p, *ch, q=88):
    a = np.stack(ch, -1)
    # full-resolution colour channels: the packed maps are not a picture
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(p, quality=q, subsampling=0, optimize=True)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    data = json.loads(CREDITS.read_text())
    raw = {a["file"]: a for a in data["assets"]}
    prompts = {t["name"]: t for t in json.loads((ROOT / "assets-src/ai/catalog.json").read_text())["textures"]}
    mine = []
    for key, (src, name, strength, rough) in SETS.items():
        c, nx, ny, r, h, ao = material(src, name, strength, rough)
        save(OUT / f"{key}_diff.jpg", *c.transpose(2, 0, 1))
        save(OUT / f"{key}_nrm.jpg", nx * 0.5 + 0.5, ny * 0.5 + 0.5, r)
        save(OUT / f"{key}_ha.jpg", h, ao, np.zeros_like(h), q=84)
        files = [f"app/public/textures/ground/{key}_{k}.jpg" for k in ("diff", "nrm", "ha")]
        print(key, name, [f"{(ROOT / f).stat().st_size // 1024} KB" for f in files])
        for f in files:
            if src == "poly":
                base = next(v for k, v in raw.items() if k.endswith(f"{name}_diff_1k.jpg"))
                note = "Brightness evened out; normal, roughness and derived height and occlusion packed by tools/textures/build_ground.py"
                mine.append({**base, "file": f, "changes": note})
            else:
                t = prompts[name.rsplit("-s", 1)[0]]
                mine.append({
                    "file": f,
                    "title": {"zh": t["title"]["zh"] + "（AI 生成紋理）", "en": t["title"]["en"] + " (AI-generated texture)"},
                    "holder": {"zh": "BattleViewer 專案", "en": "BattleViewer project"},
                    "source": "https://github.com/jackyko1991/battleviewer/blob/main/assets-src/ai/catalog.json",
                    "license": "CC0 1.0",
                    "changes": f"Generated with FLUX.1-schnell (Apache 2.0, 4-bit, mflux) from the catalog prompt, {name.rsplit('-', 1)[1].replace('s', 'seed ')}; made seamless by pipeline/ai/texture.py; maps derived by tools/textures/build_ground.py",
                })
    names = {m["file"] for m in mine}
    data["assets"] = [a for a in data["assets"] if a["file"] not in names] + mine
    CREDITS.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
