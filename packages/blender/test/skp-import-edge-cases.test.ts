// Issue #32: models that are out of the ordinary, imported in a real Blender. The files are written here
// (packages/skp/test/support/skp-writer.ts). The contract is in skp-import.test.ts. Beside it:
//
// - A slanted (sheared) group arrives slanted, with everything in it.
// - A tag that is switched off in the file is a collection like any other, with its objects in it, and the
//   collection is switched off for pictures of the scene. Neither is anything drawn that lies inside a group
//   on such a tag, whatever its own tag; each object still is in the collection of its own tag.
// - `hide_tags(names)`, which scene scripts can call, leaves exactly the tags with these names out of pictures,
//   with all that lies inside their groups, and brings back what it has hidden for others. What a script has
//   hidden by itself stays hidden.
// - `counts.cameras` and `cameras` are the saved scenes that keep a camera. One that keeps none, and one
//   that also hides single objects, are each counted under `skipped`.
// - A texture that cannot be shown does not stop the import: its material arrives without an image, and the
//   image is counted under `skipped`. An image of more than 8192 x 8192 pixels is such a texture; its material
//   keeps the average colour the file gives it. (For all images together see packages/skp/test/texture-limits.test.ts.)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { after, test } from "node:test";
import { DAMAGED } from "../../skp/test/support/skp-files.ts";
import { box, changeScene, KEEPS, m, newModel, rewrite, type Point } from "../../skp/test/support/skp-writer.ts";
import { HOUSE, PROBE, sharp, smallModel, stopBlender, temporaryData, type ImportRecord } from "./support/skp-import.ts";

const { remove } = temporaryData();
const core = await import("@renderism/core");
const blender = await import("../src/index.ts");
blender.registerBlenderJobs();
after(async () => {
  await blender.blenderWorker().stop();
  core.closeDb();
  remove();
});

function start(bytes: Uint8Array) {
  const { id } = core.createProject({ title: "Edge case" });
  const input = core.saveInput(id, { filename: "model.skp", mime: "", bytes });
  const before = contentsOf(id);
  const job = blender.startSkpImport(input);
  assert.ok(job, "a job is started");
  return { id, job, before };
}
const contentsOf = (projectId: string) => readdirSync(core.projectDir(projectId), { recursive: true, encoding: "utf8" }).sort();
async function imported(bytes: Uint8Array): Promise<{ id: string; record: ImportRecord }> {
  const { id, job } = start(bytes);
  const done = await core.waitForJob(job.id);
  assert.equal(done.status, "succeeded", done.error ?? "");
  const [artifact] = core.listArtifactsOfKind(id, "scene_import");
  assert.ok(artifact, "the import is registered");
  return { id, record: JSON.parse(readFileSync(core.resolveInProject(id, artifact.relPath), "utf8")) as ImportRecord };
}
async function measure<T>(id: string, code: string): Promise<T> {
  // Blender is started anew, so what is measured is what was saved.
  await stopBlender(blender.blenderWorker());
  const result = await blender.sceneExec(id, { code: PROBE + code, save: false });
  assert.equal(result.ok, true, `${result.error} (line ${result.line})`);
  return JSON.parse(result.stdout.trim().split("\n").at(-1)!) as T;
}
const skippedOf = (record: ImportRecord, about: RegExp) => record.skipped.filter(({ what, why }) => about.test(`${what} ${why}`)).map(({ count }) => count);

/** Each point is pushed sideways by half its height: a box becomes a slanted one. Row by row. */
const SLANT: [number, number, number, number, number, number, number, number, number] = [1, 0, 0.5, 0, 1, 0, 0, 0, 1];
/** A quarter turn to the left around the upright axis. */
const TURN: typeof SLANT = [0, -1, 0, 1, 0, 0, 0, 0, 1];
const slant = ([x, y, z]: Point): Point => [x + z / 2, y, z];
const turn = ([x, y, z]: Point): Point => [-y, x, z];
const move = ([x, y, z]: Point, [dx, dy, dz]: Point): Point => [x + dx, y + dy, z + dz];
/** The eight corners of a box of 1 x 2 x 2 m, each at its place after `to`, in a fixed order. */
const cornersAfter = (to: (corner: Point) => Point) =>
  [0, 1].flatMap((x) => [0, 2].flatMap((y) => [0, 2].map((z) => to([x, y, z]).map((value) => Math.round(value * 100) / 100 + 0)))).map((corner) => corner.join(" ")).sort();

test("a slanted group arrives slanted, on its own, inside another group, and with a turned and a slanted group inside it", async () => {
  const size: Point = [1, 2, 2];
  const model = newModel();
  model.addGroup("Alone", (group) => box(group, size), { matrix3x3: SLANT, translation: m(10, 0, 0) });
  model.addGroup("Straight", (group) => group.addGroup("Inside", (inner) => box(inner, size), { matrix3x3: SLANT, translation: m(0, 0, 1) }), { matrix3x3: TURN, translation: m(20, 0, 0) });
  model.addGroup("Slanted", (group) => {
    box(group, size);
    group.addGroup("Turned within", (inner) => {
      box(inner, size);
      inner.addGroup("Slanted within", (innermost) => box(innermost, size), { matrix3x3: SLANT, translation: m(0, 0, 3) });
    }, { matrix3x3: TURN, translation: m(0, 0, 3) });
  }, { matrix3x3: SLANT, translation: m(30, 0, 0) });
  const { id, record } = await imported(model.toBytes());
  assert.equal(record.counts.objects, 6);
  const found = await measure<Record<string, { corners: string[]; parent: string | null }>>(id, `
def text(v):
    return " ".join("%g" % (round(c, 2) + 0) for c in v)
print(json.dumps({o.name: {"corners": sorted({text(p) for p in corners(o)}), "parent": o.parent.name if o.parent else None} for o in bpy.context.scene.objects}))`);

  const inTurned = (corner: Point) => move(slant(move(turn(corner), [0, 0, 3])), [30, 0, 0]);
  const expected: [string, string | null, (corner: Point) => Point][] = [
    ["Alone", null, (corner) => move(slant(corner), [10, 0, 0])],
    ["Inside", "Straight", (corner) => move(turn(move(slant(corner), [0, 0, 1])), [20, 0, 0])],
    ["Slanted", null, (corner) => move(slant(corner), [30, 0, 0])],
    ["Turned within", "Slanted", inTurned],
    ["Slanted within", "Turned within", (corner) => inTurned(move(slant(corner), [0, 0, 3]))],
  ];
  for (const [name, parent, to] of expected) assert.deepEqual(found[name], { corners: cornersAfter(to), parent }, name);
});

test("loose faces on different tags, one lying in the other's opening, each go to their own tag, whichever was drawn first", async () => {
  const model = newModel();
  const tags = { Walls: model.addLayer("Walls"), Windows: model.addLayer("Windows") };
  const upright = (x: number, left: number, right: number, low: number, high: number) => [m(x, left, low), m(x, right, low), m(x, right, high), m(x, left, high)];
  const wall = (x: number) => model.addFace(upright(x, 0, 4, 0, 3), { layer: tags.Walls, holes: [upright(x, 1, 3, 1, 2)] });
  const window = (x: number) => model.addFace(upright(x, 1, 3, 1, 2), { layer: tags.Windows });
  wall(0);
  window(0);
  window(5);
  wall(5);
  const { id } = await imported(model.toBytes());
  // The area on each of the two walls; a face has a side to the front and one to the back, so each counts twice or once.
  const areas = await measure<Record<string, Record<string, number>>>(id, `
found = {}
for tag in ("Walls", "Windows"):
    sides = {}
    for o in bpy.data.collections[tag].all_objects:
        o.data.calc_loop_triangles()
        for t in o.data.loop_triangles:
            a, b, c = [o.matrix_world @ o.data.vertices[i].co for i in t.vertices]
            key = (round(a.x), tuple(sorted(tuple(round(v, 3) for v in p) for p in (a, b, c))))
            sides[key] = (b - a).cross(c - a).length / 2
    found[tag] = {x: round(sum(area for key, area in sides.items() if key[0] == int(x)), 3) for x in ("0", "5")}
print(json.dumps(found))`);
  assert.deepEqual(areas, { Walls: { 0: 10, 5: 10 }, Windows: { 0: 2, 5: 2 } });
});

test("a tag that is switched off in the file arrives with what is on it, and a picture of the scene leaves it out", async () => {
  const model = newModel();
  const off = model.addLayer("Old survey", { hidden: true });
  const on = model.addLayer("House");
  model.addGroup("Survey", (group) => box(group, [2, 2, 1]), { layer: off, translation: m(-4, -1, 0) });
  model.addGroup("House", (group) => box(group, [2, 2, 1]), { layer: on, translation: m(2, -1, 0) });
  model.addScene("Plan", m(0, 0, 20), m(0, 0, 0), { up: [0, 1, 0], perspective: false, orthoHeight: 10 / 0.0254 });
  // The scene keeps only its camera: one that keeps its tags as well would say itself which are on.
  changeScene(model, "Plan", { keeps: KEEPS.camera });
  const { id, record } = await imported(model.toBytes());
  assert.equal(record.counts.objects, 2);
  const tags = await measure<Record<string, string[]>>(id, `print(json.dumps({c.name: [o.name for o in c.objects] for c in bpy.data.collections if c.objects}))`);
  assert.deepEqual(tags, { "Old survey": ["Survey"], House: ["House"] });

  const { relPath } = await blender.scenePreview(id, { camera: "Plan", mode: "clay", width: 400, height: 400 });
  const { data, info } = await sharp(core.resolveInProject(id, relPath)).greyscale().raw().toBuffer({ resolveWithObject: true });
  const drawn = (x: number) => Math.abs(data[(200 * info.width + x) * info.channels] - data[0]) > 12;
  assert.deepEqual({ survey: drawn(80), house: drawn(320) }, { survey: false, house: true });
});

test("what lies inside a group on a switched-off tag is not drawn either, whatever its own tag, and each object stays in the collection of its own tag", async () => {
  const model = newModel();
  const off = model.addLayer("Off", { hidden: true });
  const on = model.addLayer("On");
  const cube: Point = [1, 1, 1];
  // Side by side, from left to right, seen from above.
  model.addGroup("Outer", (outer) => {
    box(outer, cube);
    outer.addGroup("Inner", (inner) => {
      box(inner, cube);
      inner.addGroup("Innermost", (innermost) => box(innermost, cube), { translation: m(2, 0, 0) });
    }, { layer: on, translation: m(2, 0, 0) });
  }, { layer: off, translation: m(-4.5, -0.5, 0) });
  model.addGroup("Shown", (shown) => {
    box(shown, cube);
    shown.addGroup("Inner off", (inner) => box(inner, cube), { layer: off, translation: m(2, 0, 0) });
  }, { layer: on, translation: m(1.5, -0.5, 0) });
  model.addScene("Plan", m(0, 0, 20), m(0, 0, 0), { up: [0, 1, 0], perspective: false, orthoHeight: 10 / 0.0254 });
  changeScene(model, "Plan", { keeps: KEEPS.camera });
  const { id } = await imported(model.toBytes());

  const tags = await measure<Record<string, string[]>>(id, `print(json.dumps({c.name: sorted(o.name for o in c.objects) for c in bpy.data.collections if c.objects}))`);
  assert.deepEqual(tags, { Off: ["Inner off", "Outer"], On: ["Inner", "Innermost", "Shown"] });

  const { relPath } = await blender.scenePreview(id, { camera: "Plan", mode: "clay", width: 400, height: 400 });
  const { data, info } = await sharp(core.resolveInProject(id, relPath)).greyscale().raw().toBuffer({ resolveWithObject: true });
  const drawn = (x: number) => Math.abs(data[(200 * info.width + 200 + x * 40) * info.channels] - data[0]) > 12;
  assert.deepEqual(
    { Outer: drawn(-4), Inner: drawn(-2), Innermost: drawn(0), Shown: drawn(2), "Inner off": drawn(4) },
    { Outer: false, Inner: false, Innermost: false, Shown: true, "Inner off": false },
  );
});

test("switching tags with hide_tags brings back what lay inside a hidden group, but not what was hidden by hand", async () => {
  const model = newModel();
  const off = model.addLayer("Off", { hidden: true });
  const on = model.addLayer("On");
  model.addGroup("Outer", (outer) => {
    box(outer, [1, 1, 1]);
    outer.addGroup("Inner", (inner) => box(inner, [1, 1, 1]), { layer: on, translation: m(2, 0, 0) });
    outer.addGroup("By hand", (inner) => box(inner, [1, 1, 1]), { layer: on, translation: m(4, 0, 0) });
  }, { layer: off });
  const { id } = await imported(model.toBytes());
  /** Run a step and say what a picture of the scene would show after it. */
  const shownAfter = async (step: string) => {
    const result = await blender.sceneExec(id, { code: `${PROBE}
${step}
print(json.dumps(sorted(o.name for o in bpy.context.scene.objects if not o.hide_render and not any(c.hide_render for c in o.users_collection))))` });
    assert.equal(result.ok, true, result.error);
    return JSON.parse(result.stdout.trim().split("\n").at(-1)!) as string[];
  };
  assert.deepEqual(await shownAfter(""), [], "as imported");
  assert.deepEqual(await shownAfter("hide_tags(set())"), ["By hand", "Inner", "Outer"], "every tag on");
  assert.deepEqual(await shownAfter(`bpy.context.scene.objects["By hand"].hide_render = True`), ["Inner", "Outer"], "one hidden by hand");
  assert.deepEqual(await shownAfter(`hide_tags({"Off"})`), [], "the outer tag off");
  assert.deepEqual(await shownAfter("hide_tags(set())"), ["Inner", "Outer"], "every tag on again");
});

for (const name of ["model.dat", "meta/meta.dat"]) {
  test(`a file damaged only in its contents (${name} does not match its checksum) is refused as damaged and leaves nothing behind`, async () => {
    const bytes = await rewrite(smallModel("garden-room"), (entry) => (entry.name === name ? { ...entry, checksum: 1 } : entry));
    const { id, job, before } = start(bytes);
    const done = await core.waitForJob(job.id);
    assert.equal(done.status, "failed");
    assert.match(done.reason ?? "", DAMAGED);
    assert.deepEqual(core.listArtifacts(id), []);
    assert.deepEqual(contentsOf(id), before);
  });
}

test("regression guard: the same file written anew, with its checksums right, is imported", async () => {
  const { record } = await imported(await rewrite(smallModel("garden-room"), (entry) => entry));
  assert.equal(record.counts.objects, 4);
});

/** The process that reads the file: the one below this one that was given its name, and is not Blender. */
function readingProcess(): number | undefined {
  const line = execFileSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n")
    .find((row) => Number(row.trim().split(/\s+/)[1]) === process.pid && row.includes("model.skp"));
  return line === undefined ? undefined : Number(line.trim().split(/\s+/)[0]);
}

test("when the process that reads the file is stopped from outside, as at a limit, the import fails with a plain reason, leaves nothing, and the next one works", async () => {
  const { id, job, before } = start(readFileSync(HOUSE));
  let reader: number | undefined;
  while (reader === undefined && core.getJob(job.id)!.finishedAt === null) {
    await new Promise((done) => setTimeout(done, 20));
    reader = readingProcess();
  }
  assert.ok(reader, "the file is read in a process of its own");
  process.kill(reader, "SIGKILL");
  const done = await core.waitForJob(job.id);
  assert.equal(done.status, "failed");
  assert.match(done.reason ?? "", /^[A-Z].{14,}[.!]$/s, "a sentence");
  assert.notEqual(done.reason, core.GENERAL_REASON);
  assert.doesNotMatch(done.reason ?? "", /SIGKILL|process|memory/i, "in plain words");
  assert.deepEqual(core.listArtifacts(id), []);
  assert.deepEqual(contentsOf(id), before);
  assert.equal((await imported(smallModel("one-box"))).record.counts.objects, 1);
});

test("of the saved scenes one without a camera is skipped, and one that hides single objects is a camera; the record says both", async () => {
  const model = newModel();
  box(model, [2, 2, 2]);
  for (const name of ["Street", "Only tags", "Without the box"]) model.addScene(name, m(1, -8, 1.6), m(1, 0, 1.6), { fov: 40 });
  changeScene(model, "Only tags", { keeps: KEEPS.tags });
  changeScene(model, "Without the box", { keeps: KEEPS.camera | KEEPS.hiddenObjects, hides: [5] });
  const { id, record } = await imported(model.toBytes());
  assert.equal(record.counts.cameras, 2);
  assert.deepEqual(record.cameras.map(({ name }) => name), ["Street", "Without the box"]);
  assert.deepEqual((await blender.sceneInfo(id)).cameras.sort(), ["Street", "Without the box"]);
  assert.deepEqual(skippedOf(record, /scene/i), [1, 1], JSON.stringify(record.skipped));
});

test("textures that are neither JPEG nor PNG, or cannot be opened, do not stop the import: the others arrive, and the record counts them", async () => {
  const png = new Uint8Array(await sharp({ create: { width: 32, height: 32, channels: 3, background: "#8a5a2b" } }).png().toBuffer());
  const names = ["Good", "Bitmap", "Broken JPEG", "Broken PNG"];
  const model = newModel();
  for (const [i, name] of names.entries()) {
    const material = model.addTextureMaterialBytes(name, png, { appliedWidth: 10, appliedHeight: 10, averageColor: [138, 90, 43], imageName: `image-${i}.png`, filename: `image-${i}.png` });
    model.addFace([m(i * 2, 0, 0), m(i * 2 + 1, 0, 0), m(i * 2 + 1, 1, 0), m(i * 2, 1, 0)], { material });
  }
  const noise = Buffer.alloc(400, "not an image at all ");
  const replaced: Record<string, Buffer> = {
    "image-1.png": Buffer.concat([Buffer.from("BM"), noise]),
    "image-2.png": Buffer.concat([Buffer.from("ffd8ffe000104a464946000101", "hex"), noise]),
    "image-3.png": Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), noise]),
  };
  let changed = 0;
  const bytes = await rewrite(model.toBytes(), (entry) => {
    const data = replaced[entry.name.split("/").at(-1)!];
    if (data) changed++;
    return data ? { ...entry, data } : entry;
  });
  assert.equal(changed, 3, "the images in the file were replaced");

  const { id, record } = await imported(bytes);
  assert.equal(record.counts.materials, 4);
  assert.equal(skippedOf(record, /image|texture/i).reduce((sum, count) => sum + count, 0), 3, JSON.stringify(record.skipped));
  const images = await measure<Record<string, number[] | null>>(id, `
found = {}
for m in bpy.data.materials:
    node = next((n for n in (m.node_tree.nodes if m.node_tree else []) if n.type == "TEX_IMAGE" and n.image), None)
    found[m.name] = list(node.image.size) if node else None
print(json.dumps(found))`);
  assert.deepEqual(Object.fromEntries(names.map((name) => [name, images[name]])), { Good: [32, 32], Bitmap: null, "Broken JPEG": null, "Broken PNG": null });
});

test("a texture of 8192 x 8192 pixels arrives; one that is a row larger is left out and counted, and its material keeps its average colour", async () => {
  const jpeg = async (height: number) => new Uint8Array(await sharp({ create: { width: 8192, height, channels: 3, background: "#8a5a2b" } }).jpeg().toBuffer());
  const model = newModel();
  for (const [i, [name, height]] of ([["At the limit", 8192], ["Over the limit", 8193]] as const).entries()) {
    const material = model.addTextureMaterialBytes(name, await jpeg(height), { appliedWidth: 10, appliedHeight: 10, averageColor: [138, 90, 43], imageName: `image-${i}.jpg`, filename: `image-${i}.jpg` });
    model.addFace([m(i * 2, 0, 0), m(i * 2 + 1, 0, 0), m(i * 2 + 1, 1, 0), m(i * 2, 1, 0)], { material });
  }
  const { id, record } = await imported(model.toBytes());
  const materials = await measure<Record<string, { image: number[] | null; color: number[] }>>(id, `
def screen(v):
    return round(255 * (12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055))
found = {}
for name in ("At the limit", "Over the limit"):
    m = bpy.data.materials[name]
    node = next((n for n in (m.node_tree.nodes if m.node_tree else []) if n.type == "TEX_IMAGE" and n.image), None)
    found[name] = {"image": list(node.image.size) if node else None, "color": [screen(v) for v in m.diffuse_color[:3]]}
print(json.dumps(found))`);
  assert.deepEqual(materials["At the limit"]!.image, [8192, 8192]);
  assert.deepEqual(materials["Over the limit"], { image: null, color: [138, 90, 43] });
  assert.deepEqual(skippedOf(record, /image|texture/i), [1], JSON.stringify(record.skipped));
});
