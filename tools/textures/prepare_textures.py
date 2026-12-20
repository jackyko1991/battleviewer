"""Copy Poly Haven CC0 textures (downloaded into data/raw/polyhaven) into the app.

Brick and roof colour maps are converted to greyscale: Song city walls were grey brick (青磚)
and roofs grey tile (青瓦); the scene tints them in the material, keeping the normal and
roughness maps as they are. Run: pixi run textures
"""

import shutil
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw/polyhaven"
TEX = ROOT / "app/public/textures"
ENV = ROOT / "app/public/env"
SETS = ["grass_ground", "aerial_ground_rock", "brick_wall_02", "ceramic_roof_01"]
GREY = {"brick_wall_02", "ceramic_roof_01"}

TEX.mkdir(parents=True, exist_ok=True)
ENV.mkdir(parents=True, exist_ok=True)
for s in SETS:
    for kind in ["diff", "nor_gl", "rough"]:
        src = RAW / f"{s}_{kind}_1k.jpg"
        dst = TEX / src.name
        if kind == "diff" and s in GREY:
            im = ImageOps.autocontrast(Image.open(src).convert("L"), cutoff=1)
            im.convert("RGB").save(dst, quality=88)
        else:
            shutil.copyfile(src, dst)
        print(dst.relative_to(ROOT))
shutil.copyfile(RAW / "belfast_sunset_puresky_1k.hdr", ENV / "belfast_sunset_puresky_1k.hdr")
print("app/public/env/belfast_sunset_puresky_1k.hdr")
