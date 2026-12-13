"""What skppy reads from a .skp file, and a .glb of it for comparison (issue #29).

Throwaway spike. skppy has no glTF writer; this script flattens skppy's own
scene graph to world space and writes the .glb with trimesh (installed for
OpenSKP), so the geometry of both readers can be compared in Blender.

    .venv/bin/python -I probe_skppy.py work/fixture/modern-house-furnished.skp work/out/skppy
"""

from __future__ import annotations

import io
import json
import resource
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
import skppy
import trimesh
from PIL import Image
from skppy.data_structure.primitives import Transform
from skppy.triangulation import triangulate_face_3d

INCH = 0.0254
# SketchUp is Z-up in inches; glTF is Y-up in metres.
Z_UP_TO_Y_UP = np.array([[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1]], dtype=float)


def main() -> None:
    src = Path(sys.argv[1])
    out = Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    report: dict = {"reader": "skppy", "version": skppy.__version__}

    t0 = time.perf_counter()
    model = skppy.load(str(src))
    t_parse = time.perf_counter() - t0

    defs = {d.id: d for d in model.definitions}
    mats = {m.id: m for m in model.materials}
    layers = {l.id: l for l in model.layers}

    scopes = [model.entities, *(d.entities for d in model.definitions)]
    inst_records = sum(len(e.component_instances) + len(e.groups) for e in scopes)
    face_records = sum(len(e.faces) for e in scopes)
    front = sum(f.front_material_id is not None for e in scopes for f in e.faces)
    back = sum(f.back_material_id is not None for e in scopes for f in e.faces)
    both_differ = sum(
        f.front_material_id is not None and f.back_material_id is not None
        and f.front_material_id != f.back_material_id
        for e in scopes for f in e.faces
    )
    unpainted = sum(
        f.front_material_id is None and f.back_material_id is None for e in scopes for f in e.faces
    )
    uv_pos = sum(f.front_uv is not None or f.back_uv is not None for e in scopes for f in e.faces)
    painted_inst = sum(
        i.material_id is not None for e in scopes for i in [*e.component_instances, *e.groups]
    )
    w_not_one = sum(
        abs(i.transform[12] - 1.0) > 1e-9 for e in scopes for i in [*e.component_instances, *e.groups]
    )
    face_layer = Counter(
        layers[f.layer_id].name if f.layer_id in layers else f.layer_id
        for e in scopes for f in e.faces if f.layer_id is not None
    )
    group_records = sum(len(e.groups) for e in scopes)

    def depth(d, path=()):
        best = 0
        for i in [*d.component_instances, *d.groups]:
            c = defs.get(i.definition_id)
            if c is None or c.id in path:
                continue
            best = max(best, 1 + depth(c.entities, path + (c.id,)))
        return best

    def cam(c):
        if c is None:
            return None
        return {
            "eye_in": c.eye.to_tuple(), "target_in": c.target.to_tuple(), "up": c.up.to_tuple(),
            "fov_deg": c.fov, "fov_is_height": c.fov_is_height, "perspective": c.is_perspective,
            "aspect_ratio": c.aspect_ratio, "image_width": c.image_width,
            "ortho_height_in": c.ortho_height, "name": c.name,
        }

    mat_rows = []
    for m in model.materials:
        row = {"name": m.name, "color": [m.color.r, m.color.g, m.color.b, m.color.a], "alpha": m.alpha,
               "metallic": m.metallic, "roughness": m.roughness}
        if m.texture is not None:
            row["tile_inches"] = [m.texture.x_scale, m.texture.y_scale]
            if m.texture.data:
                row["texture_pixels"] = list(Image.open(io.BytesIO(m.texture.data)).size)
        mat_rows.append(row)

    si = model.shadow_info
    report.update(
        {
            "file_version": model.header.version_string if model.header else None,
            "units": next(
                (dict(p.keys) for p in (model.options_manager.providers if model.options_manager else [])
                 if p.name == "UnitsOptions"),
                None,
            ),
            "definitions": len(model.definitions),
            "group_instance_records": group_records,
            "instance_records": inst_records,
            "root_instances": len(model.entities.component_instances) + len(model.entities.groups),
            "nesting_depth": depth(model.entities),
            "transforms_with_w_not_1": w_not_one,
            "face_records": face_records,
            "faces_with_front_material": front,
            "faces_with_back_material": back,
            "faces_front_back_differ": both_differ,
            "faces_unpainted_inherit": unpainted,
            "faces_with_positioned_uv": uv_pos,
            "painted_instances": painted_inst,
            "faces_by_own_tag": dict(face_layer),
            "materials_count": len(model.materials),
            "materials_textured": sum(1 for m in model.materials if m.texture is not None),
            "materials": mat_rows,
            "tags": [{"name": l.name, "visible": l.visible} for l in model.layers],
            "scenes": [
                {"name": s.name, "flags": s.flags, "hidden_layer_ids": s.hidden_layer_ids,
                 "hidden_entity_ids": len(s.hidden_entity_ids), "camera": cam(s.camera)}
                for s in model.scenes
            ],
            "cameras": [cam(c) for c in model.cameras],
            "shadow_info": None if si is None else {
                "latitude": si.latitude, "longitude": si.longitude, "time_raw": si.time,
                "daylight_savings": si.daylight_savings, "timezone_offset": si.timezone_offset,
                "north_direction": si.north_direction, "display_shadows": si.display_shadows,
                "light": si.light, "dark": si.dark, "use_sun_for_all_shading": si.use_sun_for_all_shading,
                "city": si.city.decode("utf-8", "replace"), "country": si.country.decode("utf-8", "replace"),
            },
            "sun_data": None if model.sun_data is None else
                f"raw payload only, {len(model.sun_data.raw_payload or b'')} bytes",
            "attribute_dictionaries": sorted({a.name for a in model.attribute_dictionaries}),
        }
    )

    # World-space flatten. Each placement prepares its definition with the
    # placement's inherited material, so painted groups keep their paint.
    t1 = time.perf_counter()
    cache: dict = {}
    buckets: dict = defaultdict(lambda: {"v": [], "uv": [], "f": [], "n": 0})
    placements = 0
    tri_count = 0

    def emit(entities, key, world, inherited):
        nonlocal tri_count
        ck = (key, inherited)
        if ck not in cache:
            cache[ck] = entities.prepare_mesh(str(key), mats, inherited_material_id=inherited)
        mesh = cache[ck]
        for pf in mesh.faces:
            pos = np.asarray(pf.vertex_positions, dtype=float)
            if len(pos) < 3:
                continue
            homo = np.c_[pos, np.ones(len(pos))] @ world.T
            pos_w = homo[:, :3] / homo[:, 3:4]
            b = buckets[pf.material_id]
            base = b["n"]
            b["v"].append(pos_w)
            uvs = pf.vertex_uvs or [(0.0, 0.0)] * len(pos)
            b["uv"].append(np.asarray(uvs, dtype=float))
            # PreparedFace n-gons can be concave (skppy keeps them for Blender); use skppy's ear clipper.
            tris = [(0, 1, 2)] if len(pos) == 3 else triangulate_face_3d(pf.vertex_positions, None, pf.normal)
            for i, j, k in tris:
                b["f"].append((base + i, base + j, base + k))
                tri_count += 1
            b["n"] += len(pos)

    def walk(entities, key, world, inherited, path):
        nonlocal placements
        if entities.faces:
            emit(entities, key, world, inherited)
        for inst in [*entities.component_instances, *entities.groups]:
            d = defs.get(inst.definition_id)
            if d is None or d.id in path:
                continue
            placements += 1
            child_world = world @ Transform(inst.transform).matrix
            child_inherited = inst.material_id if inst.material_id is not None else inherited
            walk(d.entities, d.id, child_world, child_inherited, path + (d.id,))

    walk(model.entities, "root", np.eye(4), None, ())
    t_flat = time.perf_counter() - t1

    scene = trimesh.Scene()
    to_gltf = Z_UP_TO_Y_UP @ np.diag([INCH, INCH, INCH, 1.0])
    for mid, b in buckets.items():
        if not b["f"]:
            continue
        v = np.vstack(b["v"])
        v = (np.c_[v, np.ones(len(v))] @ to_gltf.T)[:, :3]
        m = mats.get(mid)
        if m is not None and m.texture is not None and m.texture.data:
            img = Image.open(io.BytesIO(m.texture.data))
            visual = trimesh.visual.TextureVisuals(
                uv=np.vstack(b["uv"]),
                material=trimesh.visual.material.PBRMaterial(baseColorTexture=img, doubleSided=True),
            )
        else:
            rgba = [m.color.r, m.color.g, m.color.b, int(255 * m.alpha)] if m else [255, 255, 255, 255]
            visual = trimesh.visual.TextureVisuals(
                material=trimesh.visual.material.PBRMaterial(baseColorFactor=rgba, doubleSided=True)
            )
        tm = trimesh.Trimesh(vertices=v, faces=np.asarray(b["f"]), visual=visual, process=False)
        scene.add_geometry(tm, geom_name=(m.name if m else "default"))
    t2 = time.perf_counter()
    scene.export(str(out / "model.glb"))
    t_glb = time.perf_counter() - t2

    report["flatten"] = {"placements_expanded": placements, "triangles": tri_count}
    report["timing_s"] = {"parse": round(t_parse, 2), "flatten": round(t_flat, 2), "glb_export": round(t_glb, 2)}
    report["peak_rss_mb"] = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 2**20)
    report["glb_bytes"] = (out / "model.glb").stat().st_size
    (out / "report.json").write_text(json.dumps(report, indent=2, default=str))
    print(
        f"skppy {report['version']}: format {report['file_version']}\n"
        f"definitions {len(model.definitions)}; instance records {inst_records}; placements expanded "
        f"{placements}; nesting depth {report['nesting_depth']}\n"
        f"faces {face_records} (records); triangles placed {tri_count}\n"
        f"materials {len(model.materials)} ({report['materials_textured']} textured); "
        f"tags {len(model.layers)}: {[l.name for l in model.layers]}\n"
        f"scenes {len(model.scenes)}: {[s.name for s in model.scenes]}; cameras {len(model.cameras)}\n"
        f"glb {report['glb_bytes']} bytes, {report['timing_s']}, peak {report['peak_rss_mb']} MB"
    )


if __name__ == "__main__":
    main()
