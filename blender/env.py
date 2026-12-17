"""World props. Every prop is a top-level object with its origin on the ground
at its base, so the game can instance them directly.

PineA/B/C, PineDead, Birch, RockA/B/C, Log, Stump, Grass, Fern,
Kicker (4.5 m long, 2.6 m wide, 1.4 m lip; deck height h = H * t^2),
Gate (10 m wide arch with a 'Banner' material for painted text),
Stake (course marker), StartHut,
FoamCube, PitBoard, WallPlank (bike park: foam pit and wall rides)."""
import math
import os
import random
import sys

import bpy  # noqa: must precede bmesh
import bmesh
from mathutils import Matrix, Vector, noise

sys.path.insert(0, os.path.dirname(__file__))
from lib import *  # noqa

R = random.Random(11)


def M():
    return dict(
        bark=mat("Bark", "#4A3A2E", 0.95, vcol=True),
        barkdead=mat("BarkDead", "#7C7064", 0.9, vcol=True),
        birch=mat("BirchBark", "#E4E0D6", 0.8, vcol=True),
        needles=mat("Needles", "#FFFFFF", 0.85, vcol=True),
        leaves=mat("Leaves", "#FFFFFF", 0.8, vcol=True),
        rock=mat("Rock", "#FFFFFF", 0.9, vcol=True),
        grass=mat("GrassBlade", "#FFFFFF", 0.9, vcol=True, double=True),
        wood=mat("Wood", "#9C7A55", 0.8, vcol=True),
        woodend=mat("WoodEnd", "#C9A979", 0.8),
        steel=mat("Bracket", "#55595F", 0.4, 0.8),
        banner=mat("Banner", "#F2EFE7", 0.7, double=True),
        flag=mat("Flag", "#E5531A", 0.7, double=True),
        tin=mat("Tin", "#7E8288", 0.45, 0.7),
        sand=mat("Sandstone", "#FFFFFF", 0.92, vcol=True),
        foam=mat("Foam", "#FFFFFF", 1.0, vcol=True),
    )


def lerp(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def srgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))


def bark_colour(co, n):
    v = 0.82 + 0.3 * noise.noise(Vector((co.x * 3, co.y * 3, co.z * 9)))
    return (v, v * 0.97, v * 0.93)


def trunk(name, h, r0, r1, m, segs=9, lean=0.0, bend=0.0):
    secs = []
    rings = 6
    for i in range(rings + 1):
        t = i / rings
        r = r0 + (r1 - r0) * t ** 0.8
        flare = 1 + 0.45 * max(0, 0.18 - t) / 0.18  # root flare
        cx = lean * t * h + bend * math.sin(t * math.pi) * h
        sec = []
        for k in range(segs):
            a = 2 * math.pi * k / segs
            rr = r * flare * (1 + 0.08 * noise.noise(Vector((k * 0.7, i * 0.9, 0.3))))
            sec.append(Vector((cx + math.cos(a) * rr, math.sin(a) * rr, t * h)))
        secs.append(sec)
    o = loft(name, secs, m=m)
    smooth(o, 60)
    vcolor(o, bark_colour)
    return o


def pine_layer(cx, cy, z_base, height, radius, segs, droop, seed, base_col, tip_col, snow=0.0):
    """Conical needle skirt with a jagged, drooping hem."""
    bm = bmesh.new()
    top = bm.verts.new((cx, cy, z_base + height))
    hem, inner = [], []
    for k in range(segs):
        a = 2 * math.pi * (k + R.random() * 0.35) / segs
        r = radius * (0.82 + 0.3 * R.random())
        dz = -droop * (0.6 + 0.6 * R.random())
        hem.append(bm.verts.new((cx + math.cos(a) * r, cy + math.sin(a) * r, z_base + dz)))
        inner.append(bm.verts.new((cx + math.cos(a) * r * 0.45, cy + math.sin(a) * r * 0.45, z_base + height * 0.22)))
    # mid ring gives the cone a slight convex profile
    mid = []
    for k in range(segs):
        p = hem[k].co
        q = Vector((cx, cy, z_base + height))
        m = p.lerp(q, 0.5)
        d = Vector((m.x - cx, m.y - cy, 0))
        m += d * 0.14 + Vector((0, 0, 0.05 * height))
        mid.append(bm.verts.new(m))
    for k in range(segs):
        k2 = (k + 1) % segs
        bm.faces.new((top, mid[k], mid[k2]))
        bm.faces.new((mid[k], hem[k], hem[k2], mid[k2]))
        bm.faces.new((hem[k], inner[k], inner[k2], hem[k2]))
    centre = bm.verts.new((cx, cy, z_base + height * 0.22))
    for k in range(segs):
        bm.faces.new((inner[k], centre, inner[(k + 1) % segs]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # flip so they face outwards (recalc may choose inward for open shells)
    o = mesh_obj("layer", bm)
    o.data.update()
    up = sum((p.normal.z for p in o.data.polygons[: segs]), 0)
    if up < 0:
        o.data.flip_normals()
    zmin, zmax = z_base - droop * 1.2, z_base + height

    def col(co, n):
        t = max(0.0, min(1.0, (co.z - zmin) / (zmax - zmin)))
        rad = math.hypot(co.x - cx, co.y - cy) / radius
        c = lerp(base_col, tip_col, 0.35 * t + 0.55 * rad)
        if n.z < -0.2:  # undersides darker: fake occlusion
            c = tuple(x * 0.45 for x in c)
        elif snow:
            # snow sits on the upper face of each skirt, thinning towards the hem
            patch = noise.noise(Vector((co.x * 1.1, co.y * 1.1, co.z * 0.8)) + Vector((seed, 0, 0)))
            up = max(0.0, min(1.0, (n.z - 0.12) / 0.3))
            amt = up * (1.0 - 0.6 * rad) + patch * 0.7 - 0.27
            amt = max(0.0, min(1.0, amt * 2.8)) * snow
            c = lerp(c, (0.9, 0.93, 0.97), amt)
        j = 0.9 + 0.2 * R.random()
        return tuple(x * j for x in c)

    vcolor(o, col)
    flat(o)
    return o


def pine(name, height, width, layers, mm, seed, palette, trunk_r=0.22, snow=0.0):
    R.seed(seed)
    parts = [trunk(name + "_trunk", height * 0.92, trunk_r, trunk_r * 0.18, mm["bark"], lean=0.0)]
    base, tip = palette
    z0 = height * 0.18
    for i in range(layers):
        t = i / (layers - 1)
        z = z0 + (height * 0.80 - z0) * t ** 0.92
        rad = width * (1 - t) ** 0.85 * (0.92 + 0.16 * R.random()) + 0.35
        h = height * (0.30 - 0.12 * t)
        lay = pine_layer(R.uniform(-0.08, 0.08), R.uniform(-0.08, 0.08), z, h, rad, 11 if t < 0.6 else 8,
                         0.35 + 0.5 * (1 - t), seed + i, base, tip, snow=snow)
        set_mat(lay, mm["needles"])
        parts.append(lay)
    return join(parts, name)


def dead_pine(name, mm):
    R.seed(5)
    parts = [trunk(name + "_t", 11, 0.2, 0.03, mm["barkdead"], lean=0.02)]
    for i in range(14):
        z = 2.5 + i * 0.6
        a = R.random() * math.tau
        L = (1.8 - z * 0.12) * (0.6 + 0.5 * R.random())
        p0 = Vector((0.02 * z, 0, z))
        p1 = p0 + Vector((math.cos(a) * L, math.sin(a) * L, -0.2 * L))
        parts.append(cyl("br", 0.035, L, loc=(p0 + p1) / 2, rot=align_rot(p1 - p0), verts=5, m=mm["barkdead"], r2=0.008))
    o = join(parts, name)
    vcolor(o, bark_colour)
    return o


def birch(name, mm, seed, leaves=("#4F6B2A", "#A7B25A"), clumps=7):
    R.seed(seed)
    h = 9.5
    parts = []
    tr = trunk(name + "_t", h * 0.85, 0.13, 0.04, mm["birch"], lean=0.03)

    def birch_col(co, n):
        band = noise.noise(Vector((co.x * 2, co.y * 2, co.z * 4.5)))
        return (0.25, 0.24, 0.23) if band > 0.42 else (1, 1, 1)

    vcolor(tr, birch_col)
    parts.append(tr)
    leaves_base, leaves_tip = srgb(leaves[0]), srgb(leaves[1])
    for i in range(clumps):
        c = Vector((R.uniform(-1.1, 1.1) + 0.2, R.uniform(-1.1, 1.1), R.uniform(4.6, 8.4)))
        s = R.uniform(1.0, 1.7)
        b = sphere("clump", s, loc=c, scale=(1, 1, 0.8), segs=10, rings=6)
        displace_noise(b, 0.35 * s, 0.9, seed=i)
        flat(b)

        def col(co, n, c=c, s=s):
            t = max(0, min(1, (co.z - (c.z - s)) / (2 * s)))
            k = lerp(leaves_base, leaves_tip, 0.25 + 0.6 * t * max(0.2, n.z * 0.5 + 0.5))
            j = 0.88 + 0.24 * R.random()
            return tuple(x * j for x in k)

        vcolor(b, col)
        set_mat(b, mm["leaves"])
        parts.append(b)
    return join(parts, name)


def rock(name, mm, seed, scale, sharp=0.5):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
    o = mesh_obj(name, bm)
    o.data.transform(Matrix.Diagonal((*scale, 1)))
    displace_noise(o, 0.28, 0.9, seed=seed, octaves=4)
    # flatten underside so it sits on the ground
    for v in o.data.vertices:
        if v.co.z < -0.25 * scale[2]:
            v.co.z = -0.25 * scale[2] + (v.co.z + 0.25 * scale[2]) * 0.15
    dec = o.modifiers.new("dec", "DECIMATE")
    dec.ratio = 0.35
    apply_mods(o)
    flat(o)
    zmin = min(v.co.z for v in o.data.vertices)
    o.data.transform(Matrix.Translation((0, 0, -zmin - 0.08 * scale[2])))
    stone, lichen, moss = srgb("#8C8A84"), srgb("#A6A48E"), srgb("#5D6B3A")

    def col(co, n):
        k = 0.82 + 0.3 * noise.noise(co * 1.7 + Vector((seed, 0, 0)))
        c = tuple(x * k for x in stone)
        if n.z > 0.55:
            c = lerp(c, moss, min(1, (n.z - 0.55) * 2.2) * (0.6 + 0.4 * noise.noise(co * 3)))
        elif noise.noise(co * 4 + Vector((0, seed, 0))) > 0.35:
            c = lerp(c, lichen, 0.5)
        if co.z < 0.12 * scale[2]:
            c = tuple(x * 0.7 for x in c)
        return c

    vcolor(o, col)
    set_mat(o, mm["rock"])
    return o


def grass(name, mm, seed, n=11, h=0.45, spread=0.18, palette=("#55632F", "#B8B067")):
    R.seed(seed)
    bm = bmesh.new()
    base, tip = srgb(palette[0]), srgb(palette[1])
    cols = {}
    for i in range(n):
        a = R.random() * math.tau
        r = R.random() * spread
        x0, y0 = math.cos(a) * r, math.sin(a) * r
        hh = h * R.uniform(0.6, 1.15)
        lean_a = a + R.uniform(-0.5, 0.5)
        lean = R.uniform(0.15, 0.4) * hh
        w = 0.045 * R.uniform(0.7, 1.2)
        rot = R.random() * math.pi
        rows = []
        for j in range(4):
            t = j / 3
            cx = x0 + math.cos(lean_a) * lean * t * t
            cy = y0 + math.sin(lean_a) * lean * t * t
            ww = w * (1 - t) + 0.002
            dx, dy = math.cos(rot) * ww, math.sin(rot) * ww
            l = bm.verts.new((cx - dx, cy - dy, hh * t))
            rr = bm.verts.new((cx + dx, cy + dy, hh * t))
            cols[l] = cols[rr] = t
            rows.append((l, rr))
        for (a1, b1), (a2, b2) in zip(rows[:-1], rows[1:]):
            bm.faces.new((a1, b1, b2, a2))
    o = mesh_obj(name, bm)
    me = o.data
    me.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
    attr = me.color_attributes["Col"]
    me.color_attributes.active_color = attr
    zs = [v.co.z for v in me.vertices]
    hmax = max(zs)
    for poly in me.polygons:
        for li in poly.loop_indices:
            v = me.vertices[me.loops[li].vertex_index]
            c = lerp(base, tip, (v.co.z / hmax) ** 0.8)
            attr.data[li].color_srgb = (*c, 1)
    for p in me.polygons:
        p.use_smooth = True
    # normals pointing up make the tuft light like the ground beneath it
    set_mat(o, mm["grass"])
    return o


def fern(name, mm, seed):
    R.seed(seed)
    parts = []
    base, tip = srgb("#3E5A24"), srgb("#8FA04A")
    bm = bmesh.new()
    for i in range(9):
        a = i / 9 * math.tau + R.uniform(-0.2, 0.2)
        L = R.uniform(0.5, 0.8)
        pts = []
        for j in range(6):
            t = j / 5
            r = L * t
            z = 0.45 * L * math.sin(t * math.pi * 0.85)
            w = 0.09 * math.sin(math.pi * min(1, t * 1.1 + 0.05))
            px, py = math.cos(a) * r, math.sin(a) * r
            nx, ny = -math.sin(a) * w, math.cos(a) * w
            pts.append((bm.verts.new((px - nx, py - ny, z - w * 0.4)), bm.verts.new((px + nx, py + ny, z - w * 0.4)), bm.verts.new((px, py, z + 0.02))))
        for (a1, b1, c1), (a2, b2, c2) in zip(pts[:-1], pts[1:]):
            bm.faces.new((a1, c1, c2, a2))
            bm.faces.new((c1, b1, b2, c2))
    o = mesh_obj(name, bm)
    vcolor(o, lambda co, n: lerp(base, tip, min(1, math.hypot(co.x, co.y) / 0.7)))
    flat(o)
    set_mat(o, mm["grass"])
    return o


def log(name, mm, length=6.0, r=0.32):
    parts = []
    lg = cyl("logbody", r, length, rot=(0, math.pi / 2, 0), verts=12, m=mm["bark"], caps=False, r2=r * 0.85)
    displace_noise(lg, 0.03, 2.0)
    smooth(lg, 50)
    vcolor(lg, bark_colour)
    parts.append(lg)
    for sx, rr in ((-1, r), (1, r * 0.85)):
        c = cyl("end", rr * 0.97, 0.02, loc=(sx * length / 2, 0, 0), rot=(0, math.pi / 2, 0), verts=12, m=mm["woodend"])
        parts.append(c)
    for i in range(4):
        x = R.uniform(-length / 2.5, length / 2.5)
        a = R.uniform(0, math.tau)
        p0 = Vector((x, math.cos(a) * r * 0.8, math.sin(a) * r * 0.8))
        p1 = p0 + Vector((R.uniform(-0.2, 0.2), math.cos(a) * 0.4, math.sin(a) * 0.4))
        b = cyl("stub", 0.05, 0.4, loc=(p0 + p1) / 2, rot=align_rot(p1 - p0), verts=6, r2=0.02, m=mm["bark"])
        vcolor(b, bark_colour)
        parts.append(b)
    o = join(parts, name)
    o.data.transform(Matrix.Translation((0, 0, r * 0.8)))
    return o


def stump(name, mm):
    s = trunk(name + "_s", 0.55, 0.38, 0.33, mm["bark"], segs=11)
    top = cyl("top", 0.34, 0.02, loc=(0, 0, 0.55), verts=11, m=mm["woodend"])
    return join([s, top], name)


def kicker(name, mm, L=4.5, W=2.6, H=1.4):
    """Wooden kicker. Travel direction is -Y (three.js +Z); the lip is at y=-L."""
    parts = []
    n = 14

    def h(t):
        return H * t * t

    for i in range(n):
        t0, t1 = i / n, (i + 1) / n
        tm = (t0 + t1) / 2
        y0, y1 = -t0 * L, -t1 * L
        z0, z1 = h(t0), h(t1)
        d = Vector((0, y1 - y0, z1 - z0))
        length = d.length * 0.95
        c = Vector((0, (y0 + y1) / 2, (z0 + z1) / 2)) + Vector((0, -d.z, d.y)).normalized() * 0.025
        p = box("plank", (W, length, 0.05), loc=c, rot=(math.atan2(d.z, -d.y) * -1 + 0, 0, 0), bev=0.01, segs=1, m=mm["wood"])
        # rotate correctly: plank length along -Y rising in Z
        parts.append(p)
    # stringers: profile plates on both sides and in the middle
    prof = [(-t * L, h(t)) for t in [k / 16 for k in range(17)]] + [(-L, 0.0), (0.0, 0.0)]
    for x in (-W / 2 + 0.06, 0.0, W / 2 - 0.06):
        bm = bmesh.new()
        outer = [bm.verts.new((x + 0.04, y, z - 0.05)) for y, z in prof]
        inner = [bm.verts.new((x - 0.04, y, z - 0.05)) for y, z in prof]
        bm.faces.new(outer)
        bm.faces.new(list(reversed(inner)))
        k = len(prof)
        for i in range(k):
            bm.faces.new((outer[i], outer[(i + 1) % k], inner[(i + 1) % k], inner[i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        s = mesh_obj("stringer", bm)
        flat(s)
        set_mat(s, mm["wood"])
        parts.append(s)
    for t in (0.55, 0.8, 1.0):
        for x in (-W / 2 + 0.06, W / 2 - 0.06):
            parts.append(box("post", (0.12, 0.12, h(t)), loc=(x * 1.05, -t * L + 0.06, h(t) / 2), m=mm["wood"]))
    parts.append(box("brace", (W, 0.08, 0.12), loc=(0, -L + 0.06, 0.25), m=mm["wood"]))
    o = join(parts, name)

    def col(co, n):
        k = 0.78 + 0.35 * noise.noise(Vector((co.x * 0.4, co.y * 6, co.z * 6)))
        return (k, k * 0.97, k * 0.92)

    vcolor(o, col)
    return o


def gate(name, mm, width=10.0, height=4.6):
    parts = []
    for sx in (-1, 1):
        p = trunk("post", height, 0.2, 0.16, mm["bark"], segs=10)
        p.data.transform(Matrix.Translation((sx * width / 2, 0, 0)))
        parts.append(p)
        parts.append(cyl("flagpole", 0.025, 1.4, loc=(sx * width / 2, 0, height + 0.7), verts=6, m=mm["steel"]))
        fl = box("flag", (0.02, 0.7, 0.45), loc=(sx * width / 2, -0.37, height + 1.15), m=mm["flag"])
        parts.append(fl)
    beam = cyl("beam", 0.17, width + 0.8, loc=(0, 0, height - 0.15), rot=(0, math.pi / 2, 0), verts=10, m=mm["bark"])
    vcolor(beam, bark_colour)
    smooth(beam, 50)
    parts.append(beam)
    # banner: plane with UVs on both faces, hanging under the beam
    bw, bh = width - 1.0, 1.1
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    z0, z1 = height - 0.35 - bh, height - 0.35
    for face_y, flip in ((-0.03, False), (0.03, True)):
        quad = [(-bw / 2, z0), (bw / 2, z0), (bw / 2, z1), (-bw / 2, z1)]
        vs = [bm.verts.new((x, face_y, z)) for x, z in quad]
        f = bm.faces.new(vs if not flip else list(reversed(vs)))
        for loop in f.loops:
            x, z = loop.vert.co.x, loop.vert.co.z
            u = (x + bw / 2) / bw
            loop[uv].uv = (1 - u if flip else u, (z - z0) / bh)
    o_b = mesh_obj("banner", bm)
    set_mat(o_b, mm["banner"])
    for k in range(2):
        for sx in (-1, 1):
            parts.append(cyl("rope", 0.012, 0.36, loc=(sx * (bw / 2 - 0.2), 0, height - 0.17), verts=5, m=mm["steel"]))
    parts.append(o_b)
    return join(parts, name)


def stake(name, mm):
    s = box("stake", (0.06, 0.06, 1.15), loc=(0, 0, 0.575), m=mm["wood"])
    tip = cyl("tip", 0.045, 0.06, loc=(0, 0, 1.18), verts=4, r2=0.0, m=mm["wood"])
    band = box("band", (0.065, 0.065, 0.16), loc=(0, 0, 0.98), m=mm["flag"])
    o = join([s, tip, band], name)
    vcolor(o, lambda co, n: (0.9, 0.9, 0.9))
    return o


def start_hut(name, mm):
    """Timber start platform with a tin roof. Riders roll out towards -Y."""
    parts = []
    W, D, H = 7.0, 5.0, 1.2
    for i in range(int(D / 0.2)):
        parts.append(box("deck", (W, 0.18, 0.06), loc=(0, D / 2 - 0.1 - i * 0.2, H), bev=0.008, segs=1, m=mm["wood"]))
    for x in (-W / 2 + 0.15, W / 2 - 0.15):
        for y in (-D / 2 + 0.15, D / 2 - 0.15):
            parts.append(box("leg", (0.18, 0.18, H + 2.6), loc=(x, y, (H + 2.6) / 2), m=mm["wood"]))
    # ramp down to the trail
    for i in range(10):
        t0 = i / 10
        y = -D / 2 - 0.25 - t0 * 4.0
        z = H * (1 - t0) - 0.03
        parts.append(box("rampboard", (3.0, 0.38, 0.05), loc=(0, y, z), rot=(math.atan2(H, 4.0), 0, 0), m=mm["wood"]))
    parts.append(box("roof", (W + 0.8, D + 0.8, 0.05), loc=(0, 0.3, H + 2.7), rot=(math.radians(-8), 0, 0), m=mm["tin"]))
    for k in range(18):
        parts.append(box("rib", (0.03, D + 0.8, 0.04), loc=(-W / 2 - 0.3 + k * (W + 0.6) / 17, 0.3, H + 2.75), rot=(math.radians(-8), 0, 0), m=mm["tin"]))
    parts.append(box("rail", (W, 0.08, 0.08), loc=(0, D / 2 - 0.1, H + 1.0), m=mm["wood"]))
    for x in (-W / 2 + 0.15, W / 2 - 0.15):
        parts.append(box("srail", (0.08, D, 0.08), loc=(x, 0, H + 1.0), m=mm["wood"]))
    o = join(parts, name)

    def col(co, n):
        k = 0.78 + 0.35 * noise.noise(Vector((co.x * 6, co.y * 0.5, co.z * 6)))
        return (k, k * 0.97, k * 0.92)

    vcolor(o, col)
    return o


def foam_cube(name, mm, size=0.5):
    """Soft foam block for the pit: well-rounded, a little squashed and lumpy.
    White, so the game tints each one with an instance colour."""
    o = box(name, (size, size, size * 0.92), loc=(0, 0, size * 0.46), bev=size * 0.16, segs=3)
    me = o.data
    for v in me.vertices:
        co = v.co
        d = noise.noise(Vector((co.x * 7 + 3, co.y * 7, co.z * 7))) * 0.018
        squash = 1 - 0.06 * max(0, co.z - size * 0.6) / size
        v.co = Vector((co.x * squash + co.x * d * 4, co.y * squash + co.y * d * 4, co.z + d))
    smooth(o, 50)
    set_mat(o, mm["foam"])

    def col(co, n):
        # open-cell foam: slightly darker pores, lighter top
        k = 0.82 + 0.1 * n.z + 0.06 * noise.noise(Vector((co.x * 40, co.y * 40, co.z * 40)))
        return (k, k, k)

    vcolor(o, col)
    return o


def pit_board(name, mm, L=2.0, depth=1.95):
    """One bay of the foam pit's timber retaining wall. Origin at the rim;
    the boarded face looks along -Y (three.js +Z, into the pit), posts behind."""
    parts = []
    n = 6
    ph = (depth + 0.2) / n
    for i in range(n):
        z = 0.2 - (i + 0.5) * ph
        parts.append(box("board", (L - 0.01, 0.05, ph - 0.018), loc=(0, 0.025, z), bev=0.008, segs=1, m=mm["wood"]))
    for x in (-L / 2 + 0.05, L / 2 - 0.05):
        parts.append(box("post", (0.11, 0.11, depth + 0.42), loc=(x, 0.11, 0.21 - (depth + 0.42) / 2 + 0.01), bev=0.01, segs=1, m=mm["wood"]))
    parts.append(box("cap", (L, 0.22, 0.07), loc=(0, 0.07, 0.24), bev=0.012, segs=1, m=mm["wood"]))
    o = join(parts, name)

    def col(co, n):
        k = 0.74 + 0.32 * noise.noise(Vector((co.x * 0.6 + 4, co.y * 8, co.z * 9)))
        return (k, k * 0.96, k * 0.9)

    vcolor(o, col)
    return o


def wall_plank(name, mm, L=2.4, W=0.2, T=0.05):
    """A deck board for the wall rides, laid along the line (three.js +Z).
    Origin at the middle of its underside."""
    o = box(name, (W - 0.012, L - 0.02, T), loc=(0, 0, T / 2), bev=0.008, segs=1, m=mm["wood"])
    def col(co, n):
        k = 0.8 + 0.28 * noise.noise(Vector((co.x * 9, co.y * 0.7, co.z * 9)))
        return (k, k * 0.95, k * 0.88)

    vcolor(o, col)
    return o


def juniper(name, mm, seed):
    """Desert juniper: short twisted trunk, flat blue-grey foliage pads."""
    R.seed(seed)
    parts = [trunk(name + "_t", 2.6, 0.2, 0.06, mm["barkdead"], lean=0.12, bend=0.25)]
    for i in range(3):
        a = R.random() * math.tau
        p0 = Vector((0, 0, 0.9 + i * 0.45))
        p1 = p0 + Vector((math.cos(a) * 1.0, math.sin(a) * 1.0, 0.7))
        parts.append(cyl("br", 0.07, (p1 - p0).length, loc=(p0 + p1) / 2, rot=align_rot(p1 - p0), verts=6, m=mm["barkdead"], r2=0.03))
    wood = join(parts, name + "_wood")
    vcolor(wood, bark_colour)
    pads = [wood]
    base, tip = srgb("#2F4A3E"), srgb("#8DA594")
    for i in range(8):
        c = Vector((R.uniform(-1.2, 1.2), R.uniform(-1.2, 1.2), R.uniform(1.6, 3.3)))
        sz = R.uniform(0.65, 1.1)
        b = sphere("pad", sz, loc=c, scale=(1.2, 1.2, 0.62), segs=9, rings=6)
        displace_noise(b, 0.28 * sz, 1.1, seed=seed * 10 + i)
        flat(b)

        def col(co, n, c=c, sz=sz):
            t = max(0, min(1, (co.z - (c.z - sz * 0.6)) / (1.2 * sz)))
            k = lerp(base, tip, 0.2 + 0.65 * t * max(0.2, n.z * 0.5 + 0.5))
            if n.z < -0.3:
                k = tuple(x * 0.55 for x in k)
            j = 0.9 + 0.2 * R.random()
            return tuple(x * j for x in k)

        vcolor(b, col)
        set_mat(b, mm["leaves"])
        pads.append(b)
    return join(pads, name)


def sage(name, mm, seed):
    """Low sagebrush: a mound of small grey-green clumps."""
    R.seed(seed)
    parts = []
    base, tip = srgb("#55654A"), srgb("#B9C2A2")
    for i in range(7):
        a = R.random() * math.tau
        r = R.uniform(0, 0.35)
        sz = R.uniform(0.22, 0.36)
        c = Vector((math.cos(a) * r, math.sin(a) * r, sz * 0.7 + R.uniform(0, 0.15)))
        b = sphere("clump", sz, loc=c, scale=(1, 1, 0.85), segs=8, rings=5)
        displace_noise(b, 0.3 * sz, 3.0, seed=seed * 7 + i)
        flat(b)

        def col(co, n, c=c, sz=sz):
            t = max(0, min(1, co.z / 0.75))
            k = lerp(base, tip, 0.25 + 0.6 * t * max(0.2, n.z * 0.5 + 0.5))
            j = 0.88 + 0.24 * R.random()
            return tuple(x * j for x in k)

        vcolor(b, col)
        set_mat(b, mm["leaves"])
        parts.append(b)
    return join(parts, name)


def hoodoo(name, mm, seed, height=7.0):
    """Sandstone spire: stacked, pinched drums with a hard caprock on top."""
    R.seed(seed)
    secs = []
    n_around = 14
    rings = 16
    for i in range(rings + 1):
        t = i / rings
        z = t * height
        # pinched waists between softer layers, wide base, narrow neck under the cap
        r = 1.5 * (1 - t) ** 0.7 + 0.55
        r *= 1 - 0.18 * math.sin(t * math.pi * 3.2 + seed) ** 2
        if t > 0.86:
            r *= 0.75
        ring = []
        for k in range(n_around):
            a = math.tau * k / n_around
            w = r * (0.9 + 0.2 * noise.noise(Vector((math.cos(a) * 2, math.sin(a) * 2, z * 0.6 + seed))))
            ring.append(Vector((math.cos(a) * w, math.sin(a) * w * 0.85, z)))
        secs.append(ring)
    body = loft(name + "_b", secs, m=mm["sand"])
    displace_noise(body, 0.12, 1.6, seed=seed)
    flat(body)
    bands = [srgb("#A9502C"), srgb("#C9743F"), srgb("#E0A36B"), srgb("#B8603A"), srgb("#D98E58")]

    def col(co, n):
        b = bands[int((co.z * 1.3 + noise.noise(co * 0.8) * 0.6) % len(bands))]
        k = 0.85 + 0.25 * noise.noise(co * 2.3)
        if co.z < 0.6:
            k *= 0.75
        if n.z < -0.4:
            k *= 0.7
        return tuple(x * k for x in b)

    vcolor(body, col)
    cap = sphere("cap", 1.0, loc=(0.1, 0, height + 0.25), scale=(1.25, 1.05, 0.42), segs=12, rings=6)
    displace_noise(cap, 0.22, 1.2, seed=seed + 3)
    flat(cap)
    capc = srgb("#7C5640")
    vcolor(cap, lambda co, n: tuple(x * (0.8 + 0.3 * noise.noise(co * 2)) for x in capc))
    set_mat(cap, mm["sand"])
    o = join([body, cap], name)
    zmin = min(v.co.z for v in o.data.vertices)
    o.data.transform(Matrix.Translation((0, 0, -zmin - 0.3)))
    return o


def main(out):
    reset()
    mm = M()
    dark_green = (srgb("#1F3524"), srgb("#5F7E45"))
    blue_green = (srgb("#1C3330"), srgb("#4F7660"))
    olive = (srgb("#26381F"), srgb("#76874A"))
    items = [
        pine("PineA", 12.0, 3.2, 8, mm, 1, dark_green),
        pine("PineB", 8.5, 2.6, 6, mm, 2, olive, trunk_r=0.18),
        pine("PineC", 17.0, 3.0, 10, mm, 3, blue_green, trunk_r=0.28),
        dead_pine("PineDead", mm),
        birch("Birch", mm, 4),
        rock("RockA", mm, 1, (1.0, 0.85, 0.7)),
        rock("RockB", mm, 2, (1.4, 0.9, 0.45)),
        rock("RockC", mm, 3, (0.8, 0.7, 0.9)),
        log("Log", mm),
        stump("Stump", mm),
        grass("Grass", mm, 1),
        grass("GrassDry", mm, 2, n=9, h=0.55, palette=("#6E6A3A", "#D2C287")),
        fern("Fern", mm, 3),
        kicker("Kicker", mm),
        gate("Gate", mm),
        stake("Stake", mm),
        start_hut("StartHut", mm),
        # snowbound pines (Frostline)
        pine("PineSnowA", 12.0, 3.2, 8, mm, 1, dark_green, snow=1.0),
        pine("PineSnowB", 8.5, 2.6, 6, mm, 2, (srgb("#1E3322"), srgb("#5A7448")), trunk_r=0.18, snow=1.0),
        pine("PineSnowC", 17.0, 3.0, 10, mm, 3, blue_green, trunk_r=0.28, snow=0.8),
        # autumn birch (Ambergrove)
        birch("BirchGold", mm, 6, leaves=("#9A6A12", "#F0C445")),
        birch("BirchRed", mm, 8, leaves=("#7E2A14", "#E0702C"), clumps=8),
        # desert (Redrock)
        juniper("Juniper", mm, 3),
        sage("Sage", mm, 2),
        hoodoo("Hoodoo", mm, 1, height=7.5),
        hoodoo("HoodooB", mm, 4, height=11.0),
        # bike park
        foam_cube("FoamCube", mm),
        pit_board("PitBoard", mm),
        wall_plank("WallPlank", mm),
    ]
    # line them up for previewing; the game ignores object positions
    for i, o in enumerate(items):
        o.location = (0, 0, 0)
    # distance LODs: same silhouette, fewer triangles (the game swaps by range)
    lods = {"PineA": (0.42, 0.24, 0.09), "PineB": (0.42, 0.24, 0.09), "PineC": (0.42, 0.24, 0.09),
            "PineDead": (0.45, 0.2, 0.1), "Birch": (0.4, 0.22, 0.09), "RockA": (0.5,), "RockB": (0.5,),
            "RockC": (0.5,), "Log": (0.45,), "Stump": (0.45,),
            "PineSnowA": (0.42, 0.24, 0.09), "PineSnowB": (0.42, 0.24, 0.09), "PineSnowC": (0.42, 0.24, 0.09),
            "BirchGold": (0.4, 0.22, 0.09), "BirchRed": (0.4, 0.22, 0.09), "Juniper": (0.45, 0.24, 0.1),
            "Hoodoo": (0.45,), "HoodooB": (0.45,)}
    for name, ratios in lods.items():
        src = bpy.data.objects[name]
        for i, ratio in enumerate(ratios, 1):
            o = src.copy()
            o.data = src.data.copy()
            o.name = f"{name}_LOD{i}"
            bpy.context.collection.objects.link(o)
            mod = o.modifiers.new("lod", "DECIMATE")
            mod.decimate_type = "COLLAPSE"
            mod.ratio = ratio
            mod.use_collapse_triangulate = True
    export(out)
    print("exported", len(items))


if __name__ == "__main__":
    main(sys.argv[-1])
