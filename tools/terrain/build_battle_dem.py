"""Build a battle's real-relief heightmap from Copernicus GLO-30 (30 m DSM).

Input (downloaded into data/raw/dem, not committed):
  Copernicus_DSM_COG_10_N32_00_E112_00_DEM.tif, ..._N31_00_E112_00_DEM.tif  (AWS Open Data)

Output:
  app/public/terrain/<battle>.bin   little-endian uint16 heights in decimetres above `base_m`,
                                    row-major, row 0 = north edge (most negative z)
  app/public/terrain/<battle>.json  { cols, rows, cell, x0, z0, base_m, ... } in battle units (1 = 100 m)

The grid is a local transverse Mercator centred on the battle origin, so x = east, z = south
in metres / 100, matching the battle frame. The DSM includes buildings and trees, so it is
median-filtered; heights are true scale (no exaggeration).
Run: pixi run dem
"""

import json
import sys
from pathlib import Path

import numpy as np
from osgeo import gdal
from scipy.ndimage import gaussian_filter, median_filter

gdal.UseExceptions()
ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw/dem"
OUT = ROOT / "app/public/terrain"

BATTLES = {
    # origin = battle frame (0,0): bridge mid-river between 臨漢門 and Fancheng (research-scene.md §1.1)
    "xiangyang": {"lat": 32.0285, "lon": 112.1430, "half_m": 13000, "cell_m": 50,
                  "tiles": ["N32_00_E112_00", "N31_00_E112_00"]},
}


def build(name, cfg):
    srcs = [str(RAW / f"Copernicus_DSM_COG_10_{t}_DEM.tif") for t in cfg["tiles"]]
    for s in srcs:
        if not Path(s).exists():
            sys.exit(f"missing {s}")
    vrt = gdal.BuildVRT("", srcs)
    proj = f"+proj=tmerc +lat_0={cfg['lat']} +lon_0={cfg['lon']} +k=1 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs"
    h, c = cfg["half_m"], cfg["cell_m"]
    n = int(2 * h / c)
    ds = gdal.Warp("", vrt, format="MEM", dstSRS=proj, outputBounds=(-h, -h, h, h), width=n, height=n,
                   resampleAlg="average")
    z = ds.ReadAsArray().astype(np.float32)  # row 0 = north
    raw_min = float(z.min())
    # strip buildings / tree canopy: median over 250 m, then a light blur
    z = median_filter(z, size=5)
    z = gaussian_filter(z, 0.8)
    base = float(np.percentile(z, 0.5))
    q = np.clip(np.round((z - base) * 10), 0, 65535).astype("<u2")
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{name}.bin").write_bytes(q.tobytes())
    meta = {"cols": n, "rows": n, "cell": c / 100, "x0": -h / 100, "z0": -h / 100, "base_m": round(base, 1),
            "source": "Copernicus GLO-30 DSM (ESA), median-filtered", "origin": [cfg["lat"], cfg["lon"]]}
    (OUT / f"{name}.json").write_text(json.dumps(meta, indent=2) + "\n")
    print(f"{name}: {n}x{n} cell {c} m, raw min {raw_min:.1f} m, base {base:.1f} m, "
          f"p50 {np.percentile(z,50):.1f} p95 {np.percentile(z,95):.1f} max {z.max():.1f} m, "
          f"{(OUT / f'{name}.bin').stat().st_size/1e3:.0f} kB")
    # quick look: elevation along the N-S line through the origin and the bridge row
    mid = n // 2
    print("N-S profile through origin (every 1 km):", [round(float(v)) for v in z[::20, mid]])
    print("W-E profile through origin (every 1 km):", [round(float(v)) for v in z[mid, ::20]])


if __name__ == "__main__":
    for k, v in BATTLES.items():
        build(k, v)
