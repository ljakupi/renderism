"""Overlay a render from the saved scene's camera on the file's own thumbnail (issue #29).

Writes one JPEG with three panels: the thumbnail (enlarged), the render, and
the thumbnail with the render's edges drawn over it in red. Prints the edge
correlation of render and thumbnail at the thumbnail's size.

    .venv/bin/python -I make_overlay.py <render.png> <thumbnail.png> <out.jpg> <label>
"""

import json
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

PANEL = 400


def edge_map(img: Image.Image) -> np.ndarray:
    g = img.convert("L").filter(ImageFilter.GaussianBlur(1.0)).filter(ImageFilter.FIND_EDGES)
    return np.asarray(g, dtype=float)


def correlation(a: Image.Image, b: Image.Image) -> float:
    x, y = edge_map(a), edge_map(b)
    x, y = x - x.mean(), y - y.mean()
    return float((x * y).sum() / (np.linalg.norm(x) * np.linalg.norm(y) + 1e-9))


def main() -> None:
    render = Image.open(sys.argv[1]).convert("RGB")
    thumb = Image.open(sys.argv[2]).convert("RGB")
    out, label = sys.argv[3], sys.argv[4]
    n = thumb.size[0]
    score = correlation(render.resize((n, n), Image.LANCZOS), thumb)

    t_big = thumb.resize((PANEL, PANEL), Image.LANCZOS)
    r_big = render.resize((PANEL, PANEL), Image.LANCZOS)
    e = edge_map(r_big)
    mask = Image.fromarray((np.clip(e / np.percentile(e, 99), 0, 1) * 255).astype(np.uint8))
    faded = Image.blend(t_big, Image.new("RGB", t_big.size, "white"), 0.35)
    red = Image.new("RGB", t_big.size, (220, 20, 20))
    overlay = Image.composite(red, faded, mask)

    sheet = Image.new("RGB", (PANEL * 3 + 40, PANEL + 34), "white")
    d = ImageDraw.Draw(sheet)
    for i, (img, cap) in enumerate(
        [(t_big, "thumbnail in the .skp"), (r_big, f"{label} .glb, Scene 1 camera"), (overlay, "render edges (red) on thumbnail")]
    ):
        sheet.paste(ImageOps.expand(img, border=0), (10 + i * (PANEL + 10), 26))
        d.text((10 + i * (PANEL + 10), 8), cap, fill=(0, 0, 0))
    sheet.save(out, quality=85, optimize=True)
    print(json.dumps({"overlay": out, "edge_correlation_at_thumbnail_size": round(score, 3)}))


if __name__ == "__main__":
    main()
