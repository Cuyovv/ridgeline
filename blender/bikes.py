"""The rest of the garage. Each model shares the chassis toolkit in bike.py
(wheels, fork, swingarm, bars) and gets its own engine, frame and bodywork.

  ridge   RF-250   four-stroke motocross (bike.py, the reference)
  kestrel K-125    two-stroke motocross: expansion chamber, light and revvy
  talus   T-450X   big-bore enduro: headlight, wrap guards, big tank, kickstand
  volt    VX-E     full-size electric motocross: battery pack, hub motor, no pipe
  ember   EM-1     light electric trail bike: plate frame, 19" wheels, low seat

usage: python bikes.py <model> <out.glb>
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bike as B  # noqa: E402
from bike import M, profile_plate, rr_section  # noqa: E402
from lib import *  # noqa: E402,F401
from mathutils import Matrix, Vector  # noqa: E402


# ----------------------------------------------------------------- helpers
def catmull(pts, per=8):
    """Smooth a polyline through its points (Catmull-Rom)."""
    P = [Vector(p) for p in pts]
    P = [P[0] * 2 - P[1]] + P + [P[-1] * 2 - P[-2]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(per):
            t = k / per
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(P[-2])
    return out


def sweep(name, pts, radii, m, n=18, per=8, squash=1.0):
    """Tube with a radius that changes along the path (pipes, chambers).
    Frames are parallel-transported so the tube never twists."""
    path = catmull(pts, per)
    # radius per sample, linear between the control points
    rr = []
    for i in range(len(path)):
        f = i / per
        k = min(int(f), len(radii) - 2)
        t = f - k
        rr.append(radii[k] * (1 - t) + radii[k + 1] * t)
    tang = [(path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized() for i in range(len(path))]
    ref = Vector((1, 0, 0)) if abs(tang[0].x) < 0.9 else Vector((0, 0, 1))
    nrm = (ref - tang[0] * ref.dot(tang[0])).normalized()
    rings = []
    for i, c in enumerate(path):
        if i:
            nrm = (nrm - tang[i] * nrm.dot(tang[i])).normalized()
        bi = tang[i].cross(nrm)
        r = rr[i]
        rings.append([c + nrm * (math.cos(a) * r * squash) + bi * (math.sin(a) * r)
                      for a in (2 * math.pi * j / n for j in range(n))])
    o = loft(name, rings, m=m)
    smooth(o, 60)
    return o


def beam(name, pts, w, h, m, per=6, r=0.012):
    """Rounded-rectangle beam along a path in a YZ plane (frame rails)."""
    path = catmull(pts, per)
    rings = []
    for i, c in enumerate(path):
        t = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        up = Vector((1, 0, 0)).cross(t).normalized()
        sec = rounded_rect(0, 0, w, h, r, 2)
        rings.append([c + Vector((a, 0, 0)) + up * b for a, b in sec])
    o = loft(name, rings, m=m)
    smooth(o, 50)
    return o


def side_plate(P, name, pts, x, thick, m, flare=0.0, uv_flip=False):
    """Mirrored pair of flat panels; pts are (y, z), x is the outer face offset."""
    for s in (-1, 1):
        P.append(profile_plate(name, pts, lambda a, b, s=s: Vector((s * (x + (a - pts[0][0]) * flare), a, b)),
                               (s, 0, 0), thick, m, uv_flip=uv_flip and s < 0))


def tank(P, sections, name="tank", m=None):
    secs = [rr_section(y, 0, (top + bot) / 2, w, top - bot, rad) for y, w, top, bot, rad in sections]
    t = loft(name, secs, m=m or M["plastic"])
    subsurf(t, 1)
    smooth(t, 70)
    P.append(t)


def seat(P, rows, thick=0.08, name="seat"):
    secs = [rr_section(y, 0, top - thick / 2, w, thick, 0.035) for y, w, top in rows]
    s = loft(name, secs, m=M["seat"])
    subsurf(s, 1)
    smooth(s, 70)
    P.append(s)


def fender(P, rows, m=None):
    secs = [rr_section(y, 0, z, w, 0.016, 0.007) for y, w, z in rows]
    f = loft("rearfender", secs, m=m or M["plastic"])
    smooth(f, 40)
    P.append(f)


def pegs(P, y, z, x=0.175):
    for s in (-1, 1):
        P.append(box("peg", (0.095, 0.05, 0.022), loc=(s * x, y, z), bev=0.004, m=M["dark"]))
        for k in range(4):
            P.append(box("tooth", (0.008, 0.05, 0.01), loc=(s * (x - 0.035 + k * 0.022), y, z + 0.014), m=M["dark"]))
        P.append(box("pegmount", (0.05, 0.06, 0.05), loc=(s * (x - 0.055), y + 0.005, z + 0.01), bev=0.008, m=M["frame"]))


def shock(P, top, bot, body=M, coil="spring", rad=0.042, res=True):
    st, sb = Vector(top), Vector(bot)
    sd = sb - st
    srot = Vector((0, 0, 1)).rotation_difference(sd.normalized()).to_euler()
    P.append(cyl("shockbody", 0.024, sd.length * 0.6, loc=st + sd * 0.3, rot=srot, verts=14, m=M["gold"]))
    P.append(cyl("shockrod", 0.010, sd.length * 0.5, loc=st + sd * 0.72, rot=srot, verts=10, m=M["chrome"]))
    if res:
        P.append(cyl("reservoir", 0.022, 0.12, loc=st + Vector((0.055, 0.03, -0.03)), rot=(math.radians(60), 0, 0), verts=14, m=M["gold"]))
    q = Vector((0, 0, 1)).rotation_difference(sd.normalized())
    turns = 7
    helix = []
    for i in range(turns * 10 + 1):
        t = i / (turns * 10)
        a = t * turns * 2 * math.pi
        helix.append(st + sd * (0.18 + 0.66 * t) + q @ Vector((math.cos(a) * rad, math.sin(a) * rad, 0)))
    P.append(tube("spring", helix, 0.0085, M[coil], smooth_path=False, res=1))


def radiators(P, y=-0.33, z=0.79, h=0.24, guards=False):
    for s in (-1, 1):
        P.append(box("rad", (0.045, 0.17, h), loc=(s * 0.11, y, z), rot=(0, 0, s * 0.25), bev=0.006, m=M["radiator"]))
        n = int(h / 0.034)
        for k in range(n):
            P.append(box("louvre", (0.05, 0.16, 0.006), loc=(s * 0.118, y, z - h / 2 + 0.02 + k * 0.032), rot=(0, 0, s * 0.25), m=M["dark"]))
        if guards:
            # alloy braces over the core
            for dz in (-h * 0.3, h * 0.05, h * 0.38):
                P.append(box("radguard", (0.012, 0.18, 0.016), loc=(s * 0.132, y - 0.005, z + dz), rot=(0, 0, s * 0.25), bev=0.004, m=M["alu"]))
            P.append(box("radguard_v", (0.012, 0.016, h * 0.95), loc=(s * 0.132, y - 0.07, z), rot=(0, 0, s * 0.25), bev=0.004, m=M["alu"]))


def silencer(P, s0, s1, r=0.058, cap=0.024, m=None, clamps=(0.25, 0.75), oval=1.12):
    s0, s1 = Vector(s0), Vector(s1)
    d = s1 - s0
    rot = Matrix.Rotation(math.atan2(d.z, d.y), 4, "X")
    secs = []
    for f, rr in [(0, r * 0.5), (0.08, r * 0.9), (0.12, r), (0.92, r), (0.97, r * 0.9), (1.0, r * 0.52)]:
        c = s0 + d * f
        secs.append([c + rot @ Vector((math.cos(a) * rr, 0, math.sin(a) * rr * oval)) for a in [2 * math.pi * k / 20 for k in range(20)]])
    sil = loft("silencer", secs, m=m or M["alu"])
    smooth(sil, 50)
    P.append(sil)
    P.append(cyl("endcap", cap, 0.05, loc=s1 + d.normalized() * 0.01, rot=align_rot(d), verts=14, m=M["dark"]))
    for f in clamps:
        P.append(cyl("clamp", r * 1.05, 0.016, loc=s0 + d * f, rot=align_rot(d), verts=20, m=M["dark"]))


# ================================================================= KESTREL 125 (two-stroke)
def kestrel_engine(P):
    case = box("case", (0.19, 0.33, 0.24), loc=(0, -0.07, 0.465), bev=0.045, segs=3, m=M["engine"])
    smooth(case, 50)
    P.append(case)
    tilt = math.radians(9)
    up = Vector((0, -math.sin(tilt), math.cos(tilt)))
    c = Vector((0, -0.15, 0.665))
    rot = (tilt, 0, 0)
    cy = box("cyl", (0.125, 0.125, 0.15), loc=c, rot=rot, bev=0.02, m=M["alu"])
    P.append(cy)
    # power-valve housing on the exhaust side
    P.append(box("pvhouse", (0.05, 0.06, 0.07), loc=c + Vector((-0.075, -0.02, -0.01)), rot=rot, bev=0.012, m=M["mag"]))
    # domed head, with the plug in the middle
    hd = cyl("head", 0.072, 0.04, loc=c + up * 0.095, rot=rot, verts=24, m=M["mag"])
    smooth(hd, 50)
    P.append(bevel(hd, 0.012, 2))
    for k in range(6):
        a = 2 * math.pi * k / 6
        P.append(cyl("headnut", 0.007, 0.012, loc=c + up * 0.118 + Vector((math.cos(a) * 0.055, math.sin(a) * 0.055, 0)), rot=rot, verts=6, m=M["alu"]))
    P.append(cyl("plug", 0.011, 0.035, loc=c + up * 0.13, rot=rot, verts=10, m=M["seat"]))
    # reed block, carb and boot to the airbox
    P.append(box("reed", (0.09, 0.06, 0.07), loc=(0, -0.04, 0.60), bev=0.01, m=M["dark"]))
    carb = cyl("carb", 0.038, 0.10, loc=(0, 0.04, 0.63), rot=(math.pi / 2 + 0.15, 0, 0), verts=16, m=M["alu"])
    smooth(carb, 40)
    P.append(carb)
    P.append(box("carbtop", (0.05, 0.05, 0.05), loc=(0, 0.03, 0.68), bev=0.012, m=M["alu"]))
    P.append(sweep("boot", [(0, 0.09, 0.64), (0, 0.17, 0.70), (0, 0.24, 0.76)], [0.04, 0.05, 0.06], M["seat"], n=14, per=4))
    P.append(box("airbox", (0.19, 0.28, 0.19), loc=(0, 0.30, 0.80), bev=0.03, m=M["dark"]))
    # covers
    cc = cyl("clutch", 0.11, 0.035, loc=(-0.108, -0.04, 0.465), rot=(0, math.pi / 2, 0), verts=28, m=M["mag"])
    smooth(cc, 45)
    P.append(bevel(cc, 0.009, 2))
    P.append(cyl("clutchcap", 0.042, 0.012, loc=(-0.128, -0.06, 0.47), rot=(0, math.pi / 2, 0), verts=20, m=M["sprocket"]))
    ig = cyl("ign", 0.07, 0.028, loc=(0.104, -0.12, 0.47), rot=(0, math.pi / 2, 0), verts=24, m=M["mag"])
    P.append(bevel(ig, 0.008, 2))
    for k in range(6):
        a = 2 * math.pi * k / 6
        P.append(cyl("bolt", 0.007, 0.012, loc=(-0.128, -0.04 + math.cos(a) * 0.092, 0.465 + math.sin(a) * 0.092), rot=(0, math.pi / 2, 0), verts=6, m=M["alu"]))
    P.append(cyl("fsprocket", 0.034, 0.012, loc=(0.12, 0.05, 0.44), rot=(0, math.pi / 2, 0), verts=13, m=M["dark"]))
    # kick-start lever, folded back on the right
    P.append(cyl("kickshaft", 0.014, 0.03, loc=(-0.13, 0.04, 0.50), rot=(0, math.pi / 2, 0), verts=10, m=M["alu"]))
    P.append(tube("kicklever", [(-0.145, 0.04, 0.50), (-0.155, 0.16, 0.53), (-0.16, 0.25, 0.56)], 0.011, M["alu"], smooth_path=False))
    P.append(box("kickpeg", (0.05, 0.03, 0.025), loc=(-0.175, 0.25, 0.56), bev=0.006, m=M["dark"]))
    P.append(box("skid", (0.18, 0.36, 0.01), loc=(0, -0.09, 0.33), rot=(math.radians(-4), 0, 0), bev=0.004, m=M["alu"]))


def kestrel_pipe(P):
    # expansion chamber: from the front of the cylinder, down and round the
    # right side, fat belly, then the stinger into a short silencer
    pts = [(0, -0.235, 0.655), (0, -0.33, 0.60), (-0.05, -0.39, 0.48), (-0.12, -0.34, 0.39),
           (-0.165, -0.17, 0.39), (-0.17, 0.02, 0.48), (-0.17, 0.17, 0.60), (-0.18, 0.27, 0.67)]
    rad = [0.024, 0.028, 0.040, 0.056, 0.063, 0.055, 0.030, 0.017]
    P.append(sweep("chamber", pts, rad, M["header"], n=22, per=7))
    P.append(cyl("o-ring", 0.028, 0.018, loc=(0, -0.25, 0.65), rot=(math.radians(-60), 0, 0), verts=16, m=M["seat"]))
    for y, z in ((-0.15, 0.39), (0.08, 0.52)):
        P.append(box("pipespring", (0.01, 0.05, 0.01), loc=(-0.23, y, z), m=M["chrome"]))
    silencer(P, (-0.185, 0.27, 0.675), (-0.205, 0.70, 0.86), r=0.045, cap=0.019, oval=1.1, clamps=(0.3,))


def kestrel_plastics(P):
    tank(P, [(-0.42, 0.13, 0.99, 0.88, 0.05), (-0.35, 0.22, 1.02, 0.85, 0.06), (-0.22, 0.26, 1.015, 0.84, 0.06),
             (-0.09, 0.24, 0.99, 0.85, 0.06), (-0.03, 0.18, 0.97, 0.87, 0.05)])
    # sharper shrouds; the whole shroud is kit colour with a white slash
    shroud = [(-0.54, 0.84), (-0.49, 1.00), (-0.40, 1.04), (-0.06, 0.99), (-0.03, 0.92), (-0.20, 0.76), (-0.38, 0.66), (-0.50, 0.68)]
    slash = [(-0.44, 0.74), (-0.30, 0.95), (-0.24, 0.95), (-0.38, 0.74)]
    slash2 = [(-0.34, 0.72), (-0.20, 0.93), (-0.16, 0.93), (-0.30, 0.72)]
    for s in (-1, 1):
        def to3d(a, b, s=s, off=0.0):
            return Vector((s * (0.150 + (a + 0.06) * -0.13 + off), a, b))
        P.append(profile_plate("shroud", shroud, to3d, (s, 0, 0), 0.014, M["accent"]))
        P.append(profile_plate("slash", slash, lambda a, b, s=s: to3d(a, b, s, 0.004), (s, 0, 0), 0.004, M["plastic"]))
        P.append(profile_plate("slash2", slash2, lambda a, b, s=s: to3d(a, b, s, 0.004), (s, 0, 0), 0.004, M["plastic"]))
        # radiator vent: dark mesh insert in the shroud
        vent = [(-0.47, 0.80), (-0.42, 0.95), (-0.36, 0.96), (-0.40, 0.80)]
        P.append(profile_plate("vent", vent, lambda a, b, s=s: to3d(a, b, s, 0.003), (s, 0, 0), 0.003, M["dark"]))
    # number panels: low and long, like a race two-stroke
    side = [(0.10, 0.955), (0.62, 0.98), (0.64, 0.925), (0.36, 0.69), (0.12, 0.70)]
    for s in (-1, 1):
        P.append(profile_plate("sidepanel", side, lambda a, b, s=s: Vector((s * (0.126 + (a - 0.1) * 0.03), a, b)),
                               (s, 0, 0), 0.012, M["plate"], uv_flip=(s < 0)))
        P.append(profile_plate("sidetrim", [(0.36, 0.69), (0.64, 0.925), (0.66, 0.895), (0.40, 0.665)],
                               lambda a, b, s=s: Vector((s * (0.129 + (a - 0.1) * 0.03), a, b)), (s, 0, 0), 0.008, M["accent"]))


def kestrel_body():
    P = []
    B.body_frame(P)
    kestrel_engine(P)
    radiators(P, h=0.22, z=0.78)
    kestrel_pipe(P)
    B.body_shock(P)
    kestrel_plastics(P)
    B.body_tail(P)
    return join(P, "BodyMesh")


# ================================================================= TALUS 450X (enduro)
def talus_extras(P):
    # electric start motor behind the cylinder, bigger skid plate wrapping the cases
    st = cyl("starter", 0.035, 0.12, loc=(0.02, 0.02, 0.62), rot=(0, math.pi / 2, 0), verts=16, m=M["dark"])
    smooth(st, 40)
    P.append(st)
    skid = box("bash", (0.24, 0.46, 0.012), loc=(0, -0.10, 0.30), rot=(math.radians(-5), 0, 0), bev=0.005, m=M["alu"])
    P.append(skid)
    for s in (-1, 1):
        P.append(box("bashside", (0.012, 0.36, 0.13), loc=(s * 0.12, -0.12, 0.36), rot=(math.radians(-5), 0, 0), bev=0.005, m=M["alu"]))
        for k in range(3):
            P.append(cyl("bashvent", 0.016, 0.006, loc=(s * 0.127, -0.24 + k * 0.1, 0.36), rot=(0, math.pi / 2, 0), verts=12, m=M["dark"]))
    P.append(box("bashnose", (0.22, 0.012, 0.13), loc=(0, -0.335, 0.37), rot=(math.radians(25), 0, 0), bev=0.005, m=M["alu"]))
    # frame guards over the spars
    for s in (-1, 1):
        P.append(box("frameguard", (0.012, 0.16, 0.09), loc=(s * 0.115, 0.08, 0.60), bev=0.01, m=M["seat"]))
    # radiator fan and hoses
    P.append(cyl("fan", 0.055, 0.025, loc=(0.135, -0.30, 0.80), rot=(0, math.pi / 2 + 0.25, 0), verts=20, m=M["dark"]))
    P.append(tube("hose", [(0.10, -0.28, 0.67), (0.05, -0.22, 0.62), (0.0, -0.20, 0.60)], 0.012, M["seat"]))
    P.append(tube("hose", [(-0.10, -0.26, 0.90), (-0.04, -0.20, 0.82), (0, -0.16, 0.79)], 0.012, M["seat"]))
    # kickstand, folded along the left frame rail
    P.append(tube("kickstand", [(0.13, 0.06, 0.38), (0.15, 0.22, 0.42), (0.155, 0.37, 0.46)], 0.012, M["dark"], smooth_path=False))
    P.append(box("standfoot", (0.03, 0.05, 0.02), loc=(0.155, 0.38, 0.46), bev=0.005, m=M["dark"]))


def talus_exhaust(P):
    port = Vector((0, -0.26, 0.71))
    hdr = [port, (0, -0.37, 0.62), (-0.04, -0.40, 0.48), (-0.13, -0.30, 0.44), (-0.175, -0.10, 0.53),
           (-0.185, 0.12, 0.64), (-0.205, 0.32, 0.745)]
    P.append(tube("header", hdr, 0.026, M["header"], res=4))
    P.append(box("heatshield", (0.012, 0.22, 0.07), loc=(-0.20, 0.02, 0.59), rot=(math.radians(-27), 0, 0), bev=0.006, m=M["dark"]))
    silencer(P, (-0.205, 0.30, 0.74), (-0.215, 0.86, 0.90), r=0.064, cap=0.027, oval=1.15)
    # spark arrestor screen + carbon guard on the can
    P.append(cyl("arrestor", 0.03, 0.012, loc=(-0.215, 0.885, 0.907), rot=align_rot(Vector((0, 0.56, 0.16))), verts=14, m=M["chrome"]))
    P.append(box("canguard", (0.012, 0.38, 0.05), loc=(-0.278, 0.58, 0.83), rot=(math.atan2(0.16, 0.56), 0, 0), bev=0.008, m=M["seat"]))


def talus_plastics(P):
    # bigger, taller tank for range
    tank(P, [(-0.45, 0.16, 1.02, 0.86, 0.06), (-0.37, 0.29, 1.065, 0.83, 0.07), (-0.22, 0.33, 1.06, 0.82, 0.07),
             (-0.08, 0.30, 1.02, 0.83, 0.07), (-0.02, 0.21, 0.985, 0.86, 0.05)])
    P.append(cyl("fuelcap", 0.032, 0.02, loc=(0, -0.24, 1.07), verts=20, m=M["dark"]))
    shroud = [(-0.55, 0.84), (-0.50, 1.03), (-0.37, 1.075), (-0.05, 1.00), (-0.02, 0.92), (-0.14, 0.78), (-0.31, 0.65), (-0.48, 0.64)]
    band = [(-0.52, 0.86), (-0.48, 0.96), (-0.06, 0.955), (-0.04, 0.92), (-0.13, 0.84)]
    for s in (-1, 1):
        def to3d(a, b, s=s, off=0.0):
            return Vector((s * (0.165 + (a + 0.06) * -0.12 + off), a, b))
        P.append(profile_plate("shroud", shroud, to3d, (s, 0, 0), 0.014, M["plastic"]))
        P.append(profile_plate("band", band, lambda a, b, s=s: to3d(a, b, s, 0.004), (s, 0, 0), 0.004, M["accent"]))
    side = [(0.12, 0.98), (0.60, 1.0), (0.62, 0.94), (0.30, 0.68), (0.14, 0.70)]
    for s in (-1, 1):
        P.append(profile_plate("sidepanel", side, lambda a, b, s=s: Vector((s * (0.13 + (a - 0.1) * 0.03), a, b)),
                               (s, 0, 0), 0.012, M["plate"], uv_flip=(s < 0)))
        P.append(profile_plate("sidetrim", [(0.30, 0.68), (0.62, 0.94), (0.64, 0.91), (0.34, 0.655)],
                               lambda a, b, s=s: Vector((s * (0.133 + (a - 0.1) * 0.03), a, b)), (s, 0, 0), 0.008, M["accent"]))


def talus_tail(P):
    seat(P, [(-0.11, 0.12, 1.03), (-0.02, 0.20, 1.03), (0.15, 0.25, 1.02), (0.40, 0.25, 1.015), (0.58, 0.23, 1.02), (0.65, 0.17, 1.015)],
         thick=0.10)
    fender(P, [(0.40, 0.22, 0.95), (0.62, 0.22, 0.97), (0.85, 0.18, 0.995), (1.04, 0.12, 1.01)])
    # tail light and plate bracket
    P.append(box("taillight", (0.10, 0.03, 0.04), loc=(0, 0.99, 0.985), rot=(math.radians(-12), 0, 0), bev=0.01, m=M["tail"]))
    P.append(box("platebracket", (0.16, 0.012, 0.11), loc=(0, 1.02, 0.92), rot=(math.radians(15), 0, 0), bev=0.004, m=M["seat"]))
    for s in (-1, 1):
        P.append(box("indicator", (0.04, 0.02, 0.02), loc=(s * 0.10, 0.98, 0.96), bev=0.006, m=M["tail"]))
    # grab handles under the fender
    for s in (-1, 1):
        P.append(tube("grab", [(s * 0.10, 0.60, 0.88), (s * 0.12, 0.74, 0.90), (s * 0.10, 0.82, 0.92)], 0.011, M["seat"]))


def talus_body():
    P = []
    B.body_frame(P)
    B.body_engine(P)
    talus_extras(P)
    radiators(P, guards=True)
    talus_exhaust(P)
    B.body_shock(P)
    talus_plastics(P)
    talus_tail(P)
    return join(P, "BodyMesh")


# ================================================================= VOLT VX-E (electric motocross)
def volt_frame(P):
    head = cyl("headtube", 0.036, 0.20, loc=B.HEAD, rot=B.axis_rot(), verts=20, m=M["frame"])
    smooth(head, 40)
    P.append(head)
    top = B.HEAD + B.AX * 0.09
    bot = B.HEAD - B.AX * 0.09
    for s in (-1, 1):
        x = s * 0.115
        # wide spars wrap the pack and drop to the swingarm pivot
        P.append(beam("spar", [top + Vector((s * 0.03, 0, 0)), (s * 0.09, -0.26, 0.97), (x, 0.0, 0.90), (x, 0.12, 0.76), (x, 0.13, 0.52), (x, 0.10, 0.37)],
                      0.03, 0.07, M["frame"]))
        # lower rails under the pack
        P.append(beam("rail", [bot + Vector((s * 0.03, 0, 0)), (s * 0.08, -0.44, 0.55), (s * 0.10, -0.30, 0.33), (x, -0.02, 0.29), (x, 0.08, 0.33)],
                      0.022, 0.04, M["frame"]))
        P.append(cyl("boss", 0.034, 0.04, loc=(s * 0.13, B.PIVOT.y, B.PIVOT.z), rot=(0, math.pi / 2, 0), verts=16, m=M["frame"]))
        P.append(tube("sub1", [(x, 0.05, 0.88), (s * 0.095, 0.40, 0.90), (s * 0.085, 0.62, 0.92)], 0.012, M["alu"], smooth_path=False))
        P.append(tube("sub2", [(x, 0.15, 0.62), (s * 0.095, 0.45, 0.86)], 0.011, M["alu"], smooth_path=False))
    pegs(P, 0.055, 0.40)
    P.append(tube("cross", [(-0.11, 0.05, 0.87), (0.11, 0.05, 0.87)], 0.012, M["frame"], smooth_path=False))


def volt_pack(P):
    # battery pack: the big block where the engine would be
    c = Vector((0, -0.13, 0.57))
    pack = box("pack", (0.21, 0.44, 0.40), loc=c, rot=(math.radians(-8), 0, 0), bev=0.04, segs=3, m=M["battery"])
    smooth(pack, 40)
    P.append(pack)
    # cooling ribs down each side
    for s in (-1, 1):
        for k in range(7):
            P.append(box("rib", (0.012, 0.38, 0.012), loc=(s * 0.108, -0.13 + k * 0.004, 0.43 + k * 0.045), rot=(math.radians(-8), 0, 0), m=M["alu"]))
        # accent label plate on the pack
        lbl = [(-0.30, 0.43), (0.02, 0.40), (0.02, 0.47), (-0.29, 0.50)]
        P.append(profile_plate("packlabel", lbl, lambda a, b, s=s: Vector((s * 0.122, a, b)), (s, 0, 0), 0.004, M["accent"]))
    # front cooling plate and belly guard
    P.append(box("coolplate", (0.19, 0.02, 0.30), loc=(0, -0.355, 0.58), rot=(math.radians(-8), 0, 0), bev=0.01, m=M["alu"]))
    for k in range(6):
        P.append(box("fin", (0.18, 0.02, 0.006), loc=(0, -0.37, 0.46 + k * 0.045), rot=(math.radians(-8), 0, 0), m=M["dark"]))
    P.append(box("belly", (0.20, 0.42, 0.012), loc=(0, -0.12, 0.33), rot=(math.radians(-6), 0, 0), bev=0.004, m=M["alu"]))
    # motor below the pivot, driving the chain directly
    mot = cyl("motor", 0.098, 0.17, loc=(0, 0.06, 0.40), rot=(0, math.pi / 2, 0), verts=32, m=M["alu"])
    smooth(mot, 40)
    P.append(bevel(mot, 0.012, 2))
    for s in (-1, 1):
        P.append(cyl("motorcap", 0.07, 0.012, loc=(s * 0.09, 0.06, 0.40), rot=(0, math.pi / 2, 0), verts=24, m=M["dark"]))
        for k in range(8):
            a = 2 * math.pi * k / 8
            P.append(box("motorfin", (0.15, 0.012, 0.02), loc=(0, 0.06 + math.cos(a) * 0.1, 0.40 + math.sin(a) * 0.1), rot=(-a, 0, 0), m=M["alu"]))
    P.append(cyl("fsprocket", 0.036, 0.012, loc=(0.125, 0.06, 0.40), rot=(0, math.pi / 2, 0), verts=13, m=M["dark"]))
    # controller on top of the pack, orange high-voltage leads to the motor
    P.append(box("controller", (0.15, 0.20, 0.06), loc=(0, -0.10, 0.80), bev=0.015, m=M["dark"]))
    for s in (-1, 1):
        P.append(tube("hv", [(s * 0.05, 0.00, 0.80), (s * 0.09, 0.08, 0.72), (s * 0.10, 0.10, 0.56), (s * 0.075, 0.07, 0.47)], 0.011, M["hv"]))
    P.append(tube("hv3", [(0.0, 0.0, 0.80), (0.0, 0.07, 0.70), (0.02, 0.13, 0.55), (0.02, 0.11, 0.48)], 0.011, M["hv"]))
    P.append(box("airbox", (0.18, 0.28, 0.16), loc=(0, 0.30, 0.80), bev=0.03, m=M["dark"]))


def volt_plastics(P):
    # flat-topped cover over the controller, charging door on top
    tank(P, [(-0.44, 0.15, 0.99, 0.87, 0.05), (-0.36, 0.25, 1.02, 0.84, 0.05), (-0.20, 0.27, 1.015, 0.83, 0.05),
             (-0.07, 0.25, 0.99, 0.84, 0.05), (-0.02, 0.19, 0.97, 0.86, 0.045)], name="cover")
    P.append(box("chargedoor", (0.08, 0.10, 0.012), loc=(0, -0.24, 1.022), bev=0.005, m=M["dark"]))
    P.append(box("chargeled", (0.012, 0.03, 0.006), loc=(0.03, -0.20, 1.029), m=M["lens"]))
    # angular scoops instead of radiator shrouds
    scoop = [(-0.56, 0.82), (-0.50, 1.00), (-0.38, 1.03), (-0.06, 0.99), (-0.03, 0.92), (-0.12, 0.72), (-0.30, 0.56), (-0.47, 0.58)]
    wedge = [(-0.53, 0.72), (-0.49, 0.83), (-0.14, 0.80), (-0.12, 0.74), (-0.30, 0.59), (-0.46, 0.60)]
    for s in (-1, 1):
        def to3d(a, b, s=s, off=0.0):
            return Vector((s * (0.155 + (a + 0.06) * -0.10 + off), a, b))
        P.append(profile_plate("scoop", scoop, to3d, (s, 0, 0), 0.014, M["plastic"]))
        P.append(profile_plate("wedge", wedge, lambda a, b, s=s: to3d(a, b, s, 0.004), (s, 0, 0), 0.004, M["accent"]))
        for k in range(3):
            v = [(-0.44 + k * 0.08, 0.88), (-0.40 + k * 0.08, 0.97), (-0.37 + k * 0.08, 0.97), (-0.41 + k * 0.08, 0.88)]
            P.append(profile_plate("slot", v, lambda a, b, s=s: to3d(a, b, s, 0.004), (s, 0, 0), 0.004, M["dark"]))
        side = [(0.12, 0.96), (0.60, 0.985), (0.62, 0.93), (0.30, 0.68), (0.14, 0.70)]
        P.append(profile_plate("sidepanel", side, lambda a, b, s=s: Vector((s * (0.13 + (a - 0.1) * 0.03), a, b)),
                               (s, 0, 0), 0.012, M["plate"], uv_flip=(s < 0)))
        P.append(profile_plate("sidetrim", [(0.30, 0.68), (0.62, 0.93), (0.64, 0.90), (0.34, 0.655)],
                               lambda a, b, s=s: Vector((s * (0.133 + (a - 0.1) * 0.03), a, b)), (s, 0, 0), 0.008, M["accent"]))


def volt_body():
    P = []
    volt_frame(P)
    volt_pack(P)
    B.body_shock(P)
    volt_plastics(P)
    B.body_tail(P)
    return join(P, "BodyMesh")


# ================================================================= EMBER EM-1 (light electric trail bike)
def ember_body():
    P = []
    H = B.HEAD
    head = cyl("headtube", 0.032, 0.18, loc=H, rot=B.axis_rot(), verts=20, m=M["frame"])
    smooth(head, 40)
    P.append(head)
    top = H + B.AX * 0.08
    bot = H - B.AX * 0.08
    for s in (-1, 1):
        x = s * 0.085
        # forged side plates: top rail to the seat, down rail round the pack
        P.append(beam("toprail", [top + Vector((s * 0.02, 0, 0)), (x, -0.22, 0.86), (x, 0.0, 0.80), (x, 0.12, 0.74)], 0.022, 0.06, M["frame"]))
        P.append(beam("downrail", [bot + Vector((s * 0.02, 0, 0)), (x, -0.40, 0.58), (x, -0.30, 0.36), (x, -0.08, 0.30), (x, 0.08, 0.34)],
                      0.022, 0.05, M["frame"]))
        P.append(beam("rearplate", [(x, 0.12, 0.76), (x, 0.13, 0.58), (x, 0.10, 0.40), (x, 0.08, 0.33)], 0.022, 0.09, M["frame"]))
        P.append(cyl("boss", 0.03, 0.035, loc=(s * 0.10, B.PIVOT.y, B.PIVOT.z), rot=(0, math.pi / 2, 0), verts=16, m=M["frame"]))
        # slim subframe to the tail
        P.append(tube("sub", [(x, 0.10, 0.76), (s * 0.075, 0.38, 0.80), (s * 0.06, 0.58, 0.83)], 0.011, M["alu"], smooth_path=False))
        P.append(tube("sub2", [(x, 0.13, 0.55), (s * 0.075, 0.36, 0.78)], 0.010, M["alu"], smooth_path=False))
    pegs(P, 0.03, 0.355, x=0.165)
    # battery pack between the plates, with a carry handle and an accent label
    pack = box("pack", (0.15, 0.34, 0.36), loc=(0, -0.18, 0.58), rot=(math.radians(-14), 0, 0), bev=0.03, segs=3, m=M["battery"])
    smooth(pack, 40)
    P.append(pack)
    P.append(tube("handle", [(0, -0.29, 0.79), (0, -0.25, 0.84), (0, -0.11, 0.81), (0, -0.08, 0.77)], 0.012, M["seat"]))
    for s in (-1, 1):
        lbl = [(-0.33, 0.60), (-0.05, 0.53), (-0.04, 0.61), (-0.31, 0.68)]
        P.append(profile_plate("packlabel", lbl, lambda a, b, s=s: Vector((s * 0.096, a, b)), (s, 0, 0), 0.004, M["accent"]))
    # motor and primary belt on the left
    mot = cyl("motor", 0.075, 0.13, loc=(0, 0.04, 0.40), rot=(0, math.pi / 2, 0), verts=28, m=M["alu"])
    smooth(mot, 40)
    P.append(bevel(mot, 0.01, 2))
    for k in range(6):
        a = 2 * math.pi * k / 6
        P.append(box("motorfin", (0.11, 0.01, 0.016), loc=(0, 0.04 + math.cos(a) * 0.077, 0.40 + math.sin(a) * 0.077), rot=(-a, 0, 0), m=M["alu"]))
    belt = [(-0.02, -0.07), (0.12, -0.04), (0.14, 0.04), (0.12, 0.10), (-0.02, 0.09), (-0.06, 0.01)]
    P.append(profile_plate("beltcover", belt, lambda a, b: Vector((0.098, 0.04 + a, 0.40 + b)), (1, 0, 0), 0.018, M["dark"]))
    P.append(cyl("fsprocket", 0.03, 0.012, loc=(0.115, 0.16, 0.46), rot=(0, math.pi / 2, 0), verts=12, m=M["dark"]))
    P.append(box("controller", (0.08, 0.14, 0.05), loc=(0, 0.06, 0.70), bev=0.012, m=M["dark"]))
    P.append(tube("hv", [(0.0, 0.0, 0.70), (0.03, 0.05, 0.58), (0.03, 0.04, 0.48)], 0.009, M["hv"]))
    P.append(tube("hv2", [(-0.02, 0.0, 0.70), (-0.04, 0.06, 0.58), (-0.03, 0.05, 0.48)], 0.009, M["hv"]))
    P.append(box("skid", (0.15, 0.36, 0.01), loc=(0, -0.16, 0.30), rot=(math.radians(-6), 0, 0), bev=0.004, m=M["alu"]))
    # nearly-flat shock from the top rail to the swingarm
    shock(P, (0, 0.02, 0.76), (0, 0.27, 0.47), rad=0.036, res=False)
    # small side covers and a slim seat over the top
    for s in (-1, 1):
        cov = [(-0.38, 0.80), (-0.30, 0.86), (-0.06, 0.82), (-0.05, 0.74), (-0.30, 0.70)]
        P.append(profile_plate("cover", cov, lambda a, b, s=s: Vector((s * (0.112 + (a + 0.05) * -0.06), a, b)), (s, 0, 0), 0.012, M["plastic"]))
        stripe = [(-0.36, 0.78), (-0.30, 0.83), (-0.08, 0.80), (-0.07, 0.765)]
        P.append(profile_plate("coverstripe", stripe, lambda a, b, s=s: Vector((s * (0.116 + (a + 0.05) * -0.06), a, b)), (s, 0, 0), 0.004, M["accent"]))
        side = [(0.14, 0.85), (0.55, 0.875), (0.57, 0.82), (0.30, 0.70), (0.16, 0.72)]
        P.append(profile_plate("sidepanel", side, lambda a, b, s=s: Vector((s * (0.11 + (a - 0.1) * 0.03), a, b)),
                               (s, 0, 0), 0.010, M["plate"], uv_flip=(s < 0)))
    tank(P, [(-0.40, 0.10, 0.88, 0.81, 0.03), (-0.32, 0.17, 0.90, 0.80, 0.04), (-0.18, 0.19, 0.895, 0.79, 0.04), (-0.06, 0.16, 0.87, 0.79, 0.035)], name="topcover")
    seat(P, [(-0.08, 0.10, 0.88), (0.0, 0.17, 0.885), (0.18, 0.20, 0.875), (0.42, 0.20, 0.87), (0.58, 0.16, 0.875), (0.63, 0.10, 0.87)], thick=0.07)
    fender(P, [(0.42, 0.18, 0.80), (0.60, 0.18, 0.82), (0.80, 0.14, 0.855), (0.92, 0.09, 0.88)])
    P.append(box("taillight", (0.07, 0.025, 0.03), loc=(0, 0.88, 0.86), rot=(math.radians(-15), 0, 0), bev=0.008, m=M["tail"]))
    return join(P, "BodyMesh")


# ================================================================= catalogue
MODELS = {
    "kestrel": dict(cfg=dict(fa=(-0.75, 0.35), ra=(0.70, 0.335)), body=kestrel_body),
    "talus": dict(cfg=dict(fa=(-0.77, 0.35), ra=(0.73, 0.335), front="headlight", guards="wrap", dash=True, plastic="#2C2E33",
                           plastic_rough=0.5), body=talus_body, seat=(0.20, 1.02)),
    "volt": dict(cfg=dict(fs=(0.13, 0.06, 0.40), dash=True, plastic="#C7CACC", frame="#2E3136", rear_sprocket=0.105), body=volt_body),
    "ember": dict(cfg=dict(fa=(-0.66, 0.33), ra=(0.60, 0.33), pivot=(0.10, 0.45), head_z=0.88, bar=(0, 0.07, -0.05),
                           fs=(0.115, 0.16, 0.46), barstyle="trail", guards="none", front="headlight", mask_scale=0.78, plastic="#34373C",
                           plastic_rough=0.6, frame="#8E9196", rear_sprocket=0.085),
                  body=ember_body, wheels=(0.241, 0.33, 0.241, 0.33), peg=(0.17, 0.03, 0.365), seat=(0.25, 0.875)),
}


def build(name, out):
    spec = MODELS[name]
    B.configure(**spec["cfg"])
    B.main(out, body=spec["body"], **{k: v for k, v in spec.items() if k in ("wheels", "peg", "seat")})


if __name__ == "__main__":
    build(sys.argv[-2], sys.argv[-1])
