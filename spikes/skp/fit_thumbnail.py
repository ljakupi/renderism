"""Find the square field of view at which SketchUp drew the file's thumbnail (issue #29).

The thumbnail is 256 x 256, but the saved camera's 35 degrees is the vertical
angle of a window whose shape the file does not record. Given a render from the
same eye and target at a known wide square angle, crop its centre for each
candidate angle and compare edges with the thumbnail. A good match at the
centre (no shift) at the saved angle means the camera position, direction, up
vector and angle are right. (A square cannot show whether the angle is vertical
or horizontal.)

    .venv/bin/python -I fit_thumbnail.py <wide.png> <wide_fov_deg> <thumbnail.png>
"""

import json
import math
import sys

import numpy as np
from PIL import Image, ImageFilter


def edges(img: Image.Image) -> np.ndarray:
    g = img.convert("L").filter(ImageFilter.GaussianBlur(1.0)).filter(ImageFilter.FIND_EDGES)
    a = np.asarray(g, dtype=float)
    a -= a.mean()
    return a / (np.linalg.norm(a) + 1e-9)


def main() -> None:
    wide = Image.open(sys.argv[1]).convert("RGB")
    wide_fov = math.radians(float(sys.argv[2]))
    thumb = Image.open(sys.argv[3]).convert("RGB")
    n = thumb.size[0]
    te = edges(thumb)
    W = wide.size[0]
    results = []
    for tenth in range(250, 501, 5):
        fov = math.radians(tenth / 10)
        side = W * math.tan(fov / 2) / math.tan(wide_fov / 2)
        best = None
        for dx in range(-6, 7, 2):
            for dy in range(-6, 7, 2):
                cx, cy = W / 2 + dx * side / n, W / 2 + dy * side / n
                crop = wide.crop((cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2)).resize(
                    (n, n), Image.LANCZOS
                )
                score = float((edges(crop) * te).sum())
                if best is None or score > best[0]:
                    best = (score, dx, dy)
        results.append((best[0], tenth / 10, best[1], best[2]))
    results.sort(reverse=True)
    score, fov_deg, dx, dy = results[0]
    aspect = math.tan(math.radians(fov_deg) / 2) / math.tan(math.radians(35) / 2)
    centred = max(r[0] for r in results if r[1] == fov_deg)
    print(
        json.dumps(
            {
                "best_square_fov_deg": fov_deg,
                "edge_correlation": round(score, 3),
                "shift_px_in_thumbnail": [dx, dy],
                "implied_window_aspect_if_thumbnail_shows_full_width": round(aspect, 3),
                "correlation_at_35_deg": round(max(r[0] for r in results if r[1] == 35.0), 3),
                "top5": [(round(s, 3), f, x, y) for s, f, x, y in results[:5]],
                "centred_check": round(centred, 3),
            }
        )
    )


if __name__ == "__main__":
    main()
