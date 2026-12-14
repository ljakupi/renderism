// Issue #74 (W20 · Store a plain reason with each failure), the render side.
//
// Where a job fails, a sentence for the architect is stored next to the technical error, by the
// code that knows what went wrong. The contract these tests use:
//
//   Job.reason?: string | null   (from getJob / listJobs / waitForJob of @renderism/core)
//     The plain sentence of a failed job. Job.error keeps the technical text, unchanged, for the
//     assistant and for debugging.
//
// This file lists every failure path of the render jobs (packages/render/src/jobs.ts, the checks
// they call, and the image model client in nano-banana.ts). Each path gets one test: the job fails,
// its technical error is still stored, and its reason is a plain sentence that is not the technical
// text. A path that knows what went wrong must not fall back to the general sentence the queue gives
// to an error that carries none (measured here with a job type that throws an anonymous error).
// A new failure path in the render code belongs in this list.
//
// Owner's decision of 2026-12-13: "GEMINI_API_KEY is not set…" may stay word for word.
//
// No paid call: the image model is either the test's own stand-in, or the real client with no key
// (it refuses before any request), or the real client with a fake key and `fetch` replaced, so that
// nothing leaves the machine.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, test } from "node:test";
import sharp from "sharp";
import type { Job } from "@renderism/core";

const dir = mkdtempSync(join(tmpdir(), "renderism-failure-reasons-"));
process.env.RENDERISM_DATA_DIR = dir;
const KEYS = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"] as const;
for (const key of KEYS) delete process.env[key];
const core = await import("@renderism/core");
const render = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const realFetch = globalThis.fetch;
let fetchCalls = 0;
beforeEach(() => {
  fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error("network access is not allowed in tests");
  }) as typeof fetch;
  for (const key of KEYS) delete process.env[key];
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of KEYS) delete process.env[key];
});

/** What the image model stand-in of these tests returns: a plain image of the working size's shape. */
const PNG = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#b8a999" } }).png().toBuffer();
const useStandIn = () => render.registerRenderJobs({ generate: async () => ({ png: PNG, seconds: 1, usage: null }) });

/** A project with one view of the design (600 x 300 px). */
function projectWithView(title: string) {
  const project = core.createProject({ title });
  const view = core.saveInput(project.id, { filename: "front.png", mime: "image/png", bytes: PNG, kind: "snapshot" });
  return { projectId: project.id, view };
}

/** Run a job straight through the queue (past renderView's own check) and return it once it has failed. */
async function failedJob(projectId: string, type: string, payload: unknown): Promise<Job> {
  const job = await core.waitForJob(core.enqueueJob({ projectId, type, payload }).id);
  assert.equal(job.status, "failed", `the job was expected to fail; it ended ${job.status} (error: ${job.error})`);
  assert.ok(job.error && job.error.trim(), "the technical error is still stored");
  return job;
}

// The sentence the queue stores for an error that carries no sentence of its own.
let GENERAL = "";
before(async () => {
  core.registerJobHandler("test.anonymous", async () => {
    throw new Error("EIO: i/o error, read at Object.readSync (node:fs:741:3)");
  });
  const project = core.createProject({ title: "General sentence" });
  const job = await core.waitForJob(core.enqueueJob({ projectId: project.id, type: "test.anonymous" }).id);
  GENERAL = typeof job.reason === "string" ? job.reason : "";
});

/** Signs that a text is written for a program or for the assistant, not for an architect. */
const PROGRAM_TEXT = /[<>_{}[\]`]|\b(?:inputs|renders|previews|panoramas|scene|passes)\/|\b[0-9a-f]{8}-|\b(?:payload|handler|job|null|undefined|ENOENT|EIO|vips|zod)\b|Error:|\.ts\b/i;

/**
 * The stored reason is one or a few plain sentences for the architect, and not the technical text.
 * `specific`: the path knows what went wrong, so it may not fall back to the general sentence.
 * `wordForWord`: the technical text may be shown as it is (the owner's decision for the missing key).
 */
function assertPlainReason(job: Job, options: { specific: boolean; wordForWord?: boolean }) {
  const reason = job.reason;
  assert.equal(typeof reason, "string", `a failed job stores a plain sentence next to its error; error was: ${job.error}`);
  const text = (reason as string).trim();
  assert.ok(text.length > 0 && text.length <= 300, `the sentence is short and not empty: ${JSON.stringify(reason)}`);
  assert.match(text, /^[A-Z]/, `the sentence starts as a sentence: ${JSON.stringify(reason)}`);
  assert.match(text, /[.!?]$/, `the sentence ends as a sentence: ${JSON.stringify(reason)}`);
  if (options.wordForWord && text === job.error?.trim()) return;
  assert.doesNotMatch(text, PROGRAM_TEXT, `the sentence carries no file paths, ids or program words: ${JSON.stringify(reason)}`);
  assert.notEqual(text, job.error?.trim(), "the sentence is not the technical text shown word for word");
  if (options.specific) {
    assert.ok(GENERAL, "the queue's general sentence could not be measured (an anonymous error stored no reason)");
    assert.notEqual(text, GENERAL, `this failure knows what went wrong, so it says so instead of the general sentence: ${JSON.stringify(reason)}`);
  }
}

// --- render.view --------------------------------------------------------------------------------

test("failure path render.view: a source that is not a file of the project stores a plain sentence", async () => {
  useStandIn();
  const { projectId } = projectWithView("Not a file");
  const job = await failedJob(projectId, "render.view", { source: "inputs/not-there.png" });
  assert.match(job.error!, /is not a file of this project/);
  assertPlainReason(job, { specific: true });
});

test("failure path render.view: a view the user left out of the renders stores a plain sentence", async () => {
  useStandIn();
  const { projectId, view } = projectWithView("Left out");
  const listed = core.listViews(projectId).find((candidate) => candidate.relPath === view.relPath)!;
  core.updateView(listed.id, { included: false });
  const job = await failedJob(projectId, "render.view", { source: view.relPath });
  assert.match(job.error!, /left out of the renders/);
  assertPlainReason(job, { specific: true });
});

test("failure path render.view: a render whose chain cannot be traced back to its view stores a plain sentence", async () => {
  useStandIn();
  const { projectId } = projectWithView("Damaged chain");
  core.addArtifact({ projectId, kind: "render", relPath: "renders/aaaa1111.png", meta: { source: "renders/bbbb2222.png" } });
  core.addArtifact({ projectId, kind: "render", relPath: "renders/bbbb2222.png", meta: { source: "renders/aaaa1111.png" } });
  const job = await failedJob(projectId, "render.view", { source: "renders/aaaa1111.png" });
  assert.match(job.error!, /could not be traced back/);
  assertPlainReason(job, { specific: false });
});

test("failure path render.view: an image that is not in the project's image folders stores a plain sentence", async () => {
  useStandIn();
  const { projectId, view } = projectWithView("Not an image");
  const job = await failedJob(projectId, "render.view", { source: view.relPath, styleReferences: ["notes/brief.txt"] });
  assert.match(job.error!, /is not an image in /);
  assertPlainReason(job, { specific: true });
});

test("failure path render.view: an image that no longer exists stores a plain sentence", async () => {
  useStandIn();
  const { projectId, view } = projectWithView("Missing image");
  const job = await failedJob(projectId, "render.view", { source: view.relPath, styleReferences: ["inputs/deleted-reference.png"] });
  assert.match(job.error!, /does not exist in this project/);
  assertPlainReason(job, { specific: true });
});

test("failure path render.view: a view whose file cannot be read as an image stores a plain sentence", async () => {
  useStandIn();
  const project = core.createProject({ title: "Unreadable" });
  const broken = core.saveInput(project.id, { filename: "broken.png", mime: "image/png", bytes: new TextEncoder().encode("this is not an image"), kind: "snapshot" });
  const job = await failedJob(project.id, "render.view", { source: broken.relPath });
  assertPlainReason(job, { specific: true });
});

test("failure path render.view: a reference crop that is too small stores a plain sentence, not the message written for the assistant", async () => {
  useStandIn();
  const { projectId, view } = projectWithView("Small crop");
  const job = await failedJob(projectId, "render.view", {
    source: view.relPath,
    samples: [{ from: view.relPath, box: [0, 0, 0.1, 0.1], what: "facade render: smooth white, in this frame the long wall on the left." }],
  });
  assert.match(job.error!, /reference crop .* too small/, "the assistant's message, with what to do, is still stored");
  assertPlainReason(job, { specific: true });
});

test("failure path render.view: a sample box that is not a valid rectangle stores a plain sentence, not the sentence for an unreadable file", async () => {
  useStandIn();
  // The sentence a file that cannot be read gets, measured here rather than copied.
  const unreadableProject = core.createProject({ title: "Unreadable, for comparison" });
  const broken = core.saveInput(unreadableProject.id, { filename: "broken.png", mime: "image/png", bytes: new TextEncoder().encode("this is not an image"), kind: "snapshot" });
  const unreadable = (await failedJob(unreadableProject.id, "render.view", { source: broken.relPath })).reason;

  const { projectId, view } = projectWithView("Bad box");
  // Right edge left of the left edge: the assistant's mistake, the file itself is fine.
  const job = await failedJob(projectId, "render.view", {
    source: view.relPath,
    samples: [{ from: view.relPath, box: [0.6, 0, 0.2, 1], what: "wall" }],
  });
  assert.match(job.error!, /box/, "the technical error, which tells the assistant what to correct, is still stored");
  assertPlainReason(job, { specific: true });
  assert.ok(unreadable, "the unreadable-file path stored a sentence to compare with");
  assert.notEqual(job.reason, unreadable, "the view's file is fine, so the architect is not told to export it again");
});

test("failure path render.view: a request that is not a valid render request stores a plain sentence", async () => {
  useStandIn();
  const { projectId } = projectWithView("Invalid request");
  const job = await failedJob(projectId, "render.view", { viewNotes: 42 });
  assertPlainReason(job, { specific: false });
});

test("failure path render.view: the image model's key is missing; the sentence may be the message as it is", async () => {
  render.registerRenderJobs();
  const { projectId, view } = projectWithView("No key");
  const job = await failedJob(projectId, "render.view", { source: view.relPath });
  assert.match(job.error!, /GEMINI_API_KEY is not set/);
  assertPlainReason(job, { specific: true, wordForWord: true });
  assert.equal(fetchCalls, 0, "no request was made without a key");
});

test("failure path render.view: the image model answers without an image stores a plain sentence", async () => {
  render.registerRenderJobs();
  process.env.GEMINI_API_KEY = "fake-key-for-tests-only";
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ id: "interaction-1", status: "completed", outputs: [{ type: "text", text: "I can only describe this building." }] }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const { projectId, view } = projectWithView("No image back");
  const job = await failedJob(projectId, "render.view", { source: view.relPath });
  assert.ok(fetchCalls > 0, "the request reached the replaced fetch");
  assert.match(job.error!, /returned no image/);
  assertPlainReason(job, { specific: true });
});

test("failure path render.view: the image model refuses the request stores a plain sentence", async () => {
  render.registerRenderJobs();
  process.env.GEMINI_API_KEY = "fake-key-for-tests-only";
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ error: { code: 400, message: "Request contains an invalid argument.", status: "INVALID_ARGUMENT" } }), {
      status: 400, headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const { projectId, view } = projectWithView("Refused request");
  const job = await failedJob(projectId, "render.view", { source: view.relPath });
  assert.ok(fetchCalls > 0, "the request reached the replaced fetch");
  assertPlainReason(job, { specific: true });
});

/** A request to the image model answered with an HTTP error, as the service sends one. */
async function answeredWith(status: number, code: string, message: string) {
  render.registerRenderJobs();
  process.env.GEMINI_API_KEY = "fake-key-for-tests-only";
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ error: { code: status, message, status: code } }), {
      status, headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const { projectId, view } = projectWithView(`Answered ${status}`);
  const job = await failedJob(projectId, "render.view", { source: view.relPath });
  assert.ok(fetchCalls > 0, "the request reached the replaced fetch");
  assert.match(job.error!, new RegExp(String(status)), "the technical error keeps what the service answered");
  return job;
}

for (const [status, code, message] of [
  [401, "UNAUTHENTICATED", "API key not valid. Please pass a valid API key."],
  [403, "PERMISSION_DENIED", "The caller does not have permission."],
] as const) {
  test(`failure path render.view: the image model does not accept the key (HTTP ${status}) stores a plain sentence`, async () => {
    const job = await answeredWith(status, code, message);
    assertPlainReason(job, { specific: true });
  });
}

// The client retries a usage limit and a problem on the service's side before it gives up (about six
// seconds each), so these two are answered once each, in this one test.
test("failure path render.view: the image model's usage limit (HTTP 429) and a problem on its side (HTTP 500) store plain sentences, each different from a refused key and no connection", async () => {
  const limitJob = await answeredWith(429, "RESOURCE_EXHAUSTED", "Resource has been exhausted (e.g. check quota).");
  assertPlainReason(limitJob, { specific: true });
  const serverJob = await answeredWith(500, "INTERNAL", "An internal error has occurred.");
  assertPlainReason(serverJob, { specific: true });
  const key = (await answeredWith(401, "UNAUTHENTICATED", "API key not valid.")).reason;
  const limit = limitJob.reason;
  const server = serverJob.reason;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error("network access is not allowed in tests");
  }) as typeof fetch;
  const { projectId, view } = projectWithView("Unreachable again");
  const unreachable = (await failedJob(projectId, "render.view", { source: view.relPath })).reason;
  assert.equal(new Set([key, limit, server, unreachable]).size, 4, `each tells the architect what happened: ${JSON.stringify([key, limit, server, unreachable])}`);
});

test("failure path render.view: the image model cannot be reached stores a plain sentence", async () => {
  render.registerRenderJobs();
  process.env.GEMINI_API_KEY = "fake-key-for-tests-only";
  const { projectId, view } = projectWithView("No connection");
  const job = await failedJob(projectId, "render.view", { source: view.relPath });
  assert.ok(fetchCalls > 0, "the request reached the replaced fetch, which refuses every connection");
  assertPlainReason(job, { specific: true });
});

// --- render.upscale -----------------------------------------------------------------------------

test("failure path render.upscale: a file that is not a render of the project stores a plain sentence", async () => {
  useStandIn();
  const { projectId, view } = projectWithView("Not a render");
  const job = await failedJob(projectId, "render.upscale", { render: view.relPath });
  assert.match(job.error!, /is not a render of this project/);
  assertPlainReason(job, { specific: true });
});

test("failure path render.upscale: a render whose file is gone stores a plain sentence", async () => {
  useStandIn();
  const { projectId } = projectWithView("Render file gone");
  core.addArtifact({ projectId, kind: "render", relPath: "renders/cccc3333.png", meta: { source: "inputs/front.png" } });
  const job = await failedJob(projectId, "render.upscale", { render: "renders/cccc3333.png" });
  assert.match(job.error!, /does not exist in this project/);
  assertPlainReason(job, { specific: true });
});

test("failure path render.upscale: the image model's key is missing; the sentence may be the message as it is", async () => {
  useStandIn();
  const { projectId, view } = projectWithView("Upscale without key");
  const made = await render.renderView(projectId, { source: view.relPath });
  const job = await failedJob(projectId, "render.upscale", { render: made.relPath });
  assert.match(job.error!, /GEMINI_API_KEY is not set/);
  assertPlainReason(job, { specific: true, wordForWord: true });
});

// --- what reaches the assistant -----------------------------------------------------------------

test("the technical error still reaches the assistant: renderView rejects with the stored technical message", async () => {
  useStandIn();
  const { projectId, view } = projectWithView("Technical to the assistant");
  const error = await render.renderView(projectId, {
    source: view.relPath,
    samples: [{ from: view.relPath, box: [0, 0, 0.1, 0.1], what: "facade render" }],
  }).then(() => undefined, (rejected: unknown) => rejected as Error & { reason?: unknown });
  assert.ok(error instanceof Error, "the render was expected to be refused");
  const job = core.listJobsOfType(projectId, "render.view")[0]!;
  assert.equal(error.message, job.error, "the caller (the assistant's tool) gets the technical message, not the sentence");
  assert.match(error.message, /too small/);
  assertPlainReason(job, { specific: true });
  assert.equal(error.reason, job.reason, "the error carries the stored sentence too, for whoever shows it to the architect");
});
