"""Fast preview render from an arbitrary camera in an existing .blend.

  Blender -b <scene.blend> --python packages/blender/bpy/preview.py -- \
      --eye 7.2,5.2,1.5 --target 2,1.2,1 --lens 20 --out /path/preview.png
"""
import argparse
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
p = argparse.ArgumentParser()
p.add_argument("--eye", required=True)
p.add_argument("--target", required=True)
p.add_argument("--lens", type=float, default=20.0)
p.add_argument("--out", required=True)
p.add_argument("--width", type=int, default=960)
p.add_argument("--height", type=int, default=540)
p.add_argument("--samples", type=int, default=24)
a = p.parse_args(argv)

vec = lambda s: Vector([float(v) for v in s.split(",")])
scene = bpy.context.scene
data = bpy.data.cameras.new("preview")
data.lens = a.lens
data.clip_start = 0.05
cam = bpy.data.objects.new("preview", data)
cam.location = vec(a.eye)
cam.rotation_euler = (vec(a.target) - cam.location).to_track_quat("-Z", "Y").to_euler()
scene.collection.objects.link(cam)
scene.camera = cam
scene.cycles.samples = a.samples
scene.cycles.use_denoising = True
scene.render.resolution_x, scene.render.resolution_y = a.width, a.height
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = a.out
bpy.ops.render.render(write_still=True)
print(f"[preview] wrote {a.out}")
