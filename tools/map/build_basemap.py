"""Build the home map's terrain and river layers from Natural Earth (public domain).

Inputs (downloaded into data/raw/naturalearth, not committed):
  relief/GRAY_50M_SR_OB.tif               grey shaded relief, 1:50m
  rivers/ne_50m_rivers_lake_centerlines.shp

Outputs:
  app/public/map/relief.webp   sepia shadows + pale highlights on transparency, already in the
                               map's projection (Natural Earth I, centred on 62°E, unit sphere)
  app/src/data/relief.json     the image's extent in projected units, to place it in d3
  app/src/data/rivers.json     Old World rivers as GeoJSON (rounded coords, bilingual names)

The projection must match HistoricalMap.tsx: geoNaturalEarth1().rotate([-62, 0]).
Run: pixi run basemap
"""

import json
import sys
from pathlib import Path

import numpy as np
from osgeo import gdal, ogr, osr
from PIL import Image
from scipy.ndimage import gaussian_filter

gdal.UseExceptions()
ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data/raw/naturalearth"
OUT_PUBLIC = ROOT / "app/public/map"
OUT_SRC = ROOT / "app/src/data"

CENTER_LON = 62
R = 6371000.0  # sphere radius; extents are written divided by R (= d3 unit-sphere coordinates)
PROJ = f"+proj=natearth +lon_0={CENTER_LON} +R={R:.0f} +no_defs"
LON = (-30.0, 170.0)  # Old World with room to pan
LAT = (-42.0, 78.0)
WIDTH = 4000  # output pixels
LAND = ROOT / "app/node_modules/world-atlas/land-50m.json"  # same coastline the map draws


def projected_extent():
    src = osr.SpatialReference()
    src.ImportFromEPSG(4326)
    src.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    dst = osr.SpatialReference()
    dst.ImportFromProj4(PROJ)
    tr = osr.CoordinateTransformation(src, dst)
    xs, ys = [], []
    for t in np.linspace(0, 1, 60):
        lon = LON[0] + t * (LON[1] - LON[0])
        lat = LAT[0] + t * (LAT[1] - LAT[0])
        for p in [(lon, LAT[0]), (lon, LAT[1]), (LON[0], lat), (LON[1], lat)]:
            x, y, _ = tr.TransformPoint(*p)
            xs.append(x)
            ys.append(y)
    return min(xs), min(ys), max(xs), max(ys)


def build_relief():
    x0, y0, x1, y1 = projected_extent()
    height = round(WIDTH * (y1 - y0) / (x1 - x0))
    ds = gdal.Warp(
        "",
        str(RAW / "relief/GRAY_50M_SR_OB.tif"),
        format="MEM",
        dstSRS=PROJ,
        outputBounds=(x0, y0, x1, y1),
        width=WIDTH,
        height=height,
        resampleAlg="cubic",
        srcNodata=None,
        dstNodata=0,
    )
    a = ds.ReadAsArray().astype(np.float32)
    # land mask from the map's own coastline (TopoJSON): rasterized on the source lon/lat grid,
    # then warped exactly like the relief
    src = gdal.Open(str(RAW / "relief/GRAY_50M_SR_OB.tif"))
    m = gdal.GetDriverByName("MEM").Create("", src.RasterXSize, src.RasterYSize, 1, gdal.GDT_Byte)
    m.SetGeoTransform(src.GetGeoTransform())
    m.SetProjection(src.GetProjection())
    land_src = ogr.Open(str(LAND))
    gdal.RasterizeLayer(m, [1], land_src.GetLayer(0), burn_values=[255], options=["ALL_TOUCHED=TRUE"])
    mw = gdal.Warp("", m, format="MEM", dstSRS=PROJ, outputBounds=(x0, y0, x1, y1), width=WIDTH, height=height, resampleAlg="near")
    land = mw.ReadAsArray() > 0
    print("land fraction", round(float(land.mean()), 3))
    valid = a > 0
    a[~valid] = np.nan
    # local shading = brightness relative to the neighbourhood (removes regional tone shifts)
    filled = np.where(valid, a, np.nanmean(a))
    base = gaussian_filter(filled, sigma=WIDTH / 260)
    ratio = filled / np.maximum(base, 1)
    dark = np.clip((1 - ratio) * 2.4, 0, 1) ** 0.9
    light = np.clip((ratio - 1) * 2.0, 0, 1)
    # a little absolute darkness for high, rugged ground so ranges read as masses
    rug = gaussian_filter(np.abs(ratio - 1), sigma=WIDTH / 900)
    mass = np.clip((rug - 0.04) * 3.0, 0, 0.35)

    ink = np.array([84, 60, 34], np.float32)  # sepia
    paper = np.array([255, 249, 232], np.float32)
    alpha_d = np.clip(dark * 0.78 + mass * 0.5, 0, 0.85)
    alpha_l = light * 0.55 * (1 - alpha_d)
    alpha = alpha_d + alpha_l
    rgb = (ink[None, None] * alpha_d[..., None] + paper[None, None] * alpha_l[..., None]) / np.maximum(alpha[..., None], 1e-4)
    rgba = np.dstack([rgb, alpha * 255]).astype(np.uint8)
    alpha[alpha < 0.07] = 0  # drop faint texture noise (compresses much better)
    rgba = np.dstack([rgb, alpha * 255]).astype(np.uint8)
    rgba[~(valid & land)] = 0

    OUT_PUBLIC.mkdir(parents=True, exist_ok=True)
    OUT_SRC.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgba, "RGBA").save(OUT_PUBLIC / "relief.webp", "WEBP", quality=72, alpha_quality=60, method=6)
    meta = {"proj": PROJ, "x0": x0 / R, "y0": y0 / R, "x1": x1 / R, "y1": y1 / R, "width": WIDTH, "height": height}
    (OUT_SRC / "relief.json").write_text(json.dumps(meta, indent=2))
    size = (OUT_PUBLIC / "relief.webp").stat().st_size
    print(f"relief.webp {WIDTH}x{height} {size / 1e6:.2f} MB")


def build_rivers():
    ds = ogr.Open(str(RAW / "rivers/ne_50m_rivers_lake_centerlines.shp"))
    layer = ds.GetLayer()
    layer.SetSpatialFilterRect(LON[0], LAT[0], LON[1], LAT[1])
    feats = []
    for f in layer:
        if f.GetField("featurecla") not in ("River", "River (Intermittent)"):
            continue
        g = json.loads(f.GetGeometryRef().ExportToJson())

        def rnd(c):
            return [[round(x, 2), round(y, 2)] for x, y in c]

        coords = [rnd(c) for c in g["coordinates"]] if g["type"] == "MultiLineString" else rnd(g["coordinates"])
        feats.append(
            {
                "type": "Feature",
                "properties": {
                    "rank": f.GetField("scalerank"),
                    "en": f.GetField("name_en") or f.GetField("name") or "",
                    "zh": f.GetField("name_zht") or f.GetField("name_zh") or "",
                },
                "geometry": {"type": g["type"], "coordinates": coords},
            }
        )
    OUT_SRC.mkdir(parents=True, exist_ok=True)
    out = OUT_SRC / "rivers.json"
    out.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False, separators=(",", ":")))
    print(f"rivers.json {len(feats)} rivers {out.stat().st_size / 1e3:.0f} kB")


if __name__ == "__main__":
    if not (RAW / "relief/GRAY_50M_SR_OB.tif").exists():
        sys.exit("Download Natural Earth GRAY_50M_SR_OB and ne_50m_rivers_lake_centerlines into data/raw/naturalearth first.")
    build_relief()
    build_rivers()
