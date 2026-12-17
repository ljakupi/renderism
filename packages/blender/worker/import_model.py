"""Builds the model of a SketchUp file in the open scene.

Run by the app through the worker's `exec` (src/skp-import.ts), which saves the scene when this ends well
and puts it back when it does not. `hide_tags` is the worker's. `FOLDER` is set in front of this script: the folder in the project with
the model as packages/skp/src/model/format.ts describes it. Writes `result.json` there: the names the
cameras got, and how many images could not be read.
"""
import json
import os

import numpy
from mathutils import Matrix

folder = os.path.join(PROJECT_DIR, FOLDER)
with open(os.path.join(folder, "model.json"), encoding="utf-8") as file:
    model = json.load(file)
with open(os.path.join(folder, "model.bin"), "rb") as file:
    numbers = file.read()
scene = bpy.context.scene
unreadable_images = set()


def matrix_of(rows):
    return Matrix([rows[i:i + 4] for i in range(0, 16, 4)])


# ------------------------------------------------------------------ materials

def linear(channel):
    """A colour channel as Blender keeps it, from one as on the screen."""
    value = channel / 255
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4


images = {}


def load_image(entry):
    """The image, kept in the scene file. None when Blender cannot read it."""
    if entry["file"] not in images:
        image = bpy.data.images.load(os.path.join(folder, entry["file"]))
        if image.size[0] == 0:
            bpy.data.images.remove(image)
            unreadable_images.add(entry["file"])
            image = None
        else:
            image.name = entry["name"]
            image.pack()
            image.buffers_free()  # its pixels, opened to know its size, would stay in memory
            image.filepath_raw = "//" + entry["file"]  # the folder it came from is removed after the import
        images[entry["file"]] = image
    return images[entry["file"]]


def add_material(entry):
    material = bpy.data.materials.new(entry["name"])
    material.use_fake_user = True  # one that is on no face is kept as well
    material.use_backface_culling = True  # each side of a face is there on its own, see packages/skp/src/model/mesh.ts
    color = (*map(linear, entry["color"]), entry["opacity"])
    material.diffuse_color = color
    nodes = material.node_tree.nodes
    surface = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    surface.inputs["Base Color"].default_value = color
    surface.inputs["Alpha"].default_value = entry["opacity"]
    if entry["opacity"] < 1:
        material.surface_render_method = "BLENDED"
    image = load_image(entry["image"]) if entry["image"] else None
    if image:
        texture = nodes.new("ShaderNodeTexImage")
        texture.image = image
        texture.location = (surface.location.x - 300, surface.location.y)
        material.node_tree.links.new(texture.outputs["Color"], surface.inputs["Base Color"])
        nodes.active = texture  # the one a flat view shows
    return material


materials = [add_material(entry) for entry in model["materials"]]


# ------------------------------------------------------------------ meshes

def add_mesh(entry):
    count, triangles, at = entry["vertices"], entry["triangles"], entry["offset"]

    def take(kind, length):
        nonlocal at
        values = numpy.frombuffer(numbers, dtype=kind, count=length, offset=at)
        at += values.nbytes
        return values

    positions = take("<f4", count * 3)
    uvs = take("<f4", count * 2).reshape(-1, 2)
    corners = take("<u4", triangles * 3).astype(numpy.int32)
    slots = take("<u4", triangles).astype(numpy.int32)

    mesh = bpy.data.meshes.new(entry["name"])
    for number in entry["materials"]:
        mesh.materials.append(materials[number])
    mesh.vertices.add(count)
    mesh.vertices.foreach_set("co", positions)
    mesh.loops.add(triangles * 3)
    mesh.loops.foreach_set("vertex_index", corners)
    mesh.polygons.add(triangles)
    mesh.polygons.foreach_set("loop_start", numpy.arange(0, triangles * 3, 3, dtype=numpy.int32))
    mesh.polygons.foreach_set("material_index", slots)
    mesh.uv_layers.new(name="UVMap").uv.foreach_set("vector", uvs[corners].ravel())
    mesh.shade_flat()
    mesh.update(calc_edges=True)
    mesh.validate()
    return mesh


meshes = [add_mesh(entry) for entry in model["meshes"]]


# ------------------------------------------------------------------ tags and objects

collections = {}


def collection_of(tag):
    if tag not in collections:
        collections[tag] = bpy.data.collections.new(tag)
        collections[tag]["tag"] = tag  # known by this to `hide_tags`
        scene.collection.children.link(collections[tag])
    return collections[tag]


for tag in model["tags"]:
    collection_of(tag["name"])  # also one with nothing on it


def same(a, b):
    return all(abs(a[i][j] - b[i][j]) <= 1e-5 * max(1, abs(b[i][j])) for i in range(4) for j in range(4))


def place(obj, parent, matrix):
    """Put an object at its place in its parent. Returns what is left to apply to its mesh and to what
    hangs under it: nothing (the identity), but for an object without parent that is slanted."""
    obj.parent = parent
    obj.matrix_basis = matrix
    if same(obj.matrix_basis, matrix):
        return Matrix()
    # Blender keeps a place as position, turn and scale, which leaves out a slant. A parent's matrix keeps all.
    if parent:
        obj.matrix_basis = Matrix()
        obj.matrix_parent_inverse = matrix
        return Matrix()
    return obj.matrix_basis.inverted_safe() @ matrix


objects = []
rests = []
for entry in model["objects"]:
    mesh = None if entry["mesh"] is None else meshes[entry["mesh"]]
    obj = bpy.data.objects.new(entry["name"], mesh)
    collection_of(entry["tag"]).objects.link(obj)
    over = entry["parent"]
    matrix = matrix_of(entry["matrix"])
    if over is not None:
        matrix = rests[over] @ matrix
    rest = place(obj, None if over is None else objects[over], matrix)
    if mesh and rest != Matrix():
        obj.data = mesh.copy()
        obj.data.transform(rest)
    objects.append(obj)
    rests.append(rest)


# Only for pictures, not for Blender's own view: it does not keep the places of objects hidden there.
hide_tags({tag["name"] for tag in model["tags"] if tag["hidden"]})


# ------------------------------------------------------------------ cameras

def add_camera(entry):
    camera = bpy.data.cameras.new(entry["name"])
    camera.sensor_fit = "VERTICAL"  # the angle and the height are from bottom to top in a picture of any shape
    if entry["projection"] == "parallel":
        camera.type = "ORTHO"
        camera.ortho_scale = entry["heightM"]
    else:
        camera.angle_y = math.radians(entry["fovDeg"])
    camera.clip_start = 0.05
    camera.clip_end = entry["reachM"]
    obj = bpy.data.objects.new(entry["name"], camera)
    obj.matrix_world = matrix_of(entry["matrix"])
    scene.collection.objects.link(obj)
    return obj


cameras = [add_camera(entry) for entry in model["cameras"]]
if cameras:
    scene.camera = cameras[0]

# Flat views draw each side of a face with its own material.
scene.display.shading.show_backface_culling = True

with open(os.path.join(folder, "result.json"), "w", encoding="utf-8") as file:
    json.dump({"cameras": [camera.name for camera in cameras], "unreadableImages": len(unreadable_images)}, file)
