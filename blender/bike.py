"""Four-stroke enduro/motocross bike. Built to real-world proportions
(1.48 m wheelbase, 21"/18" wheels, 27 deg rake).

Node layout in the exported GLB (three.js names):
  Bike
    BodyMesh            frame, engine, plastics, seat, exhaust
    Steer               pivot on the steering head (rotate about STEER_AXIS)
      SteerMesh         clamps, upper fork tubes, bars, fender, plate
      GripL / GripR     IK targets for the rider's hands
      ForkLower         slides along STEER_AXIS (front suspension)
        FrontWheel      spins about X
    Swingarm            rotates about X (rear suspension)
      RearWheel         spins about X
    PegL / PegR         IK targets for the rider's feet
"""
import math
import os
import sys

import bpy  # noqa: must precede bmesh
import bmesh
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(__file__))
from lib import *  # noqa

RAKE = math.radians(27)
AX = Vector((0, math.sin(RAKE), math.cos(RAKE)))  # steering axis (pointing up/back)
FA = Vector((0, -0.76, 0.35))  # front axle
RA = Vector((0, 0.72, 0.335))  # rear axle
PIVOT = Vector((0, 0.115, 0.50))  # swingarm pivot
HEAD = Vector((0, -0.73, 0.35)) + AX * ((0.95 - 0.35) / AX.z)  # head tube centre
BAR = Vector((0, 0, 0))  # handlebar offset from the reference bike
FS = Vector((0.13, 0.05, 0.44))  # countershaft sprocket
OPT = {}
FORK_D = 0.0  # fork clamps move with the head tube along the steering axis


def configure(fa=(-0.76, 0.35), ra=(0.72, 0.335), pivot=(0.115, 0.50), head_z=0.95, bar=(0, 0, 0),
              fs=(0.13, 0.05, 0.44), **opt):
    """Set the chassis hard points for the next build (Blender coords: -Y forward)."""
    global FA, RA, PIVOT, HEAD, BAR, FS, FORK_D
    FA = Vector((0, fa[0], fa[1]))
    RA = Vector((0, ra[0], ra[1]))
    PIVOT = Vector((0, pivot[0], pivot[1]))
    HEAD = FA + Vector((0, 0.03, 0)) + AX * ((head_z - FA.z) / AX.z)
    BAR = Vector(bar)
    FS = Vector(fs)
    FORK_D = (head_z - FA.z) / AX.z - 0.60 / AX.z
    OPT.clear()
    OPT.update(opt)


def fork_pt(t, side):
    """Point on a fork leg; t is distance along the steering axis from the axle."""
    return FA + AX * t + Vector((side * 0.092, 0, 0))


def axis_rot():
    return (-RAKE, 0, 0)  # rotates +Z onto AX


# ----------------------------------------------------------------- materials
M = {}


def make_mats():
    M.update(
    plastic=mat("Plastic", OPT.get("plastic", "#ECE6D9"), OPT.get("plastic_rough", 0.42)),
    accent=mat("PlasticAccent", "#E5531A", 0.40),
    plate=mat("Plate", "#F2EFE7", 0.5),
    frame=mat("Frame", OPT.get("frame", "#4A4E55"), 0.35, 0.6),
    alu=mat("Alloy", "#B9BCC0", 0.28, 1.0),
    dark=mat("DarkMetal", "#26282B", 0.45, 0.7),
    engine=mat("Engine", "#3A3C40", 0.55, 0.5),
    mag=mat("Magnesium", "#8C8571", 0.45, 0.7),
    rubber=mat("Tire", "#1C1B1A", 0.92),
    seat=mat("Seat", OPT.get("seat", "#1E1F21"), 0.75),
    chrome=mat("Chrome", "#E2E4E6", 0.12, 1.0),
    gold=mat("FootTube", "#C8A452", 0.3, 1.0),
    header=mat("Header", "#7A5F48", 0.32, 1.0),
    spring=mat("Spring", "#E7B928", 0.4, 0.3),
    rim=mat("Rim", "#2A2B2E", 0.3, 0.9),
    sprocket=mat("Sprocket", "#D2761E", 0.35, 0.9),
    disc=mat("Disc", "#A9ACB0", 0.35, 1.0),
    radiator=mat("Radiator", "#5B5F64", 0.5, 0.8),
    lens=mat("Lens", "#DCE4E8", 0.08, 0.2, emit="#B8C6CC"),
    tail=mat("TailLens", "#B3221B", 0.15, 0.1, emit="#5A0E0A"),
    hv=mat("HVCable", "#E0731C", 0.5),
    battery=mat("Battery", "#2E3034", 0.5, 0.35),
    )


# ----------------------------------------------------------------- helpers
def profile_plate(name, pts, to3d, normal, thick, m, uv_flip=False):
    """Extrude a 2D outline (list of (a,b)) into a plate with planar UVs.
    to3d(a, b) -> Vector on the outer face, normal = outward direction."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    n = Vector(normal).normalized()
    outer = [bm.verts.new(to3d(a, b)) for a, b in pts]
    inner = [bm.verts.new(to3d(a, b) - n * thick) for a, b in pts]
    fo = bm.faces.new(outer)
    fi = bm.faces.new(list(reversed(inner)))
    k = len(pts)
    for i in range(k):
        bm.faces.new((outer[i], inner[i], inner[(i + 1) % k], outer[(i + 1) % k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    amin = min(p[0] for p in pts); amax = max(p[0] for p in pts)
    bmin = min(p[1] for p in pts); bmax = max(p[1] for p in pts)
    span = max(amax - amin, bmax - bmin)
    lookup = {v: p for v, p in zip(outer, pts)}
    lookup.update({v: p for v, p in zip(inner, pts)})
    for f in bm.faces:
        for loop in f.loops:
            a, b = lookup[loop.vert]
            u = (a - amin) / span
            if uv_flip:
                u = (amax - a) / span
            loop[uv_layer].uv = (u, (b - bmin) / span)
    o = mesh_obj(name, bm)
    set_mat(o, m)
    flat(o)
    return o


def rr_section(y, cx, cz, w, h, r, n=3):
    return [Vector((cx + a, y, cz + b)) for a, b in rounded_rect(0, 0, w, h, r, n)]


# ================================================================= WHEELS
def wheel(name, rim_r, tire_r, front):
    parts = []
    seg = 48
    width = 0.10 if front else 0.12
    # tyre carcass ------------------------------------------------------
    prof = [  # (lateral x, radius)
        (0.026, rim_r - 0.004), (0.040, rim_r + 0.012),
        (width * 0.52, rim_r + (tire_r - rim_r) * 0.45),
        (width * 0.47, tire_r - 0.016), (width * 0.30, tire_r - 0.004),
        (0.0, tire_r),
    ]
    prof = prof + [(-x, r) for x, r in reversed(prof[:-1])]
    rings = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        rings.append([Vector((x, -math.cos(a) * r, math.sin(a) * r)) for x, r in prof])
    bm = bmesh.new()
    vr = [[bm.verts.new(v) for v in ring] for ring in rings]
    for i in range(seg):
        a, b = vr[i], vr[(i + 1) % seg]
        for j in range(len(prof) - 1):
            bm.faces.new((a[j], a[j + 1], b[j + 1], b[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    t = mesh_obj(name + "_tyre", bm)
    for f in t.data.polygons:
        f.use_smooth = True
    set_mat(t, M["rubber"])
    parts.append(t)
    # knobs -------------------------------------------------------------
    knobs = []
    nk = 34 if front else 32
    for i in range(nk):
        a = 2 * math.pi * i / nk
        rows = [(-0.017, 0), (0.017, 0)] if i % 2 == 0 else [(0.0, 0)]
        rows += [(-width * 0.40, 1), (width * 0.40, 1)] if i % 2 == 1 else []
        for x, sh in rows:
            kw = 0.022 if sh == 0 else 0.018
            kh = 0.016
            k = box("k", (0.024 if sh == 0 else 0.020, 0.026, kh), bev=0.003, segs=1)
            r = tire_r - 0.002 + kh / 2 - (0.012 if sh else 0)
            tilt = 0 if sh == 0 else (0.5 if x > 0 else -0.5)
            k.data.transform(Matrix.Rotation(tilt, 4, "Y"))
            k.data.transform(Matrix.Translation((x, 0, r)))
            k.data.transform(Matrix.Rotation(-a + math.pi / 2, 4, "X"))
            knobs.append(k)
    kj = join(knobs, name + "_knobs")
    flat(kj)
    set_mat(kj, M["rubber"])
    parts.append(kj)
    # rim -----------------------------------------------------------------
    rim = torus(name + "_rim", rim_r - 0.006, 0.012, rot=(0, math.pi / 2, 0), seg=48, mseg=6)
    rim.data.transform(Matrix.Scale(2.0, 4, (1, 0, 0)))
    smooth(rim, 60)
    set_mat(rim, M["rim"])
    parts.append(rim)
    # hub ------------------------------------------------------------------
    hub = cyl(name + "_hub", 0.034, 0.12, rot=(0, math.pi / 2, 0), verts=20, m=M["alu"])
    smooth(hub, 40)
    parts.append(hub)
    for sx in (-1, 1):
        fl = cyl("fl", 0.056, 0.008, loc=(sx * 0.042, 0, 0), rot=(0, math.pi / 2, 0), verts=24, m=M["alu"])
        parts.append(fl)
    # spokes -------------------------------------------------------------
    sp = []
    n = 36
    for i in range(n):
        a = 2 * math.pi * i / n
        side = 1 if i % 2 else -1
        lace = 0.45 * (1 if (i // 2) % 2 else -1)
        p0 = Vector((side * 0.042, -math.cos(a + lace) * 0.050, math.sin(a + lace) * 0.050))
        p1 = Vector((side * 0.010, -math.cos(a) * (rim_r - 0.014), math.sin(a) * (rim_r - 0.014)))
        d = p1 - p0
        c = cyl("s", 0.0022, d.length, verts=4, caps=False)
        q = Vector((0, 0, 1)).rotation_difference(d.normalized())
        c.data.transform(Matrix.Translation((p0 + p1) / 2) @ q.to_matrix().to_4x4())
        sp.append(c)
    spokes = join(sp, name + "_spokes")
    set_mat(spokes, M["chrome"])
    parts.append(spokes)
    # brake disc / sprocket -------------------------------------------
    def ring_disc(nm, r_in, r_out, x, th, m, teeth=0, holes=0):
        bm = bmesh.new()
        segs = teeth * 2 if teeth else 48
        outer, inner = [], []
        for i in range(segs):
            a = 2 * math.pi * i / segs
            ro = r_out + (0.008 if teeth and i % 2 == 0 else 0)
            outer.append((math.cos(a) * ro, math.sin(a) * ro))
            inner.append((math.cos(a) * r_in, math.sin(a) * r_in))
        vo = [[bm.verts.new((x + s, -p[0], p[1])) for p in outer] for s in (-th / 2, th / 2)]
        vi = [[bm.verts.new((x + s, -p[0], p[1])) for p in inner] for s in (-th / 2, th / 2)]
        for k in range(segs):
            k2 = (k + 1) % segs
            for s in (0, 1):
                bm.faces.new((vo[s][k], vo[s][k2], vi[s][k2], vi[s][k]))
            bm.faces.new((vo[0][k], vo[1][k], vo[1][k2], vo[0][k2]))
            bm.faces.new((vi[0][k], vi[0][k2], vi[1][k2], vi[1][k]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        o = mesh_obj(nm, bm)
        set_mat(o, m)
        flat(o)
        return o

    if front:
        parts.append(ring_disc(name + "_disc", 0.072, 0.135, 0.062, 0.004, M["disc"]))
        parts.append(ring_disc(name + "_carrier", 0.035, 0.074, 0.060, 0.008, M["sprocket"]))
    else:
        parts.append(ring_disc(name + "_sprocket", 0.055, 0.098, 0.068, 0.006, M["sprocket"], teeth=48))
        parts.append(ring_disc(name + "_disc", 0.060, 0.110, -0.066, 0.004, M["disc"]))
    w = join(parts, name)
    return w


# ================================================================= BODY
def body_frame(P):
    # --- frame: twin spar + cradle ------------------------------------
    head = cyl("headtube", 0.034, 0.20, loc=HEAD, rot=axis_rot(), verts=20, m=M["frame"])
    smooth(head, 40)
    P.append(head)
    ht_top = HEAD + AX * 0.09
    ht_bot = HEAD - AX * 0.09
    for s in (-1, 1):
        x = s * 0.10
        P.append(tube("spar", [ht_top, (s * 0.07, -0.25, 0.98), (x, 0.02, 0.88), (x, 0.13, 0.78),
                               (x * 1.05, 0.15, 0.58), (x, 0.12, 0.40)], 0.024, M["frame"]))
        P.append(tube("cradle", [ht_bot, (s * 0.03, -0.50, 0.62), (s * 0.06, -0.34, 0.32),
                                 (s * 0.07, -0.05, 0.27), (x, 0.10, 0.32), (x, 0.12, 0.42)], 0.017, M["frame"]))
        # subframe
        P.append(tube("sub1", [(x, 0.06, 0.87), (s * 0.095, 0.40, 0.90), (s * 0.085, 0.62, 0.92)], 0.012, M["alu"], smooth_path=False))
        P.append(tube("sub2", [(x, 0.15, 0.62), (s * 0.095, 0.45, 0.86)], 0.011, M["alu"], smooth_path=False))
        # swingarm pivot boss
        P.append(cyl("boss", 0.03, 0.04, loc=(s * 0.115, PIVOT.y, PIVOT.z), rot=(0, math.pi / 2, 0), verts=16, m=M["frame"]))
        # foot pegs (serrated look via bevel boxes)
        peg = box("peg", (0.095, 0.05, 0.022), loc=(s * 0.175, 0.055, 0.40), bev=0.004, m=M["dark"])
        P.append(peg)
        for k in range(4):
            P.append(box("tooth", (0.008, 0.05, 0.01), loc=(s * (0.140 + k * 0.022), 0.055, 0.414), m=M["dark"]))
        P.append(box("pegmount", (0.05, 0.06, 0.05), loc=(s * 0.12, 0.06, 0.41), bev=0.008, m=M["frame"]))
    P.append(tube("cross", [(-0.10, 0.05, 0.87), (0.10, 0.05, 0.87)], 0.012, M["frame"], smooth_path=False))


def body_engine(P):
    # --- engine --------------------------------------------------------
    case = box("case", (0.21, 0.38, 0.27), loc=(0, -0.08, 0.47), bev=0.045, segs=3, m=M["engine"])
    smooth(case, 50)
    P.append(case)
    cyl_rot = (math.radians(14), 0, 0)
    cyl_c = Vector((0, -0.17, 0.69))
    cyl_up = Vector((0, -math.sin(math.radians(14)), math.cos(math.radians(14))))
    P.append(box("cyl", (0.13, 0.13, 0.20), loc=cyl_c, rot=cyl_rot, bev=0.02, m=M["engine"]))
    for k in range(6):
        P.append(box("fin", (0.17, 0.165, 0.008), loc=cyl_c + cyl_up * (-0.07 + k * 0.026), rot=cyl_rot, bev=0.003, segs=1, m=M["engine"]))
    P.append(box("cylhead", (0.15, 0.15, 0.06), loc=cyl_c + cyl_up * 0.12, rot=cyl_rot, bev=0.018, m=M["mag"]))
    P.append(box("valvecover", (0.11, 0.12, 0.04), loc=cyl_c + cyl_up * 0.165, rot=cyl_rot, bev=0.014, m=M["dark"]))
    cc = cyl("clutch", 0.105, 0.035, loc=(-0.115, -0.03, 0.47), rot=(0, math.pi / 2, 0), verts=28, m=M["mag"])
    smooth(cc, 45)
    P.append(bevel(cc, 0.008, 2))
    P.append(cyl("clutchcap", 0.04, 0.012, loc=(-0.135, -0.05, 0.47), rot=(0, math.pi / 2, 0), verts=20, m=M["alu"]))
    ig = cyl("ign", 0.082, 0.03, loc=(0.112, -0.13, 0.48), rot=(0, math.pi / 2, 0), verts=24, m=M["mag"])
    P.append(bevel(ig, 0.008, 2))
    for k in range(5):  # cover bolts
        a = 2 * math.pi * k / 5
        P.append(cyl("bolt", 0.007, 0.012, loc=(-0.135, -0.03 + math.cos(a) * 0.09, 0.47 + math.sin(a) * 0.09), rot=(0, math.pi / 2, 0), verts=6, m=M["alu"]))
    P.append(cyl("fsprocket", 0.038, 0.012, loc=(0.125, 0.05, 0.44), rot=(0, math.pi / 2, 0), verts=14, m=M["dark"]))
    # skid plate
    P.append(box("skid", (0.19, 0.40, 0.012), loc=(0, -0.10, 0.315), rot=(math.radians(-4), 0, 0), bev=0.004, m=M["alu"]))
    # throttle body / airbox (mostly hidden)
    P.append(box("airbox", (0.20, 0.30, 0.20), loc=(0, 0.28, 0.80), bev=0.03, m=M["dark"]))


def body_radiators(P):
    # --- radiators -------------------------------------------------------
    for s in (-1, 1):
        r = box("rad", (0.045, 0.17, 0.24), loc=(s * 0.11, -0.33, 0.79), rot=(0, 0, s * 0.25), bev=0.006, m=M["radiator"])
        P.append(r)
        for k in range(7):
            P.append(box("louvre", (0.05, 0.16, 0.006), loc=(s * 0.118, -0.33, 0.69 + k * 0.032), rot=(0, 0, s * 0.25), m=M["dark"]))


def body_exhaust(P):
    # --- exhaust -------------------------------------------------------
    port = Vector((0, -0.17, 0.69)) + Vector((0, -0.09, 0.02))
    hdr = [port, (0, -0.37, 0.62), (-0.04, -0.40, 0.48), (-0.13, -0.30, 0.44), (-0.175, -0.10, 0.53),
           (-0.185, 0.12, 0.64), (-0.205, 0.32, 0.745)]
    P.append(tube("header", hdr, 0.025, M["header"], res=4))
    s0, s1 = Vector((-0.205, 0.30, 0.74)), Vector((-0.215, 0.84, 0.895))
    d = s1 - s0
    rot = Matrix.Rotation(math.atan2(d.z, d.y), 4, "X")
    secs = []
    for f, r in [(0, 0.03), (0.08, 0.052), (0.12, 0.058), (0.92, 0.058), (0.97, 0.052), (1.0, 0.03)]:
        c = s0 + d * f
        secs.append([c + rot @ Vector((math.cos(a) * r, 0, math.sin(a) * r * 1.12))
                     for a in [2 * math.pi * k / 20 for k in range(20)]])
    sil = loft("silencer", secs, m=M["alu"])
    smooth(sil, 50)
    P.append(sil)
    P.append(cyl("endcap", 0.024, 0.05, loc=s1 + d.normalized() * 0.01, rot=align_rot(d), verts=14, m=M["dark"]))
    for f in (0.25, 0.75):
        P.append(cyl("clamp", 0.061, 0.016, loc=s0 + d * f, rot=align_rot(d), verts=20, m=M["dark"]))


def body_shock(P):
    # --- rear shock -------------------------------------------------------
    st, sb = Vector((0, 0.04, 0.86)), Vector((0, 0.21, 0.44))
    sd = sb - st
    srot = Vector((0, 0, 1)).rotation_difference(sd.normalized()).to_euler()
    P.append(cyl("shockbody", 0.024, sd.length * 0.6, loc=st + sd * 0.3, rot=srot, verts=14, m=M["gold"]))
    P.append(cyl("shockrod", 0.010, sd.length * 0.5, loc=st + sd * 0.72, rot=srot, verts=10, m=M["chrome"]))
    P.append(cyl("reservoir", 0.022, 0.13, loc=st + Vector((0.055, 0.03, -0.03)), rot=(math.radians(60), 0, 0), verts=14, m=M["gold"]))
    helix = []
    q = Vector((0, 0, 1)).rotation_difference(sd.normalized())
    turns, steps = 7, 7 * 10
    for i in range(steps + 1):
        t = i / steps
        a = t * turns * 2 * math.pi
        local = Vector((math.cos(a) * 0.042, math.sin(a) * 0.042, 0))
        helix.append(st + sd * (0.18 + 0.66 * t) + q @ local)
    P.append(tube("spring", helix, 0.0085, M["spring"], smooth_path=False, res=1))
    # linkage
    P.append(box("link", (0.06, 0.18, 0.04), loc=(0, 0.20, 0.39), rot=(math.radians(-25), 0, 0), bev=0.01, m=M["dark"]))


def body_plastics(P):
    # --- bodywork ------------------------------------------------------
    # fuel tank (lofted, sits between the shrouds)
    secs = []
    for y, w, top, bot in [(-0.43, 0.14, 1.00, 0.88), (-0.36, 0.24, 1.035, 0.85), (-0.22, 0.29, 1.03, 0.84),
                           (-0.08, 0.27, 1.00, 0.85), (-0.02, 0.20, 0.975, 0.87)]:
        secs.append(rr_section(y, 0, (top + bot) / 2, w, top - bot, 0.06))
    tank = loft("tank", secs, m=M["plastic"])
    subsurf(tank, 1)
    smooth(tank, 70)
    P.append(tank)

    # shrouds: outer graphic panels, angled outwards towards the front
    shroud = [(-0.53, 0.86), (-0.47, 1.02), (-0.36, 1.045), (-0.06, 0.995), (-0.02, 0.93),
              (-0.14, 0.80), (-0.30, 0.68), (-0.46, 0.66)]
    stripe = [(-0.50, 0.80), (-0.44, 0.90), (-0.08, 0.92), (-0.05, 0.89), (-0.16, 0.79), (-0.30, 0.70), (-0.44, 0.69)]
    for s in (-1, 1):
        def to3d(a, b, s=s, off=0.0):
            toe = (a + 0.06) * -0.12  # flare out at the front
            return Vector((s * (0.150 + toe + off), a, b))
        P.append(profile_plate("shroud", shroud, to3d, (s, 0, 0), 0.014, M["plastic"]))
        P.append(profile_plate("stripe", stripe, lambda a, b, s=s: to3d(a, b, s, 0.004), (s, 0, 0), 0.004, M["accent"]))
        # side number panels
        side = [(0.12, 0.96), (0.60, 0.985), (0.62, 0.93), (0.30, 0.68), (0.14, 0.70)]
        P.append(profile_plate("sidepanel", side, lambda a, b, s=s: Vector((s * (0.128 + (a - 0.1) * 0.03), a, b)),
                               (s, 0, 0), 0.012, M["plate"], uv_flip=(s < 0)))
        P.append(profile_plate("sidetrim", [(0.30, 0.68), (0.62, 0.93), (0.64, 0.90), (0.34, 0.655)],
                               lambda a, b, s=s: Vector((s * (0.131 + (a - 0.1) * 0.03), a, b)), (s, 0, 0), 0.008, M["accent"]))


def body_tail(P):
    # seat
    secs = []
    for y, w, top in [(-0.10, 0.12, 1.005), (-0.02, 0.19, 1.005), (0.15, 0.23, 0.995), (0.40, 0.235, 0.99),
                      (0.58, 0.22, 0.995), (0.64, 0.16, 0.99)]:
        secs.append(rr_section(y, 0, top - 0.04, w, 0.08, 0.035))
    seat = loft("seat", secs, m=M["seat"])
    subsurf(seat, 1)
    smooth(seat, 70)
    P.append(seat)
    # rear fender
    secs = []
    for y, w, z in [(0.40, 0.22, 0.935), (0.62, 0.22, 0.955), (0.85, 0.17, 0.985), (1.02, 0.10, 1.01)]:
        secs.append(rr_section(y, 0, z, w, 0.016, 0.007))
    rf = loft("rearfender", secs, m=M["plastic"])
    smooth(rf, 40)
    P.append(rf)


def build_body():
    P = []
    for part in (body_frame, body_engine, body_radiators, body_exhaust, body_shock, body_plastics, body_tail):
        part(P)
    return join(P, "BodyMesh")


# ================================================================= STEER
def build_bar():
    """Handlebar, controls and guards at the reference position (moved by BAR)."""
    S = []
    style = OPT.get("barstyle", "mx")
    for s in (-1, 1):
        S.append(box("barclamp", (0.04, 0.05, 0.04), loc=(s * 0.045, -0.404, 1.105), bev=0.008, m=M["alu"]))
    wide = 1.08 if style == "trail" else 1.0
    bar_pts = [(-0.41 * wide, -0.315, 1.175), (-0.26, -0.345, 1.16), (-0.12, -0.37, 1.13), (0, -0.375, 1.125),
               (0.12, -0.37, 1.13), (0.26, -0.345, 1.16), (0.41 * wide, -0.315, 1.175)]
    S.append(tube("bar", bar_pts, 0.0145, M["dark"] if style == "trail" else M["alu"], res=3))
    if style != "trail":
        pad = box("barpad", (0.20, 0.05, 0.05), loc=(0, -0.372, 1.15), bev=0.02, segs=3, m=M["accent"])
        smooth(pad, 60)
        S.append(pad)
    for s in (-1, 1):
        gx = 0.355 * (1.06 if style == "trail" else 1)
        g = cyl("grip", 0.019, 0.125, loc=(s * gx, -0.32, 1.171), rot=(0, math.pi / 2, math.radians(s * 9)), verts=14, m=M["seat"])
        smooth(g, 60)
        S.append(g)
        S.append(cyl("bar_end", 0.02, 0.012, loc=(s * (gx + 0.066), -0.313, 1.176), rot=(0, math.pi / 2, 0), verts=12, m=M["dark"]))
        S.append(box("perch", (0.04, 0.04, 0.035), loc=(s * 0.24, -0.35, 1.165), bev=0.008, m=M["dark"]))
        lever = tube("lever", [(s * 0.23, -0.37, 1.17), (s * 0.30, -0.40, 1.155), (s * 0.38, -0.385, 1.145)], 0.007, M["alu"])
        S.append(lever)
        guard = OPT.get("guards", "open")
        if guard == "open":
            S.append(box("handguard", (0.09, 0.05, 0.035), loc=(s * 0.40, -0.36, 1.18), rot=(0, 0, s * -0.3), bev=0.012, m=M["plastic"]))
        elif guard == "wrap":
            # alloy backbone from the bar clamp to the bar end, plastic shield over it
            S.append(tube("guardbone", [(s * 0.17, -0.36, 1.145), (s * 0.26, -0.47, 1.16), (s * 0.40, -0.45, 1.175), (s * 0.44, -0.33, 1.176)],
                          0.009, M["alu"], res=4))
            sh = [(0.0, 0.0), (0.20, -0.012), (0.22, 0.05), (0.15, 0.085), (0.03, 0.06)]
            S.append(profile_plate("guardshield", sh, lambda a, b, s=s: Vector((s * (0.21 + a), -0.47 + a * 0.12, 1.135 + b)),
                                   (0, -1, 0.2), 0.008, M["plastic"]))
    S.append(box("mastercyl", (0.05, 0.035, 0.04), loc=(-0.20, -0.35, 1.185), bev=0.01, m=M["dark"]))
    if OPT.get("dash"):
        d = box("dash", (0.10, 0.03, 0.065), loc=(0, -0.335, 1.20), rot=(math.radians(-35), 0, 0), bev=0.012, m=M["dark"])
        S.append(d)
        S.append(box("screen", (0.075, 0.004, 0.045), loc=(0, -0.352, 1.204), rot=(math.radians(-35), 0, 0), m=M["lens"]))
    for o in S:
        o.data.transform(Matrix.Translation(BAR))
    return S


def build_steer():
    S = []
    # triple clamps
    for t, h in ((0.80 + FORK_D, 0.036), (0.60 + FORK_D, 0.042)):
        c = fork_pt(t, 0) + Vector((0, 0.012, 0))
        S.append(box("clamp", (0.25, 0.085, h), loc=c, rot=axis_rot(), bev=0.016, segs=3, m=M["alu"]))
        for s in (-1, 1):
            S.append(box("pinch", (0.03, 0.03, h * 0.9), loc=fork_pt(t, s) + Vector((s * 0.034, 0.02, 0)), rot=axis_rot(), bev=0.005, m=M["alu"]))
    # outer fork tubes (upside-down fork)
    for s in (-1, 1):
        a, b = fork_pt(0.83 + FORK_D, s), fork_pt(0.34, s)
        c = cyl("outer", 0.029, (a - b).length, loc=(a + b) / 2, rot=axis_rot(), verts=20, m=M["dark"])
        smooth(c, 40)
        S.append(c)
        S.append(cyl("cap", 0.022, 0.03, loc=fork_pt(0.845 + FORK_D, s), rot=axis_rot(), verts=14, m=M["sprocket"]))
        S.append(cyl("guard_ring", 0.031, 0.02, loc=fork_pt(0.35, s), rot=axis_rot(), verts=20, m=M["alu"]))
    # bar risers between the top clamp and the bar
    top = fork_pt(0.80 + FORK_D, 0) + Vector((0, 0.012, 0.02))
    bar_c = Vector((0, -0.404, 1.085)) + BAR
    if (bar_c - top).length > 0.03:
        for s in (-1, 1):
            S.append(tube("riser", [top + Vector((s * 0.045, 0, 0)), bar_c + Vector((s * 0.045, 0, 0))], 0.014, M["alu"], smooth_path=False))
    S += build_bar()

    # front fender (mounted to lower clamp, does not move with suspension)
    fender = arc_plate("ffender", (0, FA.y + 0.04, FA.z - 0.30), 0.75, 57, 112, 0.15, 0.012, segs=22,
                       taper=lambda t: (0.78 + 0.22 * math.sin(math.pi * min(1, t * 1.6))) * (1 - 0.28 * t), m=M["plastic"])
    smooth(fender, 50)
    S.append(fender)
    S.append(box("fendermount", (0.10, 0.06, 0.02), loc=fork_pt(0.585 + FORK_D, 0) + Vector((0, -0.02, -0.04)), rot=axis_rot(), m=M["dark"]))

    fwd = Vector((0, -math.cos(RAKE), math.sin(RAKE)))  # plate normal, perpendicular to fork axis
    front = OPT.get("front", "plate")
    if front == "plate":
        plate_pts = [(-0.125, -0.08), (0.125, -0.08), (0.13, 0.08), (0.08, 0.13), (-0.08, 0.13), (-0.13, 0.08)]
        pc = fork_pt(0.72 + FORK_D, 0) + Vector((0, -0.085, 0))
        S.append(profile_plate("frontplate", plate_pts, lambda a, b: pc + Vector((a, 0, 0)) + AX * b, fwd, 0.010, M["plate"]))
    elif front == "headlight":
        # enduro mask: plastic cowl around a twin-LED headlight
        ms = OPT.get("mask_scale", 1.0)
        mask = [(a * ms, b * ms) for a, b in [(-0.12, -0.10), (0.12, -0.10), (0.145, 0.02), (0.11, 0.15), (0.0, 0.18), (-0.11, 0.15), (-0.145, 0.02)]]
        pc = fork_pt(0.70 + FORK_D * 0.8, 0) + Vector((0, -0.09, 0))
        S.append(profile_plate("mask", mask, lambda a, b: pc + Vector((a, 0, 0)) + AX * b, fwd, 0.012, M["plastic"]))
        S.append(profile_plate("maskband", [(a * ms, b * ms) for a, b in [(-0.12, -0.10), (0.12, -0.10), (0.13, -0.05), (-0.13, -0.05)]],
                               lambda a, b: pc + fwd * 0.004 + Vector((a, 0, 0)) + AX * b, fwd, 0.004, M["accent"]))
        for s in (-1, 1):
            lc = pc + fwd * 0.006 + Vector((s * 0.045 * ms, 0, 0)) + AX * 0.035 * ms
            bez = box("bezel", (0.075 * ms, 0.075 * ms, 0.03), loc=lc - fwd * 0.004, rot=axis_rot(), bev=0.014, m=M["dark"])
            S.append(bez)
            ln = cyl("lens", 0.029 * ms, 0.012, loc=lc + fwd * 0.012, rot=align_rot(fwd), verts=20, m=M["lens"])
            S.append(ln)
    return join(S, "SteerMesh")


def build_fork_lower():
    L = []
    for s in (-1, 1):
        a, b = fork_pt(0.38, s), fork_pt(0.06, s)
        c = cyl("stanchion", 0.0225, (a - b).length, loc=(a + b) / 2, rot=axis_rot(), verts=18, m=M["gold"])
        smooth(c, 40)
        L.append(c)
        L.append(box("lug", (0.05, 0.075, 0.10), loc=fork_pt(0.02, s), rot=axis_rot(), bev=0.012, m=M["dark"]))
        g = box("forkguard", (0.03, 0.05, 0.24), loc=fork_pt(0.20, s) + Vector((s * 0.012, -0.035, 0)), rot=axis_rot(), bev=0.012, segs=2, m=M["plastic"])
        L.append(g)
    L.append(box("caliper", (0.03, 0.07, 0.11), loc=fork_pt(0.10, 1) + Vector((-0.032, 0.06, 0)), rot=(math.radians(-60), 0, 0), bev=0.01, m=M["dark"]))
    L.append(cyl("axle", 0.012, 0.24, loc=FA, rot=(0, math.pi / 2, 0), verts=10, m=M["alu"]))
    return join(L, "ForkLowerMesh")


def build_swingarm():
    W = []
    for s in (-1, 1):
        secs = []
        for t, h, w in [(0.0, 0.075, 0.04), (0.25, 0.085, 0.036), (0.85, 0.055, 0.03), (1.0, 0.05, 0.03)]:
            p = PIVOT.lerp(RA, t) + Vector((s * 0.105, 0, 0))
            secs.append([p + Vector((a, 0, b)) for a, b in rounded_rect(0, 0, w, h, 0.012, 2)])
        arm = loft("arm", [[Vector((v.x, v.y, v.z)) for v in sec] for sec in secs], m=M["alu"])
        # loft sections lie in the XZ plane: rotate each into place along the arm
        smooth(arm, 50)
        W.append(arm)
        W.append(box("axleblock", (0.035, 0.07, 0.045), loc=RA + Vector((s * 0.105, 0, 0)), bev=0.008, m=M["alu"]))
    W.append(box("armbrace", (0.20, 0.06, 0.06), loc=PIVOT.lerp(RA, 0.12), bev=0.015, m=M["alu"]))
    W.append(cyl("pivotbolt", 0.016, 0.27, loc=PIVOT, rot=(0, math.pi / 2, 0), verts=12, m=M["dark"]))
    W.append(cyl("raxle", 0.012, 0.26, loc=RA, rot=(0, math.pi / 2, 0), verts=10, m=M["alu"]))
    # chain (left side, +X)
    fs = FS
    rr = OPT.get("rear_sprocket", 0.100)
    for dz_f, dz_r in ((0.040, rr), (-0.040, -rr)):
        a = fs + Vector((0, 0, dz_f))
        b = Vector((fs.x, RA.y, RA.z + dz_r))
        c = box("chain", (0.012, (b - a).length, 0.012), loc=(a + b) / 2,
                rot=(math.atan2(b.z - a.z, b.y - a.y), 0, 0), m=M["dark"])
        W.append(c)
    W.append(box("chainslider", (0.02, 0.22, 0.03), loc=PIVOT.lerp(RA, 0.25) + Vector((0.115, 0, 0.045)),
                 rot=(math.atan2(RA.z - PIVOT.z, RA.y - PIVOT.y), 0, 0), bev=0.008, m=M["seat"]))
    W.append(box("caliper_r", (0.02, 0.07, 0.06), loc=RA + Vector((-0.08, -0.06, 0.07)), bev=0.01, m=M["dark"]))
    return join(W, "SwingarmMesh")


def empty(name, loc):
    e = bpy.data.objects.new(name, None)
    e.location = loc
    return link(e)


def main(out, body=None, wheels=(0.268, 0.352, 0.230, 0.336), peg=(0.18, 0.055, 0.41), seat=(0.20, 0.99), swingarm=None):
    reset()
    make_mats()
    root = empty("Bike", (0, 0, 0))
    bm = (body or build_body)()
    parent_keep(bm, root)

    steer = empty("Steer", HEAD)
    parent_keep(steer, root)
    sm = build_steer()
    parent_keep(sm, steer)
    gx = 0.355 * (1.06 if OPT.get("barstyle") == "trail" else 1)
    for nm, s in (("GripL", 1), ("GripR", -1)):
        parent_keep(empty(nm, Vector((s * gx, -0.322, 1.171)) + BAR), steer)
    fl = empty("ForkLower", FA)
    parent_keep(fl, steer)
    flm = build_fork_lower()
    parent_keep(flm, fl)
    fw = wheel("FrontWheel", wheels[0], wheels[1], True)
    fw.location = FA
    parent_keep(fw, fl)

    sw = empty("Swingarm", PIVOT)
    parent_keep(sw, root)
    swm = (swingarm or build_swingarm)()
    parent_keep(swm, sw)
    rw = wheel("RearWheel", wheels[2], wheels[3], False)
    rw.location = RA
    parent_keep(rw, sw)

    for nm, s in (("PegL", 1), ("PegR", -1)):
        parent_keep(empty(nm, (s * peg[0], peg[1], peg[2])), root)
    parent_keep(empty("SeatPt", (0, seat[0], seat[1])), root)

    export(out)
    tris = 0
    for o in bpy.data.objects:
        if o.type == "MESH":
            o.data.calc_loop_triangles()
            tris += len(o.data.loop_triangles)
    print(os.path.basename(out), "tris:", tris)


if __name__ == "__main__":
    main(sys.argv[-1])
