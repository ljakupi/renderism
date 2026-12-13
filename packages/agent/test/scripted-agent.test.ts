// Issue #45: a scripted agent for the browser test of the whole flow.
// RENDERISM_STUB_AGENT=1 makes startAgentTurn run a fixed sequence of the project's tool calls
// (write the brief, render each uploaded view) instead of a real agent, with no network call.
// It is refused while a real key is set.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "renderism-scripted-agent-"));
process.env.RENDERISM_DATA_DIR = dir;
// Belt and braces: should a real agent run by mistake, it has no login and nowhere to connect to.
process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "renderism-no-claude-config-"));
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const { startAgentTurn, stopAgentTurn, isAgentRunning } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
  rmSync(process.env.CLAUDE_CONFIG_DIR!, { recursive: true, force: true });
});

const realFetch = globalThis.fetch;
let fetchCalls: string[] = [];
const KEYS = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"] as const;
beforeEach(() => {
  fetchCalls = [];
  globalThis.fetch = (async (input: unknown) => {
    fetchCalls.push(String(input instanceof Request ? input.url : input));
    throw new Error("network access is not allowed in tests");
  }) as typeof fetch;
  for (const key of KEYS) delete process.env[key];
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of KEYS) delete process.env[key];
});

/** Small views of a design (a wall with two or three windows) and a style reference, in test/fixtures. */
const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));

/** A project that starts from an existing design, with two uploaded views and one style reference. */
async function projectWithViews(title: string) {
  const project = core.createProject({ title });
  core.updateProject(project.id, { startMode: "existing" });
  const front = core.saveInput(project.id, { filename: "front.jpg", mime: "image/jpeg", bytes: fixture("front.jpg"), kind: "snapshot" });
  const side = core.saveInput(project.id, { filename: "side.jpg", mime: "image/jpeg", bytes: fixture("side.jpg"), kind: "snapshot" });
  const reference = core.saveInput(project.id, { filename: "style.jpg", mime: "image/jpeg", bytes: fixture("style.jpg"), kind: "reference" });
  return { project, views: [front, side], reference };
}

/** Start a turn that is expected to be refused; if it starts anyway, stop it before failing. */
async function expectRefusal(projectId: string, pattern: RegExp, why: string) {
  let started: { done: Promise<void> } | undefined;
  try {
    started = startAgentTurn(projectId, "Make photoreal renders of my 2 uploaded views.");
  } catch (error) {
    assert.match(String((error as Error).message), pattern, why);
    return;
  }
  stopAgentTurn(projectId);
  await started.done;
  assert.fail(`${why}: the turn started instead of being refused`);
}

test("scripted agent: a turn writes the brief and renders each uploaded view through the project's tools, with no network call", async () => {
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  // Empty keys, as in a copied .env.example, are not real keys.
  process.env.ANTHROPIC_API_KEY = "";
  process.env.GEMINI_API_KEY = "";
  const { project, views, reference } = await projectWithViews("Scripted");
  const userText = "Make photoreal renders of my 2 uploaded views, in the style of my reference images.";

  const { done } = startAgentTurn(project.id, userText);
  await done;

  assert.equal(isAgentRunning(project.id), false, "the turn must be over once done resolves");

  const saved = core.requireProject(project.id);
  assert.ok(saved.briefScene.trim().length > 0, "the scripted agent writes the scene part of the brief");
  assert.ok(saved.briefLook.trim().length > 0, "the scripted agent writes the look part of the brief");

  const renders = core.listArtifacts(project.id).filter((a) => a.kind === "render");
  assert.deepEqual(
    renders.map((r) => String(r.meta.source)).sort(),
    views.map((v) => v.relPath).sort(),
    "exactly one render per uploaded view, none of the style reference",
  );
  assert.ok(!renders.some((r) => r.meta.source === reference.relPath));
  for (const render of renders) {
    const width = Number(render.meta.width);
    assert.ok(width >= 1200 && width <= 1600, `renders are working size; ${render.relPath} is ${width} px wide`);
  }

  const messages = core.listMessages(project.id);
  assert.ok(messages.some((m) => m.role === "user" && m.data.text === userText), "the user's message is in the transcript");
  const tools = messages.filter((m) => m.role === "tool");
  const named = (name: string) => tools.filter((m) => m.data.name === name);
  assert.ok(named("set_brief").length >= 1, `the transcript shows the brief being written; tool rows: ${JSON.stringify(tools.map((t) => t.data.name))}`);
  assert.equal(named("render_view").length, views.length, "the transcript shows one render call per view");
  assert.ok(tools.every((m) => m.data.status === "done"), `every tool call finished: ${JSON.stringify(tools.map((t) => [t.data.name, t.data.status]))}`);
  assert.deepEqual(messages.filter((m) => m.kind === "error").map((m) => m.data.text), [], "the scripted turn ends without an error");

  assert.deepEqual(fetchCalls, [], "the scripted agent made a network call");
});

// GOOGLE_API_KEY is the other name the Google client accepts for its key, so it is a real key too.
for (const key of ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"] as const) {
  test(`stubs cannot be switched on when real keys are present: the scripted agent is refused while ${key} is set`, async () => {
    process.env.RENDERISM_STUB_AGENT = "1";
    process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
    process.env[key] = "a-real-looking-key-1234567890";
    const { project } = await projectWithViews(`Refused ${key}`);

    await expectRefusal(project.id, new RegExp(`(?=[\\s\\S]*RENDERISM_STUB_AGENT)(?=[\\s\\S]*${key})`), "the refusal names the stub variable and the key");

    assert.equal(isAgentRunning(project.id), false);
    assert.deepEqual(core.listMessages(project.id), [], "a refused turn leaves nothing in the transcript");
    assert.equal(core.listArtifacts(project.id).filter((a) => a.kind === "render").length, 0);
    assert.deepEqual(fetchCalls, []);
  });
}

test("stubs cannot be switched on when real keys are present: the scripted agent alone is refused while ANTHROPIC_API_KEY is set", async () => {
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.ANTHROPIC_API_KEY = "a-real-looking-key-1234567890";
  const { project } = await projectWithViews("Refused agent only");

  await expectRefusal(project.id, /RENDERISM_STUB_AGENT/, "the refusal names the stub variable");

  assert.deepEqual(core.listMessages(project.id), []);
});

test("scripted agent: when a view cannot be rendered, the closing message says so instead of claiming every view was rendered", async () => {
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const { project, views } = await projectWithViews("One broken view");
  // A text file with an image name: the upload accepts it as a view, but it cannot be rendered.
  const broken = core.saveInput(project.id, { filename: "broken.jpg", mime: "image/jpeg", bytes: new TextEncoder().encode("this is not an image"), kind: "snapshot" });

  const { done } = startAgentTurn(project.id, "Make photoreal renders of my 3 uploaded views.");
  await done;

  const renders = core.listArtifacts(project.id).filter((a) => a.kind === "render");
  assert.deepEqual(renders.map((r) => String(r.meta.source)).sort(), views.map((v) => v.relPath).sort(), "the two good views are rendered, the broken one is not");
  const messages = core.listMessages(project.id);
  const failed = messages.filter((m) => m.role === "tool" && m.data.name === "render_view" && m.data.status === "error");
  assert.equal(failed.length, 1, "the broken view's render call is shown as failed");
  const replies = messages.filter((m) => m.role === "assistant").map((m) => String(m.data.text ?? ""));
  const closing = replies[replies.length - 1] ?? "";
  assert.ok(closing.includes(broken.filename), `the closing message names the view that could not be rendered; it was: ${JSON.stringify(closing)}`);
});

test("scripted agent: a view with a file name longer than 120 characters is rendered like any other", async () => {
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const project = core.createProject({ title: "Long file name" });
  core.updateProject(project.id, { startMode: "existing" });
  const filename = `${"Eye-level-view-from-the-street-towards-the-glazed-front-wall-".repeat(3)}final.jpg`;
  assert.ok(filename.length > 120);
  const view = core.saveInput(project.id, { filename, mime: "image/jpeg", bytes: fixture("front.jpg"), kind: "snapshot" });

  const { done } = startAgentTurn(project.id, "Make photoreal renders of my uploaded view.");
  await done;

  const renders = core.listArtifacts(project.id).filter((a) => a.kind === "render");
  assert.deepEqual(renders.map((r) => r.meta.source), [view.relPath], "the view gets its render");
  const tools = core.listMessages(project.id).filter((m) => m.role === "tool");
  assert.ok(tools.every((m) => m.data.status === "done"), `every call succeeded: ${JSON.stringify(tools.map((t) => [t.data.name, t.data.status, String(t.data.output ?? "").slice(0, 160)]))}`);
});

test("regression guard: Stop during a scripted turn ends it at once, renders nothing more and leaves no call running", async () => {
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const { project } = await projectWithViews("Stopped");

  const { done } = startAgentTurn(project.id, "Make photoreal renders of my 2 uploaded views.");
  stopAgentTurn(project.id);
  await done;

  assert.equal(isAgentRunning(project.id), false);
  assert.equal(core.listArtifacts(project.id).filter((a) => a.kind === "render").length, 0, "a Stop before any render started must prevent every render");
  const messages = core.listMessages(project.id);
  const tools = messages.filter((m) => m.role === "tool");
  assert.ok(tools.every((m) => m.data.status !== "running" && m.data.status !== "done"), `calls cut off by Stop are marked stopped: ${JSON.stringify(tools.map((t) => [t.data.name, t.data.status]))}`);
  assert.ok(messages.some((m) => m.kind === "result" && /stopped/i.test(String(m.data.note ?? ""))), "the transcript says the turn was stopped, as for a real turn");
  assert.deepEqual(messages.filter((m) => m.kind === "error"), [], "a Stop is not an error");
  assert.deepEqual(fetchCalls, []);
});

test("regression guard: a scripted turn on a project with no views renders nothing and says so in the chat", async () => {
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const project = core.createProject({ title: "No views" });
  core.updateProject(project.id, { startMode: "existing" });
  core.saveInput(project.id, { filename: "style.jpg", mime: "image/jpeg", bytes: fixture("style.jpg"), kind: "reference" });

  const { done } = startAgentTurn(project.id, "Make photoreal renders.");
  await done;

  assert.equal(isAgentRunning(project.id), false);
  assert.equal(core.listArtifacts(project.id).filter((a) => a.kind === "render").length, 0, "a style reference is not a view to render");
  const messages = core.listMessages(project.id);
  assert.equal(messages.filter((m) => m.role === "tool" && m.data.name === "render_view").length, 0);
  assert.ok(messages.some((m) => m.role === "assistant" && String(m.data.text ?? "").trim().length > 0), "the turn answers in the chat instead of ending silently");
  assert.deepEqual(messages.filter((m) => m.kind === "error"), []);
  assert.deepEqual(fetchCalls, []);
});

test("regression guard: with the stubs off and no key, a turn is still refused because the key is missing", async () => {
  const { project } = await projectWithViews("No key");
  assert.throws(() => startAgentTurn(project.id, "hello"), /ANTHROPIC_API_KEY is not set/);
  assert.deepEqual(core.listMessages(project.id), []);
});
