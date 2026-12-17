# 0005 · What the model lacks is placed in the scene, not invented

**Status:** accepted, 2026-12-17

**Context.** Models often lack trees, cars, people and props (the Modern House fixture has none). An image model asked to add them invents a different tree in each view.

**Decision.** Entourage is placed in the 3D scene, from a CC0 library (Poly Haven) or the architect's own models, and the architect confirms it before it is rendered. The AI may then make those objects look real, in the places the scene gives them.

**Consequences.** The same tree stands in the same place in every view. The assistant proposes placements; it does not model buildings.
