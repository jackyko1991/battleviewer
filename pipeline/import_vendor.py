"""
Turn third-party CC0 sources in assets-src/vendor/ into raw .glb models for normalize_assets.py,
headless in Blender:

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P pipeline/import_vendor.py   (pixi run vendor)

Sources (all CC0, see assets-src/vendor/quaternius/License.txt and content/credits.json):
  Quaternius "Textured LowPoly Trees" (quaternius.itch.io/textured-lowpoly-trees): Pine_2, Pine_3,
  Tree_1, Tree_10 and their bark/leaf textures. The FBX files do not link their textures, so they
  are attached here; leaves are alpha-cut, double-sided cards.

The Quaternius horse (poly.pizza/m/qvTrSG9pZF) is not converted here: make_assets.py builds the
horse archer (cavalry_mongol) on it.
"""

import os

import bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
VENDOR = os.path.join(ROOT, 'assets-src', 'vendor', 'quaternius')
RAW = os.path.join(ROOT, 'assets-src', 'raw')

# raw model name: (source FBX, leaf texture)
TREES = {
    'tree_pine_q2': ('Pine_2.fbx', 'Pine_Leaves.png'),
    'tree_pine_q3': ('Pine_3.fbx', 'Pine_Leaves.png'),
    'tree_broad_q1': ('Tree_1.fbx', 'Tree_Leaves.png'),
    'tree_broad_q10': ('Tree_10.fbx', 'Tree_Leaves.png'),
}


def textured(m, image_file, cutout):
    """Rebuild material m as Principled BSDF with an image texture (alpha-cut for leaf cards)."""
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = bpy.data.images.load(os.path.join(VENDOR, image_file), check_existing=True)
    bsdf.inputs['Roughness'].default_value = 0.9
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    if cutout:
        # the glTF exporter writes alphaMode MASK for alpha passed through a "greater than" node
        gt = nt.nodes.new('ShaderNodeMath')
        gt.operation = 'GREATER_THAN'
        gt.inputs[1].default_value = 0.5
        nt.links.new(tex.outputs['Alpha'], gt.inputs[0])
        nt.links.new(gt.outputs['Value'], bsdf.inputs['Alpha'])
        m.use_backface_culling = False


def convert_tree(name, fbx, leaves):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=os.path.join(VENDOR, fbx))
    for o in bpy.context.scene.objects:
        if o.type != 'MESH':
            continue
        for slot in o.material_slots:
            m = slot.material
            if m is None:
                continue
            if m.name.startswith('Bark'):
                textured(m, 'Tree_Bark.jpg', False)
            else:
                textured(m, leaves, True)
    os.makedirs(RAW, exist_ok=True)
    path = os.path.join(RAW, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=True, export_image_format='AUTO')
    tris = sum(len(p.vertices) - 2 for o in bpy.context.scene.objects if o.type == 'MESH' for p in o.data.polygons)
    print(f'{name:16} {tris:6d} tris  {os.path.getsize(path) / 1e3:7.1f} kB  -> {path}')


def main():
    for name, (fbx, leaves) in TREES.items():
        convert_tree(name, fbx, leaves)


if __name__ == '__main__':
    main()
