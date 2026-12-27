"""River current for the app's water: direction and speed everywhere on the traced river.

The gradient of the shore distance only gives the direction along the bank up to its sign, and that
sign is undefined where an island splits the river. So the current is solved as potential flow
(Laplace) on the river mask instead: the potential is 1 where the rivers enter the map and 0 where the
Han leaves it, and nothing crosses a shore. The current runs down the potential, so it always heads
downstream and parts and rejoins round islands by itself. River paths from battle.json are used only
to tell the upstream ends from the downstream end, and to add the side streams the imagery is too
coarse for. A path that is not joined to the river (the moat) stays still.

Output: app/public/terrain/<battle>-flow.png, 1024 px, row 0 = north: R, G = velocity x (east), z (south)
as 128 + 127 * v, |v| <= 1.
Run: pixi run flow      Test: pixi run flow-test
"""

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter, label
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve

ROOT = Path(__file__).resolve().parents[2]
TERRAIN = ROOT / "app/public/terrain"
HALF = 130.0
STEPS = ((0, 1), (0, -1), (1, 0), (-1, 0))


def solve(mask, source, sink):
    """Potential flow through `mask` from `source` to `sink` cells. Returns (vx, vz, live): the raw
    velocity per cell (x right, z down) and the cells joined to both a source and the sink."""
    lab, _ = label(mask)
    both = np.intersect1d(np.unique(lab[source & mask]), np.unique(lab[sink & mask]))
    live = np.isin(lab, both[both > 0])
    if not live.any():
        raise ValueError("no water joins a source to the sink")
    idx = np.full(mask.shape, -1)
    idx[live] = np.arange(live.sum())
    n = int(live.sum())
    fixed = (source | sink) & live
    rows, cols, vals = [], [], []
    diag = np.zeros(n)
    for dy, dx in STEPS:
        nb = np.roll(idx, (-dy, -dx), (0, 1))
        edge = np.zeros_like(live)
        edge[(0 if dy >= 0 else 1):(-1 if dy > 0 else None), (0 if dx >= 0 else 1):(-1 if dx > 0 else None)] = True
        ok = live & edge & (nb >= 0) & ~fixed  # a missing neighbour is a shore: no flow across it
        rows.append(idx[ok]), cols.append(nb[ok]), vals.append(np.full(ok.sum(), -1.0))
        np.add.at(diag, idx[ok], 1.0)
    diag[idx[fixed]] = 1.0
    diag[diag == 0] = 1.0
    r = np.concatenate([*rows, np.arange(n)])
    c = np.concatenate([*cols, np.arange(n)])
    a = coo_matrix((np.concatenate([*vals, diag]), (r, c)), shape=(n, n)).tocsr()
    b = np.zeros(n)
    b[idx[source & live]] = 1.0
    phi = np.zeros(mask.shape)
    phi[live] = spsolve(a, b)
    # velocity = minus the gradient: the mean of the two face fluxes (0 through a shore)
    out = []
    for axis in (1, 0):
        up = np.roll(phi, -1, axis)
        ok = live & np.roll(live, -1, axis)
        last = [slice(None)] * 2
        last[axis] = -1
        ok[tuple(last)] = False
        f = np.where(ok, phi - up, 0.0)
        out.append((f + np.roll(f, 1, axis)) / 2)
    return out[0], out[1], live


def shape_speed(vx, vz, live):
    """Direction kept; speed compressed so narrow gaps do not race and wide reaches still move."""
    sp = np.hypot(vx, vz)
    ref = np.median(sp[live])
    s = (sp / ref) / (1 + sp / ref)  # 0 still .. 0.5 typical .. <1 in the narrows
    k = np.where(sp > 0, s / np.maximum(sp, 1e-12), 0)
    return vx * k, vz * k


def spread(v, live, mask, sigma=1.5):
    """Light smoothing within the river, carried a little way past the shore for texture filtering."""
    w = gaussian_filter(live.astype(float), sigma)
    s = gaussian_filter(np.where(live, v, 0), sigma) / np.maximum(w, 1e-3)
    i = distance_transform_edt(~live, return_distances=False, return_indices=True)
    d = distance_transform_edt(~live)
    out = np.where(live, s, s[tuple(i)])
    return np.where((d < 12) & (live | ~mask), out, 0)


def path_dist(path, X, Z):
    d = np.full(X.shape, np.inf)
    for (ax, az), (bx, bz) in zip(path[:-1], path[1:]):
        vx, vz = bx - ax, bz - az
        t = np.clip(((X - ax) * vx + (Z - az) * vz) / (vx * vx + vz * vz), 0, 1)
        d = np.minimum(d, np.hypot(X - (ax + t * vx), Z - (az + t * vz)))
    return d


def load(name):
    a = np.asarray(Image.open(TERRAIN / f"{name}-water.png"))
    a = a if a.ndim == 2 else a[..., 0]
    n = a.shape[0]
    t = json.loads((ROOT / f"content/battles/{name}/battle.json").read_text())["terrain"]
    c = (np.arange(n) + 0.5) / n * 2 * HALF - HALF
    X, Z = np.meshgrid(c, c)
    river = a > 128
    mask = river.copy()
    han = t["river"]
    # (the ends are picked in the river proper, not in a pool on a sandbar)
    lab, _ = label(river)
    trunk = lab == 1 + np.argmax(np.bincount(lab.ravel())[1:])
    def end(p):
        """The river's whole width where it meets the map edge near `p`, else a disc round `p`."""
        d = np.where(trunk, np.hypot(X - p[0], Z - p[1]), np.inf)
        at_edge = trunk & (np.maximum(abs(X), abs(Z)) > np.maximum(abs(X), abs(Z))[trunk].max() - 0.6) & (d < 30)
        return at_edge if at_edge.any() else d < max(d.min() + 1, 4)

    source, sink = end(han[0]), end(han[-1])
    for tr in t.get("tributaries", []):
        # a moat (its two ends lie close together for its length) is not a stream
        p = np.array(tr["path"], float)
        length = np.hypot(*np.diff(p, axis=0).T).sum()
        if np.hypot(*(p[0] - p[-1])) < 0.5 * length:
            continue
        m = path_dist(tr["path"], X, Z) < tr["width"] / 2
        mask |= m
        source |= m & (np.hypot(X - p[0][0], Z - p[0][1]) < tr["width"])
    return mask, source, sink, river, X, Z, han


def build(name):
    mask, source, sink, *_ = load(name)
    vx, vz, live = solve(mask, source, sink)
    vx, vz = shape_speed(vx, vz, live)
    return spread(vx, live, mask), spread(vz, live, mask), live


def main(name="xiangyang"):
    vx, vz, live = build(name)
    rgb = np.stack([vx, vz, np.zeros_like(vx)], -1)
    out = TERRAIN / f"{name}-flow.png"
    Image.fromarray(np.clip(np.round(128 + 127 * rgb), 0, 255).astype(np.uint8)).save(out, optimize=True)
    print(out.relative_to(ROOT), f"{out.stat().st_size // 1024} KB, {live.mean():.1%} of the map flows")


if __name__ == "__main__":
    main(*sys.argv[1:])
