"""What skppy reads of a SketchUp file and OpenSKP does not: the sun settings, and of each saved scene
which way its angle is measured and which section cuts it shows.

    .venv/bin/python -I read_settings.py house.skp

Prints one JSON object, with the fields named as skppy names them (its schema: packages/skp/src/scene/settings.ts).
The app starts it with a limit on its time and its output. The location is private: it is printed here and
nowhere else.
"""

import json
import sys

import skppy
from skppy.parser import scenes_parser

UNREADABLE = -1


def scene_references(records: dict, tag: int) -> list[int]:
    """The ids in a scene's list of what it hides or cuts with: the length of each id, then the id.

    skppy 0.10.0 takes the whole list for one number. That gives a wrong id, and over four bytes an error
    that loses the file's sun settings with it. A list of another shape ends in an id that nothing has.
    """
    ids = []
    for payload in records.get(tag, []):
        at = 0
        while at < len(payload) and payload[at]:
            end = at + 1 + payload[at]
            if end > len(payload):
                ids.append(UNREADABLE)
                break
            ids.append(int.from_bytes(payload[at + 1:end], "little"))
            at = end
    return ids


scenes_parser._scene_reference_ids = scene_references


def sun_settings(info: skppy.ShadowInfo | None) -> dict | None:
    if info is None:
        return None
    return {
        "time": info.time,
        "daylight_savings": info.daylight_savings,
        "timezone_offset": info.timezone_offset,
        "north_direction": info.north_direction,
        "latitude": info.latitude,
        "longitude": info.longitude,
    }


def saved_scene(scene, planes: dict) -> dict:
    active = scene.active_section_plane_ids
    return {
        "name": scene.name,
        "fov_is_height": scene.camera.fov_is_height if scene.camera else None,
        # Only the cuts through the whole model: one inside a group cuts that group alone.
        "section_planes": [planes[plane_id] for plane_id in active if plane_id in planes],
        "other_section_planes": sum(plane_id not in planes for plane_id in active),
    }


def main() -> None:
    model = skppy.load(sys.argv[1])
    planes = {plane.id: plane.plane for plane in model.entities.section_planes}
    print(json.dumps({
        "shadow_info": sun_settings(model.shadow_info),
        "scenes": [saved_scene(scene, planes) for scene in model.scenes],
    }))


if __name__ == "__main__":
    main()
