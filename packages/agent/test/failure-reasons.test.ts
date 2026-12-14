// Issue #74 (W20 · Store a plain reason with each failure), the assistant's and the chat's side.
//
// A failed render stores a sentence for the architect (Job.reason) next to its technical error
// (Job.error). The assistant keeps getting the technical error, which tells it what to change in its
// next call; the chat shows the architect the sentence. The contract these tests use:
//
//   - render_view's result on a failure is an error result whose text contains the job's technical
//     error, as before.
//   - The chat's row of a failed render_view call (a message with role "tool", data.name
//     "render_view", data.status "error") stores the sentence as `data.reason`, the same text as the
//     failed job's `reason`. `data.output` stays what the assistant was given.
//
// The chat row is checked through the browser test's stand-in agent (RENDERISM_STUB_AGENT), which
// records its tool calls in the transcript as the real agent's are. No network, no paid call.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-failure-reasons-"));
process.env.RENDERISM_DATA_DIR = dir;
process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "renderism-no-claude-config-"));
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const { registerRenderJobs } = await import("@renderism/render");
const { startAgentTurn } = await import("../src/index.ts");
const toolsModule = await import("../src/tools.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
  rmSync(process.env.CLAUDE_CONFIG_DIR!, { recursive: true, force: true });
});

const realFetch = globalThis.fetch;
const KEYS = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"] as const;
beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("network access is not allowed in tests");
  }) as typeof fetch;
  for (const key of KEYS) delete process.env[key];
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of KEYS) delete process.env[key];
});

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));

test("the technical error still reaches the assistant: render_view's failed result carries the job's technical error", async () => {
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  registerRenderJobs();
  const project = core.createProject({ title: "Tool failure" });
  const view = core.saveInput(project.id, { filename: "front.jpg", mime: "image/jpeg", bytes: fixture("front.jpg"), kind: "snapshot" });
  const tools = toolsModule.projectTools(project.id, new AbortController().signal);

  const result = await tools.render_view.handler({
    source: view.relPath, view_notes: "", style_references: [], label: "Front",
    samples: [{ from: view.relPath, box: [0, 0, 0.02, 0.02], what: "facade render" }],
  }, undefined);

  const job = core.listJobsOfType(project.id, "render.view")[0];
  assert.equal(job?.status, "failed");
  assert.equal(typeof job?.reason, "string", "the failed render stored a sentence for the architect");
  assert.equal(result.isError, true);
  const text = result.content.map((part: { type: string; text?: string }) => (part.type === "text" ? part.text : "")).join("\n");
  assert.ok(text.includes(job!.error!), `the assistant gets the technical error; it got: ${text}`);
  assert.match(text, /too small/);
});

test("the chat shows the stored sentence of a failed render, and the assistant's output keeps the technical error", async () => {
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const project = core.createProject({ title: "Chat shows the sentence" });
  core.updateProject(project.id, { startMode: "existing" });
  core.saveInput(project.id, { filename: "front.jpg", mime: "image/jpeg", bytes: fixture("front.jpg"), kind: "snapshot" });
  // A text file with an image name: the upload accepts it as a view, but it cannot be rendered.
  core.saveInput(project.id, { filename: "broken.jpg", mime: "image/jpeg", bytes: new TextEncoder().encode("this is not an image"), kind: "snapshot" });

  await startAgentTurn(project.id, "Make photoreal renders of my 2 uploaded views.").done;

  const failedJobs = core.listJobsOfType(project.id, "render.view").filter((job) => job.status === "failed");
  assert.equal(failedJobs.length, 1, "the broken view's render failed");
  const job = failedJobs[0]!;
  assert.equal(typeof job.reason, "string", "the failed render stored a sentence for the architect");

  const rows = core.listMessages(project.id).filter((m) => m.role === "tool" && m.data.name === "render_view" && m.data.status === "error");
  assert.equal(rows.length, 1, "the chat shows the failed render call");
  const row = rows[0]!;
  assert.equal(row.data.reason, job.reason, "the chat row carries the stored sentence");
  assert.ok(String(row.data.output ?? "").includes(job.error!), "what the assistant was given still has the technical error");
});
