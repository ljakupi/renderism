import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

// Short names: the worker's socket is in the temporary folder too, and its path is limited to about 100 characters.
const dir = mkdtempSync(join(tmpdir(), "rfb-"));
process.env.RENDERISM_DATA_DIR = dir;
// A Blender that is stopped leaves its own temporary folder behind: it goes in this one, removed with it.
process.env.TMPDIR = dir;
const core = await import("@renderism/core");
const { blenderWorker, registerBlenderJobs, sceneExec, sceneInfo, scenePreview } = await import("../src/index.ts");
registerBlenderJobs();
const project = core.createProject({ title: "Worker test" });
after(async () => {
  await blenderWorker().stop();
  core.closeDb();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

const BOX_ROOM = `
import bmesh
def box(name, size, loc, color):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0); bm.to_mesh(mesh); bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.scale = size; obj.location = loc
    mat = bpy.data.materials.new(name + "_mat"); mat.diffuse_color = (*color, 1.0)
    mesh.materials.append(mat)
    bpy.context.scene.collection.objects.link(obj)
box("floor", (6, 4, 0.1), (3, 2, -0.05), (0.7, 0.55, 0.4))
box("wall_n", (6, 0.2, 2.7), (3, 4.1, 1.35), (0.9, 0.9, 0.88))
box("wall_w", (0.2, 4, 2.7), (-0.1, 2, 1.35), (0.9, 0.9, 0.88))
box("table", (1.2, 0.7, 0.75), (3, 2, 0.375), (0.4, 0.25, 0.15))
print("built", len(bpy.context.scene.objects), "objects")
`;

test("worker starts, builds a scene from a script and saves it", async () => {
  const ping = await blenderWorker().request("ping");
  assert.match(ping.blender, /^\d+\.\d+/);
  const result = await sceneExec(project.id, { code: BOX_ROOM });
  assert.equal(result.ok, true, result.error);
  assert.match(result.stdout, /built 4 objects/);
  assert.ok(existsSync(core.resolveInProject(project.id, "scene/scene.blend")));
  const info = await sceneInfo(project.id);
  assert.equal(info.object_count, 4);
  assert.equal(info.units, "METRIC");
  assert.deepEqual(info.bounds, { min: [-0.2, 0, -0.1], max: [6, 4.2, 2.7] });
});

test("a failing script reports its line and leaves the scene unchanged", async () => {
  const result = await sceneExec(project.id, { code: "bpy.data.objects.remove(bpy.data.objects['table'])\nraise ValueError('nope')" });
  assert.equal(result.ok, false);
  assert.match(result.error!, /ValueError: nope/);
  assert.equal(result.line, 2);
  assert.equal(result.reverted, true);
  assert.equal((await sceneInfo(project.id)).object_count, 4);
});

test("scene scripts cannot shell out or write outside the project", async () => {
  for (const code of ["import subprocess", "import os\nos.system('true')", "from urllib import request", "eval('1')", `open(${JSON.stringify(join(tmpdir(), "rfy-escape.txt"))}, 'w').write('x')`]) {
    const result = await sceneExec(project.id, { code });
    assert.equal(result.ok, false, code);
    assert.match(result.error!, /PermissionError/, code);
  }
  const ok = await sceneExec(project.id, { code: "open(PROJECT_DIR + '/logs/note.txt', 'w').write('hello')", save: false });
  assert.equal(ok.ok, true, ok.error);
  assert.equal(readFileSync(core.resolveInProject(project.id, "logs/note.txt"), "utf8"), "hello");
});

test("previews: perspective, clay and cut top view are written and registered", async () => {
  const before = statSync(core.resolveInProject(project.id, "scene/scene.blend")).mtimeMs;
  const shaded = await scenePreview(project.id, { eye: [5.5, 0.4, 1.6], target: [2, 3, 1], lens: 18, label: "Corner" });
  const clay = await scenePreview(project.id, { eye: [5.5, 0.4, 1.6], target: [2, 3, 1], mode: "clay" });
  const top = await scenePreview(project.id, { view: "top", cutHeight: 1.2, width: 800, height: 600 });
  for (const p of [shaded, clay, top]) {
    const file = core.resolveInProject(project.id, p.relPath);
    assert.ok(statSync(file).size > 3000, `${p.relPath} looks empty`);
    assert.equal(readFileSync(file).subarray(1, 4).toString(), "PNG");
  }
  console.log("engines:", shaded.engine, clay.engine, top.engine, "seconds:", shaded.seconds, clay.seconds, top.seconds);
  assert.equal(core.listArtifacts(project.id).length, 3);
  assert.equal(statSync(core.resolveInProject(project.id, "scene/scene.blend")).mtimeMs, before, "preview must not save the scene");
  const info = await sceneInfo(project.id);
  assert.equal(info.object_count, 4, "preview must not leave temporary objects");
  assert.deepEqual(info.cameras, []);
  await assert.rejects(scenePreview(project.id, {}), /needs eye and target/);
});

test("the worker is replaced after a crash", async () => {
  const worker = blenderWorker();
  const pid = (await worker.request("ping")).pid;
  process.kill(pid, "SIGKILL");
  await new Promise((r) => setTimeout(r, 300));
  const again = await worker.request("ping");
  assert.notEqual(again.pid, pid);
  assert.equal((await sceneInfo(project.id)).object_count, 4);
});
