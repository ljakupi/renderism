// Issue #155 (M6 · The Mitsuba worker): what the client refuses before any worker sees it, and the
// worker's setup that needs no Mitsuba. Runs on any machine: nothing here starts a process, and that
// is checked.
//
// The contract these tests use (from @renderism/physical, src/index.ts):
//   physicalWorker(): PhysicalWorker            one per process (the same object every call)
//     .status(): Promise<{ mitsubaVersion: string; variant: string; pid: number }>
//     .stop(): Promise<void>
//   renderToFolder(projectId, request, signal, options?: { timeoutMs?: number }): Promise<{ folder, record }>
//   request: { sceneRevision, camera, width, height, integrator: "path" | "aov", spp, seed, maxDepth,
//              aovs?: ("depth" | "normal" | "albedo" | "shape")[], environment: { kind: "constant", radiance: [r, g, b] },
//              rfilter: "box" | "gaussian" }, zod-strict; camera as the scene's camera without `aspect`,
//              `shift` optional (see support/physical.ts).
//   A refused request rejects with an Error whose message says what was refused.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { after, test } from "node:test";
import { boxMesh, filesUnder, parallelAlongY, publishScene, recordChildProcesses, renderRequest, temporaryData } from "./support/physical.ts";

const dir = temporaryData();
delete process.env.RENDERISM_PHYSICAL_STUB;
delete process.env.RENDERISM_MITSUBA_VARIANT;
const children = recordChildProcesses();
const core = await import("@renderism/core");
const load = () => import("../src/index.ts");
after(async () => {
  children.restore();
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const project = core.createProject({ title: "Refusals" });
const other = core.createProject({ title: "Another project" });
const scene = { materials: [{ name: "Concrete", color: [180, 180, 175] as [number, number, number] }], meshes: [boxMesh([-1, -1, 0], [1, 1, 2])], occurrences: [{ name: "Block", mesh: 0 }] };
const revision = await publishScene(project.id, "refusals-block", scene);
const otherRevision = await publishScene(other.id, "refusals-elsewhere", scene);
const camera = parallelAlongY(-10, 4, 1);
const physical = () => core.resolveInProject(project.id, "physical");

/** Refused, with nothing written and no process started; returns the message. */
async function refused(request: unknown): Promise<string> {
  const { renderToFolder } = await load();
  const before = filesUnder(physical());
  const started = children.calls.length;
  let message = "";
  await assert.rejects(renderToFolder(project.id, request as never, new AbortController().signal), (error: unknown) => {
    assert.ok(error instanceof Error);
    message = error.message;
    return true;
  });
  assert.equal(children.calls.length, started, "no process was started for a refused request");
  assert.deepEqual(filesUnder(physical()), before, "nothing was written");
  assert.ok(message.trim().length > 0);
  return message;
}

test("refused by the client: an unknown field, with the field named", async () => {
  const unknown = await refused({ ...renderRequest(revision, camera), denoise: true });
  assert.match(unknown, /denoise/);
  const inCamera = await refused({ ...renderRequest(revision, camera), camera: { ...camera, aspect: [16, 9] } });
  assert.match(inCamera, /aspect/);
});

test("refused by the client: a sceneRevision that is not published in the project", async () => {
  await refused(renderRequest("0123456789abcdef", camera));
  await refused(renderRequest("../../../etc", camera));
  await refused(renderRequest(`${revision}/../${revision}`, camera));
});

test("refused by the client: a revision of another project, with a message of its own", async () => {
  const otherProject = await refused(renderRequest(otherRevision, camera));
  assert.notEqual(otherProject, (await refused(renderRequest("fedcba9876543210", camera))), "another project's revision is told apart from one that is nowhere");
});

test("refused by the client: a long edge of 1401 px, saying that 4K is made only on the user's click", async () => {
  const size = await refused(renderRequest(revision, camera, { width: 1401, height: 700 }));
  assert.match(size, /4K/);
  assert.match(await refused(renderRequest(revision, camera, { width: 700, height: 1401 })), /4K/, "the long edge of a portrait frame too");
});

test("refused by the client: spp of 0 or above 4096", async () => {
  const spp = await refused(renderRequest(revision, camera, { spp: 0 }));
  assert.match(spp, /spp|sample/i);
  assert.match(await refused(renderRequest(revision, camera, { spp: 4097 })), /spp|sample/i);
  await refused(renderRequest(revision, camera, { spp: 1.5 }));
});

test("refused by the client: a camera that looks nowhere, or has no right side, with a message about the camera", async () => {
  const degenerate = {
    "the target at the position": { ...camera, target: camera.position },
    "up along the line of sight": { ...camera, up: [0, 1, 0] as [number, number, number] },
    "up against the line of sight": { ...camera, up: [0, -2, 0] as [number, number, number] },
    "an up of no length": { ...camera, up: [0, 0, 0] as [number, number, number] },
  };
  for (const [what, broken] of Object.entries(degenerate)) assert.match(await refused(renderRequest(revision, broken)), /camera/i, what);
});

test("refused by the client: an aov render that asks for no pass, with a message about the passes", async () => {
  assert.match(await refused(renderRequest(revision, camera, { integrator: "aov", aovs: undefined })), /aovs|pass/i);
  assert.match(await refused(renderRequest(revision, camera, { integrator: "aov", aovs: [] })), /aovs|pass/i);
});

test("each refusal has its own message", async () => {
  const messages = {
    unknown: await refused({ ...renderRequest(revision, camera), denoise: true }),
    unpublished: await refused(renderRequest("0123456789abcdef", camera)),
    otherProject: await refused(renderRequest(otherRevision, camera)),
    size: await refused(renderRequest(revision, camera, { width: 1401, height: 700 })),
    spp: await refused(renderRequest(revision, camera, { spp: 0 })),
  };
  assert.equal(new Set(Object.values(messages)).size, Object.keys(messages).length, JSON.stringify(messages, null, 2));
});

test("physicalWorker() is one worker per process", async () => {
  const { physicalWorker } = await load();
  assert.equal(physicalWorker(), physicalWorker());
});

test("an unknown variant name in RENDERISM_MITSUBA_VARIANT gives a plain error naming it, and nothing starts", async () => {
  const { physicalWorker } = await load();
  const started = children.calls.length;
  process.env.RENDERISM_MITSUBA_VARIANT = "fancy_rgb";
  try {
    await physicalWorker().stop();
    await assert.rejects(physicalWorker().status(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /fancy_rgb/);
      assert.match(error.message, /scalar_rgb/, "it says which names are known");
      return true;
    });
    const { renderToFolder } = await load();
    await assert.rejects(renderToFolder(project.id, renderRequest(revision, camera), new AbortController().signal), /fancy_rgb/);
    assert.equal(children.calls.length, started, "no process was started");
  } finally {
    delete process.env.RENDERISM_MITSUBA_VARIANT;
  }
});
