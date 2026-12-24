"""Build, light and bake the Chic Compile rooms, then export them for the web.

Run (from the repo root):
    /Applications/Blender.app/Contents/MacOS/Blender -b -P blender/build_rooms.py -- [--samples N] [--res N] [--only closet,atelier]

Output in rooms/ (published as hashed copies in public/rooms/h by scripts/rooms-manifest.mjs):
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
OUT = os.path.join(ROOT, "rooms")  # bake output (not served); scripts/rooms-manifest.mjs publishes hashed copies
os.makedirs(OUT, exist_ok=True)

H = 3.0  # wall height
T = 0.16  # wall thickness
FLOOR = 0.12  # slab thickness

ROOMS = ["closet", "atelier", "lookbook", "ground"]

# ----------------------------------------------------------------------------
# scene reset
# ----------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
parts = {r: [] for r in ROOMS}
caps = {r: [] for r in ROOMS}
emit = {r: [] for r in ROOMS}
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


PH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets", "polyhaven")


def _srgb_to_lin(c):
    return ((c + 0.055) / 1.055) ** 2.4 if c > 0.04045 else c / 12.92


def mat_pbr(name, asset, tile=2.0, tint=None, bump=0.25):
    """Poly Haven CC0 scan, box-projected in world space (the room meshes have no UVs),
    optionally re-coloured so its average equals `tint` (linear RGB) while keeping its detail."""
    if name in MATS:
        return MATS[name]
    m, nt, bsdf = _principled(name)
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1 / tile, 1 / tile, 1 / tile)
    nt.links.new(geo.outputs["Position"], mp.inputs["Vector"])

    def tex(kind, cs):
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(os.path.join(PH, asset, kind + ".jpg"), check_existing=True)
        n.image.colorspace_settings.name = cs
        n.projection = "BOX"
        n.projection_blend = 0.3
        nt.links.new(mp.outputs["Vector"], n.inputs["Vector"])
        return n

    d = tex("diff", "sRGB")
    col = d.outputs["Color"]
    if tint:
        px = np.empty(d.image.size[0] * d.image.size[1] * 4, np.float32)
        d.image.pixels.foreach_get(px)
        mean = px.reshape(-1, 4)[:, :3].mean(0)
        gain = [t / max(_srgb_to_lin(float(c)), 1e-3) for t, c in zip(tint, mean)]
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs["Factor"].default_value = 1.0
        mix.inputs["B"].default_value = (*gain, 1)
        nt.links.new(col, mix.inputs["A"])
        col = mix.outputs["Result"]
    nt.links.new(col, bsdf.inputs["Base Color"])
    r = tex("rough", "Non-Color")
    nt.links.new(r.outputs["Color"], bsdf.inputs["Roughness"])
    if bump:
        b = nt.nodes.new("ShaderNodeBump")
        b.inputs["Strength"].default_value = bump
        b.inputs["Distance"].default_value = 0.002
        nt.links.new(d.outputs["Color"], b.inputs["Height"])
        nt.links.new(b.outputs["Normal"], bsdf.inputs["Normal"])
    MATS[name] = m
    return m


# palette (linear-ish values; Blender treats colour sockets as linear)
EXT = mat("ext_white", (0.80, 0.78, 0.75), 0.9)
CAPM = mat("cap", (0.9, 0.9, 0.9))
CEILM = mat("ceiling", (0.86, 0.84, 0.80), 0.9)
EMITM = mat("emit", (1, 0.8, 0.5))
CLOSET_WALL = mat_pbr("closet_wall", "painted_plaster_wall", 2.5, tint=(0.72, 0.66, 0.57), bump=0.12)  # warm limewash
ATELIER_WALL = mat_pbr("atelier_wall", "painted_plaster_wall", 2.5, tint=(0.60, 0.61, 0.52), bump=0.12)  # pale sage
LOOK_WALL = mat_pbr("look_wall", "painted_plaster_wall", 2.5, tint=(0.74, 0.73, 0.70), bump=0.12)  # gallery white plaster
OAK = mat_pbr("oak", "oak_wood_planks", 2.4, bump=0.3)
PARQUET = mat_pbr("parquet", "herringbone_parquet", 1.6, bump=0.3)
TERRAZZO = mat_noise("terrazzo", (0.74, 0.72, 0.68), (0.52, 0.48, 0.42), scale=14, detail=1, kind="speck")
BRASS = mat("brass", (0.62, 0.42, 0.14), 0.35)
BRONZE = mat("bronze", (0.10, 0.08, 0.06), 0.5)
WALNUT = mat("walnut", (0.22, 0.12, 0.06), 0.5)
LINEN = mat("linen", (0.78, 0.74, 0.66), 0.9)
RUG = mat_pbr("rug", "rough_linen", 0.8, tint=(0.46, 0.33, 0.24), bump=0.4)
PLASTER = mat("plaster", (0.86, 0.84, 0.80), 0.9)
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
    {"part": parts, "cap": caps, "emit": emit}[kind][room].append(ob)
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
    """Tube along a polyline (rails, cords)."""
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
    """Extrude a 2D outline. plane='xz' stands it up, 'xy' lays it flat."""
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


def rail(room, x0, y0, x1, y1, z, m=BRASS):
    tube(room, [(x0, y0, z), (x1, y1, z)], 0.016, m)
    for px, py in ((x0, y0), (x1, y1)):
        tube(room, [(px, py, 0), (px, py, z + 0.02)], 0.018, m)
        cyl(room, (px, py, 0), 0.12, 0.02, m)


PROPS = []  # live models placed in the browser (see public/rooms/props.json)


def ph_model(room, asset, x, y, rot=0.0, height=None, live=False):
    """Import a Poly Haven CC0 glTF model, stand it on the floor at (x, y), rotate about z."""
    before = set(bpy.data.objects)
    path = [f for f in os.listdir(os.path.join(PH, asset)) if f.endswith(".gltf")][0]
    bpy.ops.import_scene.gltf(filepath=os.path.join(PH, asset, path))
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    for o in meshes:
        # textures keep reading the model's own UVs after the bake unwrap adds another layer
        uv = o.data.uv_layers[0].name if o.data.uv_layers else None
        for m in o.data.materials:
            if not m or not m.use_nodes or not uv:
                continue
            for n in list(m.node_tree.nodes):
                if n.type == "TEX_IMAGE" and not n.inputs["Vector"].is_linked:
                    u = m.node_tree.nodes.new("ShaderNodeUVMap")
                    u.uv_map = uv
                    m.node_tree.links.new(u.outputs["UV"], n.inputs["Vector"])
        mw = o.matrix_world.copy()
        o.parent = None
        o.data.transform(mw)
        o.matrix_world = Matrix.Identity(4)
    for o in new:
        if o.type != "MESH":
            bpy.data.objects.remove(o)
    zmin = min(min((v.co.z for v in o.data.vertices), default=0) for o in meshes)
    zmax = max(max((v.co.z for v in o.data.vertices), default=0) for o in meshes)
    k = (height / (zmax - zmin)) if height else 1.0
    M = Matrix.Translation((x, y, 0)) @ Matrix.Rotation(rot, 4, "Z") @ Matrix.Scale(k, 4) @ Matrix.Translation((0, 0, -zmin))
    for o in meshes:
        o.data.transform(M)
        # live models (with see-through leaves) only cast shadows into the bake
        (bake_only if live else parts[room]).append(o)
    if live:
        PROPS.append({"asset": asset, "room": room, "x": x, "y": y, "rot": rot, "scale": k, "zmin": zmin})
    return meshes


def curtain(room, x, y0, y1, h, m, folds=7, depth=0.05):
    """A pleated linen curtain hanging along y at wall-offset x, from the floor to height h."""
    bm = bmesh.new()
    n = folds * 8
    rows = []
    for zi, z in enumerate((0.01, h)):
        row = []
        for i in range(n + 1):
            t = i / n
            y = y0 + (y1 - y0) * t
            xx = x + depth * 0.5 * math.sin(t * folds * 2 * math.pi)
            row.append(bm.verts.new((xx, y, z)))
        rows.append(row)
    for i in range(n):
        bm.faces.new((rows[0][i], rows[0][i + 1], rows[1][i + 1], rows[1][i]))
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.006)
    return _obj_from_bm("curtain", bm, [m], room)


def plant(room, x, y, h=1.3):
    """Real CC0 potted plants: the tall one for h >= 1.2 m, the bushy one below."""
    ph_model(room, "potted_plant_01" if h >= 1.2 else "potted_plant_02", x, y, rot=(x * 7 + y * 3) % 6.28, height=h + 0.1, live=True)


def plant_procedural(room, x, y, h=1.3):
    cyl(room, (x, y, 0), 0.2, 0.36, mat("pot", (0.55, 0.32, 0.20)), r2=0.16)
    for k in range(9):
        a = k * 2.4
        tip = (x + 0.35 * math.cos(a) * (0.5 + 0.5 * (k % 3) / 2), y + 0.35 * math.sin(a) * (0.5 + 0.5 * (k % 3) / 2), 0.4 + h * (0.6 + 0.4 * ((k * 7) % 5) / 5))
        tube(room, [(x, y, 0.35), ((x + tip[0]) / 2, (y + tip[1]) / 2, (0.35 + tip[2]) / 2 + 0.1), tip], 0.012, LEAF, seg=5)
        prism(room, [(-0.09, 0), (0, 0.05), (0.09, 0), (0, -0.05)], -0.01, 0.01, LEAF, at=tip, rot_z=a, plane="xy")


# ----------------------------------------------------------------------------
# PLAN
#   closet  x[0,7]   y[0,6]
#   atelier x[7,14]  y[0,6]
#   lookbook x[5,15] y[6,14.5]
# ----------------------------------------------------------------------------
# floors
floor_slab("closet", 0, 0, 7, 6, OAK)
floor_slab("atelier", 7, 0, 14, 6, TERRAZZO)
floor_slab("lookbook", 5, 6, 15, 14.5, PARQUET)

# walls (sides: a = left of direction a->b)
wall("closet", (0, 0), (7, 0), CLOSET_WALL, EXT, [(0.7, 4.5, 0.45, 2.75)])
wall("atelier", (7, 0), (14, 0), ATELIER_WALL, EXT, [(1.0, 5.8, 0.35, 2.75)])
wall("closet", (0, 6), (0, 0), CLOSET_WALL, EXT, [(4.3, 5.3, 1.2, 2.5)])
wall("closet", (5, 6), (0, 6), CLOSET_WALL, EXT)
wall("lookbook", (7, 6), (5, 6), CLOSET_WALL, LOOK_WALL)
wall("lookbook", (15, 6), (7, 6), ATELIER_WALL, LOOK_WALL, [(3.4, 4.8, 0, 2.3)])  # x 11.6..10.2 door
wall("atelier", (7, 6), (7, 0), ATELIER_WALL, CLOSET_WALL, [(2.2, 3.6, 0, 2.3)])  # y 3.8..2.4 door
wall("atelier", (14, 0), (14, 6), ATELIER_WALL, EXT, [(1.8, 4.2, 0.9, 2.5)])
wall("lookbook", (5, 14.5), (5, 6), LOOK_WALL, EXT, [(1.6, 3.0, 0.35, 2.75), (4.4, 5.8, 0.35, 2.75)])
wall("lookbook", (15, 14.5), (5, 14.5), LOOK_WALL, EXT)
wall("lookbook", (15, 6), (15, 14.5), LOOK_WALL, EXT, [(1.8, 3.2, 0.35, 2.75), (5.2, 6.6, 0.35, 2.75)])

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
ceiling("lookbook", 5, 6, 15, 14.5)

# ----------------------------------------------------------------------------
# THE LIVING CLOSET
# ----------------------------------------------------------------------------
R = "closet"
box(R, (2.6, 2.8, 0.006), (3.2, 2.2, 0.012), RUG)
# island: low walnut drawers, nothing on top
box(R, (3.1, 2.8, 0.42), (1.6, 0.7, 0.84), WALNUT)
box(R, (3.1, 2.8, 0.86), (1.66, 0.76, 0.04), mat("marble", (0.85, 0.83, 0.80), 0.2))
# ottoman + plant
cyl(R, (2.0, 1.4, 0), 0.38, 0.42, mat("velvet", (0.10, 0.25, 0.24), 0.8))
plant(R, 6.5, 0.6)
# A built-in oak wardrobe along the north wall and a slimmer accessories cupboard in the
# north-east corner. The carcasses are baked; the doors are live in the browser so they can
# swing open (src/components/Wardrobe.tsx uses the same numbers).
INTERIOR = mat_pbr("wardrobe_inside", "rough_linen", 0.5, tint=(0.80, 0.77, 0.71), bump=0.1)
WARDROBES = [
    # x0, x1, front y, depth, height
    (0.30, 4.50, 5.30, 0.62, 2.55),
    (5.15, 6.35, 5.46, 0.46, 2.25),
]
for wx0, wx1, wy, wd, wh in WARDROBES:
    cx, cy = (wx0 + wx1) / 2, wy + wd / 2
    w = wx1 - wx0
    box(R, (wx0 + 0.015, cy, wh / 2), (0.03, wd, wh), OAK)  # sides
    box(R, (wx1 - 0.015, cy, wh / 2), (0.03, wd, wh), OAK)
    box(R, (cx, cy, wh - 0.015), (w, wd, 0.03), OAK)  # top
    box(R, (cx, cy + 0.03, 0.05), (w - 0.06, wd - 0.06, 0.1), BRONZE)  # recessed plinth
    box(R, (cx, cy, 0.11), (w - 0.06, wd, 0.02), OAK)  # floor of the wardrobe
    box(R, (cx, wy + wd - 0.012, wh / 2), (w - 0.06, 0.02, wh - 0.06), INTERIOR)  # back
    # inside: a shelf and a hanging rail
    box(R, (cx, cy, wh - 0.33), (w - 0.06, wd - 0.04, 0.025), OAK)
    tube(R, [(wx0 + 0.04, cy, wh - 0.42), (wx1 - 0.04, cy, wh - 0.42)], 0.012, BRASS)
    n = max(1, round(w / 1.05))  # dividers about every metre
    for k in range(1, n):
        box(R, (wx0 + k * w / n, cy, wh / 2), (0.025, wd - 0.02, wh - 0.06), OAK)
# pendant lamp (emitter) + cord
tube(R, [(3.1, 2.8, H), (3.1, 2.8, 2.25)], 0.006, BRONZE, seg=4)
lathe(R, (3.1, 2.8, 2.05), [(0.02, 0.22), (0.18, 0.18), (0.3, 0.0)], BRASS)
sphere(R, (3.1, 2.8, 2.05), 0.07, EMITM, kind="emit")

# ----------------------------------------------------------------------------
# THE ATELIER
# ----------------------------------------------------------------------------
R = "atelier"
FIG = (11.2, 3.0)
# one plinth for the visitor, on a soft rug
box(R, (FIG[0], FIG[1], 0.006), (3.6, 2.8, 0.012), mat_pbr("rug_atelier", "rough_linen", 0.35, tint=(0.50, 0.45, 0.38), bump=0.6))
cyl(R, (FIG[0], FIG[1], 0.012), 0.62, 0.17, mat("plinth", (0.84, 0.82, 0.78), 0.4), seg=64)
cyl(R, (FIG[0], FIG[1], 0.145), 0.628, 0.02, BRASS, seg=64)  # thin brass band
# three-panel folding screen behind the figure: oak frames, linen panels (no mirror behind the
# person: it would have to show their back, which we do not have)
SCREEN = mat_pbr("screen_linen", "rough_linen", 0.6, tint=(0.80, 0.77, 0.71), bump=0.2)
for k, a in ((-1, 0.35), (0, 0.0), (1, -0.35)):
    cx = 13.55 + (0.06 if k else 0)
    cy = FIG[1] + k * 0.72
    box(R, (cx, cy, 0.92), (0.045, 0.7, 1.84), OAK, rot_z=a)
    box(R, (cx - 0.026, cy, 0.96), (0.01, 0.6, 1.66), SCREEN, rot_z=a)
# (no curtains: thin cloth bakes as dark smudges at lightmap resolution)
# cutting table with fabric bolts
box(R, (8.9, 5.2, 0.88), (2.2, 0.9, 0.06), WALNUT)
for px, py in ((7.9, 4.85), (9.9, 4.85), (7.9, 5.55), (9.9, 5.55)):
    box(R, (px, py, 0.43), (0.06, 0.06, 0.86), WALNUT)
for i, c in enumerate([(0.70, 0.64, 0.55), (0.48, 0.50, 0.50), (0.30, 0.33, 0.38), (0.82, 0.80, 0.75)]):  # oat, stone, slate, ivory
    o = tube(R, [(8.2 + i * 0.4, 4.95, 0.96), (8.2 + i * 0.4, 5.45, 0.96)], 0.07, mat_pbr("bolt%d" % i, "rough_linen", 0.3, tint=c, bump=0.3), seg=16)
# sketch wall: pinned cards
for i in range(6):
    box(R, (7.1 + 0.02, 0.9 + i * 0.32, 1.6 + 0.2 * (i % 2)), (0.01, 0.24, 0.32), mat("paper", (0.88, 0.86, 0.80)))
# armchair (Poly Haven CC0), angled towards the plinth
ph_model(R, "modern_arm_chair_01", 12.85, 5.15, rot=-0.68)
plant(R, 13.5, 0.6, 1.6)
plant(R, 7.5, 5.5, 1.0)
# spot rig above the figure (emitters)
for dy in (-1.45, 0.0, 1.45):
    tube(R, [(FIG[0] - 0.4, FIG[1] + dy, H), (FIG[0] - 0.4, FIG[1] + dy, 2.7)], 0.006, BRONZE, seg=4)
    cyl(R, (FIG[0] - 0.4, FIG[1] + dy, 2.56), 0.07, 0.14, BRONZE)
    cyl(R, (FIG[0] - 0.4, FIG[1] + dy, 2.55), 0.05, 0.012, EMITM, kind="emit")

# ----------------------------------------------------------------------------
# THE LOOKBOOK: a quiet gallery. Saved looks hang in frames on the north wall and the
# week planner board sits beside them; both are drawn live in the browser, so the bake
# only holds the room, the picture rail and the furniture.
# ----------------------------------------------------------------------------
R = "lookbook"
# picture rail and a slim brass gallery light bar above the frames
box(R, (10.0, 14.40, 2.42), (9.6, 0.03, 0.04), WALNUT)
tube(R, [(8.8, 14.15, 2.62), (14.2, 14.15, 2.62)], 0.012, BRASS)
for x in (8.8, 14.2):
    tube(R, [(x, 14.42, 2.62), (x, 14.15, 2.62)], 0.008, BRASS)
# planner board backing (linen pinboard)
box(R, (7.05, 14.40, 1.45), (2.7, 0.03, 1.5), mat("pinboard", (0.62, 0.52, 0.40), 0.95))
box(R, (7.05, 14.41, 1.45), (2.78, 0.02, 1.58), WALNUT)
# long low bench facing the wall, and a reading table with stacked books
box(R, (10.6, 11.6, 0.42), (2.6, 0.48, 0.05), OAK)
for x in (9.5, 11.7):
    box(R, (x, 11.6, 0.2), (0.06, 0.4, 0.4), WALNUT)
box(R, (6.2, 9.4, 0.72), (1.1, 0.7, 0.04), WALNUT)
for px, py in ((5.75, 9.15), (6.65, 9.15), (5.75, 9.65), (6.65, 9.65)):
    cyl(R, (px, py, 0), 0.02, 0.7, BRASS, seg=10)
for i, c in enumerate([(0.15, 0.17, 0.2), (0.72, 0.68, 0.6), (0.45, 0.2, 0.15)]):
    box(R, (6.1, 9.4, 0.76 + i * 0.035), (0.32 - i * 0.03, 0.24, 0.032), mat("book%d" % i, c), rot_z=0.1 * i)
box(R, (10.0, 10.2, 0.006), (4.2, 2.8, 0.012), RUG)
plant(R, 5.6, 13.9, 1.5)
plant(R, 14.4, 6.6, 1.3)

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
bg.inputs["Color"].default_value = (0.62, 0.72, 0.92, 1)
bg.inputs["Strength"].default_value = 0.9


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


# sun: soft late-morning daylight from the south-west, 34 degrees up, near-neutral colour
el = math.radians(34)
d = Vector((0.85, 0.55, 0)).normalized()
d = Vector((d.x * math.cos(el), d.y * math.cos(el), -math.sin(el)))
sun = add_light("SUN", "sun", (0, 0, 10), 4.2, (1.0, 0.95, 0.88), angle=math.radians(2.5))
sun.rotation_euler = (-d).to_track_quat("Z", "Y").to_euler()

# interior lamps: warm white (about 3500K), gentle
WARM = (1.0, 0.86, 0.72)
add_light("POINT", "closet_pendant", (3.1, 2.8, 2.0), 90, WARM).data.shadow_soft_size = 0.15
add_light("AREA", "closet_corner", (5.9, 5.0, 2.9), 25, WARM, size=0.6)  # faint, keeps the dim corner readable
for dy in (-1.45, 0.0, 1.45):
    add_light("SPOT", "spot%.1f" % dy, (FIG[0] - 0.4, FIG[1] + dy, 2.5), 120 if dy == 0 else 70, WARM,
              rot=Euler((math.radians(15), 0, math.radians(-90))))
add_light("AREA", "atelier_fill", (10.5, 3.0, 2.95), 120, (1.0, 0.92, 0.84), size=2.5)
# lookbook: soft gallery wash on the frame wall and a warm ceiling fill
add_light("AREA", "gallery_wash", (11.5, 13.2, 2.9), 160, (1.0, 0.92, 0.84), size=3.5, rot=Euler((math.radians(-35), 0, 0)))
add_light("AREA", "lookbook_fill", (9.5, 9.5, 2.95), 110, (1.0, 0.92, 0.84), size=3.0)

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
# RENDER MODE: finished frames along the site's camera path (section 8 test)
#   Blender -b -P blender/build_rooms.py -- --render cams.json --out dir [--rw 1440 --rh 900 --rsamples 256 --first 0 --last 999]
# ----------------------------------------------------------------------------
RENDER = arg("--render", "")
if RENDER:
    import json

    cams = json.load(open(RENDER))["frames"]
    outdir = arg("--out", os.path.join(ROOT, "private", "render", "frames"))
    os.makedirs(outdir, exist_ok=True)
    EMITM.node_tree.nodes["Principled BSDF"].inputs["Emission Color"].default_value = (1, 0.88, 0.75, 1)
    EMITM.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 6
    MIRROR.node_tree.nodes["Principled BSDF"].inputs["Metallic"].default_value = 1.0
    MIRROR.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.02
    MIRROR.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.9, 0.92, 0.92, 1)
    for room in ROOMS:
        for o in caps[room]:
            o.hide_render = True
    # lighting modes, matching the live room's daylight / evening / office (Figure.tsx LIGHT)
    mode = arg("--light", "daylight")
    if mode == "evening":
        sun.data.energy = 0.9
        sun.data.color = (1.0, 0.62, 0.36)
        el2 = math.radians(6)
        d2 = Vector((0.85, 0.55, 0)).normalized()
        d2 = Vector((d2.x * math.cos(el2), d2.y * math.cos(el2), -math.sin(el2)))
        sun.rotation_euler = (-d2).to_track_quat("Z", "Y").to_euler()
        bg.inputs["Color"].default_value = (0.32, 0.36, 0.55, 1)
        bg.inputs["Strength"].default_value = 0.25
        for ob in bpy.data.objects:
            if ob.type == "LIGHT" and ob.name != "sun":
                ob.data.energy *= 1.8
                ob.data.color = (1.0, 0.76, 0.52)
    elif mode == "office":
        sun.data.energy = 1.4
        sun.data.color = (0.95, 0.97, 1.0)
        bg.inputs["Color"].default_value = (0.72, 0.78, 0.9, 1)
        bg.inputs["Strength"].default_value = 0.55
        for ob in bpy.data.objects:
            if ob.type == "LIGHT" and ob.name != "sun":
                ob.data.color = (0.93, 0.96, 1.0)
        for k, (lx, ly) in enumerate(((9.0, 2.0), (11.2, 3.0), (9.0, 4.0))):
            add_light("AREA", "office_panel%d" % k, (lx, ly, 2.97), 260, (0.93, 0.96, 1.0), size=1.2)
    # the live plants are real geometry here
    scene.render.resolution_x = arg("--rw", 1440)
    scene.render.resolution_y = arg("--rh", 900)
    scene.render.resolution_percentage = 100
    scene.cycles.samples = arg("--rsamples", 256)
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.015
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 6
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast" if "AgX - Medium High Contrast" in [i.identifier for i in scene.view_settings.bl_rna.properties["look"].enum_items] else "None"
    scene.view_settings.exposure = arg("--exposure", 0.3)
    scene.render.image_settings.file_format = "JPEG"
    scene.render.image_settings.quality = 90
    cd = bpy.data.cameras.new("cam")
    cd.sensor_fit = "VERTICAL"
    cd.clip_start = 0.05
    cam = bpy.data.objects.new("cam", cd)
    scene.collection.objects.link(cam)
    scene.camera = cam
    first, last = arg("--first", 0), arg("--last", 99999)
    for i, f in enumerate(cams):
        if i < first or i > last:
            continue
        path = os.path.join(outdir, "f%03d.jpg" % i)
        if os.path.exists(path):
            continue
        cd.angle = math.radians(f["fov"])
        cam.location = Vector(f["pos"])
        cam.rotation_euler = (Vector(f["look"]) - Vector(f["pos"])).to_track_quat("-Z", "Y").to_euler()
        t0 = time.time()
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        print("frame %d rendered in %.1fs" % (i, time.time() - t0), flush=True)
    sys.exit(0)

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
    # a separate UV layer for the bake; imported models keep theirs for their textures
    me = ob.data
    bake_uv = me.uv_layers.new(name="bake")
    me.uv_layers.active = bake_uv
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


for room in ROOMS:
    objs = parts[room]
    main = join(objs, "BAKE_" + room)
    cap = split_caps(main, room)
    if caps[room]:
        extra = join(caps[room] + ([cap] if cap else []), "CAP_" + room)
        cap = extra
    em = join(emit[room], "EMIT_" + room) if emit[room] else None
    if cap:
        cap.hide_render = True
    if em:
        em.hide_render = False  # emitters: tag via material
    main["room"] = room

# emitter material actually emits during the bake
EMITM.node_tree.nodes["Principled BSDF"].inputs["Emission Color"].default_value = (1, 0.88, 0.75, 1)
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
    # only the bake UVs go to the web
    for uv in [u for u in main.data.uv_layers if u.name != "bake"]:
        main.data.uv_layers.remove(uv)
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
    objs = [bpy.data.objects.get(n + room) for n in ("BAKE_", "CAP_", "EMIT_", "CEIL_")]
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
import json as _json

with open(os.path.join(OUT, "props.json"), "w") as fh:
    _json.dump(PROPS, fh, indent=1)
# content-hashed names + manifest, so browsers never mix old and new files
import subprocess

subprocess.run(["node", os.path.join(ROOT, "scripts", "rooms-manifest.mjs")], cwd=ROOT, check=False)
print("done")
