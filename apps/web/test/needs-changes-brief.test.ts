// Issue #90 (W22 · A needs-changes turn keeps the shared brief):
//   - "In a needs-changes turn, `set_brief` is refused with a reason the agent can act on, and the
//     stored brief is unchanged (test with the SDK stand-in, as for the one-view limit)."
//   - "In an ordinary turn, `set_brief` still saves (regression guard)."
// Scope: the shared brief is the scene, the look and the view map; none of them can be changed in
// such a turn. The refusal tells the agent what to do instead: carry the change in that view's
// render instructions (render_view's view_notes), or ask the user whether it should apply to every
// view. Outside a needs-changes turn, set_brief works as before.
//
// The turn is started the way the gallery starts it (POST /api/projects/<id>/chat with
// needsChanges, see needs-changes.test.ts). The agent is the SDK's stand-in (./support): its model
// is scripted, and with `runTools` its tool calls are checked and run as the SDK would run them
// (allowed tools, PreToolUse hooks, canUseTool, then the project's own tool). The image model is
// stubbed in the render job.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { agentCalls, scriptNextTurn } from "./support/route-loader.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-needs-changes-brief-"));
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

type View = { id: string; relPath: string; name: string };
const shot = core as unknown as {
  listViews(projectId: string): View[];
  updateView(viewId: string, patch: { name?: string }): View;
};

const NOTE = "Make it a light overcast sky, with soft shadows.";
const BRIEF = {
  briefViews: "Street side: camera at eye level across the street. From above: camera high to the south-east.",
  briefScene: "A three-storey house of pale brick with a flat roof; a grey concrete wall to the left.",
  briefLook: "Low warm sun from the left, clear sky.",
};
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function stubImageModel() {
  render.registerRenderJobs({
    generate: (async (parts: { image?: { data: string } }[]) => {
      const first = parts.find((part) => part.image);
      if (!first?.image) throw new Error("a render request carries the source view first");
      const png = await sharp(Buffer.from(first.image.data, "base64")).resize(1426, 713, { fit: "fill" }).png().toBuffer();
      return { png, seconds: 0, usage: { stub: true } };
    }) as never,
  });
}

/** A project with a saved brief and two rendered views: the street side (renamed "Main entrance") and the view from above. */
async function project() {
  const id = core.createProject({ title: "Needs changes, brief" }).id;
  const add = async (filename: string, colour: string) => {
    const bytes = await sharp({ create: { width: 1480, height: 740, channels: 3, background: colour } }).jpeg({ quality: 90 }).toBuffer();
    return core.saveInput(id, { filename, mime: "image/jpeg", bytes, kind: "snapshot", size: { width: 1480, height: 740 } });
  };
  const street = await add("street-side.jpg", "#c83c3c");
  const above = await add("from-above.jpg", "#3c3cc8");
  stubImageModel();
  await render.renderView(id, { source: street.relPath });
  await render.renderView(id, { source: above.relPath });
  const viewOf = (relPath: string) => {
    const view = shot.listViews(id).find((candidate) => candidate.relPath === relPath);
    assert.ok(view, `${relPath} has a view in the shot list`);
    return view;
  };
  shot.updateView(viewOf(street.relPath).id, { name: "Main entrance" });
  core.updateProject(id, BRIEF);
  return { id, street, above, viewOf };
}

const storedBrief = (projectId: string) => {
  const project = core.getProject(projectId)!;
  return { briefViews: project.briefViews, briefScene: project.briefScene, briefLook: project.briefLook };
};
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
/** Send a message and wait for its turn to end. */
async function send(projectId: string, body: unknown) {
  const before = agentCalls().length;
  const response = await post(projectId, body);
  assert.equal(response.status, 202, `the message is accepted: ${await response.clone().text()}`);
  await turnEnded(projectId);
  assert.equal(agentCalls().length - before, 1, "one turn was sent to the agent");
}

type Call = { name: string; input: Record<string, unknown> };
/** One reply of the model that makes these tool calls, in this order, as the SDK reports it. */
const reply = (calls: Call[]) => ({
  type: "assistant",
  parent_tool_use_id: null,
  session_id: "stub",
  message: {
    id: `msg-${Math.random().toString(36).slice(2, 10)}`,
    role: "assistant",
    usage: { input_tokens: 0, output_tokens: 0 },
    content: calls.map((call, index) => ({
      type: "tool_use",
      id: `tool-${index}-${Math.random().toString(36).slice(2, 8)}`,
      name: `mcp__renderism__${call.name}`,
      input: call.input,
    })),
  },
});
const setBrief = (input: Record<string, unknown>): Call => ({ name: "set_brief", input });
const renderOf = (source: string): Call => ({ name: "render_view", input: { source, view_notes: "light overcast sky", style_references: [], samples: [], label: "" } });
/** Script the next turn: one reply per list of calls, each call run as the SDK runs it. */
function nextTurn(...replies: Call[][]) {
  scriptNextTurn(replies.map(reply), { runTools: true, beforeTools: () => stubImageModel() });
}

// =============================================================================================
// Criterion: in a needs-changes turn, set_brief is refused with a reason the agent can act on,
// and the stored brief is unchanged.
// =============================================================================================

test("needs changes: set_brief is refused with a reason the agent can act on, and the stored brief is unchanged", async () => {
  const { id, street, viewOf } = await project();
  nextTurn([setBrief({ look: "Light overcast sky, soft shadows, no direct sun." })]);
  await send(id, { text: NOTE, needsChanges: { view: viewOf(street.relPath).id } });

  assert.deepEqual(storedBrief(id), BRIEF, "the shared brief is as it was");
  const rows = toolRows(id, "set_brief");
  assert.deepEqual(rows.map((row) => row.data.status), ["error"], "the agent's set_brief came back as an error");
  const reason = String(rows[0]!.data.output ?? "");
  assert.ok(reason.includes("Main entrance"), `the reason names the view the turn is about:\n${reason}`);
  assert.match(reason, /view_notes/, `the reason points to that view's render instructions (render_view's view_notes):\n${reason}`);
  assert.match(reason, /\buser\b/i, `the reason offers asking the user whether the change applies to every view:\n${reason}`);
});

test("needs changes: no part of the shared brief can be changed: not the scene, not the look, not the view map, nor all at once", async () => {
  const { id, street, viewOf } = await project();
  nextTurn(
    [setBrief({ scene: "A new scene." })],
    [setBrief({ look: "A new look." })],
    [setBrief({ views: "A new view map." })],
    [setBrief({ views: "Another view map.", scene: "Another scene.", look: "Another look." })],
  );
  await send(id, { text: NOTE, needsChanges: { view: viewOf(street.relPath).id } });

  assert.deepEqual(storedBrief(id), BRIEF, "the shared brief is as it was");
  assert.deepEqual(toolRows(id, "set_brief").map((row) => row.data.status), ["error", "error", "error", "error"]);
});

test("needs changes: with set_brief refused, the render of that view still goes through, and the brief stays as it was", async () => {
  const { id, street, viewOf } = await project();
  const renders = () => core.listArtifactsOfKind(id, "render").filter((artifact) => artifact.meta.source === street.relPath).length;
  const before = renders();
  nextTurn([setBrief({ look: "Light overcast sky." })], [renderOf(street.relPath)]);
  await send(id, { text: NOTE, needsChanges: { view: viewOf(street.relPath).id } });

  assert.deepEqual(toolRows(id, "set_brief").map((row) => row.data.status), ["error"]);
  assert.deepEqual(toolRows(id, "render_view").map((row) => row.data.status), ["done"], "the render of the view that needs changes went through");
  assert.equal(renders(), before + 1, "that view has one new render");
  assert.deepEqual(storedBrief(id), BRIEF, "the shared brief is as it was");
});

// =============================================================================================
// Criterion: in an ordinary turn, set_brief still saves (regression guard).
// =============================================================================================

test("needs changes (regression guard): in an ordinary turn, set_brief still saves", async () => {
  const { id } = await project();
  nextTurn([setBrief({ look: "Light overcast sky, soft shadows." })]);
  await send(id, { text: "Make every view overcast." });

  assert.deepEqual(toolRows(id, "set_brief").map((row) => row.data.status), ["done"]);
  assert.deepEqual(storedBrief(id), { ...BRIEF, briefLook: "Light overcast sky, soft shadows." }, "the look is saved; the scene and the view map are kept");
});

test("needs changes: the limit holds for that turn only; the next ordinary turn's set_brief saves", async () => {
  const { id, street, viewOf } = await project();
  nextTurn([setBrief({ look: "Refused look." })]);
  await send(id, { text: NOTE, needsChanges: { view: viewOf(street.relPath).id } });
  nextTurn([setBrief({ scene: "A three-storey house of pale brick with a pitched roof." })]);
  await send(id, { text: "Yes, change the roof for every view." });

  assert.deepEqual(toolRows(id, "set_brief").map((row) => row.data.status), ["error", "done"]);
  assert.deepEqual(storedBrief(id), { ...BRIEF, briefScene: "A three-storey house of pale brick with a pitched roof." });
});
