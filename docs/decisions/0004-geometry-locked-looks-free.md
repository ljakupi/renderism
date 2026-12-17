# 0004 · The AI pass: geometry locked, looks free

**Status:** accepted, 2026-12-17

**Context.** A physical render is accurate but reads as a render. An image model makes it read as a photograph, and can also move edges, add windows or change materials.

**Decision.** The AI receives a confirmed physical render as its first image and may change how surfaces, light, sky and stand-in objects look. It may not change geometry: every output is compared with the render's passes (outlines, which object each pixel shows, openings), and what moved is repaired or the view keeps its physical render.

**Consequences.** The geometry lock (H4) is a gate, not advice. The same material is compared across views by its material ID (H5). Realism improvements are judged on the benchmark (H10).
