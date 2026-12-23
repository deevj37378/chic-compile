"""Build, light and bake the Chic Compile rooms, then export them for the web.

Run (from the repo root):
    /Applications/Blender.app/Contents/MacOS/Blender -b -P blender/build_rooms.py -- [--samples N] [--res N] [--only closet,atelier]

Output in public/rooms/:
    <room>.glb              geometry, single UV set = lightmap UV (no materials needed)
    <room>_light.webp       baked irradiance (direct + indirect), encoded sqrt(L / (1 + L))
    <room>_albedo.webp      baked surface colour (sRGB)
    <room>_*_lo.webp        512px versions loaded first
Objects inside each GLB:
    BAKE_<room>   main baked mesh
    CAP_<room>    the cut tops of the walls (drawn flat, like a section drawing)
    EMIT_<room>   lamps and bulbs (drawn as warm emitters)

Blender coordinates: X east, Y north, Z up, metres. glTF export converts to Y-up
(three.js x = bx, y = bz, z = -by).
"""

import math
import os
import sys
import time

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []


def arg(name, default):
    if name in ARGS:
        return type(default)(ARGS[ARGS.index(name) + 1])
    return default


SAMPLES = arg("--samples", 512)
RES = arg("--res", 2048)
ONLY = [s for s in arg("--only", "").split(",") if s]
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT = os.path.join(ROOT, "public", "rooms")
os.makedirs(OUT, exist_ok=True)

H = 3.0  # wall height
T = 0.16  # wall thickness
FLOOR = 0.12  # slab thickness

ROOMS = ["closet", "atelier", "hall", "ground"]

# ----------------------------------------------------------------------------
# scene reset
# ----------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
parts = {r: [] for r in ROOMS}
caps = {r: [] for r in ROOMS}
emit = {r: [] for r in ROOMS}
# sample garments shown only while the visitor's own closet is empty: not baked, vertex coloured
place = {r: [] for r in ROOMS}
bake_only = []  # ceilings, deleted before export

rng = np.random.default_rng(7)

# ----------------------------------------------------------------------------
# materials
# ----------------------------------------------------------------------------
MATS = {}


def _principled(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    return m, nt, bsdf


def mat(name, rgb, rough=0.6):
    if name in MATS:
        return MATS[name]
    m, nt, bsdf = _principled(name)
    bsdf.inputs["Base Color"].default_value = (*rgb, 1)
    bsdf.inputs["Roughness"].default_value = rough
    MATS[name] = m
    return m


def mat_noise(name, a, b, scale=6.0, detail=4.0, stretch=(1, 1, 1), kind="noise"):
    """Two-colour procedural material (wood, terrazzo, plaster)."""
    if name in MATS:
        return MATS[name]
    m, nt, bsdf = _principled(name)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = stretch
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    if kind == "wave":
        tx = nt.nodes.new("ShaderNodeTexWave")
        tx.inputs["Scale"].default_value = scale
        tx.inputs["Distortion"].default_value = 6
        tx.inputs["Detail"].default_value = detail
        out = tx.outputs["Fac"]
    else:
        tx = nt.nodes.new("ShaderNodeTexNoise")
        tx.inputs["Scale"].default_value = scale
        tx.inputs["Detail"].default_value = detail
        out = tx.outputs["Fac"]
    nt.links.new(mp.outputs["Vector"], tx.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (*a, 1)
    ramp.color_ramp.elements[1].color = (*b, 1)
    if kind == "speck":
        ramp.color_ramp.elements[0].position = 0.62
        ramp.color_ramp.elements[1].position = 0.64
        ramp.color_ramp.elements[0].color = (*a, 1)
        ramp.color_ramp.elements[1].color = (*b, 1)
    nt.links.new(out, ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.5
    MATS[name] = m
    return m


def mat_planks(name, a, b, plank=0.18, length=1.4, axis="x"):
    """Oak planks: brick texture for the boards, wave texture for grain."""
    if name in MATS:
        return MATS[name]
    m, nt, bsdf = _principled(name)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    comb = nt.nodes.new("ShaderNodeCombineXYZ")
    nt.links.new(tc.outputs["Object"], sep.inputs["Vector"])
    # boards run along `axis`
    if axis == "x":
        nt.links.new(sep.outputs["X"], comb.inputs["X"])
        nt.links.new(sep.outputs["Y"], comb.inputs["Y"])
    else:
        nt.links.new(sep.outputs["Y"], comb.inputs["X"])
        nt.links.new(sep.outputs["X"], comb.inputs["Y"])
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 1.0
    brick.inputs["Brick Width"].default_value = length
    brick.inputs["Row Height"].default_value = plank
    brick.inputs["Mortar Size"].default_value = 0.004
    brick.inputs["Color1"].default_value = (*a, 1)
    brick.inputs["Color2"].default_value = (*[c * 0.9 for c in a], 1)
    brick.inputs["Mortar"].default_value = (*[c * 0.6 for c in b], 1)
    brick.offset = 0.37
    nt.links.new(comb.outputs["Vector"], brick.inputs["Vector"])
    wave = nt.nodes.new("ShaderNodeTexWave")
    wave.inputs["Scale"].default_value = 3.0
    wave.inputs["Distortion"].default_value = 9
    wave.inputs["Detail"].default_value = 3
    wave.bands_direction = "Y"
    nt.links.new(comb.outputs["Vector"], wave.inputs["Vector"])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 0.18
    nt.links.new(brick.outputs["Color"], mix.inputs["A"])
    nt.links.new(wave.outputs["Color"], mix.inputs["B"])
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    MATS[name] = m
    return m


def mat_tiles(name, a, b, c, size=0.6):
    """Sangeet hall floor: diagonal checker with an inset diamond."""
    if name in MATS:
        return MATS[name]
    m, nt, bsdf = _principled(name)
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Rotation"].default_value = (0, 0, math.radians(45))
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    chk = nt.nodes.new("ShaderNodeTexChecker")
    chk.inputs["Scale"].default_value = 1.0 / size
    chk.inputs["Color1"].default_value = (*a, 1)
    chk.inputs["Color2"].default_value = (*b, 1)
    nt.links.new(mp.outputs["Vector"], chk.inputs["Vector"])
    chk2 = nt.nodes.new("ShaderNodeTexChecker")
    chk2.inputs["Scale"].default_value = 4.0 / size
    chk2.inputs["Color1"].default_value = (1, 1, 1, 1)
    chk2.inputs["Color2"].default_value = (*c, 1)
    nt.links.new(tc.outputs["Object"], chk2.inputs["Vector"])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 0.25
    nt.links.new(chk.outputs["Color"], mix.inputs["A"])
    nt.links.new(chk2.outputs["Color"], mix.inputs["B"])
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    MATS[name] = m
    return m


# palette (linear-ish values; Blender treats colour sockets as linear)
EXT = mat("ext_white", (0.80, 0.78, 0.75), 0.9)
CAPM = mat("cap", (0.9, 0.9, 0.9))
CEILM = mat("ceiling", (0.86, 0.84, 0.80), 0.9)
EMITM = mat("emit", (1, 0.8, 0.5))
CLOSET_WALL = mat("closet_wall", (0.84, 0.80, 0.73), 0.9)  # warm limewash
ATELIER_WALL = mat("atelier_wall", (0.70, 0.71, 0.62), 0.9)  # pale sage
HALL_WALL = mat_noise("hall_wall", (0.80, 0.77, 0.70), (0.84, 0.81, 0.74), scale=2, detail=3)  # ivory lime plaster
OAK = mat_planks("oak", (0.48, 0.31, 0.18), (0.30, 0.18, 0.09))
TERRAZZO = mat_noise("terrazzo", (0.74, 0.72, 0.68), (0.52, 0.48, 0.42), scale=14, detail=1, kind="speck")
HALL_FLOOR = mat_tiles("hall_floor", (0.82, 0.79, 0.72), (0.70, 0.62, 0.52), (0.12, 0.30, 0.28))
BRASS = mat("brass", (0.62, 0.42, 0.14), 0.35)
BRONZE = mat("bronze", (0.10, 0.08, 0.06), 0.5)
WALNUT = mat("walnut", (0.22, 0.12, 0.06), 0.5)
LINEN = mat("linen", (0.78, 0.74, 0.66), 0.9)
RUG = mat_noise("rug", (0.55, 0.36, 0.26), (0.70, 0.55, 0.42), scale=14, detail=2)
PLASTER = mat("plaster", (0.86, 0.84, 0.80), 0.9)
TEAL = mat("teal", (0.04, 0.22, 0.22), 0.6)
RANI = mat("rani", (0.62, 0.05, 0.22), 0.7)
MARIGOLD = mat_noise("marigold", (0.95, 0.40, 0.02), (0.85, 0.22, 0.0), scale=40, detail=1)
LEAF = mat("leaf", (0.06, 0.20, 0.06), 0.7)
MIRROR = mat("mirror", (0.55, 0.60, 0.62), 0.1)
DRESSFORM = mat("dressform", (0.66, 0.58, 0.48), 0.8)


# ----------------------------------------------------------------------------
# geometry helpers (each creates a separate object; rooms are joined later)
# ----------------------------------------------------------------------------
def _obj_from_bm(name, bm, mats, room, kind="part"):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    for m in mats:
        ob.data.materials.append(m)
    {"part": parts, "cap": caps, "emit": emit, "place": place}[kind][room].append(ob)
    return ob


def box(room, c, s, m, rot_z=0.0, kind="part", cap=False):
    """Axis box centred at c with size s, optional z-rotation (radians)."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(s), verts=bm.verts)
    bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(rot_z, 3, "Z"), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(c), verts=bm.verts)
    mats = [m]
    if cap:
        mats.append(CAPM)
        for f in bm.faces:
            if f.normal.z > 0.9:
                f.material_index = 1
    return _obj_from_bm("box", bm, mats, room, kind)


def cyl(room, c, r, h, m, seg=24, r2=None, kind="part"):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, segments=seg, radius1=r, radius2=r if r2 is None else r2, depth=h
    )
    bmesh.ops.translate(bm, vec=Vector((c[0], c[1], c[2] + h / 2)), verts=bm.verts)
    return _obj_from_bm("cyl", bm, [m], room, kind)


def sphere(room, c, r, m, kind="part", sub=2):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    bmesh.ops.translate(bm, vec=Vector(c), verts=bm.verts)
    return _obj_from_bm("sph", bm, [m], room, kind)


def lathe(room, c, profile, m, seg=28):
    """Surface of revolution around Z from (radius, z) profile."""
    bm = bmesh.new()
    rings = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        rings.append(
            [bm.verts.new((c[0] + r * math.cos(a), c[1] + r * math.sin(a), c[2] + z)) for r, z in profile]
        )
    for i in range(seg):
        r0, r1 = rings[i], rings[(i + 1) % seg]
        for j in range(len(profile) - 1):
            bm.faces.new((r0[j], r1[j], r1[j + 1], r0[j + 1]))
    bm.normal_update()
    return _obj_from_bm("lathe", bm, [m], room)


def tube(room, pts, r, m, seg=8, kind="part"):
    """Tube along a polyline (garlands, rails)."""
    bm = bmesh.new()
    rings = []
    for i, p in enumerate(pts):
        p = Vector(p)
        d = (Vector(pts[min(i + 1, len(pts) - 1)]) - Vector(pts[max(i - 1, 0)])).normalized()
        up = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
        u = d.cross(up).normalized()
        v = d.cross(u).normalized()
        rings.append([bm.verts.new(p + r * (math.cos(a) * u + math.sin(a) * v)) for a in [2 * math.pi * k / seg for k in range(seg)]])
    for i in range(len(rings) - 1):
        for k in range(seg):
            bm.faces.new((rings[i][k], rings[i][(k + 1) % seg], rings[i + 1][(k + 1) % seg], rings[i + 1][k]))
    return _obj_from_bm("tube", bm, [m], room, kind)


def prism(room, outline, z0, z1, m, at=(0, 0, 0), rot_z=0.0, plane="xz", kind="part"):
    """Extrude a 2D outline. plane='xz' stands it up (garments), 'xy' lays it flat."""
    bm = bmesh.new()
    if plane == "xz":
        vs = [bm.verts.new((x, z0, y)) for x, y in outline]
    else:
        vs = [bm.verts.new((x, y, z0)) for x, y in outline]
    f = bm.faces.new(vs)
    ext = bmesh.ops.extrude_face_region(bm, geom=[f])
    nv = [e for e in ext["geom"] if isinstance(e, bmesh.types.BMVert)]
    off = Vector((0, z1 - z0, 0)) if plane == "xz" else Vector((0, 0, z1 - z0))
    bmesh.ops.translate(bm, vec=off, verts=nv)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=Matrix.Rotation(rot_z, 3, "Z"), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(at), verts=bm.verts)
    return _obj_from_bm("prism", bm, [m], room, kind)


def wall(room, a, b, side_a, side_b, openings=(), frame=BRONZE, frame_room=None):
    """Wall from a to b (axis aligned). side_a faces left of a->b, side_b right.
    openings: (start, end, bottom, top) in metres along the wall."""
    ax = 0 if a[1] == b[1] else 1
    L = abs(b[ax] - a[ax])
    sgn = 1 if b[ax] > a[ax] else -1
    z0 = -FLOOR
    spans = []
    cur = -T / 2 + 0.004
    for s, e, bot, top in sorted(openings):
        spans.append((cur, s, z0, H))
        if bot > 0:
            spans.append((s, e, z0, bot))
        spans.append((s, e, top, H))
        cur = e
    spans.append((cur, L + T / 2 - 0.004, z0, H))
    left = Vector((-1, 0, 0)) if ax == 1 else Vector((0, 1, 0))
    if sgn < 0:
        left = -left
    for s, e, lo, hi in spans:
        if e - s < 1e-4 or hi - lo < 1e-4:
            continue
        mid = (s + e) / 2
        c = list(a) + [0]
        c[ax] = a[ax] + sgn * mid
        c[2] = (lo + hi) / 2
        size = [0, 0, hi - lo]
        size[ax] = e - s
        size[1 - ax] = T
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
        bmesh.ops.translate(bm, vec=Vector(c), verts=bm.verts)
        for f in bm.faces:
            n = f.normal
            if n.z > 0.9 and abs(f.calc_center_median().z - H) < 1e-3:
                f.material_index = 2
            elif n.dot(left) > 0.9:
                f.material_index = 0
            elif n.dot(left) < -0.9:
                f.material_index = 1
            else:
                f.material_index = 0
        _obj_from_bm("wall", bm, [side_a, side_b, CAPM], room)
    # frames + sills around window openings (bottom > 0)
    fr = frame_room or room
    for s, e, bot, top in openings:
        if bot <= 0:
            continue
        mid = (s + e) / 2
        c = list(a) + [0]
        c[ax] = a[ax] + sgn * mid
        sz = [0, 0, 0]
        sz[ax] = e - s
        sz[1 - ax] = 0.05
        # sill
        sill = list(sz)
        sill[1 - ax] = T + 0.08
        sill[2] = 0.04
        box(fr, (c[0], c[1], bot), sill, PLASTER)
        # mullions
        n = max(1, round((e - s) / 0.9))
        for k in range(1, n):
            mc = list(c)
            mc[ax] = a[ax] + sgn * (s + (e - s) * k / n)
            ms = [0.04, 0.04, top - bot]
            mc[2] = (bot + top) / 2
            box(fr, mc, ms, frame)
        tr = list(sz)
        tr[2] = 0.04
        tr[1 - ax] = 0.04
        tc = list(c)
        tc[2] = bot + (top - bot) * 0.72
        box(fr, tc, tr, frame)


def floor_slab(room, x0, y0, x1, y1, m):
    box(room, ((x0 + x1) / 2, (y0 + y1) / 2, -FLOOR / 2), (x1 - x0, y1 - y0, FLOOR), m)


def ceiling(room, x0, y0, x1, y1):
    """Baked with the room, exported as CEIL_<room>; the browser shows it only
    while the camera is below the wall tops (roof off from above)."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector((x1 - x0, y1 - y0, 0.2)), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(((x0 + x1) / 2, (y0 + y1) / 2, H + 0.1)), verts=bm.verts)
    _obj_from_bm("ceil", bm, [CEILM], room)
    # a soft cove: shallow cornice where wall meets ceiling
    for (ax, ay, bx, by) in ((x0, y0, x1, y0), (x0, y1, x1, y1), (x0, y0, x0, y1), (x1, y0, x1, y1)):
        horiz = ay == by
        c = ((ax + bx) / 2, (ay + by) / 2, H - 0.05)
        sz = (abs(bx - ax), 0.24, 0.1) if horiz else (0.24, abs(by - ay), 0.1)
        box(room, c, sz, CEILM)


def garment(room, x, y, z_top, kind, m, facing=0.0, scale=1.0, sample=False):
    """Flat garment silhouette on a hanger, hanging from a rail at z_top.
    sample=True: a placeholder that is hidden once the visitor adds their own clothes."""
    k = "place" if sample else "part"
    S = {
        "shirt": [(-0.25, 0), (-0.42, -0.18), (-0.33, -0.28), (-0.22, -0.2), (-0.22, -0.72), (0.22, -0.72), (0.22, -0.2), (0.33, -0.28), (0.42, -0.18), (0.25, 0), (0.08, 0.02), (-0.08, 0.02)],
        "kurta": [(-0.24, 0), (-0.40, -0.2), (-0.34, -0.5), (-0.22, -0.42), (-0.28, -1.12), (0.28, -1.12), (0.22, -0.42), (0.34, -0.5), (0.40, -0.2), (0.24, 0), (0.07, 0.02), (-0.07, 0.02)],
        "dress": [(-0.18, 0), (-0.2, -0.3), (-0.16, -0.42), (-0.36, -1.15), (0.36, -1.15), (0.16, -0.42), (0.2, -0.3), (0.18, 0), (0.06, 0.02), (-0.06, 0.02)],
        "jacket": [(-0.27, 0), (-0.46, -0.2), (-0.40, -0.66), (-0.30, -0.66), (-0.27, -0.3), (-0.27, -0.7), (0.27, -0.7), (0.27, -0.3), (0.30, -0.66), (0.40, -0.66), (0.46, -0.2), (0.27, 0), (0.08, 0.02), (-0.08, 0.02)],
        "trouser": [(-0.2, 0), (-0.24, -1.0), (-0.06, -1.0), (0.0, -0.28), (0.06, -1.0), (0.24, -1.0), (0.2, 0)],
    }[kind]
    S = [(px * scale, py * scale) for px, py in S]
    top = z_top - 0.12
    prism(room, [(px, py + top) for px, py in S], -0.02, 0.02, m, at=(x, y, 0), rot_z=facing, kind=k)
    # hanger: hook + bar
    hb = Vector((math.cos(facing), math.sin(facing), 0))
    box(room, (x, y, top + 0.01), (0.42 * scale * abs(hb.x) + 0.02, 0.42 * scale * abs(hb.y) + 0.02, 0.015), WALNUT, kind=k)
    box(room, (x, y, z_top - 0.05), (0.012, 0.012, 0.1), BRASS, kind=k)


BEADS = {r: [] for r in ROOMS}


def beads(room, pts, r, jasmine=False):
    """Marigold (or jasmine) flowers along a path. Built later as one object with
    vertex colours; shaded in the browser, not baked (saves lightmap space)."""
    for i, p in enumerate(pts):
        if jasmine:
            col = (0.95, 0.93, 0.86) if i % 4 else (0.98, 0.55, 0.06)
        else:
            col = (0.98, 0.50, 0.04) if (i // 3) % 4 else (0.96, 0.78, 0.10)
        BEADS[room].append((p, r * (0.85 + 0.3 * ((i * 37) % 7) / 7), col))


def build_beads(room):
    if not BEADS[room]:
        return None
    bm = bmesh.new()
    cl = bm.loops.layers.color.new("Col")
    for p, r, col in BEADS[room]:
        res = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=r)
        bmesh.ops.scale(bm, vec=Vector((1.0, 1.0, 0.82)), verts=res["verts"])
        vs = res["verts"]
        bmesh.ops.translate(bm, vec=Vector(p), verts=vs)
        fs = {f for v in vs for f in v.link_faces}
        for f in fs:
            for lp in f.loops:
                lp[cl] = (*col, 1.0)
    me = bpy.data.meshes.new("BEADS_" + room)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new("BEADS_" + room, me)
    scene.collection.objects.link(ob)
    ob.data.materials.append(MARIGOLD)
    return ob


def rail(room, x0, y0, x1, y1, z, m=BRASS):
    tube(room, [(x0, y0, z), (x1, y1, z)], 0.016, m)
    for px, py in ((x0, y0), (x1, y1)):
        tube(room, [(px, py, 0), (px, py, z + 0.02)], 0.018, m)
        cyl(room, (px, py, 0), 0.12, 0.02, m)


def plant(room, x, y, h=1.3):
    cyl(room, (x, y, 0), 0.2, 0.36, mat("pot", (0.55, 0.32, 0.20)), r2=0.16)
    for k in range(9):
        a = k * 2.4
        tip = (x + 0.35 * math.cos(a) * (0.5 + 0.5 * (k % 3) / 2), y + 0.35 * math.sin(a) * (0.5 + 0.5 * (k % 3) / 2), 0.4 + h * (0.6 + 0.4 * ((k * 7) % 5) / 5))
        tube(room, [(x, y, 0.35), ((x + tip[0]) / 2, (y + tip[1]) / 2, (0.35 + tip[2]) / 2 + 0.1), tip], 0.012, LEAF, seg=5)
        prism(room, [(-0.09, 0), (0, 0.05), (0.09, 0), (0, -0.05)], -0.01, 0.01, LEAF, at=tip, rot_z=a, plane="xy")


def stack_of_folds(room, x, y, z, colours):
    for i, c in enumerate(colours):
        box(room, (x, y, z + 0.035 + i * 0.07), (0.34, 0.26, 0.065), mat("fold_%d" % hash(c), c))


# ----------------------------------------------------------------------------
# PLAN
#   closet  x[0,7]   y[0,6]
#   atelier x[7,14]  y[0,6]
#   hall    x[5,15]  y[6,14.5]
# ----------------------------------------------------------------------------
# floors
floor_slab("closet", 0, 0, 7, 6, OAK)
floor_slab("atelier", 7, 0, 14, 6, TERRAZZO)
floor_slab("hall", 5, 6, 15, 14.5, HALL_FLOOR)

# walls (sides: a = left of direction a->b)
wall("closet", (0, 0), (7, 0), CLOSET_WALL, EXT, [(0.7, 4.5, 0.45, 2.75)])
wall("atelier", (7, 0), (14, 0), ATELIER_WALL, EXT, [(1.0, 5.8, 0.35, 2.75)])
wall("closet", (0, 6), (0, 0), CLOSET_WALL, EXT, [(4.3, 5.3, 1.2, 2.5)])
wall("closet", (5, 6), (0, 6), CLOSET_WALL, EXT)
wall("hall", (7, 6), (5, 6), CLOSET_WALL, HALL_WALL)
wall("hall", (15, 6), (7, 6), ATELIER_WALL, HALL_WALL, [(3.4, 4.8, 0, 2.3)])  # x 11.6..10.2 door
wall("atelier", (7, 6), (7, 0), ATELIER_WALL, CLOSET_WALL, [(2.2, 3.6, 0, 2.3)])  # y 3.8..2.4 door
wall("atelier", (14, 0), (14, 6), ATELIER_WALL, EXT, [(1.8, 4.2, 0.9, 2.5)])
wall("hall", (5, 14.5), (5, 6), HALL_WALL, EXT, [(1.2, 2.6, 0.35, 2.75), (3.6, 5.0, 0.35, 2.75), (6.0, 7.4, 0.35, 2.75)], frame=TEAL)
wall("hall", (15, 14.5), (5, 14.5), HALL_WALL, EXT, [(1.0, 2.2, 1.6, 2.6), (7.8, 9.0, 1.6, 2.6)], frame=TEAL)
wall("hall", (15, 6), (15, 14.5), HALL_WALL, EXT, [(1.8, 3.2, 0.35, 2.75), (5.2, 6.6, 0.35, 2.75)], frame=TEAL)

# fix: the shared wall y=6 between closet x[5,7] is part of the hall wall above (x 5..15).
# baseboards
for room, segs, m in (
    ("closet", [((0.08, 0.1), (6.92, 0.1)), ((0.1, 0.08), (0.1, 5.92)), ((0.08, 5.9), (6.92, 5.9)), ((6.9, 0.08), (6.9, 5.92))], PLASTER),
    ("atelier", [((7.08, 0.1), (13.92, 0.1)), ((7.1, 0.08), (7.1, 5.92)), ((7.08, 5.9), (13.92, 5.9)), ((13.9, 0.08), (13.9, 5.92))], PLASTER),
):
    for (ax0, ay0), (ax1, ay1) in segs:
        box(room, ((ax0 + ax1) / 2, (ay0 + ay1) / 2, 0.05), (max(abs(ax1 - ax0), 0.03), max(abs(ay1 - ay0), 0.03), 0.1), m)

# ceilings for the bake only
ceiling("closet", 0, 0, 7, 6)
ceiling("atelier", 7, 0, 14, 6)
ceiling("hall", 5, 6, 15, 14.5)

# ----------------------------------------------------------------------------
# THE LIVING CLOSET
# ----------------------------------------------------------------------------
R = "closet"
box(R, (2.6, 2.8, 0.006), (3.2, 2.2, 0.012), RUG)
# long rail along the north wall
rail(R, 0.6, 5.45, 4.4, 5.45, 1.75)
palette = [
    ("shirt", (0.80, 0.78, 0.72)), ("shirt", (0.12, 0.18, 0.32)), ("jacket", (0.36, 0.26, 0.17)),
    ("dress", (0.45, 0.07, 0.10)), ("shirt", (0.58, 0.66, 0.70)), ("jacket", (0.08, 0.08, 0.09)),
    ("dress", (0.75, 0.55, 0.36)), ("shirt", (0.90, 0.90, 0.88)), ("trouser", (0.20, 0.22, 0.25)),
    ("trouser", (0.66, 0.58, 0.44)),
]
for i, (k, c) in enumerate(palette):
    garment(R, 0.85 + i * 0.36, 5.45, 1.75, k, mat("g_n%d" % i, c), facing=math.radians(-64 - (i % 3) * 4), sample=True)
# island: low walnut drawers with folded stacks
box(R, (3.1, 2.8, 0.42), (1.6, 0.7, 0.84), WALNUT)
box(R, (3.1, 2.8, 0.86), (1.66, 0.76, 0.04), mat("marble", (0.85, 0.83, 0.80), 0.2))
stack_of_folds(R, 2.6, 2.8, 0.88, [(0.75, 0.72, 0.66), (0.2, 0.3, 0.42), (0.6, 0.15, 0.12), (0.85, 0.82, 0.76)])
stack_of_folds(R, 3.5, 2.8, 0.88, [(0.12, 0.12, 0.13), (0.55, 0.50, 0.40), (0.30, 0.42, 0.30)])
# open shelves on the west wall
for k in range(4):
    box(R, (0.28, 1.9, 0.5 + k * 0.45), (0.36, 1.6, 0.03), WALNUT)
    for j in range(3):
        stack_of_folds(R, 0.28, 1.35 + j * 0.55, 0.515 + k * 0.45, [tuple(rng.uniform(0.15, 0.8, 3))] * (1 + (j + k) % 3))
box(R, (0.28, 1.1, 1.2), (0.36, 0.03, 1.6), WALNUT)
box(R, (0.28, 2.7, 1.2), (0.36, 0.03, 1.6), WALNUT)
# full length mirror leaning on the west wall
box(R, (0.22, 3.5, 1.0), (0.04, 0.7, 1.9), BRASS, rot_z=0.0)
box(R, (0.25, 3.5, 1.0), (0.02, 0.62, 1.82), MIRROR)
# ottoman + plant
cyl(R, (2.0, 1.4, 0), 0.38, 0.42, mat("velvet", (0.10, 0.25, 0.24), 0.8))
plant(R, 6.5, 0.6)
# THE DIM CORNER (north-east, far from both windows): neglected pieces
rail(R, 5.2, 5.5, 6.6, 5.5, 1.75, m=BRONZE)
dim = [("kurta", (0.80, 0.42, 0.06)), ("jacket", (0.32, 0.30, 0.28)), ("dress", (0.20, 0.28, 0.24)), ("shirt", (0.55, 0.45, 0.48))]
for i, (k, c) in enumerate(dim):
    garment(R, 5.45 + i * 0.36, 5.5, 1.75, k, mat("g_d%d" % i, c), facing=math.radians(-60 - i * 4))
box(R, (6.4, 4.6, 0.22), (0.5, 0.45, 0.44), mat("box_kraft", (0.55, 0.42, 0.28)))
box(R, (6.35, 4.62, 0.58), (0.42, 0.38, 0.28), mat("box_kraft", (0.55, 0.42, 0.28)), rot_z=0.2)
# pendant lamp (emitter) + cord
tube(R, [(3.1, 2.8, H), (3.1, 2.8, 2.25)], 0.006, BRONZE, seg=4)
lathe(R, (3.1, 2.8, 2.05), [(0.02, 0.22), (0.18, 0.18), (0.3, 0.0)], BRASS)
sphere(R, (3.1, 2.8, 2.05), 0.07, EMITM, kind="emit")

# ----------------------------------------------------------------------------
# THE ATELIER
# ----------------------------------------------------------------------------
R = "atelier"
FIG = (11.2, 3.0)
for dy, h in ((-1.45, 0.12), (0.0, 0.18), (1.45, 0.12)):
    cyl(R, (FIG[0], FIG[1] + dy, 0), 0.62, h, mat("plinth", (0.84, 0.82, 0.78), 0.4), seg=48)
    cyl(R, (FIG[0], FIG[1] + dy, h - 0.035), 0.628, 0.02, BRASS, seg=48)  # thin brass band
# dress forms on the side plinths
for dy in (-1.45, 1.45):
    cx, cy = FIG[0], FIG[1] + dy
    tube(R, [(cx, cy, 0.12), (cx, cy, 1.0)], 0.015, BRASS)
    lathe(R, (cx, cy, 1.0), [(0.0, 0.0), (0.17, 0.02), (0.16, 0.2), (0.13, 0.32), (0.16, 0.48), (0.17, 0.56), (0.12, 0.64), (0.05, 0.68), (0.03, 0.74), (0.0, 0.75)], DRESSFORM)
# three-panel mirror behind the figure
for k, a in ((-1, 0.35), (0, 0.0), (1, -0.35)):
    cx = 13.55 + (0.06 if k else 0)
    cy = FIG[1] + k * 0.72
    box(R, (cx, cy, 1.1), (0.05, 0.7, 2.0), BRASS, rot_z=a)
    box(R, (cx - 0.03, cy, 1.1), (0.02, 0.62, 1.9), MIRROR, rot_z=a)
# cutting table with fabric bolts
box(R, (8.9, 5.2, 0.88), (2.2, 0.9, 0.06), WALNUT)
for px, py in ((7.9, 4.85), (9.9, 4.85), (7.9, 5.55), (9.9, 5.55)):
    box(R, (px, py, 0.43), (0.06, 0.06, 0.86), WALNUT)
for i, c in enumerate([(0.62, 0.05, 0.22), (0.85, 0.65, 0.20), (0.08, 0.30, 0.30), (0.88, 0.86, 0.80)]):
    o = tube(R, [(8.2 + i * 0.4, 4.95, 0.96), (8.2 + i * 0.4, 5.45, 0.96)], 0.07, mat("bolt%d" % i, c), seg=12)
# drape of fabric over table edge
box(R, (9.6, 4.73, 0.6), (0.6, 0.01, 0.55), mat("bolt0", (0.62, 0.05, 0.22)))
# sketch wall: pinned cards
for i in range(6):
    box(R, (7.1 + 0.02, 0.9 + i * 0.32, 1.6 + 0.2 * (i % 2)), (0.01, 0.24, 0.32), mat("paper", (0.88, 0.86, 0.80)))
# armchair
box(R, (8.0, 1.0, 0.22), (0.8, 0.8, 0.44), LINEN)
box(R, (7.7, 1.0, 0.6), (0.2, 0.8, 0.5), LINEN)
plant(R, 13.5, 0.6, 1.6)
plant(R, 7.5, 5.5, 1.0)
# spot rig above the figure (emitters)
for dy in (-1.45, 0.0, 1.45):
    tube(R, [(FIG[0] - 0.4, FIG[1] + dy, H), (FIG[0] - 0.4, FIG[1] + dy, 2.7)], 0.006, BRONZE, seg=4)
    cyl(R, (FIG[0] - 0.4, FIG[1] + dy, 2.56), 0.07, 0.14, BRONZE)
    cyl(R, (FIG[0] - 0.4, FIG[1] + dy, 2.55), 0.05, 0.012, EMITM, kind="emit")

# ----------------------------------------------------------------------------
# THE SANGEET HALL
# ----------------------------------------------------------------------------
R = "hall"
# stage
box(R, (10.0, 13.45, 0.2), (6.0, 1.9, 0.4), WALNUT)
box(R, (10.0, 12.48, 0.2), (6.0, 0.04, 0.4), BRASS)
box(R, (10.0, 13.6, 0.43), (5.0, 1.4, 0.06), RUG)
# backdrop drapes (alternating rani pink and marigold), gathered
for i in range(18):
    c = RANI if i % 2 == 0 else mat("drape_ivory", (0.86, 0.80, 0.68))
    x = 7.3 + i * 0.32
    box(R, (x, 14.3, 1.65), (0.3, 0.06 + 0.04 * (i % 3), 2.5), c)
# arch frame on the stage
for x in (7.2, 12.8):
    cyl(R, (x, 12.7, 0.4), 0.09, 2.3, TEAL, seg=16)
arch = [(10 + 2.8 * math.cos(a), 12.7, 2.45 + 0.3 * math.sin(a)) for a in np.linspace(math.pi, 0, 24)]
tube(R, arch, 0.07, TEAL, seg=10)
beads(R, [(p[0], p[1] - 0.09, p[2] - 0.1) for p in arch], 0.05)


def catenary(x0, x1, y, z, sag, n):
    return [(x0 + (x1 - x0) * i / (n - 1), y, z - sag * math.sin(math.pi * i / (n - 1))) for i in range(n)]


# marigold garlands across the hall, sagging, with jasmine strands and fairy bulbs
for k, y in enumerate((8.3, 10.0, 11.7)):
    pts = catenary(5.15, 14.85, y, 2.9, 0.45, 120)
    beads(R, pts, 0.045)
    for i in range(6, 114, 9):  # hanging strands
        px, py, pz = pts[i]
        L = 0.3 + 0.15 * ((i // 9) % 3)
        beads(R, [(px, py, pz - 0.07 * j) for j in range(1, int(L / 0.07))], 0.034, jasmine=(i // 9) % 2 == 0)
    for i in range(3, 117, 5):
        px, py, pz = pts[i]
        sphere(R, (px, py, pz - 0.06), 0.018, EMITM, kind="emit", sub=1)
# swags framing the windows (west and east walls)
for xw, ys in ((5.13, ((7.2, 8.6), (9.6, 11.0), (12.0, 13.4))), (14.87, ((7.8, 9.2), (11.2, 12.6)))):
    for ya, yb in ys:
        sw = [(xw, ya + (yb - ya) * i / 23, 2.85 - 0.35 * math.sin(math.pi * i / 23)) for i in range(24)]
        beads(R, sw, 0.04)
        for yy in (ya, yb):
            beads(R, [(xw, yy, 2.85 - 0.075 * j) for j in range(30)], 0.035, jasmine=False)
# low gaddi seating along the east and west walls
for side_x, d in ((5.55, 1), (14.45, -1)):
    for j in range(3):
        y = 7.3 + j * 1.9
        box(R, (side_x, y + 0.6, 0.15), (0.8, 1.5, 0.3), mat("gaddi", (0.92, 0.88, 0.78)))
        for c in range(3):
            cyl(R, (side_x - d * 0.22, y + 0.15 + c * 0.45, 0.3), 0.14, 0.32, RANI if c % 2 else TEAL, seg=14)
# brass urli with floating diyas at the centre
lathe(R, (10.0, 9.6, 0.0), [(0.0, 0.0), (0.4, 0.02), (0.55, 0.1), (0.62, 0.22), (0.6, 0.24)], BRASS)
box(R, (10.0, 9.6, 0.2), (0.9, 0.9, 0.001), mat("water", (0.05, 0.12, 0.12), 0.05))
for k in range(7):
    a = 2 * math.pi * k / 7
    sphere(R, (10.0 + 0.32 * math.cos(a), 9.6 + 0.32 * math.sin(a), 0.24), 0.022, EMITM, kind="emit", sub=1)
# petal ring on floor
for k in range(60):
    a = 2 * math.pi * k / 60
    box(R, (10.0 + 1.05 * math.cos(a), 9.6 + 1.05 * math.sin(a), 0.006), (0.12, 0.06, 0.008), MARIGOLD if k % 3 else RANI, rot_z=a)
# hanging brass lanterns
for x, y in ((7.4, 8.2), (12.6, 8.2), (7.4, 11.4), (12.6, 11.4)):
    tube(R, [(x, y, H), (x, y, 2.35)], 0.006, BRASS, seg=4)
    lathe(R, (x, y, 1.95), [(0.0, 0.0), (0.12, 0.04), (0.16, 0.2), (0.12, 0.36), (0.04, 0.42), (0.0, 0.44)], BRASS)
    sphere(R, (x, y, 2.12), 0.075, EMITM, kind="emit")
plant(R, 5.6, 6.5, 1.4)
plant(R, 14.4, 6.5, 1.4)

# ----------------------------------------------------------------------------
# GROUND (catches the long sunset shadow; fades out in the browser)
# ----------------------------------------------------------------------------
R = "ground"
bm = bmesh.new()
bmesh.ops.create_circle(bm, cap_ends=True, segments=96, radius=34)
bmesh.ops.translate(bm, vec=Vector((7.5, 7.0, -FLOOR - 0.35)), verts=bm.verts)
_obj_from_bm("ground", bm, [mat("groundm", (0.80, 0.78, 0.75), 1.0)], R)
# base plinth under the house
for (x0, y0, x1, y1) in ((-0.3, -0.3, 14.3, 6.0), (4.7, 5.7, 15.3, 14.8)):
    box(R, ((x0 + x1) / 2, (y0 + y1) / 2, -FLOOR - 0.175), (x1 - x0, y1 - y0, 0.35), EXT)

# ----------------------------------------------------------------------------
# LIGHTING: sunset sun from the south-west, cool sky, warm interior lamps
# ----------------------------------------------------------------------------
world = bpy.data.worlds.new("sky")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes["Background"]
bg.inputs["Color"].default_value = (0.42, 0.50, 0.70, 1)
bg.inputs["Strength"].default_value = 0.65


def add_light(kind, name, loc, energy, color, size=None, rot=None, angle=None):
    ld = bpy.data.lights.new(name, kind)
    ld.energy = energy
    ld.color = color
    if size is not None:
        ld.shape = "DISK"
        ld.size = size
    if angle is not None:
        ld.angle = angle
    if kind == "POINT" and size is not None:
        pass
    ob = bpy.data.objects.new(name, ld)
    scene.collection.objects.link(ob)
    ob.location = loc
    if rot is not None:
        ob.rotation_euler = rot
    return ob


# sun: travelling toward north-east, 13 degrees above the horizon
el = math.radians(13)
d = Vector((0.85, 0.55, 0)).normalized()
d = Vector((d.x * math.cos(el), d.y * math.cos(el), -math.sin(el)))
sun = add_light("SUN", "sun", (0, 0, 10), 7.0, (1.0, 0.52, 0.26), angle=math.radians(1.5))
sun.rotation_euler = (-d).to_track_quat("Z", "Y").to_euler()

# warm lamps (2700K-ish)
WARM = (1.0, 0.70, 0.42)
add_light("POINT", "closet_pendant", (3.1, 2.8, 2.0), 90, WARM).data.shadow_soft_size = 0.15
add_light("AREA", "closet_corner", (5.9, 5.0, 2.9), 25, (1.0, 0.75, 0.5), size=0.6)  # faint, keeps the dim corner readable
for dy in (-1.45, 0.0, 1.45):
    add_light("SPOT", "spot%.1f" % dy, (FIG[0] - 0.4, FIG[1] + dy, 2.5), 120 if dy == 0 else 70, WARM,
              rot=Euler((math.radians(15), 0, math.radians(-90))))
add_light("AREA", "atelier_fill", (10.5, 3.0, 2.95), 120, (1.0, 0.82, 0.62), size=2.5)
for x, y in ((7.4, 8.2), (12.6, 8.2), (7.4, 11.4), (12.6, 11.4)):
    add_light("POINT", "lantern", (x, y, 2.1), 50, (1.0, 0.72, 0.45)).data.shadow_soft_size = 0.1
add_light("POINT", "urli", (10.0, 9.6, 0.45), 25, (1.0, 0.55, 0.22)).data.shadow_soft_size = 0.3
add_light("AREA", "stage_wash", (10.0, 11.8, 2.9), 140, (1.0, 0.82, 0.64), size=3.0)
for y in (8.3, 10.0, 11.7):
    add_light("AREA", "garland", (10.0, y, 2.4), 30, (1.0, 0.78, 0.55), size=1.0)

# ----------------------------------------------------------------------------
# render settings
# ----------------------------------------------------------------------------
scene.render.engine = "CYCLES"
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for dv in prefs.devices:
        dv.use = True
    scene.cycles.device = "GPU"
    print("cycles devices:", [dv.name for dv in prefs.devices if dv.use])
except Exception as e:  # noqa: BLE001
    print("GPU unavailable, using CPU:", e)
scene.cycles.samples = SAMPLES
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 6
scene.cycles.diffuse_bounces = 4
scene.render.bake.margin = 12


# ----------------------------------------------------------------------------
# join, unwrap, bake, export
# ----------------------------------------------------------------------------
def join(objs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name
    ob.data.name = name
    return ob


def split_caps(ob, room):
    """Move faces using the cap material into their own object."""
    idx = [i for i, m in enumerate(ob.data.materials) if m == CAPM]
    if not idx:
        return None
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    for i in idx:
        ob.active_material_index = i
        bpy.ops.object.material_slot_select()
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    new = [o for o in bpy.context.selected_objects if o != ob][0]
    new.name = "CAP_" + room
    return new


def unwrap(ob):
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.0001)
    # drop faces nobody can see (undersides resting on the floor or below it)
    bpy.ops.object.mode_set(mode="OBJECT")
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    hidden = [f for f in bm.faces if (f.normal.z < -0.9 and f.calc_center_median().z < 0.02) or (f.normal.z > 0.9 and f.calc_center_median().z > H + 0.1)]
    bmesh.ops.delete(bm, geom=hidden, context="FACES")
    bm.to_mesh(ob.data)
    bm.free()
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.0, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(margin=0.003, rotate=True)
    bpy.ops.object.mode_set(mode="OBJECT")


def bake_to(ob, img, kind):
    for m in ob.data.materials:
        nt = m.node_tree
        n = nt.nodes.get("BAKE_TARGET") or nt.nodes.new("ShaderNodeTexImage")
        n.name = "BAKE_TARGET"
        n.image = img
        nt.nodes.active = n
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    t0 = time.time()
    if kind == "light":
        scene.cycles.samples = SAMPLES
        bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, use_clear=True, margin=12)
    else:
        scene.cycles.samples = 16
        bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, use_clear=True, margin=12)
    print("  baked %s %s in %.1fs" % (ob.name, kind, time.time() - t0))


def pixels(img):
    a = np.empty(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(img.size[1], img.size[0], 4)


def save_png_webp(arr, path, colorspace, size, quality=90):
    """Write RGBA float array [0..1] to webp (optionally downsampled)."""
    h, w = arr.shape[:2]
    img = bpy.data.images.new(os.path.basename(path), w, h, alpha=False, float_buffer=False)
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(arr.astype(np.float32).ravel())
    if size != w:
        img.scale(size, size)
    img.filepath_raw = path
    img.file_format = "WEBP"
    img.save(filepath=path, quality=quality)
    bpy.data.images.remove(img)


def blur_inside(arr, mask, r=1):
    """Small box blur limited to covered texels (removes leftover sampling noise)."""
    acc = np.zeros_like(arr)
    wt = np.zeros(arr.shape[:2] + (1,), np.float32)
    m = mask[..., None].astype(np.float32)
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            acc += np.roll(np.roll(arr * m, dy, 0), dx, 1)
            wt += np.roll(np.roll(m, dy, 0), dx, 1)
    out = np.where(wt > 0, acc / np.maximum(wt, 1e-6), arr)
    return np.where(m > 0, out, arr)


def build_place(room):
    """Join the sample garments, colour them per vertex from their materials, keep them out of the bake."""
    if not place[room]:
        return None
    for ob in place[room]:
        col = ob.data.materials[0].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value
        attr = ob.data.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
        for d in attr.data:
            d.color = (col[0], col[1], col[2], 1.0)
    ob = join(place[room], "PLACE_" + room)
    ob.data.color_attributes.active_color = ob.data.color_attributes["Col"]
    ob.hide_render = True
    return ob


for room in ROOMS:
    build_place(room)
    objs = parts[room]
    main = join(objs, "BAKE_" + room)
    cap = split_caps(main, room)
    if caps[room]:
        extra = join(caps[room] + ([cap] if cap else []), "CAP_" + room)
        cap = extra
    em = join(emit[room], "EMIT_" + room) if emit[room] else None
    build_beads(room)
    if cap:
        cap.hide_render = True
    if em:
        em.hide_render = False  # emitters: tag via material
    main["room"] = room

# emitter material actually emits during the bake
EMITM.node_tree.nodes["Principled BSDF"].inputs["Emission Color"].default_value = (1, 0.72, 0.42, 1)
EMITM.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 6

for room in ROOMS:
    main = bpy.data.objects["BAKE_" + room]
    if ONLY and room not in ONLY:
        continue
    print("room", room)
    unwrap(main)
    res = RES if room != "ground" else RES // 2
    light = bpy.data.images.new(room + "_light", res, res, alpha=False, float_buffer=True)
    albedo = bpy.data.images.new(room + "_albedo", res, res, alpha=False, float_buffer=False)
    bake_to(main, light, "light")
    bake_to(main, albedo, "albedo")
    L = pixels(light)
    covered = L[..., :3].sum(-1) > 0
    L[..., :3] = blur_inside(L[..., :3], covered, r=1)
    enc = np.sqrt(np.clip(L[..., :3], 0, None) / (1.0 + np.clip(L[..., :3], 0, None)))
    out = np.concatenate([enc, np.ones(enc.shape[:2] + (1,), np.float32)], -1)
    save_png_webp(out, os.path.join(OUT, room + "_light.webp"), "Non-Color", res, 92)
    if room == "ground":
        lum = (L[..., :3] @ np.array([0.2126, 0.7152, 0.0722], np.float32))[covered]
        import json
        with open(os.path.join(OUT, "meta.json"), "w") as fh:
            json.dump({"groundOpen": float(np.percentile(lum, 90))}, fh)
    save_png_webp(out, os.path.join(OUT, room + "_light_lo.webp"), "Non-Color", 512, 85)
    A = pixels(albedo)
    save_png_webp(A, os.path.join(OUT, room + "_albedo.webp"), "sRGB", res, 88)
    save_png_webp(A, os.path.join(OUT, room + "_albedo_lo.webp"), "sRGB", 512, 80)

def split_material(ob, material, name):
    idx = [i for i, m in enumerate(ob.data.materials) if m == material]
    if not idx:
        return None
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    for i in idx:
        ob.active_material_index = i
        bpy.ops.object.material_slot_select()
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    new = [o for o in bpy.context.selected_objects if o != ob][0]
    new.name = name
    return new


for room in ROOMS:
    if ONLY and room not in ONLY:
        continue
    split_material(bpy.data.objects["BAKE_" + room], CEILM, "CEIL_" + room)

# delete bake-only helpers and lights, export each room
for o in bake_only:
    bpy.data.objects.remove(o)
for room in ROOMS:
    if ONLY and room not in ONLY:
        continue
    objs = [bpy.data.objects.get(n + room) for n in ("BAKE_", "CAP_", "EMIT_", "BEADS_", "CEIL_", "PLACE_")]
    objs = [o for o in objs if o]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    path = os.path.join(OUT, room + ".glb")
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_materials="NONE",
        export_vertex_color="ACTIVE",
        export_normals=False,
        export_texcoords=True,
        export_yup=True,
        export_apply=True,
    )
    print("exported", path, os.path.getsize(path) // 1024, "KB")
print("done")
