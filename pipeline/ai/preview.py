"""
Contact sheet of a model from four sides, headless in Blender, to compare generated results:

    pixi run ai-preview assets-src/ai/tower_gate_song/trellis-s0.glb
      -> assets-src/ai/tower_gate_song/trellis-s0.preview.png

Front, right, back and a three-quarter view from above, with textures, flat studio light and
the triangle count in the file name's log line.
"""

import math
import os
import sys

import bpy
from mathutils import Vector

SIZE = 512


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if not argv:
        sys.exit(__doc__)
    path = os.path.abspath(argv[0])
    out = os.path.splitext(path)[0] + '.preview.png'

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    tris = sum(len(p.vertices) - 2 for o in meshes for p in o.data.polygons)
    lo = Vector((math.inf,) * 3)
    hi = Vector((-math.inf,) * 3)
    for o in meshes:
        for c in o.bound_box:
            w = o.matrix_world @ Vector(c)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
    centre = (lo + hi) / 2
    radius = (hi - lo).length / 2

    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'TEXTURE'
    scene.display.shading.show_cavity = True
    scene.render.resolution_x = scene.render.resolution_y = SIZE
    scene.render.film_transparent = False
    world = bpy.data.worlds.new('w')
    scene.world = world
    scene.display.shading.background_type = 'VIEWPORT'
    scene.display.shading.background_color = (0.93, 0.91, 0.86)

    cam_data = bpy.data.cameras.new('cam')
    cam_data.type = 'ORTHO'
    cam_data.ortho_scale = radius * 2.1
    cam = bpy.data.objects.new('cam', cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam

    # glTF forward (+Z) is Blender -Y: "front" looks at the model from -Y
    views = [('front', 0, 0), ('right', 90, 0), ('back', 180, 0), ('three-quarter', 35, 30)]
    tiles = []
    for name, yaw, pitch in views:
        a, p = math.radians(yaw), math.radians(pitch)
        d = Vector((math.sin(a) * math.cos(p), -math.cos(a) * math.cos(p), math.sin(p)))
        cam.location = centre + d * radius * 4
        cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
        tile = f'{out}.{name}.png'
        scene.render.filepath = tile
        bpy.ops.render.render(write_still=True)
        tiles.append(tile)

    sheet = bpy.data.images.new('sheet', SIZE * len(tiles), SIZE)
    px = [0.0] * (SIZE * len(tiles) * SIZE * 4)
    for i, t in enumerate(tiles):
        img = bpy.data.images.load(t)
        src = list(img.pixels)
        for y in range(SIZE):
            row = (y * SIZE * len(tiles) + i * SIZE) * 4
            px[row:row + SIZE * 4] = src[y * SIZE * 4:(y + 1) * SIZE * 4]
        os.remove(t)
    sheet.pixels = px
    sheet.filepath_raw = out
    sheet.file_format = 'PNG'
    sheet.save()
    print(f'{out}  ({tris} triangles, {os.path.getsize(path) / 1e6:.1f} MB)')


main()
