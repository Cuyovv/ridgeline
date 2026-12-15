"""Motocross rider in full kit, built as rigid parts whose origins sit on
the joints. Rest pose: standing straight, arms hanging, so every part has an
identity rotation and its segment hangs along -Z (three.js: -Y). The game
poses the parts with two-bone IK.

Parts: Pelvis, Torso, Head, UpperArmL/R, ForearmL/R (with glove),
ThighL/R, ShinL/R (with boot shaft + knee brace), FootL/R."""
import math
import os
import sys

import bpy  # noqa: must precede bmesh
import bmesh
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(__file__))
from lib import *  # noqa

J = dict(
    pelvis=Vector((0, 0, 0.98)),
    waist=Vector((0, 0, 1.04)),
    neck=Vector((0, 0.01, 1.50)),
    shoulder=Vector((0.205, 0.0, 1.425)),
    elbow=Vector((0.215, 0.0, 1.145)),
    fist=Vector((0.215, 0.0, 0.845)),
    hip=Vector((0.098, 0.0, 0.935)),
    knee=Vector((0.098, -0.005, 0.505)),
    ankle=Vector((0.098, 0.0, 0.095)),
)


def mats():
    return dict(
        jersey=mat("Jersey", "#1F4E5F", 0.8),
        jacc=mat("JerseyAccent", "#F2EFE7", 0.8),
        pants=mat("Pants", "#2B2D31", 0.85),
        pacc=mat("PantsAccent", "#E5531A", 0.8),
        helmet=mat("Helmet", "#1F4E5F", 0.25),
        hacc=mat("HelmetAccent", "#F2EFE7", 0.3),
        glove=mat("Glove", "#26282C", 0.85),
        boot=mat("Boot", "#D9D5CB", 0.45),
        bootd=mat("BootDark", "#2A2B2E", 0.6),
        lens=mat("Lens", "#E08A2E", 0.08, 0.9),
        strap=mat("Strap", "#E5531A", 0.7),
        brace=mat("Brace", "#33363B", 0.45, 0.3),
        decal=mat("JerseyNumber", "#F2EFE7", 0.8),
    )


def ellipse(cx, cy, z, a, b, n=16, yoff=0.0):
    return [Vector((cx + math.cos(2 * math.pi * i / n) * a, cy + yoff + math.sin(2 * math.pi * i / n) * b, z)) for i in range(n)]


def vloft(name, specs, m, n=16, sub=1, cx=0.0):
    """specs: list of (z, half_width, half_depth, y_offset)."""
    secs = [ellipse(cx, 0, z, a, b, n, yo) for z, a, b, yo in specs]
    o = loft(name, secs, m=m)
    if sub:
        subsurf(o, sub)
    smooth(o, 80)
    return o


def yloft(name, specs, m, n=12, sub=1):
    """Loft along Y; specs: (y, cx, cz, half_width, half_height)."""
    secs = []
    for y, cx, cz, a, b in specs:
        secs.append([Vector((cx + math.cos(2 * math.pi * i / n) * a, y, cz + math.sin(2 * math.pi * i / n) * b)) for i in range(n)])
    o = loft(name, secs, m=m)
    if sub:
        subsurf(o, sub)
    smooth(o, 80)
    return o


def part(name, objs, origin):
    o = join(objs, name)
    set_origin(o, origin)
    return o


def build(M):
    out = []
    # ---------------------------------------------------------------- pelvis
    p = vloft("hips", [(0.86, 0.15, 0.11, 0.0), (0.93, 0.175, 0.125, 0.0), (1.02, 0.17, 0.12, 0.0), (1.08, 0.15, 0.105, 0.0)], M["pants"])
    belt = vloft("belt", [(1.04, 0.168, 0.118, 0), (1.075, 0.158, 0.11, 0)], M["bootd"], sub=0)
    out.append(part("Pelvis", [p, belt], J["pelvis"]))

    # ---------------------------------------------------------------- torso
    t = vloft("jersey", [
        (1.00, 0.150, 0.105, 0.0), (1.10, 0.155, 0.110, 0.0), (1.22, 0.175, 0.125, -0.005),
        (1.33, 0.195, 0.128, -0.01), (1.42, 0.19, 0.115, 0.0), (1.475, 0.12, 0.09, 0.005), (1.50, 0.07, 0.06, 0.01)], M["jersey"], n=20)
    # side panels in accent colour
    side = []
    for s in (-1, 1):
        sp = vloft("sidepanel", [(1.02, 0.03, 0.09, 0), (1.25, 0.03, 0.11, 0), (1.33, 0.02, 0.08, 0)], M["jacc"], n=10, sub=0, cx=s * 0.152)
        side.append(sp)
    collar = torus("collar", 0.085, 0.022, loc=(0, 0.005, 1.475), seg=24, mseg=8, m=M["jacc"])
    collar.data.transform(Matrix.Scale(0.85, 4, (0, 1, 0)))
    # neck brace
    nb = torus("neckbrace", 0.125, 0.032, loc=(0, 0.01, 1.485), seg=28, mseg=10, m=M["brace"])
    nb.data.transform(Matrix.Translation((0, 0.01, 1.485)) @ Matrix.Scale(0.55, 4, (0, 0, 1)) @ Matrix.Translation((0, -0.01, -1.485)))
    smooth(nb, 80)
    nbs = torus("neckbrace_trim", 0.125, 0.012, loc=(0, 0.01, 1.505), seg=28, mseg=6, m=M["strap"])
    # back number decal: curved patch on the back of the jersey
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    grid = []
    nu, nv = 8, 5
    for j in range(nv + 1):
        z = 1.17 + 0.20 * j / nv
        # interpolate jersey half sizes at this height
        a = 0.175 + (0.195 - 0.175) * (z - 1.22) / 0.11
        b = 0.125 + (0.128 - 0.125) * (z - 1.22) / 0.11 + 0.012
        row = []
        for i in range(nu + 1):
            ang = math.radians(60 + 60 * i / nu)
            row.append(bm.verts.new((math.cos(ang) * a * 1.04, math.sin(ang) * b, z)))
        grid.append(row)
    for j in range(nv):
        for i in range(nu):
            f = bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
            for loop, (ii, jj) in zip(f.loops, ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))):
                loop[uv].uv = (ii / nu, jj / nv)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    decal = mesh_obj("decal", bm)
    for f in decal.data.polygons:  # make sure it faces backwards (+Y)
        pass
    if decal.data.polygons[0].normal.y < 0:
        decal.data.flip_normals()
    smooth(decal, None)
    set_mat(decal, M["decal"])
    out.append(part("Torso", [t, *side, collar, nb, nbs, decal], J["waist"]))

    # ---------------------------------------------------------------- head
    neck = cyl("neck", 0.05, 0.10, loc=(0, 0.01, 1.55), verts=14, m=M["bootd"])
    hc = Vector((0, 0.02, 1.685))
    shell = sphere("shell", 0.150, loc=hc, scale=(0.94, 1.10, 1.02), segs=28, rings=18, m=M["helmet"])
    smooth(shell, 80)
    # lower rear lip of the shell
    lip = vloft("lip", [(1.585, 0.13, 0.15, 0.03), (1.62, 0.142, 0.165, 0.02)], M["helmet"], n=24, sub=0)
    chin = yloft("chin", [(-0.05, 0, 1.585, 0.125, 0.065), (-0.12, 0, 1.585, 0.11, 0.058),
                         (-0.18, 0, 1.575, 0.065, 0.045), (-0.215, 0, 1.565, 0.03, 0.028)], M["helmet"], n=14)
    vent = yloft("chinvent", [(-0.17, 0, 1.585, 0.05, 0.025), (-0.205, 0, 1.58, 0.03, 0.018)], M["bootd"], n=10, sub=0)
    # peak: tapered plate pitched slightly down at the front
    pk = []
    for y, w, z in [(-0.07, 0.11, 1.815), (-0.16, 0.125, 1.79), (-0.235, 0.12, 1.765), (-0.26, 0.10, 1.758)]:
        pk.append([Vector((x, y, z + dz)) for x, dz in ((-w, 0.0), (w, 0.0), (w, 0.012), (-w, 0.012))])
    peak = loft("peak", pk, m=M["hacc"])
    peak2 = box("peakstripe", (0.03, 0.17, 0.004), loc=(0, -0.165, 1.802), rot=(math.radians(16), 0, 0), m=M["helmet"])
    # goggle frame + lens wrapping the eye port
    g_secs_f, g_secs_l = [], []
    for k in range(15):
        a = math.radians(-62 + 124 * k / 14)
        r = 0.152
        x, y = math.sin(a) * r * 0.96, -math.cos(a) * r * 1.08 + 0.02
        fr = [Vector((x, y, 1.70 - 0.032)), Vector((x, y, 1.70 + 0.032)),
              Vector((x * 1.12, y * 1.12, 1.70 + 0.034)), Vector((x * 1.12, y * 1.12, 1.70 - 0.034))]
        g_secs_f.append(fr)
    gf = loft("goggleframe", g_secs_f, m=M["bootd"])
    smooth(gf, 50)
    ln = []
    for k in range(13):
        a = math.radians(-50 + 100 * k / 12)
        r = 0.152
        x, y = math.sin(a) * r * 0.96 * 1.125, -math.cos(a) * r * 1.08 * 1.125 + 0.02
        ln.append([Vector((x, y, 1.675)), Vector((x, y, 1.722)), Vector((x * 1.01, y * 1.01, 1.722)), Vector((x * 1.01, y * 1.01, 1.675))])
    lens = loft("lens", ln, m=M["lens"])
    smooth(lens, 50)
    strap = torus("strap", 0.156, 0.014, loc=(0, 0.02, 1.70), seg=32, mseg=6, m=M["strap"])
    strap.data.transform(Matrix.Translation((0, 0.02, 1.70)) @ Matrix.Diagonal((0.96, 1.10, 1.4, 1)) @ Matrix.Translation((0, -0.02, -1.70)))
    smooth(strap, 60)
    # graphic stripe over the crown
    crown = []
    for k in range(13):
        a = math.radians(-20 + 150 * k / 12)
        y, z = -math.cos(a) * 0.168, math.sin(a) * 0.156
        crown.append([Vector((-0.03, y + 0.02, z + 1.685)), Vector((0.03, y + 0.02, z + 1.685)),
                      Vector((0.03, y * 1.02 + 0.02, z * 1.02 + 1.685)), Vector((-0.03, y * 1.02 + 0.02, z * 1.02 + 1.685))])
    crownst = loft("crown", crown, m=M["hacc"])
    smooth(crownst, 50)
    out.append(part("Head", [neck, shell, lip, chin, vent, peak, peak2, gf, lens, strap, crownst], J["neck"]))

    # ---------------------------------------------------------------- arms
    for sname, s in (("L", 1), ("R", -1)):
        sh, el, fi = J["shoulder"].copy(), J["elbow"].copy(), J["fist"].copy()
        sh.x *= s; el.x *= s; fi.x *= s
        ua = vloft("upper", [(sh.z + 0.04, 0.062, 0.066, 0), (sh.z - 0.05, 0.062, 0.062, 0), (el.z + 0.06, 0.05, 0.052, 0), (el.z - 0.02, 0.047, 0.05, 0)],
                   M["jersey"], cx=sh.x)
        stripe = vloft("armstripe", [(sh.z - 0.10, 0.064, 0.064, 0), (sh.z - 0.14, 0.060, 0.060, 0)], M["jacc"], n=16, sub=0, cx=sh.x)
        out.append(part("UpperArm" + sname, [ua, stripe], sh))
        fa = vloft("fore", [(el.z + 0.03, 0.047, 0.05, 0), (el.z - 0.05, 0.05, 0.052, 0), (fi.z + 0.10, 0.038, 0.04, 0), (fi.z + 0.06, 0.036, 0.036, 0)],
                   M["jersey"], cx=el.x)
        cuff = vloft("cuff", [(fi.z + 0.085, 0.043, 0.045, 0), (fi.z + 0.035, 0.042, 0.044, 0)], M["glove"], n=14, sub=0, cx=fi.x)
        fist = box("fist", (0.065, 0.10, 0.095), loc=(fi.x, -0.01, fi.z), bev=0.026, segs=3, m=M["glove"])
        smooth(fist, 70)
        knuck = box("knuckle", (0.07, 0.03, 0.06), loc=(fi.x + s * 0.005, -0.055, fi.z + 0.005), bev=0.012, segs=2, m=M["strap"])
        elbowpad = sphere("elbowpad", 0.045, loc=(el.x, 0.035, el.z - 0.01), scale=(0.9, 0.8, 1.2), segs=14, rings=8, m=M["brace"])
        out.append(part("Forearm" + sname, [fa, cuff, fist, knuck, elbowpad], el))

    # ---------------------------------------------------------------- legs
    for sname, s in (("L", 1), ("R", -1)):
        hp, kn, an = J["hip"].copy(), J["knee"].copy(), J["ankle"].copy()
        hp.x *= s; kn.x *= s; an.x *= s
        th = vloft("thigh", [(hp.z + 0.06, 0.085, 0.095, 0), (hp.z - 0.10, 0.088, 0.095, -0.005), (kn.z + 0.10, 0.068, 0.072, -0.005), (kn.z - 0.02, 0.062, 0.065, 0)],
                   M["pants"], cx=hp.x)
        tstripe = vloft("thighpanel", [(hp.z - 0.02, 0.025, 0.08, 0), (kn.z + 0.12, 0.02, 0.06, 0)], M["pacc"], n=10, sub=0, cx=hp.x + s * 0.072)
        out.append(part("Thigh" + sname, [th, tstripe], hp))
        shin = vloft("shin", [(kn.z + 0.04, 0.062, 0.066, 0), (kn.z - 0.06, 0.062, 0.066, 0)], M["pants"], cx=kn.x)
        # boot shaft from mid-calf down to ankle
        shaft = vloft("bootshaft", [(kn.z - 0.04, 0.066, 0.075, 0.005), (kn.z - 0.20, 0.064, 0.074, 0.01), (an.z + 0.06, 0.056, 0.07, 0.0), (an.z - 0.01, 0.058, 0.08, -0.01)],
                      M["boot"], cx=kn.x)
        buckles = []
        for k in range(4):
            z = an.z + 0.07 + k * 0.075
            buckles.append(box("buckle", (0.012, 0.05, 0.022), loc=(kn.x + s * 0.064, -0.02, z), bev=0.004, segs=1, m=M["bootd"]))
        shinplate = yloft("shinguard", [(-0.06, kn.x, kn.z - 0.12, 0.05, 0.13), (-0.08, kn.x, kn.z - 0.12, 0.04, 0.12)], M["bootd"], n=12, sub=1)
        # knee brace: frame on both sides + cup over the knee
        cup = sphere("kneecup", 0.06, loc=(kn.x, -0.055, kn.z + 0.015), scale=(1.0, 0.7, 1.3), segs=16, rings=10, m=M["brace"])
        brace = []
        for sx in (-1, 1):
            brace.append(box("bracebar", (0.012, 0.03, 0.30), loc=(kn.x + sx * 0.068, 0.0, kn.z), bev=0.004, segs=1, m=M["brace"]))
            brace.append(cyl("hinge", 0.024, 0.016, loc=(kn.x + sx * 0.074, 0.0, kn.z), rot=(0, math.pi / 2, 0), verts=14, m=M["strap"]))
        out.append(part("Shin" + sname, [shin, shaft, *buckles, shinplate, cup, *brace], kn))
        foot = yloft("foot", [(0.07, an.x, 0.07, 0.055, 0.06), (0.0, an.x, 0.065, 0.06, 0.07), (-0.10, an.x, 0.055, 0.058, 0.05),
                              (-0.19, an.x, 0.045, 0.045, 0.036), (-0.225, an.x, 0.04, 0.025, 0.02)], M["boot"], n=14)
        sole = box("sole", (0.115, 0.30, 0.024), loc=(an.x, -0.075, 0.012), bev=0.008, segs=2, m=M["bootd"])
        heel = box("heelguard", (0.125, 0.07, 0.07), loc=(an.x, 0.05, 0.065), bev=0.02, segs=2, m=M["bootd"])
        toe = box("toecap", (0.10, 0.06, 0.05), loc=(an.x, -0.19, 0.045), bev=0.018, segs=2, m=M["bootd"])
        out.append(part("Foot" + sname, [foot, sole, heel, toe], an))
    return out


def main(out):
    reset()
    M = mats()
    build(M)
    export(out)


if __name__ == "__main__":
    main(sys.argv[-1])
