"""Resize the public-domain Herrmann (1935) atlas plates for the web.

Inputs: data/raw/herrmann/*.jpg (Wikimedia Commons originals, not committed).
Outputs: app/public/maps/historical/<id>.jpg (max 2800 px, JPEG q84). Run: pixi run histmaps
"""

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw/herrmann"
OUT = ROOT / "app/public/maps/historical"
PLATES = {
    "herrmann-1141": "China_1141_A.D..jpg",
    "herrmann-song-liao-jin": "The_Sung_Liao_and_Chin_Dynasties_960-1280_AD.jpg",
    "herrmann-yuan": "The_Yuan_%28Mongol%29_Dynasty_1280-1368_AD.jpg",
}

OUT.mkdir(parents=True, exist_ok=True)
Image.MAX_IMAGE_PIXELS = None
for pid, name in PLATES.items():
    im = Image.open(RAW / name).convert("RGB")
    im.thumbnail((2800, 2800), Image.LANCZOS)
    dst = OUT / f"{pid}.jpg"
    im.save(dst, quality=84, optimize=True, progressive=True)
    print(f"{dst.relative_to(ROOT)} {im.size} {dst.stat().st_size // 1024} kB")
