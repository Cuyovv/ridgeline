"""Rebuild every game model from source.

Needs Blender's Python module (pip install bpy, matching your Python version)
or run inside Blender:  blender -b -P blender/build_all.py
Outputs GLB files into client/public/models/.
"""
import os
import runpy
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "client", "public", "models")
os.makedirs(OUT, exist_ok=True)
sys.path.insert(0, HERE)

for name in ("bike", "rider", "env"):
    path = os.path.join(OUT, f"{name}.glb")
    print(f"building {name} -> {path}")
    mod = runpy.run_path(os.path.join(HERE, f"{name}.py"), run_name="build")
    mod["main"](path)
import bikes  # noqa: E402

for name in bikes.MODELS:
    path = os.path.join(OUT, f"bike_{name}.glb")
    print(f"building {name} -> {path}")
    bikes.build(name, path)
print("done")
