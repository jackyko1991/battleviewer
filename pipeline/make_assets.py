"""
Build the project's own low-poly models procedurally in Blender (so they are ours: CC0, no
downloads), headless:

    /Applications/Blender.app/Contents/MacOS/Blender -b -P pipeline/make_assets.py   (pixi run make-assets)
    ... -- --only house_song

Each builder makes one model in an empty scene, with Blender Z up and the model's front facing
-Y (glTF +Z), and exports it to assets-src/raw/<name>.glb. Then run normalize_assets.py
(pixi run assets) to scale, centre, check budgets and export the Draco files the app loads.

Style: faceted low-poly with flat colours (Principled BSDF base colour + roughness), sized in
metres; period references in each builder's docstring.
"""

import math
import os
import sys

import json

import bpy
import bmesh
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
RAW = os.path.join(ROOT, 'assets-src', 'raw')


# ---------------------------------------------------------------- helpers

def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


_mats = {}


def mat(name, hex_color, rough=0.85, metal=0.0):
    key = (name, hex_color)
    if key in _mats and _mats[key].name in bpy.data.materials:
        return _mats[key]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    h = hex_color.lstrip('#')
    rgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    bsdf.inputs['Base Color'].default_value = (*lin, 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    _mats[key] = m
    return m


def obj_from_bmesh(name, bm, material):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = False
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    o.data.materials.append(material)
    return o


def box(name, sx, sy, sz, x=0, y=0, z=0, material=None):
    """Box with its base at z."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=bm.verts)
    bmesh.ops.translate(bm, vec=(x, y, z + sz / 2), verts=bm.verts)
    return obj_from_bmesh(name, bm, material)


def cylinder(name, r1, r2, h, x=0, y=0, z=0, seg=8, material=None, axis='Z'):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r1, radius2=r2, depth=h)
    bmesh.ops.translate(bm, vec=(0, 0, h / 2), verts=bm.verts)
    if axis == 'X':
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=__import__('mathutils').Matrix.Rotation(math.pi / 2, 3, 'Y'))
    elif axis == 'Y':
        bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=__import__('mathutils').Matrix.Rotation(-math.pi / 2, 3, 'X'))
    bmesh.ops.translate(bm, vec=(x, y, z), verts=bm.verts)
    return obj_from_bmesh(name, bm, material)


def poly_mesh(name, verts, faces, material, orient='up'):
    """
    Mesh from explicit faces. orient: 'up' (open shells such as roofs: every face points up, so
    nothing is culled from above), 'closed' (a closed solid: consistent outward normals), 'out'
    (an open band round a vertical axis, e.g. a hull strake: faces point away from the X=0 plane).
    """
    bm = bmesh.new()
    vs = [bm.verts.new(v) for v in verts]
    for f in faces:
        bm.faces.new([vs[i] for i in f])
    bm.normal_update()
    if orient == 'closed':
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    else:
        for f in bm.faces:
            c = f.calc_center_median()
            if (orient == 'up' and f.normal.z < 0) or (orient == 'out' and f.normal.x * c.x < 0):
                f.normal_flip()
    return obj_from_bmesh(name, bm, material)


def _align(bm, p0, p1):
    """Turn a +Z-pointing primitive (base at the origin) to run from p0 to p1."""
    d = Vector(p1) - Vector(p0)
    q = Vector((0, 0, 1)).rotation_difference(d.normalized())
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=q.to_matrix())
    bmesh.ops.translate(bm, vec=Vector(p0), verts=bm.verts)


def beam(name, p0, p1, w, d, material):
    """Square-section timber (w x d) from p0 to p1."""
    L = (Vector(p1) - Vector(p0)).length
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=(w, d, L), verts=bm.verts)
    bmesh.ops.translate(bm, vec=(0, 0, L / 2), verts=bm.verts)
    _align(bm, p0, p1)
    return obj_from_bmesh(name, bm, material)


def rod(name, p0, p1, r0, r1=None, material=None, seg=6):
    """Round (or tapered, r0 -> r1) rod from p0 to p1."""
    L = (Vector(p1) - Vector(p0)).length
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r0, radius2=r0 if r1 is None else r1, depth=L)
    bmesh.ops.translate(bm, vec=(0, 0, L / 2), verts=bm.verts)
    _align(bm, p0, p1)
    return obj_from_bmesh(name, bm, material)


def ball(name, r, x=0, y=0, z=0, material=None, u=8, v=5, sz=1.0):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=r)
    bmesh.ops.scale(bm, vec=(1, 1, sz), verts=bm.verts)
    bmesh.ops.translate(bm, vec=(x, y, z), verts=bm.verts)
    return obj_from_bmesh(name, bm, material)


def jitter(o, amount, seed):
    """Small deterministic vertex noise so cones and crowns are not machine-perfect."""
    for i, v in enumerate(o.data.vertices):
        s = math.sin((i + 1) * 12.9898 + seed * 78.233) * 43758.5453
        t = math.sin((i + 1) * 39.3468 + seed * 11.135) * 24634.6345
        v.co.x += ((s - math.floor(s)) - 0.5) * amount
        v.co.y += ((t - math.floor(t)) - 0.5) * amount


def export(name):
    os.makedirs(RAW, exist_ok=True)
    path = os.path.join(RAW, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=True)
    return path


# ---------------------------------------------------------------- builders

def tree_pine():
    """Masson pine (馬尾松), the common conifer of the Han valley hills: a stepped crown on a short trunk."""
    bark = mat('bark', '#5a4030', 0.95)
    needles = mat('needles', '#3e5a35', 0.9)
    cylinder('trunk', 0.22, 0.16, 1.6, material=bark, seg=6)
    for i, (r, h, z) in enumerate([(2.0, 2.6, 1.0), (1.55, 2.3, 2.3), (1.05, 2.0, 3.6)]):
        c = cylinder(f'crown{i}', r, 0.0, h, z=z, material=needles, seg=8)
        jitter(c, 0.35, i + 1)


def house_song():
    """
    A Southern Song town house: rammed-earth/plaster walls on a low stone plinth, dark timber posts
    under a deep eave, and a grey-tiled hip-and-gable roof (歇山) with gently upturned corners
    (cf. 清明上河圖 street houses; 營造法式 proportions simplified).
    """
    stone = mat('plinth', '#8c867b', 0.9)
    plaster = mat('plaster', '#cdbfa5', 0.92)
    timber = mat('timber', '#5a2e22', 0.8)
    tile = mat('tile', '#4e4b48', 0.75)
    W, D = 4.6, 3.6  # wall footprint
    box('plinth', W + 0.8, D + 0.8, 0.3, material=stone)
    box('walls', W, D, 2.2, z=0.3, material=plaster)
    # posts along the front (−Y) under the eave, and at the back corners
    for k in range(5):
        x = -W / 2 + k * W / 4
        cylinder(f'post{k}', 0.11, 0.1, 2.25, x=x, y=-D / 2 - 0.35, z=0.3, material=timber, seg=6)
    box('lintel', W + 0.3, 0.2, 0.22, y=-D / 2 - 0.35, z=2.45, material=timber)
    # roof: eave rectangle with upturned corners, a ridge, and small gables (hip-and-gable)
    ex, ey, ez = W / 2 + 0.75, D / 2 + 0.85, 2.55
    lift = 0.32
    rz = 4.25
    rx = W / 2 - 0.5
    gz = 3.55  # where the hip turns into the little gable
    v = [
        (-ex, -ey, ez + lift), (0, -ey - 0.05, ez), (ex, -ey, ez + lift),   # 0..2 front eave
        (ex, ey, ez + lift), (0, ey + 0.05, ez), (-ex, ey, ez + lift),      # 3..5 back eave
        (-rx, 0, rz), (rx, 0, rz),                                           # 6, 7 ridge
        (-rx, -0.7, gz), (rx, -0.7, gz), (rx, 0.7, gz), (-rx, 0.7, gz),      # 8..11 gable feet
    ]
    f = [
        (0, 1, 9, 8), (1, 2, 9), (8, 9, 7, 6),            # front slope
        (3, 4, 11, 10), (4, 5, 11), (10, 11, 6, 7),       # back slope
        (2, 3, 10, 9), (5, 0, 8, 11),                     # hips
        (9, 10, 7), (11, 8, 6),                           # little gables
    ]
    poly_mesh('roof', v, f, tile)
    box('ridge', 2 * rx + 0.5, 0.22, 0.22, z=rz - 0.06, material=tile)


# Figures. Materials whose name starts with "faction" are tinted per instance with the side's
# colour in the app; everything else keeps its own colour. Figures keep their true size in metres
# (normalize_assets keep_scale), so infantry, riders and horses stay in proportion.

def infantry_song():
    """
    Song spearman (槍手): iron helmet with a leather neck guard and red tassel, lamellar shoulder
    plates over a coloured war coat, the tall Song infantry shield (旁牌) and a 2.9 m spear
    (cf. 武經總要 器圖).
    """
    coat = mat('faction_coat', '#ffffff', 0.9)
    shield_m = mat('faction_shield', '#ffffff', 0.8)
    trousers = mat('trousers', '#3a3028', 0.95)
    boot = mat('boot', '#2b2420', 0.9)
    iron = mat('iron', '#57534b', 0.55, 0.4)
    leather = mat('leather', '#5b4630', 0.85)
    skin = mat('skin', '#c49a74', 0.8)
    shaft = mat('shaft', '#6e5132', 0.8)
    steel = mat('steel', '#b8b4a8', 0.4, 0.6)
    tassel = mat('tassel', '#9b2a20', 0.9)
    for sx in (-0.11, 0.11):
        beam(f'leg{sx}', (sx, 0, 0.1), (sx, 0, 0.8), 0.13, 0.15, trousers)
        box(f'boot{sx}', 0.14, 0.24, 0.12, x=sx, y=-0.03, material=boot)
    rod('skirt', (0, 0, 0.55), (0, 0, 1.02), 0.27, 0.21, coat, seg=8)
    rod('torso', (0, 0, 1.0), (0, 0, 1.45), 0.2, 0.24, coat, seg=8)
    box('pauldrons', 0.6, 0.24, 0.1, z=1.38, material=iron)
    rod('belt', (0, 0, 0.98), (0, 0, 1.04), 0.225, material=leather, seg=8)
    ball('head', 0.11, z=1.58, material=skin, u=8, v=5)
    rod('neckguard', (0, 0, 1.47), (0, 0, 1.62), 0.17, 0.13, leather, seg=8)
    rod('helmet', (0, 0, 1.6), (0, 0, 1.78), 0.135, 0.04, iron, seg=8)
    rod('tassel', (0, 0, 1.77), (0, 0, 1.86), 0.05, 0.0, tassel, seg=5)
    beam('arm_r', (0.27, 0, 1.4), (0.3, -0.16, 1.05), 0.09, 0.09, coat)
    beam('arm_l', (-0.27, 0, 1.4), (-0.3, -0.24, 1.1), 0.09, 0.09, coat)
    rod('spear', (0.3, -0.16, 0.05), (0.3, -0.16, 2.75), 0.02, material=shaft, seg=4)
    rod('spearhead', (0.3, -0.16, 2.75), (0.3, -0.16, 2.95), 0.04, 0.0, steel, seg=4)
    beam('shield', (-0.34, -0.32, 0.45), (-0.34, -0.32, 1.38), 0.52, 0.05, shield_m)
    box('boss', 0.18, 0.04, 0.18, x=-0.34, y=-0.36, z=0.85, material=iron)


def infantry_mongol():
    """
    Mongol (or Han auxiliary) foot archer of the Yuan army: long belted deel, tall boots, iron
    helmet with a fur brim and leather neck flap, composite recurve bow in the left hand and a
    quiver at the right hip (cf. 蒙古襲來繪詞, Rashid al-Din's Jami al-tawarikh miniatures).
    """
    deel = mat('faction_deel', '#ffffff', 0.9)
    trousers = mat('trousers', '#4a3b2c', 0.95)
    boot = mat('boot', '#3b2a1e', 0.85)
    sash = mat('sash', '#7a5a2a', 0.85)
    iron = mat('iron', '#57534b', 0.55, 0.4)
    fur = mat('fur', '#6b5238', 1.0)
    leather = mat('leather', '#5b4630', 0.85)
    skin = mat('skin', '#b48a64', 0.8)
    bow_m = mat('bow', '#4a3020', 0.6)
    string = mat('string', '#d8cfb8', 0.9)
    for sx in (-0.11, 0.11):
        beam(f'leg{sx}', (sx, 0, 0.3), (sx, 0, 0.6), 0.13, 0.15, trousers)
        box(f'boot{sx}', 0.15, 0.25, 0.38, x=sx, y=-0.02, material=boot)
    rod('deel', (0, 0, 0.42), (0, 0, 1.05), 0.31, 0.22, deel, seg=8)
    rod('torso', (0, 0, 1.03), (0, 0, 1.45), 0.22, 0.24, deel, seg=8)
    rod('sash', (0, 0, 1.0), (0, 0, 1.08), 0.235, material=sash, seg=8)
    ball('head', 0.11, z=1.57, material=skin)
    rod('flap', (0, 0, 1.47), (0, 0, 1.6), 0.16, 0.13, leather, seg=8)
    rod('brim', (0, 0, 1.6), (0, 0, 1.67), 0.15, material=fur, seg=8)
    rod('helmet', (0, 0, 1.66), (0, 0, 1.9), 0.12, 0.015, iron, seg=8)
    beam('arm_r', (0.27, 0, 1.4), (0.24, -0.12, 1.05), 0.09, 0.09, deel)
    beam('arm_l', (-0.27, 0, 1.4), (-0.36, -0.3, 1.25), 0.09, 0.09, deel)
    # recurve bow held upright in the left hand: limbs bend toward the archer, tips flick away
    bx, by = -0.38, -0.34
    pts = [(1.85, 0.07), (1.7, 0.1), (1.5, 0.05), (1.25, 0.0), (1.0, 0.05), (0.8, 0.1), (0.65, 0.07)]
    for i in range(len(pts) - 1):
        (z0, d0), (z1, d1) = pts[i], pts[i + 1]
        rod(f'bow{i}', (bx, by + d0, z0), (bx, by + d1, z1), 0.022, material=bow_m, seg=4)
    rod('string', (bx, by + 0.07, 1.85), (bx, by + 0.07, 0.65), 0.006, material=string, seg=3)
    rod('quiver', (0.3, 0.12, 0.62), (0.33, 0.18, 1.12), 0.07, 0.06, leather, seg=6)


VENDOR = os.path.join(ROOT, 'assets-src', 'vendor', 'quaternius')


def vendor_horse(height=1.7):
    """
    The Quaternius horse (CC0, poly.pizza/m/qvTrSG9pZF), frozen in its Idle pose as a static
    mesh, facing -Y, scaled to a steppe horse (~1.35 m at the withers, ears ~`height`), centred,
    hooves on the ground. Returns (saddle y, back height, half width of the barrel) for the rider.
    """
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(VENDOR, 'Horse.glb'))
    new = [o for o in bpy.data.objects if o not in before]
    arm = next((o for o in new if o.type == 'ARMATURE'), None)
    if arm is not None:
        act = bpy.data.actions.get('AnimalArmature|Idle')
        if act is not None:
            arm.animation_data_create()
            arm.animation_data.action = act
        bpy.context.scene.frame_set(1)
    dg = bpy.context.evaluated_depsgraph_get()
    meshes = []
    for o in new:
        if o.type != 'MESH' or not o.data.materials:  # skip rig helpers (an untextured Icosphere)
            continue
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        me.transform(o.matrix_world)
        st = bpy.data.objects.new(o.name + '_static', me)
        bpy.context.scene.collection.objects.link(st)
        meshes.append(st)
    for o in new:
        bpy.data.objects.remove(o, do_unlink=True)
    for o in meshes:
        for p in o.data.polygons:
            p.use_smooth = False
        # about half the triangles: the horse is drawn hundreds of times. Weld the seams the source
        # splits at every material edge first, or the collapse tears the head and hooves apart
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
        bm.to_mesh(o.data)
        bm.free()
        mod = o.modifiers.new('decimate', 'DECIMATE')
        mod.ratio = 0.5
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier=mod.name)
    verts = lambda: [v.co for o in meshes for v in o.data.vertices]
    xs = [v.x for v in verts()]
    ys = [v.y for v in verts()]
    if max(xs) - min(xs) > max(ys) - min(ys):  # lying along X: turn onto Y
        for o in meshes:
            o.data.transform(Matrix.Rotation(math.pi / 2, 4, 'Z'))
    vs = verts()
    zmin = min(v.z for v in vs)
    h = max(v.z for v in vs) - zmin
    yc = (min(v.y for v in vs) + max(v.y for v in vs)) / 2
    head = [v.y for v in vs if v.z > zmin + 0.8 * h]
    if sum(head) / len(head) > yc:  # head towards +Y: turn round to face -Y
        for o in meshes:
            o.data.transform(Matrix.Rotation(math.pi, 4, 'Z'))
    vs = verts()
    lo = Vector((min(v.x for v in vs), min(v.y for v in vs), min(v.z for v in vs)))
    hi = Vector((max(v.x for v in vs), max(v.y for v in vs), max(v.z for v in vs)))
    k = height / (hi.z - lo.z)
    m = Matrix.Scale(k, 4) @ Matrix.Translation(Vector((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z)))
    for o in meshes:
        o.data.transform(m)
    vs = verts()
    L = max(v.y for v in vs) - min(v.y for v in vs)
    legs = [v.y for v in vs if v.z < 0.2 * height]
    mid = (min(legs) + max(legs)) / 2  # the barrel's middle: halfway between fore and hind hooves
    back = max(v.z for v in vs if abs(v.y - mid) < 0.06 * L and abs(v.x) < 0.12)
    half = max(abs(v.x) for v in vs if back - 0.45 < v.z < back - 0.1 and abs(v.y - mid) < 0.2 * L)
    return mid, back, half


def cavalry_mongol():
    """
    Mongol horse archer: the Quaternius CC0 horse (or, without it, a faceted stand-in) with a
    coloured saddle cloth; the rider in a deel with fur-brimmed helmet, short stirrups and a
    recurve bow (placeholder rider, see the project notes on figure models).
    """
    deel = mat('faction_deel', '#ffffff', 0.9)
    cloth = mat('faction_saddlecloth', '#ffffff', 0.85)
    coat = mat('horse', '#6b4a30', 0.9)
    mane = mat('mane', '#2a201a', 1.0)
    hoof = mat('hoof', '#2b2420', 0.8)
    saddle = mat('saddle', '#4a3020', 0.7)
    boot = mat('boot', '#3b2a1e', 0.85)
    iron = mat('iron', '#57534b', 0.55, 0.4)
    fur = mat('fur', '#6b5238', 1.0)
    skin = mat('skin', '#b48a64', 0.8)
    bow_m = mat('bow', '#4a3020', 0.6)
    if os.path.exists(os.path.join(VENDOR, 'Horse.glb')):
        sy, back, half = vendor_horse()
    else:
        rod('barrel', (0, 0.55, 1.0), (0, -0.5, 1.05), 0.3, 0.32, coat, seg=8)
        ball('chest', 0.3, y=-0.52, z=1.05, material=coat, u=8, v=5)
        ball('rump', 0.3, y=0.52, z=1.02, material=coat, u=8, v=5)
        beam('neck', (0, -0.6, 1.1), (0, -0.88, 1.6), 0.2, 0.3, coat)
        beam('head', (0, -0.84, 1.66), (0, -1.2, 1.32), 0.17, 0.22, coat)
        beam('mane', (0, -0.52, 1.28), (0, -0.83, 1.72), 0.06, 0.14, mane)
        rod('tail', (0, 0.78, 1.12), (0, 0.92, 0.5), 0.07, 0.04, mane, seg=5)
        for sx in (-0.15, 0.15):
            for ly, lean in ((-0.45, -0.05), (0.45, 0.05)):
                rod(f'leg{sx}{ly}', (sx, ly, 0.95), (sx, ly + lean, 0.08), 0.06, 0.04, coat, seg=5)
                box(f'hoof{sx}{ly}', 0.1, 0.12, 0.08, x=sx, y=ly + lean, material=hoof)
        sy, back, half = -0.02, 1.33, 0.3
    # saddle cloth and rider, placed on the horse's back (the rider was drawn for a back at 1.33 m)
    before = set(bpy.context.scene.objects)
    box('saddlecloth', half * 2 + 0.12, 0.62, 0.05, y=-0.02, z=1.28, material=cloth)
    box('saddle', 0.36, 0.4, 0.1, y=-0.02, z=1.32, material=saddle)
    kx = half + 0.04  # knees just outside the barrel
    for sx in (-1, 1):
        beam(f'thigh{sx}', (0.12 * sx, 0.02, 1.48), (kx * sx, -0.2, 1.32), 0.11, 0.12, deel)
        beam(f'shin{sx}', (kx * sx, -0.2, 1.32), ((kx - 0.03) * sx, -0.06, 1.02), 0.1, 0.12, boot)
    rod('torso', (0, 0.02, 1.4), (0, 0, 1.86), 0.2, 0.22, deel, seg=8)
    ball('head', 0.1, y=-0.01, z=1.97, material=skin)
    rod('brim', (0, -0.01, 2.0), (0, -0.01, 2.06), 0.14, material=fur, seg=8)
    rod('helmet', (0, -0.01, 2.05), (0, -0.01, 2.27), 0.11, 0.015, iron, seg=8)
    beam('arm_r', (0.24, 0, 1.82), (0.2, -0.22, 1.6), 0.08, 0.08, deel)
    beam('arm_l', (-0.24, 0, 1.82), (-0.3, -0.36, 1.7), 0.08, 0.08, deel)
    bx, by = -0.32, -0.42
    pts = [(2.15, 0.06), (1.95, 0.08), (1.7, 0.0), (1.45, 0.08), (1.25, 0.06)]
    for i in range(len(pts) - 1):
        (z0, d0), (z1, d1) = pts[i], pts[i + 1]
        rod(f'bow{i}', (bx, by + d0, z0), (bx, by + d1, z1), 0.02, material=bow_m, seg=4)
    shift = Matrix.Translation(Vector((0, sy + 0.02, back - 1.33)))
    for o in bpy.context.scene.objects:
        if o not in before:
            o.data.transform(shift)


def ship_junk():
    """
    Song/Yuan river war junk (戰船), about 24 m: flat-bottomed hull with a square transom bow and
    a high stern, a coloured wale, a stern deckhouse, battened matting lug sails on two masts and
    a deep stern rudder (cf. 武經總要 戰艦 / 樓船, 清明上河圖 river craft).
    """
    wood = mat('hull', '#4e3a28', 0.85)
    deck_m = mat('deck', '#7a6248', 0.9)
    wale = mat('faction_wale', '#ffffff', 0.8)
    pennant = mat('faction_pennant', '#ffffff', 0.85)
    timber = mat('timber', '#3e2e20', 0.8)
    roof = mat('roof', '#4e4b48', 0.75)
    sail = mat('sail', '#bfa77c', 0.95)
    sail.use_backface_culling = False
    # stations from bow (-Y) to stern: (y, half beam, bottom z, gunwale z)
    st = [(-12, 1.7, 1.3, 3.1), (-8.5, 2.6, 0.35, 2.5), (-3, 3.0, 0.0, 2.2), (3, 3.0, 0.0, 2.2), (8.5, 2.7, 0.3, 2.7), (12, 2.1, 1.1, 3.7)]
    verts, faces = [], []
    for y, b, zb, zt in st:
        # gunwale, chine, bottom corner (port), then starboard mirrored
        verts += [(-b, y, zt), (-b * 0.92, y, zb + 0.55), (-b * 0.6, y, zb), (b * 0.6, y, zb), (b * 0.92, y, zb + 0.55), (b, y, zt)]
    n = 6
    for i in range(len(st) - 1):
        a, c = i * n, (i + 1) * n
        for k in range(n - 1):
            faces.append((a + k, a + k + 1, c + k + 1, c + k))
        faces.append((a + n - 1, a, c, c + n - 1))  # deck
    faces.append(tuple(range(n)))  # bow transom
    last = (len(st) - 1) * n
    faces.append(tuple(range(last, last + n)))  # stern transom
    poly_mesh('hull', verts, faces, wood, orient='closed')
    # coloured wale along each side, just below the gunwale
    for side in (-1, 1):
        wv, wf = [], []
        for y, b, zb, zt in st:
            wv += [(side * (b + 0.04), y, zt + 0.02), (side * (b * 0.99 + 0.04), y, zt - 0.45)]
        for i in range(len(st) - 1):
            wf.append((2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2))
        poly_mesh(f'wale{side}', wv, wf, wale, orient='out')
    box('deck', 5.4, 18, 0.1, y=0.2, z=2.15, material=deck_m)
    # stern deckhouse with a tiled roof
    box('house', 4.2, 4.2, 1.7, y=7.6, z=2.3, material=timber)
    poly_mesh('house_roof', [(-2.5, 5.2, 4.0), (2.5, 5.2, 4.0), (2.5, 10.0, 4.0), (-2.5, 10.0, 4.0), (0, 5.2, 4.7), (0, 10.0, 4.7)],
              [(0, 4, 5, 3), (1, 2, 5, 4), (0, 1, 4), (3, 5, 2)], roof)
    beam('rudder', (0, 12.3, 3.2), (0, 13.0, -0.6), 0.15, 1.6, timber)
    # masts and battened lug sails (fore-and-aft, in the hull's plane)
    for name, my, mh, (f0, f1, h0, h1) in (('main', -1.0, 15.0, (-3.6, 3.4, 4.2, 14.2)), ('fore', -7.0, 11.0, (-9.4, -4.6, 3.6, 10.4))):
        rod(f'{name}_mast', (0, my, 2.2), (0, my, 2.2 + mh), 0.18, 0.12, timber, seg=6)
        poly_mesh(f'{name}_sail', [(0.25, f0, h0), (0.25, f1, h0 + 0.5), (0.25, f1 - 0.6, h1), (0.25, f0 + 0.3, h1 - 0.7)], [(0, 1, 2, 3)], sail, orient='out')
        for k in range(5):
            t = (k + 0.5) / 5
            z0 = h0 + t * (h1 - 0.7 - h0)
            z1 = h0 + 0.5 + t * (h1 - h0 - 0.5)
            beam(f'{name}_batten{k}', (0.32, f0 + t * 0.3, z0), (0.32, f1 - t * 0.6, z1), 0.1, 0.1, timber)
        poly_mesh(f'{name}_pennant', [(0, my, 2.2 + mh), (0, my + 2.6, 2.2 + mh - 0.5), (0, my, 2.2 + mh - 1.0)], [(0, 1, 2)], pennant, orient='up')
    # big stern banner
    rod('banner_pole', (0, 10.6, 4.7), (0, 10.6, 9.5), 0.07, material=timber, seg=5)
    poly_mesh('banner', [(0, 10.6, 9.4), (0, 13.0, 9.2), (0, 13.0, 7.6), (0, 10.6, 7.8)], [(0, 1, 2, 3)], pennant, orient='up')
    for o in bpy.context.scene.objects:
        if o.name.endswith('pennant') or o.name == 'banner':
            o.data.materials[0].use_backface_culling = False


def trebuchet_huihui():
    """
    Counterweight trebuchet (回回砲, built for the Yuan by Ismail and Ala al-Din in 1272-73):
    a braced timber frame about 8 m long, axle at 6 m, a 9 m arm cocked with its long end down at
    the rear and the hinged counterweight box raised at the front, winch drum and sling with a stone.
    """
    wood = mat('wood', '#6b4c2e', 0.85)
    dark = mat('darkwood', '#4a3826', 0.85)
    ironm = mat('iron', '#4a4844', 0.5, 0.5)
    rope = mat('rope', '#a08a60', 0.95)
    stone = mat('stone', '#8a857a', 0.95)
    for sx in (-1.6, 1.6):
        beam(f'sill{sx}', (sx, -4, 0.2), (sx, 4, 0.2), 0.4, 0.4, dark)
        beam(f'post{sx}', (sx, 0, 0.4), (sx, 0, 6.1), 0.36, 0.36, wood)
        beam(f'front{sx}', (sx, -3.4, 0.4), (sx, -0.1, 5.9), 0.3, 0.3, wood)
        beam(f'back{sx}', (sx, 3.4, 0.4), (sx, 0.1, 5.9), 0.3, 0.3, wood)
        beam(f'brace{sx}', (sx, -1.7, 3.0), (sx, 1.7, 3.0), 0.22, 0.22, dark)
    for y in (-3.8, 0, 3.8):
        beam(f'cross{y}', (-1.9, y, 0.2), (1.9, y, 0.2), 0.36, 0.36, dark)
    beam('topcross', (-1.8, 0, 6.35), (1.8, 0, 6.35), 0.26, 0.3, dark)
    rod('axle', (-1.95, 0, 6.0), (1.95, 0, 6.0), 0.18, material=ironm, seg=8)
    # arm: long end down at the rear (+Y), short end up at the front with the counterweight
    import math as _m
    th = _m.asin((6.0 - 0.9) / 7.0)
    long_end = (0, 7.0 * _m.cos(th), 0.9)
    short_end = (0, -2.0 * _m.cos(th), 6.0 + 2.0 * _m.sin(th))
    beam('arm', short_end, long_end, 0.34, 0.4, wood)
    for t in (0.18, 0.32):
        p = [short_end[i] + (long_end[i] - short_end[i]) * t for i in range(3)]
        box(f'hoop{t}', 0.42, 0.12, 0.48, y=p[1], z=p[2] - 0.24, material=ironm)
    sy, sz = short_end[1], short_end[2]
    rod('hanger_l', (-0.5, sy, sz), (-0.6, sy, sz - 0.6), 0.05, material=ironm, seg=4)
    rod('hanger_r', (0.5, sy, sz), (0.6, sy, sz - 0.6), 0.05, material=ironm, seg=4)
    box('weight', 1.7, 1.8, 1.7, y=sy, z=sz - 2.3, material=dark)
    for k, z in enumerate((sz - 2.2, sz - 0.8)):
        box(f'band{k}', 1.76, 1.86, 0.12, y=sy, z=z, material=ironm)
    # winch drum at the rear, sling rope to a stone lying in the trough
    rod('winch', (-1.5, 3.3, 1.0), (1.5, 3.3, 1.0), 0.28, material=dark, seg=8)
    for sx in (-1.0, 1.0):
        beam(f'spoke{sx}', (sx, 3.3, 0.4), (sx, 3.3, 1.6), 0.1, 0.1, wood)
    beam('trough', (0, -2.5, 0.45), (0, 3.2, 0.45), 0.6, 0.2, dark)
    rod('sling', long_end, (0, 2.6, 0.62), 0.04, material=rope, seg=3)
    ball('stone', 0.32, y=2.4, z=0.82, material=stone, u=7, v=5)


BUILDERS = {
    'tree_pine': tree_pine,
    'house_song': house_song,
    'infantry_song': infantry_song,
    'infantry_mongol': infantry_mongol,
    'cavalry_mongol': cavalry_mongol,
    'ship_junk': ship_junk,
    'trebuchet_huihui': trebuchet_huihui,
}

# keep these at their modelled size in metres (normalize_assets would otherwise scale them to the
# category height): figures must stay in proportion to each other
KEEP_SCALE = ('infantry_song', 'infantry_mongol', 'cavalry_mongol')


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    only = argv[argv.index('--only') + 1] if '--only' in argv else None
    for name, build in BUILDERS.items():
        if only and name != only:
            continue
        reset()
        _mats.clear()
        build()
        tris = sum(len(p.vertices) - 2 for o in bpy.context.scene.objects if o.type == 'MESH' for p in o.data.polygons)
        path = export(name)
        print(f'{name:16} {tris:6d} tris  {os.path.getsize(path) / 1e3:7.1f} kB  -> {path}')
    ov_path = os.path.join(RAW, 'overrides.json')
    ov = json.load(open(ov_path)) if os.path.exists(ov_path) else {}
    for name in KEEP_SCALE:
        ov.setdefault(name, {})['keep_scale'] = True
    with open(ov_path, 'w') as fh:
        json.dump(ov, fh, indent=2, sort_keys=True)


if __name__ == '__main__':
    main()
