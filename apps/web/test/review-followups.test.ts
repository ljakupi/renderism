// Issue #41 (W3 · Per-view review state), follow-ups from review. "The user sets approved or needs
// changes on the chosen render": a decision is about one render, the view's chosen one.
//
// 1. Owner decision: choosing a different version of a view makes it "to review" again. This holds
//    for the user's "Use this version" (PATCH /api/projects/<id>/renders { render }, setFinalRender
//    in @renderism/render) and for the agent's set_final_render tool. When the chosen render
//    actually changes, the view's review becomes null and its note "", and open pages are told
//    (views.updated). Choosing the version that is already chosen (the one marked final, or with
//    none marked, the newest) changes nothing.
//
// 2. Approve names the render it approves:
//      PATCH /api/views/<view id>   { review: "approved", render: <relPath of the view's chosen render> }
//    200 { view } when `render` is the view's chosen render. Refused with 409 and { error } in a
//    sentence when it is not (an older version, a render chosen since, another view's render, an
//    unknown file), and with a 4xx when `render` is missing; nothing changes.
//
// 3. "Needs changes" on a view the user left out of the renders is refused through the chat route
//    with a 4xx and { error } in a sentence; no turn starts and nothing is stored.
//
// 4. A "Needs changes" message refused because the agent is already working leaves the view's
//    decision as it was.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { agentCalls, scriptNextTurn } from "./support/route-loader.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-review-followups-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
// The real agent path runs against the SDK's stand-in: a key must be present, and it reaches nothing.
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const agent = await import("@renderism/agent");
const render = await import("@renderism/render");
const viewRoute = import("../app/api/views/[id]/route.ts" as string) as Promise<{ PATCH?: Handler }>;
viewRoute.catch(() => {});
const rendersRoute = import("../app/api/projects/[id]/renders/route.ts" as string) as Promise<{ PATCH?: Handler }>;
rendersRoute.catch(() => {});
const chatRoute = import("../app/api/projects/[id]/chat/route.ts");
chatRoute.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
type Review = "approved" | "needs-changes" | null;
type View = { id: string; projectId: string; relPath: string; name: string; included: boolean; review: Review; reviewNote: string };
const shot = core as unknown as {
  listViews(projectId: string): View[];
  updateView(viewId: string, patch: { included?: boolean }): View;
  setViewReview(viewId: string, review: { review: "approved" } | { review: "needs-changes"; note: string }): View;
};

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const NOTE = "The neighbouring wall should be plain grey, with no joints.";
const HOST = "127.0.0.1:3100";
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
let renderCount = 0;

/** A project with two views; the street side has three versions, the view from above one. */
async function project() {
  const projectId = core.createProject({ title: "Review follow-ups" }).id;
  for (const filename of ["street-side.jpg", "from-above.jpg"]) core.saveInput(projectId, { filename, mime: "image/jpeg", bytes: JPEG, kind: "snapshot", size: { width: 1480, height: 740 } });
  const views = () => shot.listViews(projectId);
  const add = async (view: View) => {
    await pause(3);
    renderCount += 1;
    const name = `renders/${renderCount.toString(16).padStart(8, "0")}`;
    return core.addArtifact({ projectId, kind: "render", relPath: `${name}.png`, label: view.name, meta: { source: view.relPath, width: 1426, height: 713, web: `${name}.web.jpg` } });
  };
  const [street, above] = views() as [View, View];
  const streetVersions = [await add(street), await add(street), await add(street)];
  const aboveVersion = await add(above);
  const view = (name: string) => {
    const found = views().find((candidate) => candidate.name === name);
    assert.ok(found, `the view "${name}" is in the list`);
    return found;
  };
  return { projectId, views, view, streetVersions, aboveVersion };
}

const json = (method: string, path: string, body: unknown) =>
  new Request(`http://${HOST}${path}`, { method, headers: { "content-type": "application/json", host: HOST }, body: JSON.stringify(body) });
async function call(module: Promise<{ PATCH?: Handler }>, file: string, path: string, id: string, body: unknown) {
  const { PATCH } = await module;
  assert.equal(typeof PATCH, "function", `${file} exports PATCH`);
  return PATCH!(json("PATCH", path, body), { params: Promise.resolve({ id }) });
}
const approveView = (viewId: string, body: unknown) => call(viewRoute, "app/api/views/[id]/route.ts", `/api/views/${viewId}`, viewId, body);
const useVersion = (projectId: string, relPath: string) => call(rendersRoute, "app/api/projects/[id]/renders/route.ts", `/api/projects/${projectId}/renders`, projectId, { render: relPath });
async function postChat(projectId: string, body: unknown): Promise<Response> {
  const { POST } = await chatRoute;
  return POST(json("POST", `/api/projects/${projectId}/chat`, body), { params: Promise.resolve({ id: projectId }) });
}
async function turnEnded(projectId: string) {
  for (let waited = 0; agent.isAgentRunning(projectId); waited += 10) {
    if (waited > 20_000) throw new Error("the turn did not end");
    await pause(10);
  }
}
async function assertRefused(response: Response, what: string, status?: number) {
  if (status !== undefined) assert.equal(response.status, status, `${what}: status`);
  else assert.ok(response.status >= 400 && response.status < 500, `${what}: refused with a 4xx status, not ${response.status}`);
  const body = (await response.json()) as { error?: unknown };
  assert.equal(typeof body.error, "string", `${what}: the answer says why`);
  assert.ok(String(body.error).trim().length > 10, `${what}: the answer says why in a sentence`);
}
const decision = (view: View) => [view.review, view.reviewNote];
function viewsEvents(projectId: string) {
  const seen: { type: string; views?: View[] }[] = [];
  const stop = core.subscribe(projectId, (event) => seen.push(event as { type: string; views?: View[] }));
  return { stop, events: () => seen.filter((event) => event.type === "views.updated") };
}

// =============================================================================================
// 1. Choosing another version sets the view back to "to review".
// =============================================================================================

test('use this version: choosing another version of an approved view sets it back to "to review", and open pages are told', async () => {
  const { projectId, view, streetVersions } = await project();
  shot.setViewReview(view("Street side").id, { review: "approved" });
  const watch = viewsEvents(projectId);
  try {
    const response = await useVersion(projectId, streetVersions[0]!.relPath);
    assert.equal(response.status, 200, await response.clone().text());
  } finally {
    watch.stop();
  }
  assert.deepEqual(decision(view("Street side")), [null, ""]);
  const told = watch.events().at(-1)?.views?.find((candidate) => candidate.id === view("Street side").id);
  assert.ok(told, "open pages are told the list (views.updated)");
  assert.equal(told.review, null);
});

test('use this version: choosing another version of a view that needs changes sets it back to "to review" and its note is gone', async () => {
  const { projectId, view, streetVersions } = await project();
  await useVersion(projectId, streetVersions[1]!.relPath);
  shot.setViewReview(view("Street side").id, { review: "needs-changes", note: NOTE });
  const response = await useVersion(projectId, streetVersions[2]!.relPath);
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(decision(view("Street side")), [null, ""]);
});

test("use this version: choosing the version that is already chosen changes nothing, whether it is marked or is the newest", async () => {
  const { projectId, view, streetVersions, aboveVersion } = await project();
  // The view from above has one version and none marked: it is the chosen one.
  shot.setViewReview(view("From above").id, { review: "approved" });
  assert.equal((await useVersion(projectId, aboveVersion.relPath)).status, 200);
  assert.deepEqual(decision(view("From above")), ["approved", ""], "choosing the newest, already chosen, version");

  // The street side's second version is marked as chosen, then chosen again.
  await useVersion(projectId, streetVersions[1]!.relPath);
  shot.setViewReview(view("Street side").id, { review: "needs-changes", note: NOTE });
  assert.equal((await useVersion(projectId, streetVersions[1]!.relPath)).status, 200);
  assert.deepEqual(decision(view("Street side")), ["needs-changes", NOTE], "choosing the version already marked");
});

test("use this version: choosing a version of one view leaves the other views' decisions as they were", async () => {
  const { projectId, view, streetVersions } = await project();
  shot.setViewReview(view("From above").id, { review: "approved" });
  await useVersion(projectId, streetVersions[0]!.relPath);
  assert.deepEqual(decision(view("From above")), ["approved", ""]);
});

test('use this version: the agent choosing another version (set_final_render) sets an approved view back to "to review"', async () => {
  const { projectId, view, streetVersions } = await project();
  // The assistant may only choose a render that was checked against its source (issue #112); this one was, without findings.
  core.updateArtifactMeta(streetVersions[0]!.id, { check: { findings: [] } });
  shot.setViewReview(view("Street side").id, { review: "approved" });
  scriptNextTurn([{
    type: "assistant",
    parent_tool_use_id: null,
    session_id: "stub",
    message: {
      id: "msg-set-final", role: "assistant", usage: { input_tokens: 0, output_tokens: 0 },
      content: [{ type: "tool_use", id: "tool-set-final", name: "mcp__renderism__set_final_render", input: { render: streetVersions[0]!.relPath, caveats: "", notes: [] } }],
    },
  }], { runTools: true });
  const response = await postChat(projectId, { text: "Use the first version of the street side." });
  assert.equal(response.status, 202, await response.clone().text());
  await turnEnded(projectId);
  assert.deepEqual(core.listMessages(projectId).filter((m) => m.role === "tool").map((m) => m.data.status), ["done"], "the tool ran");
  assert.deepEqual(decision(view("Street side")), [null, ""]);
});

test("use this version (direct): setFinalRender of another version sets the view back to review; of the chosen one, changes nothing", async () => {
  const { projectId, view, streetVersions } = await project();
  shot.setViewReview(view("Street side").id, { review: "approved" });
  render.setFinalRender(projectId, streetVersions[2]!.relPath);
  assert.deepEqual(decision(view("Street side")), ["approved", ""], "the newest was already the chosen one");
  render.setFinalRender(projectId, streetVersions[0]!.relPath);
  assert.deepEqual(decision(view("Street side")), [null, ""]);
});

// =============================================================================================
// 2. Approve says which render it approves.
// =============================================================================================

test("approve: approving with the view's chosen render named is stored", async () => {
  const { projectId, view, streetVersions } = await project();
  await useVersion(projectId, streetVersions[1]!.relPath);
  const response = await approveView(view("Street side").id, { review: "approved", render: streetVersions[1]!.relPath });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(decision(view("Street side")), ["approved", ""]);
});

test("approve: a render that is not the view's chosen one is refused with 409 and a sentence, and nothing changes", async () => {
  const { projectId, view, streetVersions, aboveVersion } = await project();
  const street = view("Street side");
  for (const [what, relPath] of [
    ["an older version", streetVersions[0]!.relPath],
    ["another view's render", aboveVersion.relPath],
    ["a file that is no render", "renders/ffffffff.png"],
  ] as const) {
    await assertRefused(await approveView(street.id, { review: "approved", render: relPath }), what, 409);
  }
  // A version chosen just before: the page still shows the one chosen until then.
  await useVersion(projectId, streetVersions[0]!.relPath);
  await assertRefused(await approveView(street.id, { review: "approved", render: streetVersions[2]!.relPath }), "a version that is no longer the chosen one", 409);
  assert.deepEqual(decision(view("Street side")), [null, ""]);
});

test("approve: an approval that does not name the render is refused, and nothing changes", async () => {
  const { view } = await project();
  await assertRefused(await approveView(view("Street side").id, { review: "approved" }), "no render named");
  assert.deepEqual(decision(view("Street side")), [null, ""]);
});

// =============================================================================================
// 3. "Needs changes" on a view left out of the renders is refused.
// =============================================================================================

test("needs changes: a view left out of the renders is refused with a sentence; no turn starts and nothing is stored", async () => {
  const { projectId, view } = await project();
  shot.updateView(view("From above").id, { included: false });
  const calls = agentCalls().length;
  const messages = core.listMessages(projectId).length;
  await assertRefused(await postChat(projectId, { text: NOTE, needsChanges: { view: view("From above").id } }), "a view left out");
  await turnEnded(projectId);
  assert.equal(agentCalls().length, calls, "no turn was sent to the agent");
  assert.equal(core.listMessages(projectId).length, messages, "nothing was stored");
  assert.deepEqual(decision(view("From above")), [null, ""]);
});

// =============================================================================================
// 4. Refused because the agent is already working: the decision stays.
// =============================================================================================

test("needs changes (regression guard): refused because the assistant is already working, the view keeps its decision", async () => {
  const { projectId, view } = await project();
  shot.setViewReview(view("Street side").id, { review: "approved" });
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  scriptNextTurn([], { runTools: true, beforeTools: () => held });
  assert.equal((await postChat(projectId, { text: "Look at the views." })).status, 202);
  try {
    assert.equal(agent.isAgentRunning(projectId), true, "a turn is running");
    const response = await postChat(projectId, { text: NOTE, needsChanges: { view: view("Street side").id } });
    assert.ok(response.status >= 400 && response.status < 500, `refused with a 4xx status, not ${response.status}`);
    assert.deepEqual(decision(view("Street side")), ["approved", ""]);
  } finally {
    release();
    await turnEnded(projectId);
  }
  assert.deepEqual(decision(view("Street side")), ["approved", ""]);
});
