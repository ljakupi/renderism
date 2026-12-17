// Issue #31: whether a file has any site context. It is told from the geometry, not from names: a material called
// "Groundcover" can be a rim round the house, and a terrain can have no paint at all.
//
//   readSkpModel(file, outDir) -> Promise<{ counts, cameras, skipped, site: { ground, neighbours } }>
//
// `ground`: an open surface (flat or sloping) round the building that reaches well beyond it, not just a plinth, a rim
// or a terrace. `neighbours`: at least one other thing of a building's size that stands apart from it. The cases
// here are far from any threshold; where exactly the line lies is the implementation's choice.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { FIXTURE } from "./support/skp-files.ts";
import { box, m, newModel } from "./support/skp-writer.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-skp-site-"));
process.env.RENDERISM_DATA_DIR = join(dir, "data");
after(() => rmSync(dir, { recursive: true, force: true }));

type Model = ReturnType<typeof newModel>;
let count = 0;
async function siteOf(file: string) {
  const { readSkpModel } = await import("../src/index.ts");
  return (await readSkpModel(file, join(dir, `out-${++count}`))).site;
}
/** A house of 10 x 8 x 6 m with its corner at the origin, and what `add` puts round it. */
async function houseWith(add: (model: Model) => void = () => {}) {
  const model = newModel();
  model.addGroup("House", (group) => box(group, [10, 8, 6]));
  add(model);
  const file = join(dir, `model-${++count}.skp`);
  writeFileSync(file, model.toBytes());
  return siteOf(file);
}

test("a house on its own has no site context", async () => {
  assert.deepEqual(await houseWith(), { ground: false, neighbours: false });
});

test("a house on a large piece of ground has ground and no neighbours, also when the ground is drawn outside any group", async () => {
  const site = await houseWith((model) => model.addFace([m(-30, -30, 0), m(40, -30, 0), m(40, 40, 0), m(-30, 40, 0)]));
  assert.deepEqual(site, { ground: true, neighbours: false });
});

test("sloping terrain is ground", async () => {
  const site = await houseWith((model) => model.addGroup("Terrain", (group) => group.addFace([m(-30, -30, -3), m(40, -30, -3), m(40, 40, 4), m(-30, 40, 4)])));
  assert.deepEqual(site, { ground: true, neighbours: false });
});

test("ground and two buildings that stand apart are both found", async () => {
  const site = await houseWith((model) => {
    model.addGroup("A", (group) => box(group, [80, 70, 0.3]), { translation: m(-35, -30, -0.3) });
    model.addGroup("B", (group) => box(group, [9, 8, 6]), { translation: m(25, 0, 0) });
    model.addGroup("C", (group) => box(group, [9, 8, 7]), { translation: m(-28, 0, 0) });
  });
  assert.deepEqual(site, { ground: true, neighbours: true });
});

test("a neighbouring building without any ground is found", async () => {
  const site = await houseWith((model) => model.addGroup("B", (group) => box(group, [9, 8, 6]), { translation: m(25, 0, 0) }));
  assert.deepEqual(site, { ground: false, neighbours: true });
});

test("a terrace against the house is not ground, and garden furniture is not a neighbour", async () => {
  const site = await houseWith((model) => {
    model.addGroup("Terrace", (group) => box(group, [10, 2, 0.15]), { translation: m(0, -2, 0) });
    for (const x of [1, 5]) model.addGroup("Bench", (group) => box(group, [1.6, 0.4, 0.45]), { translation: m(x, -7, 0) });
  });
  assert.deepEqual(site, { ground: false, neighbours: false });
});

// The model ends 1.5 m beyond the walls at most, with a terrace and a rim of "Groundcover Bark Chips" on it.
test("fixture: the Modern House stands on its own, with neither surroundings nor neighbours", async () => {
  assert.deepEqual(await siteOf(FIXTURE), { ground: false, neighbours: false });
});
