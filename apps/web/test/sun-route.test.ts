// Issue #115 (W25 · Sun control for uploaded images): how the page saves the sun and starts the renders.
// The contract of the sun is in packages/core/test/support/sun.ts.
//
//   PUT /api/projects/<id>/sun   { direction, height, light }
//     200 { project }: project.sun is this sun, set by the user. Renders nothing, costs nothing.
//     400 { error } for a sun that is not valid, 409 { error } while the sides of the building are not known.
//   POST /api/projects/<id>/chat { text, newSun: { views: <view ids>[] } }
//     202: an assistant's turn that renders these views with the stored sun, and no other view: the task
//     names them, and a render_view call for another view is refused in that turn. The browser test's
//     stand-in agent renders each of them once.
//     4xx { error } and no turn: no view chosen, a view that is not in this project or is left out, no sun set.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { sidesOf, sun, sunOf, type StoredSun } from "../../../packages/core/test/support/sun.ts";
import { agentCalls, scriptNextTurn } from "./support/route-loader.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-sun-route-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
const PLACEHOLDER = "unit-test-placeholder-the-sdk-is-replaced";
process.env.ANTHROPIC_API_KEY = PLACEHOLDER;
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const sharp: any = createRequire(new URL("../../../packages/render/package.json", import.meta.url))("sharp");
const core = await import("@renderism/core");
const agent = await import("@renderism/agent");
const render = await import("@renderism/render");
const { POST } = await import("../app/api/projects/[id]/chat/route.ts");
const stateRoute = await import("../app/api/projects/[id]/state/route.ts");
const { projectState } = await import("../lib/state.ts");
const { reduce } = await import("../lib/store.ts");
const api = sunOf(core);
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const bytes: Buffer = await sharp({ create: { width: 1480, height: 740, channels: 3, background: "#b8a999" } }).jpeg().toBuffer();
const png: Buffer = await sharp(bytes).resize(1426, 713, { fit: "fill" }).png().toBuffer();
function project({ known = true } = {}) {
  const { id } = core.createProject({ title: "Sun" });
  for (const filename of ["main-entrance.jpg", "terrace.jpg", "driveway.jpg"]) core.saveInput(id, { filename, mime: "image/jpeg", bytes, kind: "snapshot", size: { width: 1480, height: 740 } });
  const [front, back, corner] = core.listViews(id);
  if (known) api.setSides(id, sidesOf(front!.relPath, back!.relPath, corner!.relPath));
  return { id, front: front!, back: back!, corner: corner! };
}

type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
const requestOf = (method: string, body: unknown, headers = {}) => new Request("http://localhost:3100/api/x", { method, body: JSON.stringify(body), headers: { host: "localhost:3100", ...headers } });
async function put(id: string, body: unknown, headers = {}) {
  const routeFile = "../app/api/projects/[id]/sun/route.ts";
  const { PUT } = (await import(routeFile)) as { PUT: Handler };
  const response = await PUT(requestOf("PUT", body, headers), { params: Promise.resolve({ id }) });
  return { status: response.status, body: (await response.json()) as { project?: { sun: StoredSun }; error?: string } };
}
const sunIn = async (id: string) => ((await (await stateRoute.GET(new Request("http://localhost:3100/"), { params: Promise.resolve({ id }) })).json()) as { project: { sun: StoredSun | null } }).project.sun;
const start = (id: string, views: string[]) => POST(requestOf("POST", { text: "Render again with the new sun.", newSun: { views } }), { params: Promise.resolve({ id }) });
async function turnEnded(id: string) {
  for (let waited = 0; agent.isAgentRunning(id); waited += 10) {
    if (waited > 20_000) throw new Error("the turn did not end");
    await new Promise((done) => setTimeout(done, 10));
  }
}
const renderedFiles = (id: string) => core.listArtifactsOfKind(id, "render").map((artifact) => artifact.meta.source);

// --- Moving the control -----------------------------------------------------------------------------

test("moving the control stores the sun as the user's and makes no render job, no ledger row and no turn", async () => {
  const { id } = project();
  const calls = agentCalls().length;
  for (const moved of [sun(30), sun(60, { height: 65 }), sun(60, { height: 65, light: "overcast" })]) {
    const { status, body } = await put(id, moved);
    assert.equal(status, 200, body.error);
    assert.deepEqual(body.project?.sun, { ...moved, by: "user" });
    assert.deepEqual(await sunIn(id), { ...moved, by: "user" });
  }
  assert.deepEqual([core.listJobs(id), core.listArtifacts(id), core.listMessages(id)], [[], [], []]);
  assert.equal(core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === id).length, 0);
  assert.equal(agentCalls().length, calls);
});

test("a sun that is not valid, one before the sides of the building are known, and one from another website are refused, and nothing is stored", async () => {
  const made = project();
  for (const body of [{ ...sun(0), direction: 400 }, { ...sun(0), height: -5 }, { ...sun(0), light: "night" }, { direction: 0 }, {}]) {
    const { status, body: answer } = await put(made.id, body);
    assert.equal(status, 400, JSON.stringify(body));
    assert.ok(answer.error?.trim());
  }
  assert.equal((await put(made.id, sun(0), { origin: "https://elsewhere.example" })).status, 403);
  const unknown = project({ known: false });
  const early = await put(unknown.id, sun(0));
  assert.equal(early.status, 409);
  assert.ok((early.body.error ?? "").length > 10);
  assert.deepEqual([await sunIn(made.id), await sunIn(unknown.id)], [null, null]);
});

test("an open page shows the sun that was set on another page, or by the assistant", async () => {
  const { id } = project();
  let page = JSON.parse(JSON.stringify({ ...projectState(core.requireProject(id)), streaming: {}, connected: true })) as ReturnType<typeof reduce>;
  const stop = core.subscribe(id, (event) => void (page = reduce(page, JSON.parse(JSON.stringify(event)) as typeof event)));
  const shown = () => (page.project as unknown as { sun: StoredSun | null }).sun;
  api.setSun(id, sun(90), "assistant");
  assert.deepEqual(shown(), { ...sun(90), by: "assistant" });
  await put(id, sun(200));
  stop();
  assert.deepEqual(shown(), { ...sun(200), by: "user" });
});

// --- Starting the renders ----------------------------------------------------------------------------

for (const chosen of [["front"], ["front", "corner"]] as ("front" | "corner")[][]) {
  test(`the start button's turn renders the ${chosen.length} chosen ${chosen.length === 1 ? "view" : "views"} and is refused any other`, async () => {
    const made = project();
    api.setSun(made.id, sun(45));
    const all = [made.front, made.back, made.corner];
    const content = all.map((view, i) => ({ type: "tool_use", id: `tool-${i}-${view.id}`, name: "mcp__renderism__render_view", input: { source: view.relPath, view_notes: "", style_references: [], samples: [], label: "" } }));
    scriptNextTurn([{ type: "assistant", parent_tool_use_id: null, session_id: "stub", message: { id: `msg-${made.id}`, role: "assistant", usage: { input_tokens: 0, output_tokens: 0 }, content } }], {
      runTools: true, beforeTools: () => render.registerRenderJobs({ generate: async () => ({ png, seconds: 1, usage: null }) }),
    });
    const response = await start(made.id, chosen.map((name) => made[name].id));
    assert.equal(response.status, 202, await response.text());
    await turnEnded(made.id);

    assert.deepEqual(renderedFiles(made.id).sort(), chosen.map((name) => made[name].relPath).sort());
    const task = agentCalls().at(-1)!.prompt.split("</project_state>")[1] ?? "";
    for (const view of all) assert.equal(task.includes(view.name), chosen.some((name) => made[name].id === view.id), `${view.name} in: ${task}`);
  });
}

test("the stand-in agent makes one new version for each chosen view, with the new sun, and the older versions stay", async () => {
  process.env.ANTHROPIC_API_KEY = "";
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  try {
    const made = project();
    await agent.startAgentTurn(made.id, "Make photoreal renders of my 3 uploaded views.").done;
    const older = core.listArtifactsOfKind(made.id, "render").map((artifact) => artifact.id);
    assert.equal((await put(made.id, sun(200, { light: "soft" }))).status, 200);
    const response = await start(made.id, [made.back.id]);
    assert.equal(response.status, 202, await response.text());
    await turnEnded(made.id);
    const now = core.listArtifactsOfKind(made.id, "render");
    assert.deepEqual(older.filter((id) => !now.some((artifact) => artifact.id === id)), [], "the older versions");
    const added = now.filter((artifact) => !older.includes(artifact.id));
    assert.deepEqual(added.map((artifact) => [artifact.meta.source, (artifact.meta.sun as { direction: number }).direction]), [[made.back.relPath, 200]]);
  } finally {
    process.env.ANTHROPIC_API_KEY = PLACEHOLDER;
    delete process.env.RENDERISM_STUB_AGENT;
    delete process.env.RENDERISM_STUB_IMAGE_MODEL;
  }
});

test("renders with a new sun are refused, and no turn starts, for no view, a view of another project, one that is left out, and before a sun is set", async () => {
  const made = project();
  const other = project();
  api.setSun(made.id, sun(0));
  core.updateView(made.back.id, { included: false });
  for (const [id, views] of [[made.id, []], [made.id, [other.front.id]], [made.id, [made.front.id, made.back.id]], [other.id, [other.front.id]]] as [string, string[]][]) {
    const calls = agentCalls().length;
    const response = await start(id, views);
    const answer = (await response.json()) as { error?: string };
    await turnEnded(id);
    assert.ok(response.status >= 400 && response.status < 500, `${views.length} views: ${response.status}`);
    assert.ok((answer.error ?? "").length > 10);
    assert.equal(agentCalls().length, calls);
    assert.deepEqual(core.listMessages(id), []);
  }
});
