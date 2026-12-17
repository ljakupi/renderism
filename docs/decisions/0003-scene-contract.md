# 0003 · One renderer-neutral scene contract, metres, Z up

**Status:** accepted, 2026-12-17

**Context.** Two file formats (SketchUp, FBX), several consumers (Mitsuba, the 3D view in the browser, the checks) and three languages (TypeScript, Python, Rust). Each reader converting straight to a renderer would duplicate units, axes and camera conventions.

**Decision.** Every reader writes one contract: `scene.json` (zod schema in `packages/scene`) and `scene.bin`, in metres, Z up, right-handed, with stable keys for objects, materials and cameras. The JSON Schema in `contracts/` is generated from the zod schema and checked by the workers. Details: `docs/architecture/model-route.md`.

**Consequences.** A new format needs only an adapter. Conversions to Y-up (the browser) or to Mitsuba's camera happen in one function each, tested against each other.
