# 0002 · Mitsuba 3 renders the model route; no Blender

**Status:** accepted, 2026-12-17

**Context.** Renderism is headless and should depend on light libraries, not on a modelling program. Blender works (Cycles, Metal, cryptomatte), but it is a full modelling application (953 MB installed on the owner's machine) driven through its own Python, and its importers and scene state are a second source of truth.

**Decision.** The model route renders with Mitsuba 3 (3.9.1) in a Python worker of its own, with the Metal variant on Apple silicon first. Blender is removed once nothing uses it (M19).

**Evidence** (owner's Apple M2, 2026-12-17, Cornell box). 1400 × 933 at 256 samples per pixel: 16 s on `metal_ad_rgb`, 78 s on `scalar_rgb`. Depth, normals, shape index and UV in one pass: 0.5 s. Object IDs are exact with a box filter at 1 sample per pixel. The package is about 166 MB. There is no OptiX denoiser on macOS; Open Image Denoise (`pyoidn` 2.5.1, with a Metal device) is used instead.

**Consequences.** Sun and sky come from Mitsuba's `sunsky` emitter; materials are mapped to its BSDFs; the worker is pinned with `uv.lock`. Differentiable rendering becomes available for fitting materials (H8).
