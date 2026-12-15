"""Render a turntable-ish preview of a GLB with Cycles (CPU, headless).
usage: python preview.py in.glb out.png [azimuth_deg] [elev_deg] [dist_scale] [target_z_offset]"""
import math
import sys

import bpy
from mathutils import Vector

args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
src, out = args[0], args[1]
az = math.radians(float(args[2])) if len(args) > 2 else math.radians(-35)
el = math.radians(float(args[3])) if len(args) > 3 else math.radians(12)
dscale = float(args[4]) if len(args) > 4 else 1.0

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
sc = bpy.context.scene
import os
only = os.environ.get("ONLY")
if only:
    keep = only.split(",")
    for o in list(sc.objects):
        top = o
        while top.parent: top = top.parent
        if top.name.split(".")[0] not in keep:
            bpy.data.objects.remove(o)
    x = 0.0
    for o in [o for o in sc.objects if o.parent is None]:
        w = max(o.dimensions.x, 2.0)
        o.location.x = x + w / 2
        x += w + 1.0
    bpy.context.view_layer.update()
objs = [o for o in sc.objects if o.type == "MESH"]
lo = Vector((1e9,) * 3); hi = Vector((-1e9,) * 3)
for o in objs:
    for c in o.bound_box:
        w = o.matrix_world @ Vector(c)
        lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
ctr = (lo + hi) / 2
size = (hi - lo).length
# ground
bpy.ops.mesh.primitive_plane_add(size=size * 20, location=(ctr.x, ctr.y, lo.z))
g = bpy.context.object
gm = bpy.data.materials.new("g"); g.data.materials.append(gm)
gm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.32, 0.30, 0.27, 1)
gm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.9
# camera
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
sc.collection.objects.link(cam)
cam.data.lens = 50
d = size * 1.6 * dscale
cam.location = ctr + Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el))) * d
cam.rotation_euler = (ctr - cam.location).to_track_quat("-Z", "Y").to_euler()
sc.camera = cam
# lights
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sun.data.energy = 3.2; sun.data.angle = math.radians(3)
sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(-40))
sc.collection.objects.link(sun)
w = bpy.data.worlds.new("w"); sc.world = w
w.use_nodes = True
w.node_tree.nodes["Background"].inputs["Color"].default_value = (0.55, 0.62, 0.72, 1)
w.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.8
sc.render.engine = "CYCLES"
sc.cycles.device = "CPU"
sc.cycles.samples = 48
sc.cycles.use_denoising = True
sc.render.resolution_x, sc.render.resolution_y = 960, 600
sc.view_settings.view_transform = "AgX"
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
print("rendered", out, "size", size)
