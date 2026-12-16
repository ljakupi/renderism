// Issue #32 (S4 · Geometry and scenes into a Blender scene): the Modern House fixture, imported once in a
// real Blender and then measured in it. The small files and the cases that refuse are in
// skp-import-job.test.ts. The contract of both:
//
//   registerBlenderJobs()      registers the job type "blender.import" too
//   startSkpImport(input)      queues it for an added .skp file (payload: { source: relPath, label: filename })
//                              and returns the Job; null, and nothing queued, for any other file
//
// The job puts the model into the project's scene (SCENE_FILE):
// - metres, z up, the model's own origin and axes;
// - one object per placement of a group or component, named as in the file (Blender adds ".001"), also for
//   one that holds only others, with the hierarchy as parents. Faces drawn outside any group become one
//   more object per tag that has some. Beside these there are only the cameras;
// - a collection per tag, with the tag's name. Every object is in the one collection of the tag it is on:
//   its own, or the one of the nearest group around it that has one;
// - one material per material of the file, with its name as `extractSkp` gives it. Faces without any paint
//   may have a material or two of their own. A textured one has an Image Texture node with its image, tinted
//   already when SketchUp tints it, kept in the .blend file or in the project, named without the author's folders;
//   The material's opacity is the file's, on its surface and in a flat view;
// - a camera object per saved scene, with the scene's name where it is free. The angle is the vertical one,
//   whatever the shape of the picture.
//
// When it succeeds the project has one more artifact, of the kind "scene_import", with the job's id and
// `meta.source` = the model file's relPath. Its relPath is a JSON file, the record of the import:
//   { source,
//     counts: { objects, materials, cameras },    placements, materials in the file, saved scenes
//     cameras: [{ name, object, projection: "perspective" | "parallel", fovDeg | heightM, hiddenTags }],
//     skipped: [{ what, count, why }] }           in plain words
// `name` is the scene's name in SketchUp and `object` the camera's name in Blender, `fovDeg` the vertical
// angle of a perspective and `heightM` the height a parallel view shows.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { extractSkp, type SkpContents } from "../../skp/src/extract.ts";
import { HOUSE, outlineMatch, PROBE, sharp, stopBlender, temporaryData, type ImportRecord } from "./support/skp-import.ts";

const { dir, remove } = temporaryData();
const core = await import("@renderism/core");
const blender = await import("../src/index.ts");
after(async () => {
  await blender.blenderWorker().stop();
  core.closeDb();
  remove();
});

type Imported = { id: string; source: string; job: ReturnType<typeof core.listJobs>[number]; longestPauseMs: number; record: ImportRecord };
let imported: Promise<Imported> | undefined;
/** The project with the imported house. Blender is started anew afterwards: what is measured is what was saved. */
const house = () => (imported ??= importHouse());
async function importHouse(): Promise<Imported> {
  blender.registerBlenderJobs();
  const { id } = core.createProject({ title: "Modern house" });
  const input = core.saveInput(id, { filename: "modern-house-furnished.skp", mime: "", bytes: readFileSync(HOUSE) });
  const delay = monitorEventLoopDelay({ resolution: 20 });
  delay.enable();
  const queued = blender.startSkpImport(input);
  assert.ok(queued, "a job is started");
  const job = await core.waitForJob(queued.id);
  delay.disable();
  assert.equal(job.status, "succeeded", job.error ?? "");
  await stopBlender(blender.blenderWorker());
  const [artifact, ...more] = core.listArtifactsOfKind(id, "scene_import");
  assert.ok(artifact, "the import is registered");
  assert.equal(more.length, 0);
  assert.deepEqual([artifact.jobId, artifact.meta.source], [job.id, input.relPath]);
  const record = JSON.parse(readFileSync(core.resolveInProject(id, artifact.relPath), "utf8")) as ImportRecord;
  return { id, source: input.relPath, job, longestPauseMs: delay.max / 1e6, record };
}

/** Run a script in the imported scene, without saving, and return the JSON it prints last. */
async function measure<T>(code: string): Promise<T> {
  const { id } = await house();
  const result = await blender.sceneExec(id, { code: PROBE + code, save: false });
  assert.equal(result.ok, true, `${result.error} (line ${result.line})`);
  return JSON.parse(result.stdout.trim().split("\n").at(-1)!) as T;
}

let contents: Promise<SkpContents> | undefined;
/** What the file says about its materials (issue #30), the measure for what the scene has. Its files are in `materialsDir`. */
const materialsDir = join(dir, "materials");
const materialsOfFile = () => {
  mkdirSync(materialsDir, { recursive: true });
  return (contents ??= extractSkp(HOUSE, materialsDir));
};

const near = (actual: number, expected: number, tolerance: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual}, expected ${expected} ± ${tolerance}`);
const allNear = (actual: number[], expected: number[], tolerance: number, what: string) => {
  assert.equal(actual.length, expected.length, what);
  actual.forEach((value, i) => near(value, expected[i]!, tolerance, `${what} [${i}]`));
};

test("the record counts 1439 objects, 27 materials and 1 camera, as docs/skp-reader.md does", async () => {
  const { record, source } = await house();
  assert.deepEqual(record.counts, { objects: 1439, materials: 27, cameras: 1 });
  assert.equal(record.source, source);
});

test("the scene holds an object for each of the 1439 placements, three for the faces drawn outside any group, and the camera", async () => {
  const { id } = await house();
  const info = await blender.sceneInfo(id);
  assert.equal(info.object_count, 1439 + 3 + 1);
  assert.equal(info.units, "METRIC");
  const types = await measure<Record<string, number>>(`
kinds = [o.type for o in bpy.context.scene.objects]
print(json.dumps({k: kinds.count(k) for k in set(kinds)}))`);
  assert.equal(types.CAMERA, 1);
  assert.equal(types.MESH, 1111 + 3 - 1, "1110 placements have faces of their own");
});

test("the scene holds each of the file's 27 materials once, by the name SketchUp shows", async () => {
  const names = (await measure<string[]>("print(json.dumps([m.name for m in bpy.data.materials]))"));
  const expected = (await materialsOfFile()).materials.map((material) => material.name);
  assert.equal(expected.length, 27);
  assert.deepEqual(expected.filter((name) => !names.includes(name)), [], "missing");
  const others = names.filter((name) => !expected.includes(name));
  assert.ok(others.length <= 2, `at most two more, for faces without paint: ${others.join(", ")}`);
  assert.deepEqual(others.filter((name) => expected.includes(name.replace(/\.\d{3}$/, ""))), [], "copies of a material");
});

test("objects keep the file's hierarchy: the cabinet handles hang under their doors, eight levels deep at most", async () => {
  const found = await measure<{ depth: number; handles: string[][] }>(`
def above(o):
    names = []
    while o.parent:
        o = o.parent
        names.append(base(o.name))
    return names
objects = [o for o in bpy.context.scene.objects if o.type != "CAMERA"]
print(json.dumps({"depth": max(len(above(o)) + 1 for o in objects), "handles": [above(o) for o in objects if base(o.name) == "cabinet handle"]}))`);
  assert.equal(found.depth, 8);
  assert.equal(found.handles.length, 25);
  // The other two hang on a part of the refrigerator that has no name in the file.
  assert.equal(found.handles.filter((above) => /^kitchen (lower|upper) cabinet door/.test(above[0] ?? "")).length, 23);
});

test("tags are collections: each object is in the one of its tag, and the house's own walls and roof are in theirs", async () => {
  type Tag = { objects: number; z: [number, number] };
  const { tags, several } = await measure<{ tags: Record<string, Tag>; several: number }>(`
tags = {}
for name in ("1st floor", "2nd floor", "roof"):
    objects = list(bpy.data.collections[name].all_objects)
    (_, _, low), (_, _, high) = box(objects)
    tags[name] = {"objects": len(objects), "z": [low, high]}
print(json.dumps({"tags": tags, "several": sum(len(o.users_collection) != 1 for o in bpy.context.scene.objects)}))`);
  assert.equal(several, 0, "objects in more than one collection");
  assert.deepEqual(Object.entries(tags).map(([name, tag]) => [name, tag.objects]), [["1st floor", 841 + 1], ["2nd floor", 597 + 1], ["roof", 1 + 1]]);
  // The storeys lie above each other; a wall in the wrong collection would reach into another's height.
  allNear(tags["1st floor"]!.z, [0, 3], 0.01, "1st floor");
  allNear(tags["2nd floor"]!.z, [3, 6.2], 0.01, "2nd floor");
  allNear(tags.roof!.z, [6.2, 7.047], 0.01, "roof");
});

test("hiding the collection of a tag hides what is on it: without the roof the house ends at 6.2 m", async () => {
  const top = await measure<{ all: number; without: number }>(`
def top():
    bpy.context.view_layer.update()
    return box([o for o in bpy.context.scene.objects if o.visible_get()])[1][2]
roof = bpy.data.collections["roof"]
shown = top()
roof.hide_viewport = True
without = top()
roof.hide_viewport = False
print(json.dumps({"all": shown, "without": without}))`);
  near(top.all, 7.047, 0.01, "with the roof");
  near(top.without, 6.2, 0.01, "without");
});

test("known dimensions are right in metres: the inner doors are 1 m wide and 2.25 m high, and stand 3.2 m apart from storey to storey", async () => {
  const { doors, house: whole } = await measure<{ doors: { size: number[]; sill: number }[]; house: number[][] }>(`
doors = []
for o in bpy.context.scene.objects:
    if base(o.name) == "interior door":
        low, high = box(below(o))
        doors.append({"size": sorted(b - a for a, b in zip(low, high)), "sill": low[2]})
print(json.dumps({"doors": doors, "house": box(bpy.context.scene.objects)}))`);
  assert.equal(doors.length, 14);
  for (const { size } of doors) allNear(size, [0.482, 1, 2.25], 0.01, "a door's depth, width and height");
  const sills = doors.map((door) => Math.abs(door.sill).toFixed(1)).sort();
  assert.deepEqual(sills, [...Array(1).fill("0.0"), ...Array(4).fill("0.2"), ...Array(9).fill("3.4")]);
  allNear(whole.flat(), [0, 0, 0, 13.416, 20.444, 7.047], 0.01, "the house, z up");
});

test("the siding shows its boards at their real size, and so does a texture that is not square", async () => {
  // How far one goes in metres for one repeat of the image, across and up, in the middle of all faces that have the material.
  const repeats = await measure<Record<string, [number, number]>>(`
from statistics import median
wanted = ["Modern Siding", "Cladding Stucco White"]
found = {name: [] for name in wanted}
for o in bpy.context.scene.objects:
    if o.type != "MESH" or not o.data.uv_layers.active or not any(m and m.name in wanted for m in o.data.materials):
        continue
    mesh, uvs = o.data, o.data.uv_layers.active.data
    mesh.calc_loop_triangles()
    for t in mesh.loop_triangles:
        name = mesh.materials[t.material_index].name
        if name not in wanted:
            continue
        a, b, c = [o.matrix_world @ mesh.vertices[i].co for i in t.vertices]
        p, q, r = [uvs[i].uv for i in t.loops]
        (u1, v1), (u2, v2) = q - p, r - p
        det = u1 * v2 - u2 * v1
        if abs(det) > 1e-6:
            found[name].append((((b - a) * v2 - (c - a) * v1).length / abs(det), ((c - a) * u1 - (b - a) * u2).length / abs(det)))
print(json.dumps({name: [median(s[i] for s in sizes) for i in (0, 1)] for name, sizes in found.items() if sizes}))`);
  const { materials } = await materialsOfFile();
  for (const name of ["Modern Siding", "Cladding Stucco White"]) {
    const { widthM, heightM } = materials.find((material) => material.name === name)!.texture!;
    assert.ok(repeats[name], `${name} is on faces with texture coordinates`);
    allNear(repeats[name], [widthM, heightM], 0.005, `one repeat of ${name}`);
  }
  near(repeats["Modern Siding"]![0], 0.973, 0.005, "the siding, 38.3 inches");
});

test("each of the 16 textured materials shows its own image, in the colour SketchUp gives it, also the three it tints", async () => {
  const textured = (await materialsOfFile()).materials.filter((material) => material.texture);
  assert.equal(textured.length, 16);
  type Image = { size: [number, number]; mean: number[] };
  const images = await measure<Record<string, Image>>(`
import numpy
found = {}
for m in bpy.data.materials:
    node = next((n for n in (m.node_tree.nodes if m.node_tree else []) if n.type == "TEX_IMAGE" and n.image), None)
    if node:
        pixels = numpy.array(node.image.pixels[:], dtype=numpy.float32).reshape(-1, 4)
        found[m.name] = {"size": list(node.image.size), "mean": [float(v) * 255 for v in pixels.mean(axis=0)[:3]]}
print(json.dumps(found))`);
  for (const { name, color, texture } of textured) {
    const image = images[name];
    assert.ok(image, `${name} has an image`);
    const { width, height } = await sharp(join(materialsDir, texture!.file)).metadata();
    assert.deepEqual(image.size, [width, height], name);
    allNear(image.mean, [color.r, color.g, color.b], 12, `${name}, mean colour`);
  }
});

test("each material is as opaque as in the file: the glass lets three quarters of the light through", async () => {
  const opacities = await measure<Record<string, number[]>>(`
print(json.dumps({m.name: [round(v, 3) for v in (m.diffuse_color[3], *(n.inputs["Alpha"].default_value for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"))] for m in bpy.data.materials}))`);
  const { materials } = await materialsOfFile();
  assert.equal(materials.find((material) => material.name === "Translucent Glass Gray")!.opacity, 0.25);
  for (const { name, opacity } of materials) allNear(opacities[name] ?? [], [opacity, opacity], 0.01, `opacity of ${name}`);
});

test("the saved scene is a camera at its place in metres, with its direction and its 35° from bottom to top in a picture of any shape", async () => {
  const { id, record } = await house();
  assert.deepEqual(record.cameras.map(({ name, object, projection, hiddenTags }) => ({ name, object, projection, hiddenTags })), [
    { name: "Scene 1", object: "Scene 1", projection: "perspective", hiddenTags: [] },
  ]);
  near(record.cameras[0]!.fovDeg!, 35, 0.01, "the recorded angle");
  assert.deepEqual((await blender.sceneInfo(id)).cameras, ["Scene 1"], "what scene_info tells the assistant");

  const camera = await measure<{ type: string; eye: number[]; forward: number[]; up: number[]; angles: number[] }>(`
o = bpy.context.scene.objects["Scene 1"]
turn = o.matrix_world.to_3x3().normalized()
graph = bpy.context.evaluated_depsgraph_get()
angles = [math.degrees(2 * math.atan(1 / o.calc_matrix_camera(graph, x=x, y=y)[1][1])) for x, y in ((512, 512), (1600, 900), (900, 1600))]
print(json.dumps({"type": o.data.type, "eye": list(o.matrix_world.translation), "forward": list(turn @ Vector((0, 0, -1))), "up": list(turn @ Vector((0, 1, 0))), "angles": angles}))`);
  // docs/skp-reader.md, in inches: eye (992.3, -346.3, 169.1), target (269.7, 292.5, 112.4), up (-0.044, 0.039, 0.998).
  const eye = [992.3, -346.3, 169.1], target = [269.7, 292.5, 112.4];
  const away = eye.map((value, i) => target[i]! - value);
  assert.equal(camera.type, "PERSP");
  allNear(camera.eye, eye.map((value) => value * 0.0254), 0.005, "position");
  allNear(camera.forward, away.map((value) => value / Math.hypot(...away)), 0.002, "direction");
  allNear(camera.up, [-0.044, 0.039, 0.998], 0.002, "up");
  allNear(camera.angles, [35, 35, 35], 0.05, "vertical angle");
});

/** The picture SketchUp saved in the file, a square view from Scene 1. */
const thumbnail = async () => readFileSync(join(materialsDir, (await materialsOfFile()).thumbnail!));
/** The two pictures lie on each other: alike as they are, and less so when one is moved by a hundredth of its width. */
async function assertLinesUp(picture: Buffer, atLeast: number) {
  const saved = await thumbnail();
  const match = await outlineMatch(saved, picture);
  assert.ok(match >= atLeast, `the outlines match by ${match.toFixed(3)}, expected ${atLeast} or more`);
  for (const shift of [[3, 0], [-3, 0], [0, 3], [0, -3]] as [number, number][]) {
    const moved = await outlineMatch(saved, picture, 256, shift);
    assert.ok(moved < match - 0.05, `moved by ${shift}: ${moved.toFixed(3)}, in place: ${match.toFixed(3)}`);
  }
}

/** The view of Scene 1 with its textures, square as the thumbnail is, drawn by Blender itself. */
let drawn: Promise<Buffer> | undefined;
const viewOfScene1 = () => (drawn ??= drawScene1());
async function drawScene1(): Promise<Buffer> {
  const { id } = await house();
  await measure(`
scene = bpy.context.scene
scene.camera = scene.objects["Scene 1"]
scene.render.engine = "BLENDER_WORKBENCH"
shading = scene.display.shading
shading.light, shading.color_type = "STUDIO", "TEXTURE"
scene.render.resolution_x = scene.render.resolution_y = 768
scene.render.resolution_percentage = 100
scene.view_settings.view_transform = "Standard"
scene.world = bpy.data.worlds.new("White")
scene.world.color = (1, 1, 1)
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = PROJECT_DIR + "/logs/scene-1.png"
bpy.ops.render.render(write_still=True)
print("{}")`);
  return readFileSync(core.resolveInProject(id, "logs/scene-1.png"));
}

// Measured with the same geometry: 0.68 at the file's 35°, 0.28 with an angle one degree off. The thumbnail
// has SketchUp's drawn edges and shadows, which the view has not, so the match is never near 1.
test("a view from the saved scene's camera lines up with the thumbnail in the file", async () => {
  await assertLinesUp(await viewOfScene1(), 0.55);
});

test("in that view the surfaces show their own materials: wood on the siding, light grey on the rendered wall", async () => {
  const view = await viewOfScene1();
  const colourAt = async (x: number, y: number): Promise<number[]> => {
    const { channels } = await sharp(await sharp(view).extract({ left: Math.round(x * 768) - 8, top: Math.round(y * 768) - 8, width: 16, height: 16 }).toBuffer()).stats();
    return channels.slice(0, 3).map((channel: { mean: number }) => channel.mean);
  };
  for (const [x, y] of [[0.22, 0.33], [0.93, 0.58]] as const) {
    const [red, , blue] = await colourAt(x, y);
    assert.ok(red! > blue! * 1.5, `siding at ${x}, ${y}: red ${red}, blue ${blue}`);
  }
  const wall = await colourAt(0.52, 0.62);
  assert.ok(Math.min(...wall) > 110 && Math.max(...wall) - Math.min(...wall) < 15, `the wall: ${wall}`);
});

test("a preview through the saved scene's camera shows the same view, with more at the sides when it is wide", async () => {
  const { id } = await house();
  const preview = await blender.scenePreview(id, { camera: "Scene 1", width: 1280, height: 720 });
  const middle: Buffer = await sharp(core.resolveInProject(id, preview.relPath)).extract({ left: 280, top: 0, width: 720, height: 720 }).png().toBuffer();
  await assertLinesUp(middle, 0.45);
});

test("the import takes under two minutes, and the app goes on answering while the file is read", async () => {
  const { job, longestPauseMs } = await house();
  const seconds = (job.finishedAt! - job.startedAt!) / 1000;
  assert.ok(seconds < 120, `${seconds} s`);
  // Reading this file takes seconds of one processor without a break. Done in the app's own process, nothing else is answered.
  assert.ok(longestPauseMs < 1_500, `the app stood still for ${Math.round(longestPauseMs)} ms`);
});

test("the import reports what it skipped, and why: the one hidden face", async () => {
  const { record } = await house();
  const hidden = record.skipped.filter(({ what, why }) => /hidden/i.test(`${what} ${why}`));
  assert.equal(hidden.length, 1, JSON.stringify(record.skipped));
  assert.equal(hidden[0]!.count, 1);
  for (const { what, why } of record.skipped) assert.ok(what.trim() && why.trim(), "each with what and why");
});

test("the folders of the file's author are nowhere in the scene or the record", async () => {
  const { id, record } = await house();
  const names = await measure<string[]>(`
blocks = [bpy.data.images, bpy.data.materials, bpy.data.objects, bpy.data.meshes, bpy.data.textures]
print(json.dumps([t for b in blocks for x in b for t in (x.name, getattr(x, "filepath", "")) if "Users" in t or "AppData" in t or "ieva" in t.lower()]))`);
  assert.deepEqual(names.filter((name) => !name.startsWith(core.projectDir(id)) && !name.startsWith("//")), []);
  assert.doesNotMatch(JSON.stringify(record), /Users|AppData|[A-Z]:[\\/]/);
  assert.ok(existsSync(core.resolveInProject(id, blender.SCENE_FILE)));
});
