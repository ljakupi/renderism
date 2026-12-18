// Issue #155 (M6 · The Mitsuba worker): a render cannot be interrupted inside Mitsuba, so a crash, a
// timeout or the job's signal ends the worker process. The waiting request fails with a plain reason,
// only complete results are left in physical/, and the next request starts a new process. Starts the
// real Mitsuba worker; skips itself where the environment is not installed.
//
// The contract these tests use, beside mitsuba-camera.test.ts: renderToFolder's fourth argument
// { timeoutMs } replaces the default timeout (300 s). A failed request rejects with an error that
// carries a plain reason for the architect (`reasonOf` of @renderism/core, as FailureWithReason does).
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, test } from "node:test";
import { boxMesh, filesUnder, mitsubaSkip, parallelAlongY, publishScene, renderRequest, sleep, TECHNICAL, temporaryData, type RenderResult, type Vec3 } from "./support/physical.ts";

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
const project = core.createProject({ title: "Failures" });
const physical = () => core.resolveInProject(project.id, "physical");

// A closed room with near-white walls, seen from inside: no path leaves it, so each runs many bounces.
const revision = await publishScene(project.id, "failures-room", {
  materials: [{ name: "White", color: [250, 250, 250] }],
  meshes: [boxMesh([-3, -3, -1.5], [3, 3, 1.5])],
  occurrences: [{ name: "Room", mesh: 0 }],
});
const inside = { projection: "perspective" as const, position: [-2, -2, 0] as Vec3, target: [2, 2, 0] as Vec3, up: [0, 0, 1] as Vec3, fovDeg: 70, fovAxis: "horizontal" as const };
/** Still running when the test stops it seconds in: 64 of its 256 samples per pixel take 26 s on an Apple M2 (metal_ad_rgb). */
const LONG = renderRequest(revision, inside, { width: 1400, height: 934, integrator: "path", spp: 256, maxDepth: 64, aovs: undefined, rfilter: "gaussian", seed: 5 });
const SHORT = renderRequest(revision, parallelAlongY(-10, 8), { width: 64, height: 64, spp: 1, integrator: "aov", aovs: ["depth"] });

function assertPlainReason(error: unknown) {
  const reason = core.reasonOf(error);
  assert.ok(reason && reason.trim().length > 0, `the error carries a plain reason: ${error instanceof Error ? error.message : String(error)}`);
  assert.doesNotMatch(reason, TECHNICAL, reason);
}

/** The worker answers, renders the short request, and its process is not `pid`. */
async function nextRequestSucceedsWithNewProcess(pid: number) {
  const { physicalWorker, renderToFolder } = await load();
  const result = await renderToFolder(project.id, SHORT, new AbortController().signal) as RenderResult;
  assert.ok(filesUnder(result.folder).includes("passes.json"));
  assert.notEqual((await physicalWorker().status()).pid, pid, "a new worker process");
}

test("killing the worker during a render fails that request with a plain reason, leaves only complete results in physical/, and the next request succeeds with a new process", { skip }, async () => {
  const { physicalWorker, renderToFolder } = await load();
  await renderToFolder(project.id, SHORT, new AbortController().signal); // a complete result that must stay
  const pid = (await physicalWorker().status()).pid;
  const before = filesUnder(physical());
  const rendering = renderToFolder(project.id, LONG, new AbortController().signal);
  let settled = false;
  rendering.catch(() => {}).finally(() => { settled = true; });
  await sleep(3000);
  assert.equal(settled, false, "the render is still running when the worker is killed");
  process.kill(pid, "SIGKILL");
  await assert.rejects(rendering, (error: unknown) => {
    assertPlainReason(error);
    return true;
  });
  assert.deepEqual(filesUnder(physical()), before, "nothing of the failed render is left");
  await nextRequestSucceedsWithNewProcess(pid);
});

test("a request over its timeout (1 s, set by the test) fails with a plain reason, leaves only complete results, and the next request succeeds with a new process", { skip }, async () => {
  const { physicalWorker, renderToFolder } = await load();
  const pid = (await physicalWorker().status()).pid;
  const before = filesUnder(physical());
  const started = Date.now();
  await assert.rejects(renderToFolder(project.id, LONG, new AbortController().signal, { timeoutMs: 1000 }), (error: unknown) => {
    assertPlainReason(error);
    return true;
  });
  assert.ok(Date.now() - started < 30_000, `the timeout ended the request after ${Date.now() - started} ms`);
  assert.deepEqual(filesUnder(physical()), before, "nothing of the timed-out render is left");
  await nextRequestSucceedsWithNewProcess(pid);
});

test("an aborted signal ends the render: the job is canceled, only complete results are left, and the next request succeeds with a new process", { skip }, async () => {
  const { physicalWorker, renderToFolder } = await load();
  core.registerJobHandler("test.physical-render", (job, { signal }) => renderToFolder(job.projectId, job.payload as typeof LONG, signal));
  const pid = (await physicalWorker().status()).pid;
  const before = filesUnder(physical());
  const job = core.enqueueJob({ projectId: project.id, type: "test.physical-render", payload: LONG });
  await sleep(3000);
  assert.equal(core.getJob(job.id)?.status, "running");
  core.cancelJob(job.id);
  const done = await Promise.race([
    core.waitForJob(job.id),
    sleep(60_000).then(() => { throw new Error("the canceled job did not end within 60 s"); }),
  ]);
  assert.equal(done.status, "canceled");
  assert.deepEqual(filesUnder(physical()), before, "nothing of the canceled render is left");
  await nextRequestSucceedsWithNewProcess(pid);
});
