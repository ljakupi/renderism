// Issue #155 (M6 · The Mitsuba worker): the worker keeps at most 2 scene revisions loaded. A render of
// a revision it holds reports timings.loadMs of 0. Starts the real Mitsuba worker; skips itself where
// the environment is not installed. Contract as in mitsuba-camera.test.ts.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, test } from "node:test";
import { boxMesh, mitsubaSkip, parallelAlongY, publishScene, renderRequest, temporaryData, type RenderResult } from "./support/physical.ts";

const skip = mitsubaSkip();
const dir = temporaryData();
delete process.env.RENDERISM_PHYSICAL_STUB;
delete process.env.RENDERISM_MITSUBA_VARIANT;
const core = await import("@renderism/core");
const load = () => import("../src/index.ts");
after(async () => {
  await load().then(({ physicalWorker }) => physicalWorker().stop()).catch(() => {});
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});
const project = core.createProject({ title: "Cache" });

const publish = (tag: string, size: number) => publishScene(project.id, tag, {
  materials: [{ name: "Concrete", color: [180, 180, 175] }],
  meshes: [boxMesh([-size, -size, 0], [size, size, size])],
  occurrences: [{ name: "Block", mesh: 0 }],
});

async function loadMs(revision: string): Promise<number> {
  const { renderToFolder } = await load();
  const result = await renderToFolder(project.id, renderRequest(revision, parallelAlongY(-10, 4, 0.5), {
    width: 64, height: 64, spp: 1, integrator: "aov", aovs: ["depth"],
  }), new AbortController().signal) as RenderResult;
  return result.record.timings.loadMs;
}

test("a second render of the same sceneRevision reports loadMs of 0; after two other revisions have been rendered, the first loads again", { skip }, async () => {
  const { physicalWorker } = await load();
  const [a, b, c] = [await publish("cache-a", 1), await publish("cache-b", 1.5), await publish("cache-c", 2)];
  const pid = (await physicalWorker().status()).pid;
  assert.ok((await loadMs(a)) > 0, "the first render loads the scene");
  assert.equal(await loadMs(a), 0, "the second is served from the cache");
  assert.ok((await loadMs(b)) > 0);
  assert.ok((await loadMs(c)) > 0);
  assert.ok((await loadMs(a)) > 0, "after two other revisions, the first loads again");
  assert.equal((await physicalWorker().status()).pid, pid, "all in one worker process: the reload is the cache's, not a restart's");
});

test("the cache holds 2 revisions: with one other revision rendered since, the first is still served from it", { skip }, async () => {
  const { physicalWorker } = await load();
  const [d, e] = [await publish("cache-d", 1), await publish("cache-e", 1.5)];
  const pid = (await physicalWorker().status()).pid;
  assert.ok((await loadMs(d)) > 0);
  assert.ok((await loadMs(e)) > 0);
  assert.equal(await loadMs(d), 0, "two revisions fit");
  assert.equal((await physicalWorker().status()).pid, pid);
});
