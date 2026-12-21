"""
Normalise raw .glb models for the battle viewer, headless in Blender:

    blender -b -P pipeline/normalize_assets.py            (or: pixi run assets)
    blender -b -P pipeline/normalize_assets.py -- --only tree_pine

For every assets-src/raw/<name>.glb it:
  1. imports the model into an empty scene and applies all transforms;
  2. turns it to face +Z in glTF (-Y in Blender), using assets-src/raw/overrides.json for
     models authored facing another way ({"ship_junk": {"rotate_deg": 90}});
  3. scales it to the category's target height (game units, see CATEGORIES);
  4. centres it on X/Z and sets its lowest vertex on the ground (Y = 0);
  5. decimates it if it is over the category's triangle budget, and makes every material matte, non-metal;
  6. shrinks embedded textures to the category's maximum size;
  7. exports Draco-compressed .glb to app/public/assets/models/<name>.glb.

It then prints a before/after table and writes app/public/assets/models/manifest.json, which the
app reads to decide which models exist (anything missing falls back to procedural geometry).
The category comes from the file name's first word: infantry_*, cavalry_*, tree_*, ship_*,
tower_*, house_*, trebuchet_*, tent_*, bridge_* (e.g. tree_pine.glb, house_song.glb, ship_junk.glb).
"""

import json
import os
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
RAW = os.path.join(ROOT, 'assets-src', 'raw')
OUT = os.path.join(ROOT, 'app', 'public', 'assets', 'models')
BUDGET_MB = 15.0  # per-battle payload budget for all models together

# category: target height (game units), triangle budget, max texture size
CATEGORIES = {
    'infantry': (1.8, 800, 512),
    'cavalry': (2.5, 1800, 512),  # horse + rider: decimating the Quaternius horse tears it apart
    'tree': (6.0, 1400, 512),
    'ship': (8.0, 1500, 1024),
    'tower': (10.0, 6000, 1024),  # gate towers: few per city, the roofs need the detail
    'house': (4.5, 1500, 1024),
    'trebuchet': (4.5, 1500, 1024),
    'tent': (3.0, 1000, 512),
    'bridge': (2.5, 3000, 1024),
}


def category(name):
    key = name.split('_')[0].lower()
    if key == 'watchtower':
        key = 'tower'
    if key not in CATEGORIES:
        raise ValueError(f'{name}: unknown category {key!r}; name files like tree_pine.glb ({", ".join(CATEGORIES)})')
    return key


def mesh_objects():
    return [o for o in bpy.context.scene.objects if o.type == 'MESH']


def triangles(objs):
    n = 0
    for o in objs:
        for p in o.data.polygons:
            n += len(p.vertices) - 2
    return n


def world_bounds(objs):
    lo = Vector((float('inf'),) * 3)
    hi = Vector((float('-inf'),) * 3)
    for o in objs:
        for v in o.data.vertices:
            w = o.matrix_world @ v.co
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    return lo, hi


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def apply_transforms(objs):
    """Bake each object's world transform into its mesh, so the export has identity nodes."""
    for o in objs:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = Matrix.Identity(4)
        o.data.transform(mw)
    # drop empties and other non-mesh objects (armatures are not supported: static props only)
    for o in list(bpy.context.scene.objects):
        if o.type != 'MESH':
            bpy.data.objects.remove(o, do_unlink=True)


def transform_all(objs, m):
    for o in objs:
        o.data.transform(m)
        o.data.update()


def decimate(objs, budget):
    total = triangles(objs)
    if total <= budget:
        return
    ratio = max(0.02, budget / total * 0.97)
    for o in objs:
        bpy.context.view_layer.objects.active = o
        mod = o.modifiers.new('decimate', 'DECIMATE')
        mod.decimate_type = 'COLLAPSE'
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)


def triangulate(objs):
    for o in objs:
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        bm.to_mesh(o.data)
        bm.free()


def matte(min_rough=0.85):
    """Nothing in the battle is polished metal: AI generators (TRELLIS) often export metallic = 1, which
    renders near-black without a reflection map. Force every material non-metallic and matte."""
    for m in bpy.data.materials:
        if not m.use_nodes:
            continue
        for n in m.node_tree.nodes:
            if n.type != 'BSDF_PRINCIPLED':
                continue
            for key, value in (('Metallic', 0.0), ('Roughness', None)):
                inp = n.inputs[key]
                for link in list(inp.links):
                    m.node_tree.links.remove(link)
                inp.default_value = value if value is not None else max(min_rough, inp.default_value)


def shrink_textures(max_px):
    for img in bpy.data.images:
        w, h = img.size
        if w > max_px or h > max_px:
            s = max_px / max(w, h)
            img.scale(max(1, round(w * s)), max(1, round(h * s)))
            img.pack()


def process(path, overrides):
    name = os.path.splitext(os.path.basename(path))[0]
    cat = category(name)
    height, budget, tex = CATEGORIES[cat]
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=path)
    objs = mesh_objects()
    if not objs:
        raise ValueError(f'{name}: no meshes')
    apply_transforms(objs)
    tris_before = triangles(objs)

    # orientation: glTF +Z (forward) is Blender -Y; authors' "forward" fixed per model in overrides.json
    rot = overrides.get(name, {}).get('rotate_deg', 0)
    if rot:
        transform_all(objs, Matrix.Rotation(rot * 3.14159265 / 180, 4, 'Z'))

    # scale to the category height (Blender Z is up)
    lo, hi = world_bounds(objs)
    h = hi.z - lo.z
    if h <= 0:
        raise ValueError(f'{name}: flat model')
    # figures modelled in metres keep their size ({"infantry_song": {"keep_scale": true}})
    if not overrides.get(name, {}).get('keep_scale'):
        transform_all(objs, Matrix.Scale(height / h, 4))

    # pivot: centred on X/Y (glTF X/Z), lowest vertex on the ground
    lo, hi = world_bounds(objs)
    transform_all(objs, Matrix.Translation(Vector((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z))))

    decimate(objs, budget)
    triangulate(objs)
    matte()
    shrink_textures(tex)
    tris_after = triangles(objs)
    lo, hi = world_bounds(objs)

    os.makedirs(OUT, exist_ok=True)
    out = os.path.join(OUT, name + '.glb')
    bpy.ops.export_scene.gltf(
        filepath=out,
        export_format='GLB',
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='AUTO',
        export_draco_mesh_compression_enable=True,
        export_draco_mesh_compression_level=7,
    )
    return {
        'name': name,
        'category': cat,
        'height': round(hi.z - lo.z, 3),
        'footprint': [round(hi.x - lo.x, 3), round(hi.y - lo.y, 3)],
        'tris_before': tris_before,
        'tris_after': tris_after,
        'bytes_before': os.path.getsize(path),
        'bytes_after': os.path.getsize(out),
    }


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    only = argv[argv.index('--only') + 1] if '--only' in argv else None
    if not os.path.isdir(RAW):
        print(f'no {RAW}: put raw .glb models there (see this script\'s header)')
        return 1
    ov_path = os.path.join(RAW, 'overrides.json')
    overrides = json.load(open(ov_path)) if os.path.exists(ov_path) else {}
    files = sorted(f for f in os.listdir(RAW) if f.lower().endswith('.glb'))
    if only:
        files = [f for f in files if os.path.splitext(f)[0] == only]
    rows, failed = [], []
    for f in files:
        try:
            rows.append(process(os.path.join(RAW, f), overrides))
        except Exception as e:  # keep going; report at the end
            failed.append((f, str(e)))

    # manifest: what the app may load (merge with models processed earlier when --only is used)
    man_path = os.path.join(OUT, 'manifest.json')
    manifest = json.load(open(man_path)) if (only and os.path.exists(man_path)) else {}
    for r in rows:
        manifest[r['name']] = {k: r[k] for k in ('category', 'height', 'footprint', 'tris_after', 'bytes_after')}
    for n in list(manifest):
        if not os.path.exists(os.path.join(OUT, n + '.glb')):
            del manifest[n]
    os.makedirs(OUT, exist_ok=True)
    with open(man_path, 'w') as fh:
        json.dump(manifest, fh, indent=2, sort_keys=True)

    mb = lambda b: f'{b / 1e6:7.2f}'
    print(f"\n{'model':28} {'cat':10} {'tris':>7} -> {'tris':>6} {'MB':>7} -> {'MB':>6}")
    for r in rows:
        print(f"{r['name']:28} {r['category']:10} {r['tris_before']:7d} -> {r['tris_after']:6d} {mb(r['bytes_before'])} -> {mb(r['bytes_after'])}")
    total = sum(os.path.getsize(os.path.join(OUT, n + '.glb')) for n in manifest)
    print(f'\n{len(manifest)} models, {total / 1e6:.2f} MB in total (budget {BUDGET_MB} MB)')
    for f, e in failed:
        print(f'FAILED {f}: {e}')
    if total > BUDGET_MB * 1e6:
        print('OVER BUDGET')
        return 2
    return 1 if failed else 0


if __name__ == '__main__':
    code = main()
    sys.exit(code)
