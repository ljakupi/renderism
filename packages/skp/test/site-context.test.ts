// Issue #31: whether a file has any site context. It is told from the geometry, not from names: a material called
// "Groundcover" can be a rim round the house, and a terrain can have no paint at all.
//
//   readSkpModel(file, outDir, { signal?, limits?: { siteTriangles? } })
//     -> Promise<{ counts, cameras, skipped, site: { ground, neighbours } | null }>
//
// `site` is null, not known, when telling it takes looking at more than `siteTriangles` placed triangles. The audit
// informs, so that never refuses the file: everything else is read and written as without it. Without the option the
// limit is one that keeps the check to a small part of the 5 minutes a file may take.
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
async function read(file: string, limits?: { siteTriangles: number }) {
  const { readSkpModel } = await import("../src/index.ts");
  return readSkpModel(file, join(dir, `out-${++count}`), { limits });
}
const siteOf = async (file: string) => (await read(file)).site;
/** A house of 10 x 8 x 6 m with its corner at the origin, and what `add` puts round it. */
const houseWith = (add: (model: Model) => void = () => {}) => modelOf((model) => {
  model.addGroup("House", (group) => box(group, [10, 8, 6]));
  add(model);
});
const modelOf = (add: (model: Model) => void) => siteOf(fileOf(add));
function fileOf(add: (model: Model) => void): string {
  const model = newModel();
  add(model);
  const file = join(dir, `model-${++count}.skp`);
  writeFileSync(file, model.toBytes());
  return file;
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

// --- What can be taken for a building or for ground, and is not; and what can hide one ---------------
//
// Two cases have no test, because the issue does not settle them: a small garage that stands apart (the project's own,
// or a neighbour's?), and a street along one side only (some ground, with nothing on the other three sides).

/** A tree as modelling programs draw them: two upright pictures that cross, `width` across and 8 m tall, its trunk at (x, y). */
function tree(model: Model, x: number, y: number, width = 6) {
  const half = width / 2;
  model.addGroup("Tree", (group) => {
    group.addFace([m(x - half, y, 0), m(x + half, y, 0), m(x + half, y, 8), m(x - half, y, 8)]);
    group.addFace([m(x, y - half, 0), m(x, y + half, 0), m(x, y + half, 8), m(x, y - half, 8)]);
  });
}
/** A closed wall of 2.5 m that stands 10 m from the house on every side. */
function gardenWall(model: Model) {
  model.addGroup("Garden wall", (group) => {
    for (const y of [-10.3, 18]) box(group, [30.6, 0.3, 2.5], undefined, [-10.3, y, 0]);
    for (const x of [-10.3, 20]) box(group, [0.3, 28, 2.5], undefined, [x, -10, 0]);
  });
}

test("a tree of two crossed pictures is not a neighbour, on its own or in a row", async () => {
  assert.deepEqual(await houseWith((model) => tree(model, 25, 4)), { ground: false, neighbours: false }, "one tree");
  assert.deepEqual(await houseWith((model) => [0, 5, 10].forEach((y) => tree(model, 25, y))), { ground: false, neighbours: false }, "a row of three");
});

test("a tall garden wall round the plot is not a neighbour", async () => {
  assert.deepEqual(await houseWith(gardenWall), { ground: false, neighbours: false });
});

test("the garden between the house and a tall wall round the plot is ground", async () => {
  const site = await houseWith((model) => {
    gardenWall(model);
    model.addFace([m(-10, -10, 0), m(20, -10, 0), m(20, 18, 0), m(-10, 18, 0)]);
  });
  assert.deepEqual(site, { ground: true, neighbours: false });
});

test("a neighbouring building that is turned by 45 degrees is found", async () => {
  const site = await houseWith((model) => model.addGroup("B", (group) => {
    // 10 x 10 m on plan, its middle at (30, 4).
    const corner = (i: number, z: number) => m(30 + 7.07 * Math.cos((i * Math.PI) / 2), 4 + 7.07 * Math.sin((i * Math.PI) / 2), z);
    for (let i = 0; i < 4; i++) group.addFace([corner(i, 0), corner(i + 1, 0), corner(i + 1, 6), corner(i, 6)]);
    group.addFace([0, 1, 2, 3].map((i) => corner(i, 6)));
  }));
  assert.deepEqual(site, { ground: false, neighbours: true });
});

test("stray geometry 5 km away is no site, and does not hide the one that is there", async () => {
  const stray = (model: Model) => model.addGroup("Stray", (group) => box(group, [0.5, 0.5, 0.5]), { translation: m(5000, 5000, 0) });
  assert.deepEqual(await houseWith(stray), { ground: false, neighbours: false });
  const site = await houseWith((model) => {
    stray(model);
    model.addFace([m(-30, -30, 0), m(60, -30, 0), m(60, 40, 0), m(-30, 40, 0)]);
    model.addGroup("B", (group) => box(group, [9, 8, 6]), { translation: m(25, 0, 0) });
  });
  assert.deepEqual(site, { ground: true, neighbours: true });
});

for (const thickness of [2.5, 4]) {
  /** Ground as a solid of 80 x 70 m, with its top at the foot of the house. */
  const base = (model: Model) => model.addGroup("Site", (group) => box(group, [80, 70, thickness]), { translation: m(-35, -30, -thickness) });

  test(`two neighbours on a base of ground ${thickness} m thick are found`, async () => {
    const site = await houseWith((model) => {
      base(model);
      model.addGroup("B", (group) => box(group, [9, 8, 6]), { translation: m(25, 0, 0) });
      model.addGroup("C", (group) => box(group, [9, 8, 7]), { translation: m(-28, 0, 0) });
    });
    assert.deepEqual(site, { ground: true, neighbours: true });
  });

  test(`a house alone on a base of ground ${thickness} m thick has ground, and the base is not its neighbour`, async () => {
    assert.deepEqual(await houseWith(base), { ground: true, neighbours: false });
  });
}

test("a large hall with a floor, a roof and a closed core inside has neither ground nor neighbours", async () => {
  const site = await modelOf((model) => {
    model.addGroup("Hall", (group) => box(group, [50, 40, 9]));
    model.addGroup("Core", (group) => box(group, [8, 6, 9]), { translation: m(21, 17, 0) });
  });
  assert.deepEqual(site, { ground: false, neighbours: false });
});

test("a tall building with two set-back storeys on its roof is not ground with buildings on it", async () => {
  const site = await modelOf((model) => {
    model.addGroup("Building", (group) => box(group, [50, 30, 15]));
    for (const x of [8, 32]) model.addGroup("Top storey", (group) => box(group, [10, 10, 3]), { translation: m(x, 10, 15) });
  });
  assert.deepEqual(site, { ground: false, neighbours: false });
});

test("a model that takes more looking at than the limit is read all the same, and its site is not known", async () => {
  const file = fileOf((model) => {
    model.addGroup("House", (group) => box(group, [10, 8, 6]));
    model.addScene("Street", m(3, -12, 1.6), m(3, 0, 1.6), { fov: 50 });
  });
  const { site, ...rest } = await read(file, { siteTriangles: 1 });
  assert.equal(site, null);
  const { site: known, ...complete } = await read(file);
  assert.deepEqual(known, { ground: false, neighbours: false });
  assert.deepEqual(rest, complete, "everything else is as without the limit");
  assert.equal(rest.cameras[0]!.name, "Street");
});
