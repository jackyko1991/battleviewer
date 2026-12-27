"""Checks on the river current (build_flow.py). Run: pixi run flow-test"""

import sys
from pathlib import Path

import numpy as np
from scipy.ndimage import binary_dilation, distance_transform_edt, gaussian_filter, label

sys.path.insert(0, str(Path(__file__).parent))
import build_flow as bf  # noqa: E402


def test_split():
    """A straight west-east channel with an island: both arms run east, and nothing crosses a shore."""
    m = np.zeros((40, 120), bool)
    m[5:35] = True
    m[15:22, 50:75] = False
    src, snk = np.zeros_like(m), np.zeros_like(m)
    src[:, 0], snk[:, -1] = True, True
    vx, vz, live = bf.solve(m, src, snk)
    assert (vx[5:15, 55:70] > 0).all() and (vx[22:35, 55:70] > 0).all()
    assert abs(vz[5, 60]) < abs(vx[5, 60]) * 0.2
    flux = vx.sum(0)
    assert np.allclose(flux[5:-5], flux[20], rtol=0.05), "flow is not conserved"
    assert (vx[~m] == 0).all() and (vz[~m] == 0).all(), "flow on land"


def downstream(han, X, Z):
    """Unit tangent of the nearest stretch of the river path (its points run downstream)."""
    best = np.full(X.shape, np.inf)
    tx, tz = np.zeros(X.shape), np.zeros(X.shape)
    for a, b in zip(han[:-1], han[1:]):
        d = bf.path_dist([a, b], X, Z)
        L = np.hypot(b[0] - a[0], b[1] - a[1])
        c = d < best
        best = np.where(c, d, best)
        tx, tz = np.where(c, (b[0] - a[0]) / L, tx), np.where(c, (b[1] - a[1]) / L, tz)
    return tx, tz, best


def test_battle(name="xiangyang"):
    mask, source, sink, river, X, Z, han = bf.load(name)
    vx, vz, live = bf.build(name)
    sp = np.hypot(vx, vz)
    tx, tz, dist = downstream(han, X, Z)
    along = vx * tx + vz * tz
    ends = binary_dilation(source | sink, iterations=12)

    main = live & river & (dist < 1.0) & ~ends
    back = (along[main] <= 0).mean()
    dead = (sp[main] < 0.05).mean()
    print(f"main channel: {main.sum()} cells, {back:.2%} against the path, {dead:.2%} still")
    assert back < 0.01 and dead < 0.01

    # every island in the Han: the water on its left and on its right both run downstream
    land, k = label(~mask)
    edge = set(np.unique(np.r_[land[0], land[-1], land[:, 0], land[:, -1]]))
    n = 0
    for i in range(1, k + 1):
        isl = land == i
        if i in edge or isl.sum() < 25 or dist[isl].min() > 6:
            continue
        ring = binary_dilation(isl, iterations=6) & live & ~ends
        if ring.sum() < 20:
            continue
        cx, cz = X[isl].mean(), Z[isl].mean()
        # the local stream direction: down the current averaged round the island
        gx, gz = vx[ring].mean(), vz[ring].mean()
        g = np.hypot(gx, gz)
        side = (X - cx) * -gz + (Z - cz) * gx
        both = [float((vx[s] * gx + vz[s] * gz).mean() / g) for s in (ring & (side > 0), ring & (side < 0)) if s.sum() > 5]
        with_path = float(along[ring].mean())
        print(f"island at ({cx:.0f}, {cz:.0f}), {isl.sum()} cells: sides {[round(b, 2) for b in both]}, along path {with_path:.2f}")
        assert len(both) == 2 and min(both) > 0, "an arm of the river runs upstream"
        n += 1
    assert n > 0

    # banks: just off the shore the current runs along it. The bank's direction comes from the smoothed
    # shore distance: the mask's own edge is stair-stepped, so its pixel normals are noise
    d = gaussian_filter(distance_transform_edt(mask) - distance_transform_edt(~mask), 3)
    nz, nx = np.gradient(-d)
    shore = live & (d > 2) & (d < 5) & ~ends & (sp > 0.1)
    into = ((vx * nx + vz * nz) / np.maximum(sp * np.hypot(nx, nz), 1e-9))[shore]
    # (the traced bank is ragged: water does run against the small headlands and out of the coves, so
    # single cells vary; along the whole shore the two must cancel. test_split checks the walls exactly)
    print(f"shore: mean {into.mean():+.3f} of the current heads into the bank, typical cell {np.median(abs(into)):.2f}")
    assert abs(into.mean()) < 0.03 and np.median(abs(into)) < 0.25


if __name__ == "__main__":
    test_split()
    test_battle()
    print("ok")
