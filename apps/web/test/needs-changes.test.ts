// Issue #41 (W3 · Per-view review state): "'Needs changes' with a note starts an agent turn that
// renders only that view (test with the image model stubbed: one render request, for that view)."
// And: "when the agent delivers a new render, the view returns to 'to review'".
//
// Design note: a message to the agent started from the gallery goes through the same route as the
// chat. The contract of that route, beyond what chat-context.test.ts describes:
//
//   POST /api/projects/<id>/chat   { text: <the note>, needsChanges: { view: <view id> } }
//
//     202, as for any message. The view (of this project's shot list, with a render) is stored as
//     needing changes with the note (View.review "needs-changes", View.reviewNote: the note,
//     trimmed; setViewReview in @renderism/core). The note is the user's message in the transcript,
//     and the agent's turn is sent a task about that view: after the <project_state> block, the
//     message names the view by its name in the list and carries the note.
//     That turn renders that view only: a render_view call for any other view is refused (the
//     agent gets an error it can read; nothing is sent to the image model), while a render of that
//     view goes through. The limit holds for that turn only. When the new render of the view is
//     delivered, the view is "to review" again (review null, note "").
//     Refused with a 4xx status and { error } in a sentence, with no turn started, nothing stored
//     and the view's state unchanged: a view that is not in this project, a view with no render
//     (nothing to change yet), and an empty note.
//
// The agent is the SDK's stand-in (./support): its model is scripted, and with `runTools` the tool
// calls it makes are checked and run as the SDK would run them (allowed tools, PreToolUse hooks,
// canUseTool, then the project's own tool). The image model is stubbed in the render job.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { agentCalls, scriptNextTurn } from "./support/route-loader.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-needs-changes-"));
process.env.RENDERISM_DATA_DIR = dir;
// The real agent path runs, against the SDK's stand-in: a key must be present for a turn to start,
// and this one can reach nothing. No real image model key is set: the render job's client is stubbed.
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const agent = await import("@renderism/agent");
const render = await import("@renderism/render");
const chatRoute = import("../app/api/projects/[id]/chat/route.ts");
chatRoute.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");

type Review = "approved" | "needs-changes" | null;
type View = { id: string; relPath: string; name: string; review: Review; reviewNote: string };
const shot = core as unknown as {
  listViews(projectId: string): View[];
  updateView(viewId: string, patch: { name?: string }): View;
  setViewReview?: (viewId: string, review: { review: "approved" } | { review: "needs-changes"; note: string }) => View;
};

const NOTE = "The neighbouring wall should be plain grey, with no joints.";
const RED = "#c83c3c";
const BLUE = "#3c3cc8";
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

type Request = { parts: { text?: string; image?: { data: string } }[] };
/** The image model, stubbed in the render job: a copy of the request's first image at working size. Records each request. */
function stubImageModel(requests: Request[] = []) {
  render.registerRenderJobs({
    generate: (async (parts: Request["parts"]) => {
      requests.push({ parts });
      const first = parts.find((part) => part.image);
      if (!first?.image) throw new Error("a render request carries the source view first");
      const png = await sharp(Buffer.from(first.image.data, "base64")).resize(1426, 713, { fit: "fill" }).png().toBuffer();
      return { png, seconds: 0, usage: { stub: true } };
    }) as never,
  });
  return requests;
}
/** The average colour of a request's first image, the view it renders. */
async function firstImageColour(request: Request): Promise<{ r: number; b: number }> {
  const first = request.parts.find((part) => part.image);
  assert.ok(first?.image, "the request carries an image");
  const stats = await sharp(Buffer.from(first.image.data, "base64")).stats();
  return { r: stats.channels[0].mean, b: stats.channels[2].mean };
}

/**
 * A project with two views of the design that can really be rendered, each rendered once: the
 * street side (red, renamed "Main entrance") and the view from above (blue).
 */
async function project(options: { renderAbove?: boolean } = {}) {
  const id = core.createProject({ title: "Needs changes" }).id;
  const add = async (filename: string, colour: string) => {
    const bytes = await sharp({ create: { width: 1480, height: 740, channels: 3, background: colour } }).jpeg({ quality: 90 }).toBuffer();
    return core.saveInput(id, { filename, mime: "image/jpeg", bytes, kind: "snapshot", size: { width: 1480, height: 740 } });
  };
  const street = await add("street-side.jpg", RED);
  const above = await add("from-above.jpg", BLUE);
  stubImageModel();
  await render.renderView(id, { source: street.relPath });
  if (options.renderAbove !== false) await render.renderView(id, { source: above.relPath });
  const views = () => shot.listViews(id);
  const viewOf = (relPath: string) => {
    const view = views().find((candidate) => candidate.relPath === relPath);
    assert.ok(view, `${relPath} has a view in the shot list`);
    return view;
  };
  shot.updateView(viewOf(street.relPath).id, { name: "Main entrance" });
  return { id, street, above, views, viewOf };
}

const rendersOf = (projectId: string, relPath: string) => core.listArtifactsOfKind(projectId, "render").filter((artifact) => artifact.meta.source === relPath).length;
const userTexts = (projectId: string) => core.listMessages(projectId).filter((m) => m.role === "user").map((m) => String(m.data.text ?? ""));
const toolRows = (projectId: string, name: string) => core.listMessages(projectId).filter((m) => m.role === "tool" && m.data.name === name);

async function post(projectId: string, body: unknown): Promise<Response> {
  const { POST } = await chatRoute;
  const request = new Request(`http://127.0.0.1:3100/api/projects/${projectId}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", host: "127.0.0.1:3100" },
    body: JSON.stringify(body),
  });
  return POST(request, { params: Promise.resolve({ id: projectId }) });
}
async function turnEnded(projectId: string) {
  for (let waited = 0; agent.isAgentRunning(projectId); waited += 10) {
    if (waited > 20_000) throw new Error("the turn did not end");
    await pause(10);
  }
}
/** Send a message, wait for its turn to end, and return what the turn was sent. */
async function send(projectId: string, body: unknown): Promise<string> {
  const before = agentCalls().length;
  const response = await post(projectId, body);
  assert.equal(response.status, 202, `the message is accepted: ${await response.clone().text()}`);
  await turnEnded(projectId);
  const calls = agentCalls().slice(before);
  assert.equal(calls.length, 1, "one turn was sent to the agent");
  return calls[0]!.prompt;
}

/** One reply of the model that calls render_view for each of these views, as the SDK reports it. */
const renderCalls = (sources: string[]) => ({
  type: "assistant",
  parent_tool_use_id: null,
  session_id: "stub",
  message: {
    id: `msg-${Math.random().toString(36).slice(2, 10)}`,
    role: "assistant",
    usage: { input_tokens: 0, output_tokens: 0 },
    content: sources.map((source, index) => ({
      type: "tool_use",
      id: `tool-${index}-${Math.random().toString(36).slice(2, 8)}`,
      name: "mcp__renderism__render_view",
      input: { source, view_notes: "", style_references: [], samples: [], label: "" },
    })),
  },
});
/** Script the next turn to render these views, in this order, with the image model stubbed; returns the requests it makes. */
function nextTurnRenders(sources: string[]): Request[] {
  const requests: Request[] = [];
  scriptNextTurn([renderCalls(sources)], { runTools: true, beforeTools: () => void stubImageModel(requests) });
  return requests;
}

// =============================================================================================
// Criterion: "Needs changes" with a note starts an agent turn ...
// =============================================================================================

test("needs changes: the view is stored as needing changes with the note, the note is the user's message, and the agent's turn is given the task for that view", async () => {
  const { id, street, viewOf } = await project();
  const prompt = await send(id, { text: `  ${NOTE} `, needsChanges: { view: viewOf(street.relPath).id } });

  assert.deepEqual([viewOf(street.relPath).review, viewOf(street.relPath).reviewNote], ["needs-changes", NOTE]);
  assert.ok(userTexts(id).some((text) => text.includes(NOTE)), `the transcript holds the note as the user's message: ${JSON.stringify(userTexts(id))}`);
  const end = prompt.indexOf("</project_state>");
  assert.ok(end >= 0, "the turn starts with the project state");
  const task = prompt.slice(end + "</project_state>".length);
  assert.ok(task.includes(NOTE), `the task carries the note:\n${task}`);
  assert.ok(task.includes("Main entrance"), `the task names the view by its name in the list:\n${task}`);
  assert.ok(!task.includes("From above"), `the task is about that view only:\n${task}`);
});

test("needs changes: the turn renders only that view: one render request, for that view, and the agent's render of another view is refused", async () => {
  const { id, street, above, viewOf } = await project();
  const requests = nextTurnRenders([street.relPath, above.relPath]);
  const before = { street: rendersOf(id, street.relPath), above: rendersOf(id, above.relPath) };
  await send(id, { text: NOTE, needsChanges: { view: viewOf(street.relPath).id } });

  assert.equal(requests.length, 1, "one render request reached the image model");
  const colour = await firstImageColour(requests[0]!);
  assert.ok(colour.r > colour.b + 60, `the request renders the view that needs changes (the red one), not the other: ${JSON.stringify(colour)}`);
  assert.equal(rendersOf(id, street.relPath), before.street + 1, "that view has one new render");
  assert.equal(rendersOf(id, above.relPath), before.above, "the other view has none");
  // Both rows are written in the same moment, so their order in the transcript is not certain: each is found by its view.
  const rows = toolRows(id, "render_view");
  const statusOf = (name: string) => rows.filter((row) => String(row.data.summary ?? "").includes(name)).map((row) => row.data.status);
  assert.deepEqual(statusOf("Main entrance"), ["done"], "the render of the view that needs changes went through");
  assert.deepEqual(statusOf("From above"), ["error"], "the agent's render of the other view came back as an error it can read");
  const refusal = rows.find((row) => String(row.data.summary ?? "").includes("From above"));
  assert.ok(String(refusal?.data.output ?? "").trim().length > 0, "the refusal says why");
});

test('needs changes: when the agent delivers the new render, the view is "to review" again', async () => {
  const { id, street, viewOf } = await project();
  nextTurnRenders([street.relPath]);
  await send(id, { text: NOTE, needsChanges: { view: viewOf(street.relPath).id } });
  assert.deepEqual([viewOf(street.relPath).review, viewOf(street.relPath).reviewNote], [null, ""]);
});

test("needs changes (regression guard): an ordinary message's turn may render any view", async () => {
  const { id, street, above } = await project();
  const requests = nextTurnRenders([street.relPath, above.relPath]);
  await send(id, { text: "Render both views again." });
  assert.equal(requests.length, 2, "both views were rendered");
  assert.deepEqual(toolRows(id, "render_view").map((row) => row.data.status), ["done", "done"]);
});

test("needs changes (regression guard): the limit holds for that turn only; the next message's turn may render any view", async () => {
  const { id, street, above, viewOf } = await project();
  await send(id, { text: NOTE, needsChanges: { view: viewOf(street.relPath).id } });
  const requests = nextTurnRenders([above.relPath, street.relPath]);
  await send(id, { text: "Now render both views again." });
  assert.equal(requests.length, 2, "both views were rendered in the next turn");
});

// =============================================================================================
// Refused: the route never trusts an id from the request, and there must be something to change.
// =============================================================================================

async function assertRefusedWithoutTurn(projectId: string, body: unknown, what: string) {
  const before = agentCalls().length;
  const messages = core.listMessages(projectId).length;
  const response = await post(projectId, body);
  assert.ok(response.status >= 400 && response.status < 500, `${what}: refused with a 4xx status, not ${response.status}`);
  const answer = (await response.json()) as { error?: unknown };
  assert.equal(typeof answer.error, "string", `${what}: the answer says why`);
  assert.ok(String(answer.error).trim().length > 10, `${what}: the answer says why in a sentence`);
  await turnEnded(projectId);
  assert.equal(agentCalls().length, before, `${what}: no turn was sent to the agent`);
  assert.equal(core.listMessages(projectId).length, messages, `${what}: nothing was stored`);
}

test("needs changes: a view that is not in this project is refused, no turn starts, and nothing changes", async () => {
  const { id, views } = await project();
  const other = await project();
  for (const [what, view] of [["an unknown view", "no-such-view-id"], ["a view of another project", other.views()[0]!.id]] as const) {
    await assertRefusedWithoutTurn(id, { text: NOTE, needsChanges: { view } }, what);
  }
  assert.deepEqual(other.views().map((view) => view.review), [null, null], "the other project's view is untouched");
  assert.deepEqual(views().map((view) => view.review), [null, null]);
});

test("needs changes: a view with no render yet is refused, no turn starts, and nothing changes", async () => {
  const { id, above, viewOf } = await project({ renderAbove: false });
  await assertRefusedWithoutTurn(id, { text: NOTE, needsChanges: { view: viewOf(above.relPath).id } }, "a view with no render");
  assert.equal(viewOf(above.relPath).review, null);
});

test("needs changes: an empty note is refused, no turn starts, and the view keeps its state", async () => {
  const { id, street, viewOf } = await project();
  assert.equal(typeof shot.setViewReview, "function", "@renderism/core exports setViewReview");
  shot.setViewReview!(viewOf(street.relPath).id, { review: "approved" });
  for (const text of ["", "   "]) {
    await assertRefusedWithoutTurn(id, { text, needsChanges: { view: viewOf(street.relPath).id } }, `note ${JSON.stringify(text)}`);
  }
  assert.equal(viewOf(street.relPath).review, "approved");
});
