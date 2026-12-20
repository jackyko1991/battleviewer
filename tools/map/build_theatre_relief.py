"""Build a high-resolution shaded relief for a war's strategic theatre from Terrain Tiles.

Input (downloaded into data/raw/terrain, not committed):
  z8_<x>_<y>.png   AWS Open Data "Terrain Tiles", Terrarium encoding, zoom 8
                   (s3://elevation-tiles-prod/terrarium/8/<x>/<y>.png; SRTM, GMTED, ETOPO1 …)

Output:
  app/public/map/theatre/<war>.webp   hypsometric tint × multi-directional hillshade, opaque on
                                      land, feathered at the edges so it blends into the world
                                      relief; already in the atlas projection
  app/src/data/theatre-relief.json    { <war>: { file, x0, y0, x1, y1 } } extents on the unit sphere

The projection must match atlas.tsx: Natural Earth I centred on 62°E.
Run: pixi run theatre
"""

import json
import math
import sys
from pathlib import Path

import numpy as np
from osgeo import gdal, osr
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter

gdal.UseExceptions()
ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw/terrain"
OUT_PUBLIC = ROOT / "app/public/map/theatre"
OUT_META = ROOT / "app/src/data/theatre-relief.json"

R = 6371000.0
PROJ = f"+proj=natearth +lon_0=62 +R={R:.0f} +no_defs"
Z = 8
MERC_HALF = 20037508.342789244
TILE_M = 2 * MERC_HALF / 2**Z

# war id -> output width in pixels (≈ 180 px per degree of longitude)
WARS = {"song-yuan": 4400}

# altitude (m) -> colour, tuned to the atlas land fill #efe1bd
HYPSO = [
    (-500, (238, 229, 195)),
    (0, (236, 229, 194)),
    (150, (238, 227, 190)),
    (500, (238, 223, 183)),
    (1000, (234, 215, 174)),
    (1800, (226, 205, 164)),
    (2800, (222, 202, 164)),
    (4000, (228, 212, 176)),
    (5200, (236, 224, 196)),
    (7000, (242, 234, 214)),
]


def tiles():
    out = {}
    for p in RAW.glob(f"z{Z}_*_*.png"):
        _, x, y = p.stem.split("_")
        out[(int(x), int(y))] = p
    if not out:
        sys.exit("No tiles in data/raw/terrain: download the Terrarium z8 tiles first.")
    return out


def mosaic(ts):
    xs = sorted({x for x, _ in ts})
    ys = sorted({y for _, y in ts})
    x0, y0 = xs[0], ys[0]
    w, h = (xs[-1] - x0 + 1) * 256, (ys[-1] - y0 + 1) * 256
    dem = np.full((h, w), np.nan, np.float32)
    for (x, y), p in ts.items():
        a = np.asarray(Image.open(p).convert("RGB"), np.float32)
        e = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
        dem[(y - y0) * 256 : (y - y0 + 1) * 256, (x - x0) * 256 : (x - x0 + 1) * 256] = e
    ds = gdal.GetDriverByName("MEM").Create("", w, h, 1, gdal.GDT_Float32)
    ds.SetGeoTransform((-MERC_HALF + x0 * TILE_M, TILE_M / 256, 0, MERC_HALF - y0 * TILE_M, 0, -TILE_M / 256))
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(3857)
    ds.SetProjection(srs.ExportToWkt())
    band = ds.GetRasterBand(1)
    band.SetNoDataValue(-99999)
    band.WriteArray(np.nan_to_num(dem, nan=-99999))
    lon = lambda tx: tx / 2**Z * 360 - 180
    lat = lambda ty: math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * ty / 2**Z))))
    bounds = (lon(xs[0]), lat(ys[-1] + 1), lon(xs[-1] + 1), lat(ys[0]))  # W S E N
    return ds, bounds


def projected_extent(w, s, e, n):
    src = osr.SpatialReference()
    src.ImportFromEPSG(4326)
    src.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    dst = osr.SpatialReference()
    dst.ImportFromProj4(PROJ)
    tr = osr.CoordinateTransformation(src, dst)
    px, py = [], []
    for t in np.linspace(0, 1, 50):
        for p in [(w + t * (e - w), s), (w + t * (e - w), n), (w, s + t * (n - s)), (e, s + t * (n - s))]:
            x, y, _ = tr.TransformPoint(*p)
            px.append(x)
            py.append(y)
    return min(px), min(py), max(px), max(py)


def hillshade(z, cell, az, alt=45, exag=2.2):
    gy, gx = np.gradient(z * exag, cell)
    slope = np.arctan(np.hypot(gx, gy))
    aspect = np.arctan2(-gx, gy)
    a, b = math.radians(az), math.radians(alt)
    return np.clip(np.sin(b) * np.cos(slope) + np.cos(b) * np.sin(slope) * np.cos(a - aspect), 0, 1)


def build(war, width):
    ds, (w, s, e, n) = mosaic(tiles())
    # keep a little inside the tile edge so the feather lands on real data
    w, s, e, n = w + 0.1, s + 0.1, e - 0.1, n - 0.1
    x0, y0, x1, y1 = projected_extent(w, s, e, n)
    height = round(width * (y1 - y0) / (x1 - x0))
    out = gdal.Warp("", ds, format="MEM", dstSRS=PROJ, outputBounds=(x0, y0, x1, y1), width=width, height=height,
                    resampleAlg="cubic", dstNodata=-99999)
    z = out.ReadAsArray().astype(np.float32)
    valid = z > -20000
    z[~valid] = 0
    z = np.maximum(z, 0)  # sea and lake beds flat: the map draws its own water
    cell = (x1 - x0) / width
    zs = gaussian_filter(z, 0.6)
    # multi-directional light (NW main, W and N fill) as on hand-shaded relief
    hs = 0.55 * hillshade(zs, cell, 315) + 0.25 * hillshade(zs, cell, 270) + 0.20 * hillshade(zs, cell, 0)
    flat = math.sin(math.radians(45))
    shade = np.clip(1 + (hs - flat) * 1.15, 0.42, 1.12)
    # soft regional shading so great ranges read as masses even where slopes face the light
    mass = gaussian_filter(np.clip(z / 4000, 0, 1), width / 300)
    shade *= 1 - 0.12 * mass

    alts = np.array([a for a, _ in HYPSO], np.float32)
    cols = np.array([c for _, c in HYPSO], np.float32)
    zt = gaussian_filter(z, 1.2)
    rgb = np.stack([np.interp(zt, alts, cols[:, i]) for i in range(3)], -1)
    rgb = np.clip(rgb * shade[..., None], 0, 255)

    # feather the edges (~260 px ≈ 1.5°) into the world relief beneath
    # pad with an empty border: where data reaches the image edge it must still fade out
    dist = distance_transform_edt(np.pad(valid, 1, constant_values=False))[1:-1, 1:-1]
    alpha = np.clip(dist / 260, 0, 1) ** 1.6
    rgba = np.dstack([rgb, alpha * 255]).astype(np.uint8)
    rgba[~valid] = 0

    OUT_PUBLIC.mkdir(parents=True, exist_ok=True)
    f = OUT_PUBLIC / f"{war}.webp"
    Image.fromarray(rgba, "RGBA").save(f, "WEBP", quality=70, alpha_quality=50, method=6)
    meta = json.loads(OUT_META.read_text()) if OUT_META.exists() else {}
    meta[war] = {"file": f"map/theatre/{war}.webp", "x0": x0 / R, "y0": y0 / R, "x1": x1 / R, "y1": y1 / R,
                 "bounds": [round(s, 3), round(w, 3), round(n, 3), round(e, 3)]}
    OUT_META.write_text(json.dumps(meta, indent=2) + "\n")
    print(f"{f.name} {width}x{height} {f.stat().st_size / 1e6:.2f} MB  lat {s:.2f}–{n:.2f} lon {w:.2f}–{e:.2f}")


if __name__ == "__main__":
    for war, width in WARS.items():
        build(war, width)
