"""Trace modern satellite imagery into what the app needs to paint a pre-modern battlefield.

The painted battlefield never shows the 2016 image (modern cities, roads, reservoirs); it is traced into:

  app/public/terrain/<battle>-cover.png   1024 px land cover, RGB (no alpha: a browser canvas
        premultiplies it and would wipe the colour channels):
        R forest density (woods on the hills -> where trees grow),
        G field greenness (0 brown/stubble .. 1 lush green),
        B open water
  app/public/terrain/<battle>-tint.jpg    2048 px soft colour of the land (fields, woods, banks),
        graded towards the project's look; built-up areas refilled with the surrounding countryside
  app/public/terrain/<battle>-cover.json  measured colours (water) for the app's shaders
  app/public/terrain/<battle>-sat.jpg     2048 px modern imagery, lightly graded: the viewer's optional
        "modern satellite" layer, to compare the battlefield with today
  app/public/terrain/<battle>-water.png   1024 px traced river (true, varying width, sandbars and
        islands): signed distance to the shore, 8-bit, 128 + 48 * map units (+ = water)

Input: data/raw/imagery/<battle>/imagery.jpg (build_battle_imagery.py), the battle's DEM and its
river geometry (content/battles/<battle>/battle.json). Water is traced as smooth, teal, low-lying
pixels grown out from the battle's river paths (colour alone overlaps the fields); forest is dark
vegetation on raised ground in the DEM. Debug masks go next to the input.
Run: pixi run imagery-clean
"""

import json
from pathlib import Path

import numpy as np
from osgeo import gdal
from scipy.ndimage import (binary_closing, binary_dilation, binary_fill_holes, binary_opening,
                           distance_transform_edt, gaussian_filter, label, uniform_filter, zoom)

gdal.UseExceptions()
ROOT = Path(__file__).resolve().parents[2]
TERRAIN = ROOT / "app/public/terrain"
RAW = ROOT / "data/raw/imagery"


def load(path):
    return gdal.Open(str(path)).ReadAsArray().astype(np.float32).transpose(1, 2, 0) / 255.0


def save(path, img, fmt="JPEG", quality=88):
    a = (np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8)
    if a.ndim == 2:
        a = a[..., None]
    a = a.transpose(2, 0, 1)
    mem = gdal.GetDriverByName("MEM").Create("", a.shape[2], a.shape[1], a.shape[0], gdal.GDT_Byte)
    for b in range(a.shape[0]):
        mem.GetRasterBand(b + 1).WriteArray(a[b])
    opts = [f"QUALITY={quality}"] if fmt == "JPEG" else ["ZLEVEL=9"]
    gdal.Translate(str(path), mem, format=fmt, creationOptions=opts)
    aux = Path(str(path) + ".aux.xml")
    if aux.exists():
        aux.unlink()


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def river_mask(name, n, main=True):
    """Pixels within the battle's river / tributary half-widths (battle units: 1 = 100 m, x east, z south)."""
    b = json.loads((ROOT / f"content/battles/{name}/battle.json").read_text())
    t = b["terrain"]
    half = 130.0
    c = (np.arange(n) + 0.5) / n * 2 * half - half
    X, Z = np.meshgrid(c, c)  # row 0 = north = most negative z
    m = np.zeros((n, n), bool)
    paths = ([(t["river"], t["riverWidth"])] if main else []) + [(tr["path"], tr["width"]) for tr in t.get("tributaries", [])]
    for path, width in paths:
        d = np.full((n, n), np.inf, np.float32)
        for (ax, az), (bx, bz) in zip(path[:-1], path[1:]):
            vx, vz = bx - ax, bz - az
            tt = np.clip(((X - ax) * vx + (Z - az) * vz) / (vx * vx + vz * vz), 0, 1)
            d = np.minimum(d, np.hypot(X - (ax + tt * vx), Z - (az + tt * vz)))
        m |= d < width / 2
    return m


def dem_height(name, n):
    """DEM metres above the battle's river level, resampled to n x n."""
    meta = json.loads((TERRAIN / f"{name}.json").read_text())
    z = np.frombuffer((TERRAIN / f"{name}.bin").read_bytes(), "<u2").reshape(meta["rows"], meta["cols"]) / 10 + meta["base_m"]
    b = json.loads((ROOT / f"content/battles/{name}/battle.json").read_text())
    return zoom(z.astype(np.float32), n / meta["rows"], order=1) - b["terrain"]["demWaterM"]


def trace_water(img, near, rel):
    """The real river: smooth, teal (blue above red), low-lying water connected to the battle's
    river paths, within ~1.6 km of them. Modern bridges and weirs are closed over; small holes
    filled; real sandbars and islands kept. Returns a mask."""
    r, b = img[..., 0], img[..., 2]
    lum = 0.299 * r + 0.587 * img[..., 1] + 0.114 * b
    m1 = uniform_filter(lum, 5)
    std = uniform_filter(np.sqrt(np.maximum(uniform_filter(lum * lum, 5) - m1 * m1, 0)), 5)
    teal = gaussian_filter(b - r, 2)
    sm = np.stack([gaussian_filter(img[..., c], 1.5) for c in range(3)], -1)
    core = near & (std < 0.02)
    ref = np.median(sm[core], 0)
    cd = np.linalg.norm(sm - ref, axis=-1)
    n = img.shape[0]
    reach = distance_transform_edt(~near) * (260 / n) < 16
    cand = binary_opening((teal > 0.045) & (std < 0.016) & (rel < 8) & (cd < 0.2) & reach, iterations=2)
    lab, _ = label(cand)
    seeds = np.unique(lab[near & cand])
    w = np.isin(lab, seeds[seeds > 0])
    w = binary_closing(w, iterations=6)
    holes = binary_fill_holes(w) & ~w
    hl, _ = label(holes)
    small = np.bincount(hl.ravel()) < 80
    small[0] = False
    return w | small[hl]


# where a river leaves the map: the imagery's trace fades out just short of the edge, which would leave a
# dry strip round the river's end. Its last stretch is drawn on past the edge: path (map units), half-width
EXITS = {"xiangyang": [([(23.5, 113.5), (32.5, 121.5), (45.0, 133.0)], 4.6)]}


def tidy(river, name):
    """A bank a river could have cut: spurs, nibbles and slivers of the per-pixel trace are smoothed away
    (about 100 m), specks of island and stray ponds dropped, and the river runs right off the map."""
    n = river.shape[0]
    u = n / 260  # pixels per map unit
    w = river.copy()
    k = int(np.ceil(1.0 * u))
    w[:, :k] = w[:, k : k + 1]  # the west edge, where the Han comes in
    c = (np.arange(n) + 0.5) / u - 130
    X, Z = np.meshgrid(c, c)
    for path, half in EXITS.get(name, []):
        for (ax, az), (bx, bz) in zip(path[:-1], path[1:]):
            vx, vz = bx - ax, bz - az
            t = np.clip(((X - ax) * vx + (Z - az) * vz) / (vx * vx + vz * vz), 0, 1)
            w |= np.hypot(X - (ax + t * vx), Z - (az + t * vz)) < half
    # distance-based closing then opening: round, unlike a square structuring element
    def grow(m, r):
        return distance_transform_edt(~m) <= r * u
    def shrink(m, r):
        return distance_transform_edt(m) > r * u
    pad = lambda m: np.pad(m, 40, mode="edge")
    w = shrink(grow(pad(w), 1.1), 1.1)
    # side arms under ~250 m wide go, except along the charted rivers (their narrows are real)
    charted = pad(distance_transform_edt(~river_mask(name, n)) < 1.5 * u)
    w = grow(shrink(w, 1.25), 1.25) | (grow(shrink(w, 0.4), 0.4) & charted)
    w = gaussian_filter(w.astype(np.float32), 0.8 * u) > 0.5
    w = w[40:-40, 40:-40]
    lab, _ = label(w)
    size = np.bincount(lab.ravel())
    size[0] = 0
    w = lab == size.argmax()
    isl, _ = label(~w)
    size = np.bincount(isl.ravel())
    return w | (size[isl] < 5 * u * u)  # islands under 5 ha are bars, not islands


def save_sdf(path, water, n_out=1024, k=48.0):
    """Signed distance to the shore in map units (+ in the water), 8-bit: v = 128 + d * k."""
    px = 260 / water.shape[0]
    d = distance_transform_edt(water) * px - distance_transform_edt(~water) * px
    d = gaussian_filter(d, 0.35 / px)  # an even line: no pixel steps left in the shore
    d = zoom(d, n_out / water.shape[0], order=1)
    save(path, (128 + d * k) / 255, fmt="PNG")


def classify(img, water):
    r, g, b = img[..., 0], img[..., 1], img[..., 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    exg = 2 * g - r - b  # excess green: vegetation
    m1 = uniform_filter(lum, 7)
    std = np.sqrt(np.maximum(uniform_filter(lum * lum, 7) - m1 * m1, 0))  # local texture (~90 m)
    # built-up: little vegetation with a busy texture, or bright / blue roofs; not water
    busy = (exg < 0.035) & (std > 0.035)
    roofs = (lum > 0.55) | ((b > g + 0.015) & (b > r + 0.04))
    built = binary_closing(binary_opening((busy | roofs) & ~water, iterations=1), iterations=3)
    lab, _ = label(built)
    sizes = np.bincount(lab.ravel())
    keep = sizes >= 100  # ~1.6 ha at 12.7 m/px: farmsteads and lanes may stay
    keep[0] = False
    built = binary_dilation(keep[lab], iterations=2)
    return lum, exg, water, built


def fill(img, mask):
    """Masked pixels take the colour of the nearby countryside (finest scale with enough of it)."""
    w = (~mask).astype(np.float32)
    out = img.copy()
    todo = mask.copy()
    for sigma in (4, 10, 25, 60, 150):
        ws = gaussian_filter(w, sigma)
        ok = todo & (ws > 0.25)
        for c in range(3):
            v = gaussian_filter(img[..., c] * w, sigma) / np.maximum(ws, 1e-4)
            out[..., c][ok] = v[ok]
        todo &= ~ok
    if todo.any():
        out[todo] = (img * w[..., None]).sum((0, 1)) / w.sum()
    return out


def grade(img):
    veil = np.array([0.05, 0.06, 0.08], np.float32)  # the satellite view's blue atmospheric veil
    img = np.clip((img - veil) / (1 - veil), 0, 1)
    lum = (0.299 * img[..., 0] + 0.587 * img[..., 1] + 0.114 * img[..., 2])[..., None]
    img = lum + (img - lum) * 1.5  # lush
    img *= np.array([1.04, 1.04, 0.86], np.float32)  # warm summer green
    return np.clip(img, 0, 1) ** 0.85


def main(name="xiangyang"):
    src = load(RAW / name / "imagery.jpg")
    img = zoom(src, (0.5, 0.5, 1), order=1)  # 2048 px, 12.7 m/px
    n = img.shape[0]
    rel = dem_height(name, n)
    river = tidy(trace_water(img, river_mask(name, n), rel), name)
    water = river | river_mask(name, n, main=False)  # + narrow side streams and the moat, by path
    lum, exg, water, built = classify(img, water)
    rural = ~built & ~water

    # colour: refill the built-up areas, pull them a little towards typical farmland, soften lines
    col = fill(img, built | water)
    farm = np.median(img[rural & (exg > 0.03)], axis=0)
    col[built] = col[built] * 0.35 + farm * 0.65
    col = np.stack([gaussian_filter(col[..., c], 1.2) for c in range(3)], -1)  # roads and lanes fade
    tint = grade(col)

    # cover (1024 px)
    # woods: darker vegetation, on ground raised above the plain (the Xian/Han valley floor is farmland)
    forest = smoothstep(0.36, 0.28, lum) * smoothstep(0.04, 0.09, exg) * smoothstep(12, 35, rel)
    forest[built | water] = 0
    green = smoothstep(-0.01, 0.10, exg)
    green[built] = 0.55  # farmland around the old cities
    wat = water.astype(np.float32)
    cover = np.stack([gaussian_filter(c, 1.0) for c in (forest, green, wat)], -1)
    cover = zoom(cover, (0.5, 0.5, 1), order=1)

    TERRAIN.mkdir(parents=True, exist_ok=True)
    save(TERRAIN / f"{name}-tint.jpg", tint)
    save(TERRAIN / f"{name}-cover.png", cover, fmt="PNG")
    save_sdf(TERRAIN / f"{name}-water.png", river)
    # the modern view, for the viewer's "today" layer: only the atmospheric veil lifted, colours honest
    veil = np.array([0.05, 0.06, 0.08], np.float32)
    sat = np.clip((img - veil) / (1 - veil), 0, 1)
    slum = (0.299 * sat[..., 0] + 0.587 * sat[..., 1] + 0.114 * sat[..., 2])[..., None]
    save(TERRAIN / f"{name}-sat.jpg", np.clip(slum + (sat - slum) * 1.15, 0, 1) ** 0.9, quality=82)
    water_rgb = grade(img)[water].mean(0) if water.any() else np.array([0.3, 0.35, 0.33])
    meta = {"water": [round(float(v), 3) for v in water_rgb], "cell_m": 2 * 13000 / cover.shape[0],
            "source": "traced from Sentinel-2 cloudless 2016 (EOX, CC BY 4.0)"}
    (TERRAIN / f"{name}-cover.json").write_text(json.dumps(meta, indent=2) + "\n")
    dbg = RAW / name
    save(dbg / "built.jpg", built.astype(np.float32), quality=70)
    save(dbg / "cover-preview.jpg", cover[..., :3], quality=80)
    print(f"{name}: built-up {built.mean() * 100:.1f}%, water {water.mean() * 100:.1f}%, "
          f"forest {forest.mean() * 100:.1f}%; water colour {meta['water']}")
    for f in (f"{name}-tint.jpg", f"{name}-cover.png", f"{name}-cover.json", f"{name}-water.png", f"{name}-sat.jpg"):
        print(f"  {f}: {(TERRAIN / f).stat().st_size / 1e3:.0f} kB")


if __name__ == "__main__":
    main()
