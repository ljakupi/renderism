# 0001 · Two routes: model files for accuracy, images with stated limits

**Status:** accepted, 2026-12-17

**Context.** The image route renders from exported views. It guesses geometry from pixels: on the sample buildings the camera sometimes moved, marks were placed correctly in 2 of 4 cases (#114), the image model did not follow a requested sun direction (#115), and colour drifted between views until checked. Architects need the same wall to be the same wall from every side.

**Decision.** The app offers two routes. The model route reads SketchUp and Archicad FBX files, rebuilds the 3D scene and renders it, and is the accurate path. The image route stays, and tells the user before they start what it cannot promise.

**Consequences.** Model files are first-class from the start (SketchUp and FBX together). Each project chooses its route; the interface says which is in use. Work on the image route continues at lower priority.
