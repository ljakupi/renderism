// Issue #174, item 1: a crash or a restart during extract leaves scenes/.attempt-* behind. Each
// scene.import removes the leftover .attempt-* folders it finds when it starts (the scene lane is
// serial, so none can belong to a running job). Published revisions are left alone.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { mockAdapter, skpFile, temporaryData } from "./support/scene-files.ts";

const { remove } = temporaryData();
const core = await import("@renderism/core");
after(() => { core.closeDb(); remove(); });
const load = () => import("../src/index.ts");

let ready: Promise<Awaited<ReturnType<typeof load>>> | undefined;
const setup = () => (ready ??= (async () => {
  const scene = await load();
  scene.registerSceneJobs();
  scene.registerSceneAdapter(mockAdapter({ kind: "sketchup", sceneRevision: scene.sceneRevision }));
  return scene;
})());

const project = () => core.createProject({ title: "Leftovers" }).id;
const scenesFolder = (projectId: string) => {
  const dir = core.resolveInProject(projectId, "scenes");
  return existsSync(dir) ? readdirSync(dir).sort() : [];
};
async function importFile(projectId: string, bytes: Uint8Array, filename = "house.skp") {
  const scene = await setup();
  const job = scene.startSceneImport(core.saveInput(projectId, { filename, mime: "", bytes }));
  assert.ok(job, "an import is started");
  const done = await core.waitForJob(job.id);
  assert.equal(done.status, "succeeded", done.error ?? "");
  return (done.result as { sceneRevision: string }).sceneRevision;
}
/** What an interrupted extract leaves: a half-written scene folder under another job's attempt name. */
function leaveAttempt(projectId: string, name: string) {
  core.ensureProjectDirs(projectId);
  const folder = core.resolveInProject(projectId, `scenes/${name}`);
  mkdirSync(join(folder, "textures"), { recursive: true });
  writeFileSync(join(folder, "scene.bin"), Buffer.alloc(64));
  writeFileSync(join(folder, "textures", "brick.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  return folder;
}

test("1: after an import, no scenes/.attempt-* folder from an earlier, interrupted job remains", async () => {
  await setup();
  const id = project();
  const left = [leaveAttempt(id, ".attempt-0badc0de"), leaveAttempt(id, ".attempt-1234abcd")];
  const revision = await importFile(id, skpFile({ do: "cube", tag: "leftovers-new" }));
  for (const folder of left) assert.equal(existsSync(folder), false, `${folder} is removed`);
  assert.deepEqual(scenesFolder(id), [revision], "only the published revision is under scenes/");
});

test("1: the leftovers are removed also when the file's revision was already published and nothing is extracted", async () => {
  await setup();
  const id = project();
  const bytes = skpFile({ do: "cube", tag: "leftovers-again" });
  const revision = await importFile(id, bytes);
  const left = leaveAttempt(id, ".attempt-feedface");
  assert.equal(await importFile(id, bytes, "house copy.skp"), revision);
  assert.equal(existsSync(left), false, "the leftover attempt is removed");
  assert.deepEqual(scenesFolder(id), [revision]);
});

test("1: the leftovers are removed and the published revisions of earlier imports are kept", async () => {
  await setup();
  const id = project();
  const first = await importFile(id, skpFile({ do: "cube", tag: "leftovers-first" }));
  leaveAttempt(id, ".attempt-abad1dea");
  const second = await importFile(id, skpFile({ do: "cube", tag: "leftovers-second" }));
  assert.deepEqual(scenesFolder(id), [first, second].sort());
  assert.equal(existsSync(core.resolveInProject(id, `scenes/${first}/scene.json`)), true);
});

test("1: a refused import (a picture named .skp) also removes the leftovers", async () => {
  const scene = await setup();
  const id = project();
  const left = leaveAttempt(id, ".attempt-0ddba11a");
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const job = scene.startSceneImport(core.saveInput(id, { filename: "house.skp", mime: "", bytes: png }));
  assert.ok(job, "an import is started");
  const done = await core.waitForJob(job.id);
  assert.equal(done.status, "failed");
  assert.match(done.error ?? "", /format-mismatch/);
  assert.equal(existsSync(left), false, "the leftover attempt is removed");
  assert.deepEqual(scenesFolder(id), []);
});

// Issue #177, item 5: cleaning up is housekeeping, so a leftover that cannot be removed does not stop the import.
test("5 (#177): a leftover .attempt-* folder that cannot be removed does not fail the import, and the other leftovers are still removed", {
  skip: process.getuid?.() === 0 ? "root can remove any folder" : process.platform === "win32" ? "needs POSIX permissions" : false,
}, async () => {
  await setup();
  const id = project();
  // Either side of the stuck one by name, so that one of them comes after it in whatever order they are listed.
  const before = leaveAttempt(id, ".attempt-00000000");
  const stuck = leaveAttempt(id, ".attempt-77777777");
  const behind = leaveAttempt(id, ".attempt-ffffffff");
  chmodSync(join(stuck, "textures"), 0o500); // its picture cannot be deleted
  try {
    const revision = await importFile(id, skpFile({ do: "cube", tag: "leftovers-stuck" }));
    assert.equal(existsSync(core.resolveInProject(id, `scenes/${revision}/scene.json`)), true, "the scene is published");
    assert.equal(existsSync(join(stuck, "textures", "brick.png")), true, "the folder could indeed not be removed");
    assert.deepEqual([existsSync(before), existsSync(behind)], [false, false], "the other leftovers are removed");
    assert.deepEqual(scenesFolder(id), [".attempt-77777777", revision].sort());
  } finally {
    chmodSync(join(stuck, "textures"), 0o700);
  }
});
