"""A scene revision (scenes/<revision>/, docs/architecture/model-route.md §4) as a Mitsuba scene.

The client has checked the folder with readScene before it names it here. Every shape belongs to exactly one
occurrence and one pair of materials: nothing is instanced, and the back of a two-sided face is the second
material of its front, never a second surface in the same place.
"""
import gc
import json
from collections import OrderedDict
from pathlib import Path

import drjit as dr
import mitsuba as mi
import numpy as np

MAX_LOADED = 2
NO_MATERIAL = 0xFFFFFFFF
# The sRGB colour of a face the source left without a material: a plain light grey.
UNPAINTED = (200, 200, 200)


class LoadedScene:
    """`shapes` says what each shape of `scene` is, by its index there."""

    def __init__(self, scene, shapes):
        self.scene = scene
        self.shapes = shapes

    def light(self, environment):
        """Put the request's environment round the scene; the geometry stays as it was loaded."""
        parameters = mi.traverse(self.scene)
        parameters["environment.radiance.value"] = mi.Color3f(environment["radiance"])
        parameters.update()


class SceneCache:
    """The last scenes rendered, by revision. A revision never changes, so a loaded one stays right."""

    def __init__(self):
        self.loaded = OrderedDict()

    def get(self, revision, folder):
        """The scene and whether it had to be loaded."""
        if revision in self.loaded:
            self.loaded.move_to_end(revision)
            return self.loaded[revision], False
        while len(self.loaded) >= MAX_LOADED:
            self.loaded.popitem(last=False)
            gc.collect()  # give its memory back before the next scene takes some
        self.loaded[revision] = load_scene(Path(folder))
        return self.loaded[revision], True


def load_scene(folder):
    description = json.loads((folder / "scene.json").read_text(encoding="utf-8"))
    data = np.memmap(folder / "scene.bin", dtype=np.uint8, mode="r") if (folder / "scene.bin").stat().st_size else np.empty(0, np.uint8)
    paint = Paint(folder, description["materials"])
    parts_of = {}
    shapes, contents = [], {"type": "scene", "environment": {"type": "constant", "radiance": {"type": "rgb", "value": [1.0, 1.0, 1.0]}}}
    for index, (occurrence, world) in enumerate(zip(description["occurrences"], world_matrices(description["occurrences"]))):
        mesh = occurrence["mesh"]
        if mesh is None:
            continue
        if mesh not in parts_of:
            parts_of[mesh] = split_by_materials(read_mesh(data, description["meshes"][mesh]))
        for part in parts_of[mesh]:
            name = f"shape-{len(shapes)}"
            contents[name] = placed_mesh(name, part, world, paint.bsdf(part["front"], part["back"]))
            shapes.append({"occurrence": index, "frontMaterial": material_index(part["front"]), "backMaterial": material_index(part["back"])})
    # Not optimised: that would merge shapes, and an index would no longer say which occurrence it is.
    scene = mi.load_dict(contents, optimize=False)
    if [shape.id() for shape in scene.shapes()] != [f"shape-{i}" for i in range(len(shapes))]:
        raise RuntimeError("Mitsuba did not keep the shapes in the order they were given")
    return LoadedScene(scene, shapes)


def material_index(material):
    return None if material == NO_MATERIAL else int(material)


def world_matrices(occurrences):
    """Each occurrence's matrix with its parents' applied; a parent comes before its children."""
    worlds = []
    for occurrence in occurrences:
        matrix = np.array(occurrence["matrix"], dtype=np.float64).reshape(4, 4)
        worlds.append(matrix if occurrence["parent"] is None else worlds[occurrence["parent"]] @ matrix)
    return worlds


def read_mesh(data, mesh):
    def buffer(name, dtype, columns=None):
        place = mesh["buffers"].get(name)
        if place is None:
            return None
        values = np.frombuffer(data, dtype=dtype, count=place["length"] // np.dtype(dtype).itemsize, offset=place["offset"])
        return values if columns is None else values.reshape(-1, columns)

    return {
        "positions": buffer("positions", "<f4", 3), "normals": buffer("normals", "<f4", 3), "uvs": buffer("uvs", "<f4", 2),
        "indices": buffer("indices", "<u4", 3), "material": buffer("material", "<u4"),
        "side": buffer("side", "u1"), "source_face": buffer("sourceFace", "<u4"),
    }


def split_by_materials(mesh):
    """The mesh as one part per pair of (front, back) material, with the vertices each part uses."""
    side, face, material = mesh["side"], mesh["source_face"], mesh["material"]
    # A face stored only as a back has no front to be the back of: it is drawn itself.
    drawn = (side == 0) | ~np.isin(face, face[side == 0])
    front = material[drawn]
    back = back_materials(face[drawn], front, face[side == 1], material[side == 1])
    indices = mesh["indices"][drawn]
    parts = []
    for pair in np.unique(np.stack([front, back], axis=1), axis=0):
        corners = indices[(front == pair[0]) & (back == pair[1])]
        used, faces = np.unique(corners, return_inverse=True)
        parts.append({
            "front": pair[0], "back": pair[1], "faces": faces.reshape(-1, 3).astype(np.uint32),
            "positions": mesh["positions"][used], "uvs": mesh["uvs"][used],
            "normals": usable_normals(mesh["normals"], used),
        })
    return parts


def back_materials(face, front, back_face, back_material):
    """For each drawn triangle the material on the back of its source face, or its own where the source has no back."""
    if len(back_face) == 0:
        return front
    faces, first = np.unique(back_face, return_index=True)
    at = np.minimum(np.searchsorted(faces, face), len(faces) - 1)
    return np.where(faces[at] == face, back_material[first][at], front)


def usable_normals(normals, used):
    """The normals of these vertices; none (so the triangles' own are used) when one has no direction."""
    if normals is None:
        return None
    normals = normals[used]
    return normals if np.all(np.linalg.norm(normals, axis=1) > 0) else None


def placed_mesh(name, part, world, bsdf):
    """One part where its occurrence puts it, its positions in world metres."""
    linear, offset = world[:3, :3], world[:3, 3]
    mirrored = np.linalg.det(linear) < 0
    # A mirror turns a triangle over; the other corner order keeps its front the front.
    faces = part["faces"][:, ::-1] if mirrored else part["faces"]
    normals = None if part["normals"] is None else placed_normals(part["normals"], linear, mirrored)
    properties = mi.Properties()
    properties.set_id(name)
    properties["bsdf"] = bsdf
    mesh = mi.Mesh(name, len(part["positions"]), len(faces), props=properties, has_vertex_normals=normals is not None, has_vertex_texcoords=True)
    parameters = mi.traverse(mesh)
    parameters["vertex_positions"] = flat(part["positions"].astype(np.float64) @ linear.T + offset, np.float32)
    parameters["vertex_texcoords"] = flat(part["uvs"], np.float32)
    parameters["faces"] = flat(faces, np.uint32)
    if normals is not None:
        parameters["vertex_normals"] = flat(normals, np.float32)
    parameters.update()
    return mesh


def placed_normals(normals, linear, mirrored):
    """Normals through the matrix of cofactors, which is right for any scale; None for a part squashed flat."""
    a, b, c = linear
    cofactors = np.stack([np.cross(b, c), np.cross(c, a), np.cross(a, b)]) * (-1 if mirrored else 1)
    placed = normals.astype(np.float64) @ cofactors.T
    length = np.linalg.norm(placed, axis=1, keepdims=True)
    return placed / length if np.all(length > 0) else None


def flat(values, dtype):
    return np.ascontiguousarray(values, dtype=dtype).ravel()


class Paint:
    """The materials of a scene as Mitsuba makes them, each made once. A base colour or a texture; the rest is M11."""

    def __init__(self, folder, materials):
        self.folder = folder.resolve()
        self.materials = materials
        self.single = {}
        self.pairs = {}

    def bsdf(self, front, back):
        pair = (int(front), int(back))
        if pair not in self.pairs:
            self.pairs[pair] = mi.load_dict({"type": "twosided", "front": self.one(pair[0]), "back": self.one(pair[1])})
        return self.pairs[pair]

    def one(self, index):
        if index not in self.single:
            self.single[index] = mi.load_dict({"type": "diffuse", "reflectance": self.reflectance(index)})
        return self.single[index]

    def reflectance(self, index):
        material = None if index == NO_MATERIAL else self.materials[index]
        if material is None or material["texture"] is None:
            color = UNPAINTED if material is None else material["color"]
            return {"type": "rgb", "value": [linear(channel) for channel in color]}
        # Only a file inside the scene folder, whatever a link in it points at.
        file = (self.folder / material["texture"]["file"]).resolve()
        if not file.is_relative_to(self.folder):
            raise RuntimeError(f"the texture of material {material['name']!r} is outside the scene folder")
        if not file.is_file():
            raise RuntimeError(f"the texture of material {material['name']!r} is missing: {material['texture']['file']}")
        # v = 0 is the bottom of the picture in the scene, as in SketchUp and FBX, and its top in Mitsuba.
        upright = mi.ScalarTransform3f().scale([1, -1])
        return {"type": "bitmap", "filename": str(file), "raw": False, "wrap_mode": "repeat", "filter_type": "bilinear", "to_uv": upright}


def linear(channel):
    """sRGB 0–255 to linear 0–1."""
    c = channel / 255
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
