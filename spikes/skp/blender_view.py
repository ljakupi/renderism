"""Import a .glb into Blender and render it from a SketchUp scene camera (issue #29).

Runs inside Blender 5.3, headless:

    Blender -b --factory-startup --python-exit-code 1 --python blender_view.py -- \
        <model.glb> <report.json> <out.png> <size_px> [unit scale] [scene index] [square fov override, degrees]

Unit scale defaults to 1, which is right for every .glb run.sh makes. It is
only for a .glb still in millimetres: OpenSKP's Python export writes those (its
documented contract), but probe_openskp.py already rescales its file to metres
(wrap_in_metres), so do not pass 0.001 for it or the model is scaled twice.

The camera comes from the reader's report.json (eye, target, up in inches,
vertical field of view in degrees), so what is checked is the reader's camera,
not one set by hand. Prints what the import holds: objects, triangles,
materials, and textures with their pixel size.
"""

import json
import math
import sys

import bpy
from mathutils import Matrix, Vector

INCH = 0.0254

args = sys.argv[sys.argv.index("--") + 1:]
glb_path, report_path, out_path, size = args[0], args[1], args[2], int(args[3])
unit_scale = float(args[4]) if len(args) > 4 else 1.0
scene_index = int(args[5]) if len(args) > 5 else 0
fov_override = float(args[6]) if len(args) > 6 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=glb_path)
if unit_scale != 1.0:
    for o in bpy.data.objects:
        if o.parent is None:
            o.matrix_world = Matrix.Scale(unit_scale, 4) @ o.matrix_world
    bpy.context.view_layer.update()

meshes = [o for o in bpy.data.objects if o.type == "MESH"]
tris = 0
for o in meshes:
    o.data.calc_loop_triangles()
    tris += len(o.data.loop_triangles)
textured = []
for m in bpy.data.materials:
    if m.node_tree is None:
        continue
    for n in m.node_tree.nodes:
        if n.type == "TEX_IMAGE" and n.image is not None:
            textured.append((m.name, n.image.size[0], n.image.size[1]))
            break
images = [(i.name, i.size[0], i.size[1]) for i in bpy.data.images if i.size[0] > 0]

lo = Vector((math.inf,) * 3)
hi = Vector((-math.inf,) * 3)
for o in meshes:
    for c in o.bound_box:
        w = o.matrix_world @ Vector(c)
        lo = Vector(map(min, lo, w))
        hi = Vector(map(max, hi, w))

print(
    json.dumps(
        {
            "blender": bpy.app.version_string,
            "mesh_objects": len(meshes),
            "triangles": tris,
            "materials": len(bpy.data.materials),
            "materials_with_image_texture": len(textured),
            "images_loaded": len(images),
            "image_sizes": sorted({f"{w}x{h}" for _, w, h in images}),
            "bounds_m": [list(map(lambda v: round(v, 3), lo)), list(map(lambda v: round(v, 3), hi))],
        }
    ),
    flush=True,
)

report = json.load(open(report_path))
scene = report["scenes"][scene_index]
cam_data = scene.get("camera") or scene  # skppy nests the camera, openskp does not
eye = Vector(cam_data["eye_in"]) * INCH
target = Vector(cam_data["target_in"]) * INCH
up = Vector(cam_data["up"])

forward = (target - eye).normalized()
right = forward.cross(up).normalized()
true_up = right.cross(forward)
rot = Matrix((right, true_up, -forward)).transposed()  # columns: camera X, Y, Z (looks down -Z)

cam = bpy.data.cameras.new("SceneCamera")
cam.sensor_fit = "VERTICAL"  # SketchUp's field of view is the vertical angle here (skppy: fov_is_height)
cam.angle = math.radians(fov_override or cam_data["fov_deg"])
cam.clip_start = 0.05
cam.clip_end = 2000
cam_obj = bpy.data.objects.new("SceneCamera", cam)
cam_obj.matrix_world = Matrix.Translation(eye) @ rot.to_4x4()
bpy.context.scene.collection.objects.link(cam_obj)

sc = bpy.context.scene
sc.camera = cam_obj
sc.render.engine = "BLENDER_WORKBENCH"
sc.display.shading.light = "STUDIO"
sc.display.shading.color_type = "TEXTURE"
sc.display.shading.show_object_outline = False
sc.display.shading.show_cavity = False
sc.render.resolution_x = size
sc.render.resolution_y = size
sc.render.resolution_percentage = 100
sc.render.film_transparent = False
sc.view_settings.view_transform = "Standard"
world = bpy.data.worlds.new("White")
world.color = (1, 1, 1)
sc.world = world
sc.render.image_settings.file_format = "PNG"
sc.render.filepath = out_path
bpy.ops.render.render(write_still=True)
print(json.dumps({"rendered": out_path, "scene": scene.get("name"), "eye_m": list(eye), "fov": cam_data["fov_deg"]}))
