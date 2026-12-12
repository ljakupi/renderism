"""Phase 0 sample scene: a small one-room house with a few furniture proxies.

Run headless:
  Blender -b --factory-startup --python packages/blender/bpy/sample_house.py -- --out spikes/out

Writes into --out:
  base_living.png        start-frame base render (Cycles)
  base_living_end.png    end-frame base render (camera pushed in 1 m), for the video spike
  passes_living.exr      multilayer EXR: depth, normal, material index
  pano_equirect.png      360 equirectangular render from the room centre
  cube_<face>.png        six 90-degree cube faces from the same point
  sample_house.blend     the scene
"""
import argparse
import math
import os
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
parser = argparse.ArgumentParser()
parser.add_argument("--out", default="spikes/out")
parser.add_argument("--samples", type=int, default=64)
parser.add_argument("--width", type=int, default=1920)
parser.add_argument("--height", type=int, default=1080)
parser.add_argument("--skip-pano", action="store_true")
args = parser.parse_args(argv)
OUT = os.path.abspath(args.out)
os.makedirs(OUT, exist_ok=True)

# ---------------------------------------------------------------- scene reset
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"

# ------------------------------------------------------------------ materials
_pass_index = 0


def material(name, color, roughness=0.6, metallic=0.0, transmission=0.0):
    global _pass_index
    _pass_index += 1
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if transmission:
        for key in ("Transmission Weight", "Transmission"):
            if key in bsdf.inputs:
                bsdf.inputs[key].default_value = transmission
                break
    mat.pass_index = _pass_index
    return mat


MAT = {
    "wall": material("wall_paint_white", (0.86, 0.85, 0.82), 0.85),
    "floor": material("floor_oak", (0.55, 0.38, 0.22), 0.45),
    "ceiling": material("ceiling_white", (0.92, 0.92, 0.92), 0.9),
    "glass": material("glass_clear", (0.9, 0.95, 1.0), 0.02, transmission=1.0),
    "frame": material("window_frame_dark", (0.08, 0.08, 0.09), 0.4, metallic=0.8),
    "sofa": material("sofa_fabric_grey", (0.35, 0.36, 0.38), 0.9),
    "table": material("table_walnut", (0.25, 0.14, 0.08), 0.35),
    "rug": material("rug_wool_beige", (0.72, 0.66, 0.56), 1.0),
    "counter": material("kitchen_counter_stone", (0.75, 0.74, 0.72), 0.25),
    "cabinet": material("kitchen_cabinet_green", (0.22, 0.30, 0.26), 0.5),
    "ground": material("ground_grass", (0.20, 0.33, 0.12), 1.0),
    "terrace": material("terrace_concrete", (0.55, 0.55, 0.54), 0.8),
}


# ------------------------------------------------------------------- geometry
def box(name, p0, p1, mat):
    """Axis-aligned box between two corner points (metres)."""
    p0, p1 = Vector(p0), Vector(p1)
    size = p1 - p0
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(p0 + p1) / 2)
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = (abs(size.x), abs(size.y), abs(size.z))
    bpy.ops.object.transform_apply(scale=True)
    obj.data.materials.append(MAT[mat])
    return obj


W, D, H, T = 8.0, 6.0, 2.7, 0.2  # room width (x), depth (y), height, wall thickness

box("ground", (-20, -20, -0.11), (28, 26, -0.10), "ground")
box("terrace", (0.5, -3.5, -0.10), (7.5, 0, -0.02), "terrace")
box("floor", (0, 0, -0.10), (W, D, 0), "floor")
box("ceiling", (-T, -T, H), (W + T, D + T, H + 0.25), "ceiling")

# south wall (y = 0) with a wide window 2..6 m, sill 0.3, head 2.4
box("wall_s_left", (-T, -T, 0), (2, 0, H), "wall")
box("wall_s_right", (6, -T, 0), (W + T, 0, H), "wall")
box("wall_s_sill", (2, -T, 0), (6, 0, 0.3), "wall")
box("wall_s_head", (2, -T, 2.4), (6, 0, H), "wall")
glass_s = box("window_s_glass", (2, -0.11, 0.3), (6, -0.09, 2.4), "glass")
for i, x in enumerate((2.0, 3.33, 4.67, 5.95)):
    box(f"window_s_mullion_{i}", (x, -0.14, 0.3), (x + 0.05, -0.06, 2.4), "frame")

# west wall (x = 0) with a window 2..4 m
box("wall_w_a", (-T, 0, 0), (0, 2, H), "wall")
box("wall_w_b", (-T, 4, 0), (0, D, H), "wall")
box("wall_w_sill", (-T, 2, 0), (0, 4, 0.9), "wall")
box("wall_w_head", (-T, 2, 2.2), (0, 4, H), "wall")
glass_w = box("window_w_glass", (-0.11, 2, 0.9), (-0.09, 4, 2.2), "glass")
# Cycles glass blocks direct light unless caustics are on; let sunlight through instead.
for pane in (glass_s, glass_w):
    pane.visible_shadow = False

# north and east walls, solid
box("wall_n", (-T, D, 0), (W + T, D + T, H), "wall")
box("wall_e", (W, 0, 0), (W + T, D, H), "wall")

# furniture proxies
box("rug", (2.2, 1.2, 0), (5.6, 3.6, 0.015), "rug")
box("sofa_base", (2.6, 3.3, 0.05), (5.2, 4.3, 0.42), "sofa")
box("sofa_back", (2.6, 4.1, 0.42), (5.2, 4.3, 0.85), "sofa")
box("sofa_arm_l", (2.6, 3.3, 0.42), (2.8, 4.1, 0.62), "sofa")
box("sofa_arm_r", (5.0, 3.3, 0.42), (5.2, 4.1, 0.62), "sofa")
box("coffee_table_top", (3.3, 1.9, 0.36), (4.5, 2.6, 0.40), "table")
for i, (x, y) in enumerate(((3.35, 1.95), (4.41, 1.95), (3.35, 2.51), (4.41, 2.51))):
    box(f"coffee_table_leg_{i}", (x, y, 0), (x + 0.04, y + 0.04, 0.36), "table")
box("kitchen_base", (6.0, 5.35, 0), (7.95, 5.95, 0.88), "cabinet")
box("kitchen_counter", (5.98, 5.33, 0.88), (7.97, 5.97, 0.92), "counter")
box("kitchen_wall_units", (6.0, 5.6, 1.5), (7.95, 5.95, 2.2), "cabinet")

# ------------------------------------------------------------------- lighting
world = bpy.data.worlds.new("world")
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
bg.inputs["Color"].default_value = (0.55, 0.72, 1.0, 1.0)
bg.inputs["Strength"].default_value = 2.5
scene.world = world

sun_data = bpy.data.lights.new("sun", "SUN")
sun_data.energy = 4.0
sun_data.angle = math.radians(1.5)
sun = bpy.data.objects.new("sun", sun_data)
# light travels from the south-west, down into the room through the south window
sun.rotation_euler = Vector((0.45, 0.6, -0.55)).to_track_quat("-Z", "Y").to_euler()
scene.collection.objects.link(sun)


# -------------------------------------------------------------------- cameras
def look_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def camera(name, location, target, lens=20.0):
    data = bpy.data.cameras.new(name)
    data.lens = lens
    data.clip_start = 0.05
    obj = bpy.data.objects.new(name, data)
    obj.location = location
    scene.collection.objects.link(obj)
    look_at(obj, target)
    return obj


eye, target = Vector((7.2, 5.2, 1.5)), Vector((2.0, 1.2, 1.0))
cam_start = camera("cam_living", eye, target)
cam_end = camera("cam_living_end", eye + (target - eye).normalized() * 1.0, target)
PANO_POS = (5.9, 1.7, 1.6)

# --------------------------------------------------------------------- render
scene.render.engine = "CYCLES"
scene.cycles.samples = args.samples
scene.cycles.use_denoising = True
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for device in prefs.devices:
        device.use = True
    scene.cycles.device = "GPU"
except Exception as exc:  # fall back to CPU
    print(f"[sample_house] GPU not available, using CPU: {exc}")

scene.view_settings.view_transform = "AgX"
scene.view_settings.exposure = 1.0
scene.render.resolution_x, scene.render.resolution_y = args.width, args.height
scene.render.image_settings.file_format = "PNG"


def render(cam, filename):
    scene.camera = cam
    scene.render.filepath = os.path.join(OUT, filename)
    bpy.ops.render.render(write_still=True)
    print(f"[sample_house] wrote {scene.render.filepath}")


render(cam_start, "base_living.png")
render(cam_end, "base_living_end.png")

# ground-truth passes (cheap: 8 samples, no denoise)
view_layer = scene.view_layers[0]
view_layer.use_pass_z = True
view_layer.use_pass_normal = True
view_layer.use_pass_material_index = True
scene.cycles.samples = 8
scene.cycles.use_denoising = False
image_settings = scene.render.image_settings
if hasattr(image_settings, "media_type"):  # Blender 5.x splits media type from file format
    image_settings.media_type = "MULTI_LAYER_IMAGE"
image_settings.file_format = "OPEN_EXR_MULTILAYER"
render(cam_start, "passes_living.exr")
if hasattr(image_settings, "media_type"):
    image_settings.media_type = "IMAGE"
image_settings.file_format = "PNG"
image_settings.color_depth = "8"
image_settings.color_mode = "RGB"
scene.cycles.samples = args.samples
scene.cycles.use_denoising = True

if not args.skip_pano:
    # equirectangular 360
    pano = camera("cam_pano", PANO_POS, (PANO_POS[0], PANO_POS[1] + 1, PANO_POS[2]))
    pano.data.type = "PANO"
    try:
        pano.data.panorama_type = "EQUIRECTANGULAR"
    except AttributeError:
        pano.data.cycles.panorama_type = "EQUIRECTANGULAR"
    scene.render.resolution_x, scene.render.resolution_y = 4096, 2048
    render(pano, "pano_equirect.png")

    # six cube faces, 90 degree FOV, 1536 px
    scene.render.resolution_x = scene.render.resolution_y = 1536
    faces = {
        "front": (0, 1, 0), "back": (0, -1, 0), "left": (-1, 0, 0),
        "right": (1, 0, 0), "up": (0, 0.0001, 1), "down": (0, 0.0001, -1),
    }
    for face, d in faces.items():
        cube = camera(f"cam_cube_{face}", PANO_POS, Vector(PANO_POS) + Vector(d))
        cube.data.sensor_fit = "HORIZONTAL"
        cube.data.angle = math.radians(90)
        render(cube, f"cube_{face}.png")

bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "sample_house.blend"))
print("[sample_house] done")
