"""What OpenSKP reads from a .skp file, and a textured .glb of it (issue #29).

Throwaway spike. Run from spikes/skp with the isolated environment, in isolated mode:

    .venv/bin/python -I probe_openskp.py work/fixture/modern-house-furnished.skp work/out/openskp

Prints the counts and writes <out>/report.json and <out>/model.glb (in metres,
textures embedded). OpenSKP also writes model_metadata.json and
model_thumbnail.png next to the .glb.
"""

from __future__ import annotations

import io
import json
import resource
import struct
import sys
import time
from collections import Counter
from pathlib import Path

import openskp
from openskp import SkpFile
from openskp.export import glb
from PIL import Image


def wrap_in_metres(path: Path) -> None:
    """OpenSKP writes its .glb in millimetres (its documented contract); glTF means metres.

    Put every root node under one new node scaled by 0.001, so the file opens at
    true size. Only the JSON chunk changes; the binary buffer is kept as it is.
    """
    data = path.read_bytes()
    magic, version, _ = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF" and version == 2
    json_len, json_type = struct.unpack_from("<I4s", data, 12)
    assert json_type == b"JSON"
    doc = json.loads(data[20 : 20 + json_len])
    rest = data[20 + json_len :]
    scene = doc["scenes"][doc.get("scene", 0)]
    doc["nodes"].append({"name": "mm_to_m", "scale": [0.001] * 3, "children": scene["nodes"]})
    scene["nodes"] = [len(doc["nodes"]) - 1]
    chunk = json.dumps(doc, separators=(",", ":")).encode()
    chunk += b" " * (-len(chunk) % 4)
    body = struct.pack("<I4s", len(chunk), b"JSON") + chunk + rest
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, 12 + len(body)) + body)


def depth_of(defs, root, seen=()):
    best = 0
    for inst in root.instances:
        child = defs.get(inst.ref_idx) if isinstance(defs, dict) else None
        if child is None or inst.ref_idx in seen:
            continue
        best = max(best, 1 + depth_of(defs, child, seen + (inst.ref_idx,)))
    return best


def placed_count(defs, d, memo):
    """Number of placements of every definition when the tree under `d` is expanded once."""
    total = 0
    for inst in d.instances:
        child = defs.get(inst.ref_idx)
        total += 1
        if child is not None:
            if inst.ref_idx not in memo:
                memo[inst.ref_idx] = placed_count(defs, child, memo)
            total += memo[inst.ref_idx]
    return total


def main() -> None:
    src = Path(sys.argv[1])
    out = Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    report: dict = {"reader": "openskp", "version": openskp.__version__}

    t0 = time.perf_counter()
    skp = SkpFile.open(src)
    model = skp.parse()
    t_parse = time.perf_counter() - t0

    defs = model.definitions
    root = model.root
    all_defs = list(defs.values())
    groups = [d for d in all_defs if d.is_group]
    images = [d for d in all_defs if d.is_image]
    components = [d for d in all_defs if not d.is_group and not d.is_image]
    inst_records = sum(len(d.instances) for d in all_defs) + len(root.instances)
    face_records = sum(len(d.faces) for d in all_defs) + len(root.faces)

    # Materials on faces: front, back, none (inherits from the containing instance).
    front = back = unpainted = uv_pinned = 0
    hidden_faces = 0
    face_layers = Counter()
    for d in [root, *all_defs]:
        for f in d.faces.values():
            front += f.material_id is not None
            back += f.back_material_id is not None
            unpainted += f.material_id is None and f.back_material_id is None
            uv_pinned += f.uv_transform is not None or f.uv_transform_back is not None
            hidden_faces += f.hidden
            if f.layer is not None:
                face_layers[f.layer] += 1
    painted_instances = sum(
        1 for d in [root, *all_defs] for i in d.instances if i.material_id is not None
    )
    hidden_instances = sum(1 for d in [root, *all_defs] for i in d.instances if i.hidden)
    scaled = sum(
        1
        for d in [root, *all_defs]
        for i in d.instances
        if abs(i.matrix[12] - 1.0) > 1e-9
        or any(abs(sum(i.matrix[r * 3 + c] ** 2 for r in range(3)) - 1) > 1e-6 for c in range(3))
    )

    mats = []
    for m in model.materials:
        entry = {
            "name": m.name,
            "color": list(m.color),
            "transparency": m.transparency,
            "colorized": m.colorized,
        }
        if m.texture is not None:
            entry["texture_file"] = m.texture.filename
            entry["tile_inches"] = [m.texture.width, m.texture.height]
            if m.texture.data:
                try:
                    entry["texture_pixels"] = list(Image.open(io.BytesIO(m.texture.data)).size)
                except Exception as e:  # noqa: BLE001 - spike: record and continue
                    entry["texture_pixels"] = f"unreadable: {e}"
        mats.append(entry)

    def cam(c):
        if c is None:
            return None
        return {
            "eye_in": c.eye, "target_in": c.target, "up": c.up, "fov_deg": c.fov,
            "parallel": c.parallel, "ortho_height_in": c.ortho_height,
        }

    pages = [
        {
            **cam(p),
            "name": p.name,
            "hidden_layers": p.hidden_layers,
            "hidden_entity_ids": len(p.hidden_entity_ids),
            "capture_flags": p.capture_flags,
            "use_camera": p.use_camera,
            "use_shadow_info": p.use_shadow_info,
            "use_hidden_layers": p.use_hidden_layers,
        }
        for p in model.pages
    ]

    report.update(
        {
            "file_version": model.version,
            "units": model.units,
            "definitions": {
                "total": len(all_defs), "components": len(components), "groups": len(groups),
                "images": len(images),
            },
            "instance_records": inst_records,
            "root_instances": len(root.instances),
            "placements_expanded": placed_count(defs, root, {}),
            "nesting_depth": depth_of(defs, root),
            "scaled_or_mirrored_instances": scaled,
            "face_records": face_records,
            "faces_with_front_material": front,
            "faces_with_back_material": back,
            "faces_unpainted_inherit": unpainted,
            "faces_with_positioned_uv": uv_pinned,
            "painted_instances": painted_instances,
            "hidden_faces": hidden_faces,
            "hidden_instances": hidden_instances,
            "materials_count": len(model.materials),
            "materials_textured": sum(1 for m in model.materials if m.texture is not None),
            "materials": mats,
            "tags": [
                {"name": l.name, "hidden": l.hidden, "color": [l.color_r, l.color_g, l.color_b]}
                for l in model.layers
            ],
            "scenes": pages,
            "current_camera": cam(model.camera),
            "face_colours": {"front": model.face_front_color, "back": model.face_back_color},
            "model_attribute_dictionaries": sorted(model.attribute_dictionaries.keys()),
            "geo_reference": model.attribute_dictionaries.get("GeoReference"),
            "shadow_info": "not read by openskp (no field on SkpModel)",
            "unread_root_entities": model.unread_root_entities,
            "styles": [s.name for s in model.styles],
        }
    )

    t1 = time.perf_counter()
    scene = skp.build_scene()
    t_scene = time.perf_counter() - t1
    tris = sum(len(p.indices) // 3 for p in scene.glb_primitives)
    surface_tris = sum(len(p.indices) // 3 for p in scene.surface_primitives)
    # Painted back sides are extra triangles inside the surface primitives.
    back_side_tris = sum(len(p.back_triangles) for p in scene.surface_primitives)
    report["scene"] = {
        "primitives": len(scene.glb_primitives),
        "triangles_incl_back_copies": tris,
        "triangles_surfaces": surface_tris,
        "triangles_painted_back_sides": back_side_tris,
        "triangles_front_sides_only": surface_tris - back_side_tris,
        "gltf_materials": len(scene.gltf_materials),
        "textures": len(scene.textures),
        "layer_hidden": scene.layer_hidden,
    }

    t2 = time.perf_counter()
    glb.export(skp, str(out / "model.glb"), textures=True)
    wrap_in_metres(out / "model.glb")
    t_glb = time.perf_counter() - t2

    report["timing_s"] = {
        "parse": round(t_parse, 2), "build_scene": round(t_scene, 2), "glb_export": round(t_glb, 2),
    }
    # ru_maxrss is bytes on macOS.
    report["peak_rss_mb"] = round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 2**20)
    report["glb_bytes"] = (out / "model.glb").stat().st_size

    (out / "report.json").write_text(json.dumps(report, indent=2, default=str))
    print(
        f"openskp {report['version']}: format {report['file_version']}, units {report['units']}\n"
        f"definitions {len(all_defs)} ({len(components)} components, {len(groups)} groups, "
        f"{len(images)} images); instance records {inst_records}; placements expanded "
        f"{report['placements_expanded']}; nesting depth {report['nesting_depth']}\n"
        f"faces {face_records} (records); triangles {tris} in all, {surface_tris} without the back copies "
        f"of unpainted faces, {surface_tris - back_side_tris} front sides only\n"
        f"materials {len(model.materials)} ({report['materials_textured']} textured); "
        f"tags {len(model.layers)}: {[l.name for l in model.layers]}\n"
        f"scenes {len(model.pages)}: {[p.name for p in model.pages]}\n"
        f"glb {report['glb_bytes']} bytes, {report['timing_s']}, peak {report['peak_rss_mb']} MB"
    )


if __name__ == "__main__":
    main()
