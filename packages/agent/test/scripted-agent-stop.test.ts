// Issue #67 (W7b · Tidy the browser test's stand-ins): after Stop, the scripted agent's row of a
// render that was saved says done and shows the render, whenever the Stop arrived. A row whose
// render was not saved is still marked stopped (here and in scripted-agent.test.ts).
// Stop is pressed from the project's own events, so each test stops the turn at one exact moment.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { ProjectEvent } from "@renderism/core";

const dir = mkdtempSync(join(tmpdir(), "renderism-scripted-agent-stop-"));
process.env.RENDERISM_DATA_DIR = dir;
// Belt and braces: should a real agent run by mistake, it has no login and nowhere to connect to.
process.env.CLAUDE_CONFIG_DIR = join(dir, "no-claude-config");
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const { startAgentTurn, stopAgentTurn } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const realFetch = globalThis.fetch;
const KEYS = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"] as const;
beforeEach(() => {
  for (const key of KEYS) delete process.env[key];
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  globalThis.fetch = (async () => {
    throw new Error("network access is not allowed in tests");
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of KEYS) delete process.env[key];
});

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));
function projectWith(title: string, files: [filename: string, bytes: Uint8Array][]) {
  const { id } = core.createProject({ title });
  core.updateProject(id, { startMode: "existing" });
  for (const [filename, bytes] of files) core.saveInput(id, { filename, mime: "image/jpeg", bytes, kind: "snapshot" });
  return id;
}

/** Run a scripted turn and press Stop at the first event that `when` picks. Answers what the project then holds. */
async function turnStopped(projectId: string, when: (event: ProjectEvent) => boolean) {
  let stopped = false;
  const unsubscribe = core.subscribe(projectId, (event) => {
    if (stopped || !when(event)) return;
    stopped = true;
    stopAgentTurn(projectId);
  });
  await startAgentTurn(projectId, "Make photoreal renders of my uploaded views.").done;
  unsubscribe();
  assert.ok(stopped, "Stop was pressed during the turn");
  const messages = core.listMessages(projectId);
  return {
    messages,
    rows: messages.filter((m) => m.role === "tool" && m.data.name === "render_view").map((m) => m.data),
    renders: core.listArtifacts(projectId).filter((a) => a.kind === "render"),
  };
}

for (const { name, when } of [
  { name: "as the render is saved", when: (event: ProjectEvent) => event.type === "artifact.created" && event.artifact.kind === "render" },
  { name: "just after its job finished", when: (event: ProjectEvent) => event.type === "job.updated" && event.job.type === "render.view" && event.job.status === "succeeded" },
  { name: "while the image is being made, and the render is still saved", when: (event: ProjectEvent) => event.type === "job.updated" && event.job.type === "render.view" && event.job.status === "running" },
]) {
  test(`after Stop, a tool row whose render was saved is done, and the render is in the project: Stop ${name}`, async () => {
    const id = projectWith(`Stop ${name}`, [["front.jpg", fixture("front.jpg")], ["side.jpg", fixture("side.jpg")]]);

    const { messages, rows, renders } = await turnStopped(id, when);

    assert.equal(renders.length, 1, "the first view's render was saved, the second view was not rendered");
    assert.deepEqual(rows.map((row) => row.status), ["done"], "the saved render's row is done, and no other render was started");
    assert.ok((rows[0]!.images as string[]).includes(renders[0]!.relPath), `the row shows the saved render: ${JSON.stringify(rows[0]!.images)}`);
    assert.match(String(rows[0]!.output), /Render saved/, "the row keeps what the call returned");
    assert.ok(messages.some((m) => m.kind === "result" && /stopped/i.test(String(m.data.note ?? ""))), "the transcript still says the turn was stopped");
    assert.deepEqual(messages.filter((m) => m.kind === "error"), [], "a Stop is not an error");
  });
}

test("regression guard: after Stop, a tool row whose render was not saved is stopped, also when an earlier render was saved", async () => {
  // The second view is a text file with an image name: it is accepted as a view and cannot be rendered.
  const id = projectWith("Stop, nothing saved", [["front.jpg", fixture("front.jpg")], ["broken.jpg", new TextEncoder().encode("this is not an image")]]);
  let started = 0;

  const { rows, renders } = await turnStopped(id, (event) => event.type === "job.updated" && event.job.type === "render.view" && event.job.status === "running" && event.job.progress === 0 && ++started === 2);

  assert.equal(renders.length, 1, "only the first view has a render");
  assert.deepEqual(rows.map((row) => row.status), ["done", "stopped"]);
});
