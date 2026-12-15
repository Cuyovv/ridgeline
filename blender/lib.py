"""Small modelling toolkit on top of bpy/bmesh used by the asset scripts.

Conventions (Blender space): Z up, -Y is "forward", +X is the rider's left.
The glTF exporter converts to three.js space as (x, z, -y), so forward
becomes +Z and up becomes +Y in the game.
"""
import math
import random

import bpy  # noqa: must precede bmesh
import bmesh
from mathutils import Matrix, Vector, noise

# --------------------------------------------------------------------------- scene


def reset():
    _mats.clear()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.curves, bpy.data.objects):
        for item in list(coll):
            coll.remove(item)


def link(obj):
    bpy.context.scene.collection.objects.link(obj)
    return obj


# --------------------------------------------------------------------------- materials

_mats = {}
_tints = {}


def mat(name, color, rough=0.6, metal=0.0, vcol=False, emit=None, double=False):
    """Principled material. `color` is sRGB hex or tuple."""
    key = name
    if key in _mats and _mats[key].name in bpy.data.materials:
        return _mats[key]
    m = bpy.data.materials.new(name)
    if not m.node_tree:
        m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
    rgb = hex_to_linear(color) if isinstance(color, str) else color
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if vcol:
        # colour lives entirely in the vertex colours (tinted by `color`, see vcolor)
        attr = nt.nodes.new("ShaderNodeVertexColor")
        attr.layer_name = "Col"
        nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
        h = color.lstrip("#")
        _tints[name] = tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    if emit:
        bsdf.inputs["Emission Color"].default_value = (*hex_to_linear(emit), 1.0)
        bsdf.inputs["Emission Strength"].default_value = 1.0
    m.diffuse_color = (*rgb, 1.0)
    m.use_backface_culling = not double
    _mats[key] = m
    return m


def hex_to_linear(h):
    h = h.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i : i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def set_mat(obj, m):
    obj.data.materials.clear()
    obj.data.materials.append(m)
    return obj


# --------------------------------------------------------------------------- mesh helpers


def mesh_obj(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return link(bpy.data.objects.new(name, me))


def apply_mods(obj):
    """Bake the modifier stack into the mesh (no operator context needed)."""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev)
    old = obj.data
    obj.modifiers.clear()
    obj.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return obj


def bake_transform(obj):
    obj.data.transform(obj.matrix_basis)
    obj.matrix_basis = Matrix.Identity(4)
    return obj


def smooth(obj, angle=35):
    me = obj.data
    for p in me.polygons:
        p.use_smooth = True
    if angle is not None:
        me.set_sharp_from_angle(angle=math.radians(angle))
    return obj


def flat(obj):
    for p in obj.data.polygons:
        p.use_smooth = False
    return obj


def bevel(obj, width=0.01, segs=2, angle=40):
    m = obj.modifiers.new("bev", "BEVEL")
    m.width = width
    m.segments = segs
    m.limit_method = "ANGLE"
    m.angle_limit = math.radians(angle)
    m.harden_normals = False
    return apply_mods(obj)


def subsurf(obj, levels=2):
    m = obj.modifiers.new("sub", "SUBSURF")
    m.levels = levels
    m.render_levels = levels
    return apply_mods(obj)


def box(name, size, loc=(0, 0, 0), m=None, rot=(0, 0, 0), bev=0.0, segs=2):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    o = mesh_obj(name, bm)
    o.rotation_euler = rot
    o.location = loc
    bake_transform(o)
    if bev:
        bevel(o, bev, segs)
    if m:
        set_mat(o, m)
    return o


def cyl(name, r, depth, loc=(0, 0, 0), rot=(0, 0, 0), verts=16, m=None, r2=None, caps=True):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=caps, cap_tris=False, segments=verts,
        radius1=r, radius2=r if r2 is None else r2, depth=depth,
    )
    o = mesh_obj(name, bm)
    o.rotation_euler = rot
    o.location = loc
    bake_transform(o)
    if m:
        set_mat(o, m)
    return o


def sphere(name, r, loc=(0, 0, 0), scale=(1, 1, 1), segs=16, rings=10, m=None):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=r)
    bmesh.ops.scale(bm, vec=Vector(scale), verts=bm.verts)
    o = mesh_obj(name, bm)
    o.location = loc
    bake_transform(o)
    if m:
        set_mat(o, m)
    return o


def torus(name, R, r, loc=(0, 0, 0), rot=(0, 0, 0), seg=32, mseg=8, m=None):
    bm = bmesh.new()
    rings = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        ring = []
        for j in range(mseg):
            b = 2 * math.pi * j / mseg
            x = (R + r * math.cos(b)) * math.cos(a)
            y = (R + r * math.cos(b)) * math.sin(a)
            z = r * math.sin(b)
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)
    for i in range(seg):
        for j in range(mseg):
            a, b = rings[i][j], rings[(i + 1) % seg][j]
            c, d = rings[(i + 1) % seg][(j + 1) % mseg], rings[i][(j + 1) % mseg]
            bm.faces.new((a, b, c, d))
    o = mesh_obj(name, bm)
    o.rotation_euler = rot
    o.location = loc
    bake_transform(o)
    if m:
        set_mat(o, m)
    return o


def tube(name, pts, r, m=None, res=3, smooth_path=True, verts_around=None):
    """Round tube following a 3D polyline (NURBS-smoothed when smooth_path)."""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = r
    cu.bevel_resolution = res if verts_around is None else max(0, verts_around // 4 - 1)
    cu.use_fill_caps = True
    cu.resolution_u = 8
    if smooth_path and len(pts) > 2:
        sp = cu.splines.new("NURBS")
        sp.points.add(len(pts) - 1)
        for p, c in zip(sp.points, pts):
            p.co = (*c, 1.0)
        sp.use_endpoint_u = True
        sp.order_u = min(4, len(pts))
    else:
        sp = cu.splines.new("POLY")
        sp.points.add(len(pts) - 1)
        for p, c in zip(sp.points, pts):
            p.co = (*c, 1.0)
    o = link(bpy.data.objects.new(name + "_crv", cu))
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    bpy.data.objects.remove(o)
    bpy.data.curves.remove(cu)
    mo = link(bpy.data.objects.new(name, me))
    smooth(mo, 50)
    if m:
        set_mat(mo, m)
    return mo


def loft(name, sections, closed=True, cap=True, m=None):
    """Skin a list of equal-length vertex rings into a mesh."""
    bm = bmesh.new()
    rings = [[bm.verts.new(v) for v in sec] for sec in sections]
    n = len(sections[0])
    for a, b in zip(rings[:-1], rings[1:]):
        rng = range(n) if closed else range(n - 1)
        for j in rng:
            bm.faces.new((a[j], a[(j + 1) % n], b[(j + 1) % n], b[j]))
    if cap and closed:
        caps = [bm.faces.new(list(reversed(rings[0]))), bm.faces.new(rings[-1])]
        # fan-triangulate caps around a centre vertex so subdivision stays clean
        bmesh.ops.poke(bm, faces=caps)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = mesh_obj(name, bm)
    if m:
        set_mat(o, m)
    return o


def rounded_rect(cx, cy, w, h, r, n=4):
    """Points of a rounded rectangle in a 2D plane (counter-clockwise)."""
    pts = []
    r = min(r, w / 2 - 1e-4, h / 2 - 1e-4)
    corners = [(w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90),
               (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)]
    for ox, oy, a0 in corners:
        for i in range(n + 1):
            a = math.radians(a0 + 90 * i / n)
            pts.append((cx + ox + r * math.cos(a), cy + oy + r * math.sin(a)))
    return pts


def arc_plate(name, center, radius, a0, a1, width, thick, segs=16, m=None, taper=None, axis="X"):
    """Curved plate around an axis (used for fenders). Angles in degrees, measured
    in the Y/Z plane from -Y (forward) towards +Z (up)."""
    bm = bmesh.new()
    rows = []
    for i in range(segs + 1):
        t = i / segs
        a = math.radians(a0 + (a1 - a0) * t)
        w = width * (taper(t) if taper else 1.0)
        y = center[1] - radius * math.cos(a)
        z = center[2] + radius * math.sin(a)
        ny, nz = -math.cos(a), math.sin(a)
        row = []
        for sx in (-1, 1):
            for off in (0, thick):
                row.append(bm.verts.new((center[0] + sx * w / 2, y + ny * off, z + nz * off)))
        rows.append(row)
    for a, b in zip(rows[:-1], rows[1:]):
        # row layout: [L-in, L-out, R-in, R-out]
        bm.faces.new((a[1], a[3], b[3], b[1]))  # outer
        bm.faces.new((a[0], b[0], b[2], a[2]))  # inner
        bm.faces.new((a[0], a[1], b[1], b[0]))  # left
        bm.faces.new((a[2], b[2], b[3], a[3]))  # right
    for r_ in (rows[0], rows[-1]):
        bm.faces.new((r_[0], r_[2], r_[3], r_[1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    o = mesh_obj(name, bm)
    if m:
        set_mat(o, m)
    return o


def join(objs, name):
    objs = [o for o in objs if o is not None]
    base = objs[0]
    bm = bmesh.new()
    mats = []
    for o in objs:
        me = o.data.copy()
        me.transform(o.matrix_world)
        # remap material indices into the merged list
        remap = []
        for mm in o.data.materials:
            if mm not in mats:
                mats.append(mm)
            remap.append(mats.index(mm))
        for p in me.polygons:
            p.material_index = remap[p.material_index] if remap else 0
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for mm in mats:
        me.materials.append(mm)
    for o in objs:
        bpy.data.objects.remove(o)
    return link(bpy.data.objects.new(name, me))


def set_origin(obj, point):
    p = Vector(point)
    obj.data.transform(Matrix.Translation(-p))
    obj.location = p
    return obj


def parent_keep(child, parent):
    bpy.context.view_layer.update()
    mw = child.matrix_world.copy()
    child.parent = parent
    child.matrix_parent_inverse = Matrix.Identity(4)
    child.matrix_world = mw
    return child


def mirror_x(obj):
    """Return a mirrored copy across X=0."""
    c = obj.copy()
    c.data = obj.data.copy()
    c.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
    c.data.flip_normals()
    link(c)
    return c


def displace_noise(obj, amount, scale, seed=0, octaves=3):
    off = Vector((seed * 13.1, seed * 7.7, seed * 3.3))
    for v in obj.data.vertices:
        n = noise.fractal(v.co * scale + off, 0.5, 2.0, octaves)
        v.co += v.normal * n * amount
    return obj


def vcolor(obj, fn):
    """Paint a 'Col' corner color attribute; fn(co, normal) -> (r,g,b)."""
    me = obj.data
    if "Col" not in me.color_attributes:
        me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    attr = me.color_attributes["Col"]
    me.color_attributes.active_color = attr
    tint = _tints.get(me.materials[0].name, (1, 1, 1)) if len(me.materials) else (1, 1, 1)
    for poly in me.polygons:
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            v = me.vertices[vi]
            c = fn(v.co, poly.normal)
            attr.data[li].color_srgb = (min(1, c[0] * tint[0]), min(1, c[1] * tint[1]), min(1, c[2] * tint[2]), 1.0)
    return obj


def align_rot(d):
    """Euler rotation that points +Z along d."""
    return Vector((0, 0, 1)).rotation_difference(Vector(d).normalized()).to_euler()


def export(path):
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=False,
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_vertex_color="MATERIAL",
        export_cameras=False,
        export_lights=False,
    )


rng = random.Random(7)
