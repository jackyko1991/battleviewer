"""Drape real satellite imagery over a battle's terrain: Sentinel-2 cloudless 2016 (EOX, CC BY 4.0).

Fetch (first time; cached in data/raw/imagery/<battle>/, not committed):
  WMTS tiles of the s2cloudless 2016 layer (tiles.maps.eox.at, no key), zoom 14 (~8 m/px here),
  covering the battle's DEM square plus a margin. Only the 2016 layer is CC BY 4.0; later years
  are CC BY-NC-SA, so do not switch the layer.

Build:
  mosaic -> warp to the same local transverse Mercator square as build_battle_dem.py (x = east,
  z = south, row 0 = north) -> data/raw/imagery/<battle>/imagery.jpg (not shipped)

The imagery is modern (2016) and is never shown as it is: clean_imagery.py traces it into a
land-cover map and a soft colour map for the app.
Run: pixi run imagery
"""

import io
import math
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np
from osgeo import gdal

gdal.UseExceptions()
ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw/imagery"
URL = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg"
ATTRIBUTION = "Sentinel-2 cloudless 2016 - https://s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016)"

sys.path.insert(0, str(Path(__file__).parent))
from build_battle_dem import BATTLES  # noqa: E402  (same origin and extent as the DEM)

R = 6378137.0


def lonlat_to_tile(lon, lat, z):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y


def tile_bounds_3857(x, y, z):
    size = 2 * math.pi * R / 2 ** z
    minx = -math.pi * R + x * size
    maxy = math.pi * R - y * size
    return minx, maxy - size, minx + size, maxy


def fetch(name, cfg, z=14, margin=0.06):
    # lat/lon box of the DEM square (+ margin): 1 deg lat ~ 110.9 km, lon scaled by cos(lat)
    h = cfg["half_m"] * (1 + margin)
    dlat = h / 110900
    dlon = h / (111320 * math.cos(math.radians(cfg["lat"])))
    x0, y0 = lonlat_to_tile(cfg["lon"] - dlon, cfg["lat"] + dlat, z)
    x1, y1 = lonlat_to_tile(cfg["lon"] + dlon, cfg["lat"] - dlat, z)
    xs = range(int(x0), int(x1) + 1)
    ys = range(int(y0), int(y1) + 1)
    d = RAW / name / str(z)
    d.mkdir(parents=True, exist_ok=True)
    got = total = 0
    for ty in ys:
        for tx in xs:
            f = d / f"{ty}_{tx}.jpg"
            if not f.exists():
                req = urllib.request.Request(URL.format(z=z, y=ty, x=tx), headers={"User-Agent": "battleviewer-imagery/1.0"})
                with urllib.request.urlopen(req, timeout=30) as r:
                    data = r.read()
                if data[:2] != b"\xff\xd8":
                    sys.exit(f"tile {z}/{ty}/{tx}: not a JPEG ({data[:60]!r})")
                f.write_bytes(data)
                got += 1
                time.sleep(0.05)  # be gentle with a free service
            total += f.stat().st_size
    print(f"{name}: {len(xs)}x{len(ys)} = {len(xs) * len(ys)} tiles at z{z} ({got} fetched), {total / 1e6:.1f} MB")
    return xs, ys, z, d


def build(name, cfg, px=4096):
    xs, ys, z, d = fetch(name, cfg)
    # mosaic in EPSG:3857
    W, H = len(xs) * 256, len(ys) * 256
    mem = gdal.GetDriverByName("MEM").Create("", W, H, 3, gdal.GDT_Byte)
    minx, _, _, maxy = tile_bounds_3857(xs[0], ys[0], z)
    size = 2 * math.pi * R / 2 ** z / 256
    mem.SetGeoTransform((minx, size, 0, maxy, 0, -size))
    mem.SetProjection("EPSG:3857")
    for j, ty in enumerate(ys):
        for i, tx in enumerate(xs):
            gdal.FileFromMemBuffer("/vsimem/t.jpg", (d / f"{ty}_{tx}.jpg").read_bytes())
            t = gdal.Open("/vsimem/t.jpg").ReadAsArray()  # (3, 256, 256)
            for b in range(3):
                mem.GetRasterBand(b + 1).WriteArray(t[b], i * 256, j * 256)
            gdal.Unlink("/vsimem/t.jpg")
    # warp onto the battle square (same frame as the DEM)
    proj = f"+proj=tmerc +lat_0={cfg['lat']} +lon_0={cfg['lon']} +k=1 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs"
    h = cfg["half_m"]
    ds = gdal.Warp("", mem, format="MEM", dstSRS=proj, outputBounds=(-h, -h, h, h), width=px, height=px, resampleAlg="cubic")
    out = RAW / name / "imagery.jpg"
    gdal.Translate(str(out), ds, format="JPEG", creationOptions=["QUALITY=86"])
    for aux in (RAW / name).glob("imagery.jpg.aux.xml"):
        aux.unlink()
    a = ds.ReadAsArray().astype(np.float32)
    print(f"{name}: {px}x{px} ({2 * h / px:.1f} m/px), mean RGB {[round(float(a[b].mean())) for b in range(3)]}, "
          f"{out.stat().st_size / 1e6:.2f} MB -> {out.relative_to(ROOT)}")


if __name__ == "__main__":
    for k, v in BATTLES.items():
        build(k, v)
