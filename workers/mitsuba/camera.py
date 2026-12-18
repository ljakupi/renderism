"""The one conversion from a request's camera to Mitsuba's sensor. No other file knows a camera convention.

World: right-handed, Z up, metres. Pixels: origin at the top-left corner, x right, y down. The `shift` of a
perspective camera moves the principal point by fractions of the frame, +x right, +y down. Proved to the
pixel in packages/physical/test/mitsuba-camera.test.ts; the cases are in docs/physical-renderer.md.
"""
import mitsuba as mi
import numpy as np

# Wide enough for every coordinate a scene may hold (MAX_COORDINATE_M in packages/scene): nothing is cut away
# in the distance.
NEAR_M = 0.01
FAR_M = 4_000_000.0

FOV_AXIS = {"horizontal": "x", "vertical": "y"}


def forward(camera):
    """The unit vector the camera looks along."""
    direction = np.subtract(camera["target"], camera["position"], dtype=np.float64)
    return direction / np.linalg.norm(direction)


def sensor(camera, width, height, rfilter):
    """The Mitsuba sensor of a request: its camera, its frame and the film it is drawn on."""
    to_world = mi.ScalarTransform4f().look_at(origin=camera["position"], target=camera["target"], up=camera["up"])
    description = {
        "near_clip": NEAR_M,
        "far_clip": FAR_M,
        "film": {
            "type": "hdrfilm", "width": width, "height": height,
            "pixel_format": "rgba", "component_format": "float32", "rfilter": {"type": rfilter},
        },
        "sampler": {"type": "independent"},
    }
    if camera["projection"] == "perspective":
        # Mitsuba's offsets move the picture the other way.
        shift_x, shift_y = camera.get("shift", (0.0, 0.0))
        description |= {
            "type": "perspective", "to_world": to_world,
            "fov": camera["fovDeg"], "fov_axis": FOV_AXIS[camera["fovAxis"]],
            "principal_point_offset_x": -shift_x, "principal_point_offset_y": -shift_y,
        }
    else:
        # Mitsuba's parallel frame is 2 units wide; its height follows from the film's proportions.
        half_width = camera["heightM"] * width / height / 2
        description |= {"type": "orthographic", "to_world": to_world @ mi.ScalarTransform4f().scale([half_width, half_width, 1.0])}
    return mi.load_dict(description)
