// Makes the two small SketchUp files beside this script (issue #32). Not run by any test: the files are
// committed, and this is how to make them again. It needs OpenSKP 1.8.0, whose writer makes files in the
// format of SketchUp 2021 and later:
//
//   node make-small-models.mjs <folder with node_modules/openskp>
//
// garden-room.skp   A room and a terrace with two benches, the ground drawn outside any group, a group
//                   that is hidden, and two saved scenes: one in perspective, one a parallel plan that
//                   hides a tag. Everything is in inches, as SketchUp keeps it; `m` gives metres.
// one-box.skp       One group, no saved scene.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const openskp = createRequire(join(resolve(process.argv[2] ?? "."), "package.json"))("openskp");
const beside = (name) => fileURLToPath(new URL(`./${name}`, import.meta.url));
const m = (...metres) => metres.map((value) => value / 0.0254);
const fixed = { guidSeed: 32, saveTime: 1_765_000_000, definitionTime: 1_765_000_000 };

/** The six faces of a box that stands at the origin, seen from outside. */
function box(target, x, y, z, options) {
  const p = (a, b, c) => m(a * x, b * y, c * z);
  for (const face of [
    [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)],
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)],
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)],
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)],
    [p(1, 1, 0), p(0, 1, 0), p(0, 1, 1), p(1, 1, 1)],
    [p(0, 1, 0), p(0, 0, 0), p(0, 0, 1), p(0, 1, 1)],
  ]) target.addFace(face, options);
}

const garden = openskp.createVff(fixed);
const oak = garden.addMaterial("[Oak]", [150, 111, 51]);
const render = garden.addMaterial("Render", [236, 232, 222]);
const grass = garden.addMaterial("Grass", [96, 128, 56]);
const house = garden.addLayer("House");
const outside = garden.addLayer("Garden");
const bench = garden.addComponentDefinition("Bench", (def) => box(def, 1.6, 0.4, 0.45, { material: oak }));
// The room has the name of a saved scene: both end up in one Blender scene, where names are unique.
garden.addGroup("Street", (group) => box(group, 4, 3, 2.5, { material: render }), { layer: house, translation: m(1, 1, 0) });
garden.addGroup("Terrace", (group) => {
  box(group, 4, 2, 0.1, { material: render });
  group.addInstance(bench, { name: "Bench", translation: m(0.2, 0.5, 0.1) });
  group.addInstance(bench, { name: "Bench", translation: m(2.2, 0.5, 0.1) });
}, { layer: outside, translation: m(1, -2, 0) });
garden.addGroup("Scaffolding", (group) => box(group, 1, 1, 6, { material: oak }), { layer: house, translation: m(6, 1, 0), hidden: true });
garden.addFace([m(0, -3, 0), m(7, -3, 0), m(7, 5, 0), m(0, 5, 0)], { material: grass, layer: outside });
garden.addScene("Street", m(3, -12, 1.6), m(3, 0, 1.6), { fov: 50 });
garden.addScene("Grundriß / Plan", m(3, 2.5, 20), m(3, 2.5, 0), { up: [0, 1, 0], perspective: false, orthoHeight: 10 / 0.0254, hiddenLayers: [outside] });
writeFileSync(beside("garden-room.skp"), garden.toBytes());

const single = openskp.createVff(fixed);
single.addGroup("Box", (group) => box(group, 2, 2, 2, {}), {});
writeFileSync(beside("one-box.skp"), single.toBytes());
