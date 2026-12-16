// Issue #115 (W25 · Sun control for uploaded images): how the page saves the light of the sun and starts the renders.
// The contract of the sun is in packages/core/test/support/sun.ts.
//
//   PUT /api/projects/<id>/sun   { light }
//     200 { project }: project.sun has this light, now the user's; direction, height and why are as before.
//     Renders nothing, costs nothing.
//     400 { error } for a light that is not valid, and for a request with another direction, height or
//     explanation, with or without a light: those are read from the views and cannot be changed here.
//     409 { error } while there is no sun, and while the assistant works on the project: the renders of one
//     run have one sun.
//   POST /api/projects/<id>/chat { text, newSun: { views: <view ids>[] } }
//     202: an assistant's turn that renders these views with the stored sun, and no other view: the task
//     names them, and a render_view call for another view is refused in that turn. The browser test's
//     stand-in agent renders each of them once.
//     A check of another view's render and choosing one are refused as well, and so are a change to the sun,
//     to a scene or a look that is written, and to the shot list. A scene or a look that is still empty may
//     be written, and nothing is rendered while there is no scene (the description of the building): the
//     stand-in agent writes it first. The list of changes the user drew is asked about only while there are
//     marks without a confirmed list.
//     4xx { error } and no turn: no view chosen, a view that is not in this project or is left out, no sun set.
//   POST /api/projects/<id>/chat { text, findSides: true }
//     202: an assistant's turn that works out the sides of the building. It renders and checks nothing,
//     and saves the sides, the view map and the sun only. The stand-in agent saves the sides and a sun
//     with an explanation.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { mark, marksOf } from "../../../packages/core/test/support/marks.ts";
import { sidesOf, storedSun, sun, sunOf, sunRead, type StoredSun } from "../../../packages/core/test/support/sun.ts";
import { answerChecks } from "../../../packages/agent/test/support/checker-service.ts";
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
const marks = marksOf(core);
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const bytes: Buffer = await sharp({ create: { width: 1480, height: 740, channels: 3, background: "#b8a999" } }).jpeg().toBuffer();
const png: Buffer = await sharp(bytes).resize(1426, 713, { fit: "fill" }).png().toBuffer();
/** Three views. `known`: the sides of the building are; `described`: the brief says what the building is made of. */
function project({ known = true, described = true } = {}) {
  const { id } = core.createProject({ title: "Sun" });
  if (described) core.updateProject(id, { briefScene: "Pale lime plaster." });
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

// --- Choosing the light -----------------------------------------------------------------------------

test("choosing a light stores it as the user's, keeps the rest of the sun, and makes no render job, no ledger row and no turn", async () => {
  const { id } = project();
  api.setSun(id, sunRead(30, { height: 65 }));
  const calls = agentCalls().length;
  for (const light of ["soft", "overcast", "clear"] as const) {
    const { status, body } = await put(id, { light });
    assert.equal(status, 200, body.error);
    const now = storedSun(30, { height: 65, light, lightBy: "user" });
    assert.deepEqual(body.project?.sun, now);
    assert.deepEqual(await sunIn(id), now);
  }
  assert.deepEqual([core.listJobs(id), core.listArtifacts(id), core.listMessages(id)], [[], [], []]);
  assert.equal(core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === id).length, 0);
  assert.equal(agentCalls().length, calls);
});

test("a request that changes the direction, the height or the explanation is refused with a sentence and changes nothing, also the light it brings", async () => {
  const { id } = project();
  api.setSun(id, sunRead(30));
  for (const body of [sun(200, { light: "soft" }), { ...sun(30, { light: "soft" }), height: 60 }, { direction: 200 }, { height: 60 }, { light: "soft", direction: 200 }, { light: "soft", height: 60 }, { light: "soft", why: "Because." }]) {
    const { status, body: answer } = await put(id, body);
    assert.equal(status, 400, JSON.stringify(body));
    assert.ok((answer.error ?? "").length > 10);
    assert.deepEqual(await sunIn(id), storedSun(30), JSON.stringify(body));
  }
});

test("a light that is not valid, one before there is a sun, and one from another website are refused, and nothing is stored", async () => {
  const made = project();
  const early = await put(made.id, { light: "soft" });
  assert.equal(early.status, 409);
  assert.ok((early.body.error ?? "").length > 10);
  assert.equal(await sunIn(made.id), null);
  api.setSun(made.id, sunRead(0));
  for (const body of [{ light: "night" }, { light: null }, {}, null]) {
    const { status, body: answer } = await put(made.id, body);
    assert.equal(status, 400, JSON.stringify(body));
    assert.ok(answer.error?.trim());
  }
  assert.equal((await put(made.id, { light: "soft" }, { origin: "https://elsewhere.example" })).status, 403);
  assert.deepEqual(await sunIn(made.id), storedSun(0));
});

test("an open page shows the sun the assistant read, and the light that was chosen on another page", async () => {
  const { id } = project();
  let page = JSON.parse(JSON.stringify({ ...projectState(core.requireProject(id)), streaming: {}, connected: true })) as ReturnType<typeof reduce>;
  const stop = core.subscribe(id, (event) => void (page = reduce(page, JSON.parse(JSON.stringify(event)) as typeof event)));
  const shown = () => (page.project as unknown as { sun: StoredSun | null }).sun;
  api.setSun(id, sunRead(90));
  assert.deepEqual(shown(), storedSun(90));
  await put(id, { light: "soft" });
  stop();
  assert.deepEqual(shown(), storedSun(90, { light: "soft", lightBy: "user" }));
});

// --- Starting the renders ----------------------------------------------------------------------------

for (const chosen of [["front"], ["front", "corner"]] as ("front" | "corner")[][]) {
  test(`the start button's turn renders the ${chosen.length} chosen ${chosen.length === 1 ? "view" : "views"} and is refused any other`, async () => {
    const made = project();
    api.setSun(made.id, sunRead(45));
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

test("the stand-in agent makes one new version for each chosen view, with the light the user chose, and the older versions stay", async () => {
  process.env.ANTHROPIC_API_KEY = "";
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  try {
    const made = project();
    await agent.startAgentTurn(made.id, "Make photoreal renders of my 3 uploaded views.").done;
    const older = core.listArtifactsOfKind(made.id, "render").map((artifact) => artifact.id);
    const light = (await sunIn(made.id))?.light === "overcast" ? "soft" : "overcast";
    assert.equal((await put(made.id, { light })).status, 200);
    const response = await start(made.id, [made.back.id]);
    assert.equal(response.status, 202, await response.text());
    await turnEnded(made.id);
    const now = core.listArtifactsOfKind(made.id, "render");
    assert.deepEqual(older.filter((id) => !now.some((artifact) => artifact.id === id)), [], "the older versions");
    const added = now.filter((artifact) => !older.includes(artifact.id));
    assert.deepEqual(added.map((artifact) => [artifact.meta.source, (artifact.meta.sun as { light: string }).light]), [[made.back.relPath, light]]);
  } finally {
    process.env.ANTHROPIC_API_KEY = PLACEHOLDER;
    delete process.env.RENDERISM_STUB_AGENT;
    delete process.env.RENDERISM_STUB_IMAGE_MODEL;
  }
});

test("renders with a new sun are refused, and no turn starts, for no view, a view of another project, one that is left out, and before a sun is set", async () => {
  const made = project();
  const other = project();
  api.setSun(made.id, sunRead(0));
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

// --- What these turns may do ---------------------------------------------------------------------------

const findSides = (id: string) => POST(requestOf("POST", { text: "Work out the sides of the building.", findSides: true }), { params: Promise.resolve({ id }) });
const stubbedImages = () => render.registerRenderJobs({ generate: async () => ({ png, seconds: 1, usage: null }) });
const renderInput = (source: string) => ({ source, view_notes: "", style_references: [], samples: [], label: "" });
let toolCalls = 0;
/** Script the next turn's model to call these tools one after the other, each in a reply of its own. */
function nextTurnCalls(calls: [tool: string, input: object][], beforeTools: () => void | Promise<void> = stubbedImages) {
  scriptNextTurn(calls.map(([name, input]) => {
    const n = (toolCalls += 1);
    const content = [{ type: "tool_use", id: `call-${n}`, name: `mcp__renderism__${name}`, input }];
    return { type: "assistant", parent_tool_use_id: null, session_id: "stub", message: { id: `reply-${n}`, role: "assistant", usage: { input_tokens: 0, output_tokens: 0 }, content } };
  }), { runTools: true, beforeTools });
}
/** How each call of a tool ended, in order. */
const endings = (id: string, tool: string) => core.listMessages(id).filter((message) => message.kind === "tool" && message.data.name === tool).map((message) => message.data.status);
const paidRows = (id: string) => core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === id && (row.kind === "render" || row.kind === "check")).length;
/** Runs with the checker's service answered from the test, and puts back what that replaces. */
async function withChecker(run: (requests: unknown[]) => Promise<void>) {
  const { fetch } = globalThis;
  try {
    await run(answerChecks([]));
  } finally {
    globalThis.fetch = fetch;
    process.env.ANTHROPIC_API_KEY = PLACEHOLDER;
  }
}
const BRIEF = { briefScene: "Pale lime plaster.", briefLook: "Quiet and warm.", briefViews: "Two cameras." };
const briefOf = (id: string) => {
  const { briefScene, briefLook, briefViews } = core.requireProject(id);
  return { briefScene, briefLook, briefViews };
};

test("the turn that finds the sides makes no render and no check, and saves the sides, the view map and the sun only", async () => {
  await withChecker(async (checks) => {
    const made = project({ known: false });
    core.updateProject(made.id, BRIEF);
    stubbedImages();
    const { relPath } = await render.renderView(made.id, { source: made.front.relPath });
    const [renders, paid] = [renderedFiles(made.id).length, paidRows(made.id)];
    const { sides, cameras } = sidesOf(made.front.relPath, made.back.relPath, made.corner.relPath);
    nextTurnCalls([
      ["render_view", renderInput(made.back.relPath)], ["check_render", { render: relPath }],
      ["set_brief", { look: "Another look." }], ["set_brief", { scene: "Another building.", views: "Another map." }],
      ["set_brief", { sides: { sides, cameras }, views: "The new map.", sun: sunRead(45) }],
    ]);
    const response = await findSides(made.id);
    assert.equal(response.status, 202, await response.text());
    await turnEnded(made.id);

    assert.deepEqual([endings(made.id, "render_view"), endings(made.id, "check_render"), endings(made.id, "set_brief")], [["error"], ["error"], ["error", "error", "done"]]);
    assert.deepEqual([renderedFiles(made.id).length, paidRows(made.id), checks.length], [renders, paid, 0]);
    assert.deepEqual(briefOf(made.id), { ...BRIEF, briefViews: "The new map." });
    const now = core.requireProject(made.id) as unknown as { sides: { sides: unknown }; sun: StoredSun };
    assert.deepEqual([now.sides.sides, now.sun], [sides, storedSun(45)]);
  });
});

test("the turn that finds the sides does not choose another version of a view", async () => {
  const made = project({ known: false });
  stubbedImages();
  const { relPath: older } = await render.renderView(made.id, { source: made.front.relPath });
  const { relPath: newer } = await render.renderView(made.id, { source: made.front.relPath });
  core.updateArtifactMeta(core.getArtifactByPath(made.id, older)!.id, { check: { findings: [] } });
  render.setFinalRender(made.id, newer);
  nextTurnCalls([["set_final_render", { render: older, caveats: "", notes: [] }]]);
  await findSides(made.id);
  await turnEnded(made.id);
  assert.deepEqual(endings(made.id, "set_final_render"), ["error"]);
  assert.equal(core.getArtifactByPath(made.id, newer)!.meta.final, true);
});

test("the turn that finds the sides does not rename the user's views", async () => {
  const made = project({ known: false });
  nextTurnCalls([["set_shot_list", { views: [{ view: made.front.relPath, name: "Another name" }] }]]);
  await findSides(made.id);
  await turnEnded(made.id);
  assert.deepEqual(endings(made.id, "set_shot_list"), ["error"]);
  assert.equal(core.getView(made.front.id)!.name, made.front.name);
});

test("the stand-in agent finds the sides of every view and a sun with an explanation, and renders nothing", async () => {
  process.env.ANTHROPIC_API_KEY = "";
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  try {
    const made = project({ known: false });
    const response = await findSides(made.id);
    assert.equal(response.status, 202, await response.text());
    await turnEnded(made.id);
    const { sides } = core.requireProject(made.id) as unknown as { sides: { cameras: { view: string }[] } | null };
    assert.deepEqual(sides?.cameras.map((camera) => camera.view).sort(), [made.front, made.back, made.corner].map((view) => view.relPath).sort());
    assert.deepEqual([core.listJobs(made.id), core.listArtifacts(made.id)], [[], []]);
    const found = await sunIn(made.id);
    assert.ok(found && found.why.trim().length > 10, "a sun and why");
    assert.equal(found.lightBy, "assistant");
    assert.equal((await put(made.id, { light: "soft" })).status, 200, "now the light can be chosen");
  } finally {
    process.env.ANTHROPIC_API_KEY = PLACEHOLDER;
    delete process.env.RENDERISM_STUB_AGENT;
    delete process.env.RENDERISM_STUB_IMAGE_MODEL;
  }
});

test("the start button's turn checks renders of the chosen views only", async () => {
  await withChecker(async (checks) => {
    const made = project();
    api.setSun(made.id, sunRead(45));
    stubbedImages();
    const front = await render.renderView(made.id, { source: made.front.relPath });
    const back = await render.renderView(made.id, { source: made.back.relPath });
    nextTurnCalls([["check_render", { render: back.relPath }], ["check_render", { render: front.relPath }]]);
    const response = await start(made.id, [made.front.id]);
    assert.equal(response.status, 202, await response.text());
    await turnEnded(made.id);
    assert.deepEqual(endings(made.id, "check_render"), ["error", "done"]);
    assert.equal(checks.length, 1, "one check was paid for");
    assert.equal(core.getArtifactByPath(made.id, back.relPath)!.meta.check, undefined);
    assert.ok(core.getArtifactByPath(made.id, front.relPath)!.meta.check);
  });
});

test("the start button's turn cannot rewrite the scene, the look or the sun", async () => {
  const made = project();
  core.updateProject(made.id, BRIEF);
  api.setSun(made.id, sunRead(45));
  nextTurnCalls([["set_brief", { scene: "Another building." }], ["set_brief", { look: "Another look." }], ["set_brief", { sun: sunRead(200) }]]);
  const response = await start(made.id, [made.front.id]);
  assert.equal(response.status, 202, await response.text());
  await turnEnded(made.id);
  assert.deepEqual(endings(made.id, "set_brief"), ["error", "error", "error"]);
  assert.deepEqual(briefOf(made.id), BRIEF);
  assert.deepEqual(await sunIn(made.id), storedSun(45));
});

test("while the assistant works the light cannot be changed: refused with a sentence, nothing is stored, and all renders of the run have one sun", async () => {
  const made = project();
  api.setSun(made.id, sunRead(45));
  let letGo = () => {};
  const held = new Promise<void>((done) => (letGo = done));
  nextTurnCalls([["render_view", renderInput(made.front.relPath)], ["render_view", renderInput(made.back.relPath)]], async () => {
    stubbedImages();
    await held;
  });
  try {
    const response = await start(made.id, [made.front.id, made.back.id]);
    assert.equal(response.status, 202, await response.text());
    const { status, body } = await put(made.id, { light: "overcast" });
    assert.equal(status, 409);
    assert.ok((body.error ?? "").length > 10);
    assert.deepEqual(await sunIn(made.id), storedSun(45));
  } finally {
    letGo();
    await turnEnded(made.id);
  }
  assert.deepEqual(core.listArtifactsOfKind(made.id, "render").map((artifact) => (artifact.meta.sun as { light: string }).light), ["clear", "clear"]);
  assert.equal((await put(made.id, { light: "overcast" })).status, 200, "once it has finished the light can be chosen");
});

// --- A project without a brief -----------------------------------------------------------------------------

test("the start button's turn renders nothing while the building is not described, and the assistant may write the parts of the brief that are empty, once", async () => {
  const made = project({ described: false });
  api.setSun(made.id, sunRead(45));
  const renderFront: [string, object] = ["render_view", renderInput(made.front.relPath)];
  nextTurnCalls([
    renderFront, ["set_brief", { look: "Quiet and warm." }], renderFront,
    ["set_brief", { scene: "Pale lime plaster." }], renderFront,
    ["set_brief", { scene: "Another building." }], ["set_brief", { look: "Another look." }],
  ]);
  const response = await start(made.id, [made.front.id]);
  assert.equal(response.status, 202, await response.text());
  await turnEnded(made.id);
  assert.deepEqual(endings(made.id, "render_view"), ["error", "error", "done"], "only once the building is described");
  assert.deepEqual([renderedFiles(made.id), paidRows(made.id)], [[made.front.relPath], 1]);
  assert.deepEqual(endings(made.id, "set_brief"), ["done", "done", "error", "error"]);
  const { briefScene, briefLook } = briefOf(made.id);
  assert.deepEqual([briefScene, briefLook], ["Pale lime plaster.", "Quiet and warm."]);
});

test("with a described building and no look, the start button's turn lets the assistant write the look and keeps the scene", async () => {
  const made = project();
  api.setSun(made.id, sunRead(45));
  nextTurnCalls([["set_brief", { scene: "Another building." }], ["set_brief", { look: "Quiet and warm." }]]);
  await start(made.id, [made.front.id]);
  await turnEnded(made.id);
  assert.deepEqual(endings(made.id, "set_brief"), ["error", "done"]);
  const { briefScene, briefLook } = briefOf(made.id);
  assert.deepEqual([briefScene, briefLook], ["Pale lime plaster.", "Quiet and warm."]);
});

test("the start button's task tells the assistant when the brief has to be written first", async () => {
  const taskOf = async (brief: object) => {
    const made = project({ described: false });
    core.updateProject(made.id, brief);
    api.setSun(made.id, sunRead(45));
    await start(made.id, [made.front.id]);
    await turnEnded(made.id);
    return (agentCalls().at(-1)!.prompt.split("</project_state>")[1] ?? "").replaceAll(made.front.relPath, "the view");
  };
  const [written, empty] = [await taskOf(BRIEF), await taskOf({})];
  assert.notEqual(empty, written);
  assert.match(empty, /\bscene\b/);
});

for (const [what, scene] of [["without a brief", ""], ["with a described building", "Pale lime plaster."]] as const) {
  test(`the stand-in agent, in a project ${what}: the sides and the sun, then the light, then one render of each view with the building described`, async () => {
    process.env.ANTHROPIC_API_KEY = "";
    process.env.RENDERISM_STUB_AGENT = "1";
    process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
    try {
      const made = project({ known: false, described: false });
      core.updateProject(made.id, { briefScene: scene });
      await findSides(made.id);
      await turnEnded(made.id);
      assert.equal((await put(made.id, { light: "soft" })).status, 200);
      const all = [made.front, made.back, made.corner];
      const response = await start(made.id, all.map((view) => view.id));
      assert.equal(response.status, 202, await response.text());
      await turnEnded(made.id);
      assert.deepEqual(renderedFiles(made.id).sort(), all.map((view) => view.relPath).sort());
      const { briefScene } = briefOf(made.id);
      if (scene) assert.equal(briefScene, scene, "what is written stays");
      assert.ok(briefScene.length > 0, "the building is described");
      for (const { relPath } of core.listArtifactsOfKind(made.id, "render")) {
        assert.ok(readFileSync(core.resolveInProject(made.id, render.requestFilePath(relPath)), "utf8").includes(briefScene), "and every request has it");
      }
    } finally {
      process.env.ANTHROPIC_API_KEY = PLACEHOLDER;
      delete process.env.RENDERISM_STUB_AGENT;
      delete process.env.RENDERISM_STUB_IMAGE_MODEL;
    }
  });
}

// --- The other tools in the start button's turn ---------------------------------------------------------------

test("the start button's turn chooses a version of the chosen views only, and leaves the shot list as it is", async () => {
  const made = project();
  stubbedImages();
  const older: string[] = [];
  for (const view of [made.front, made.back]) {
    const { relPath } = await render.renderView(made.id, { source: view.relPath });
    core.updateArtifactMeta(core.getArtifactByPath(made.id, relPath)!.id, { check: { findings: [] } });
    older.push(relPath);
  }
  api.setSun(made.id, sunRead(45));
  const [front, back] = older;
  nextTurnCalls([
    ["set_final_render", { render: back, caveats: "", notes: [] }], ["set_final_render", { render: front, caveats: "", notes: [] }],
    ["set_shot_list", { views: [{ view: made.front.relPath, name: "Another name" }] }],
  ]);
  await start(made.id, [made.front.id]);
  await turnEnded(made.id);
  assert.deepEqual([endings(made.id, "set_final_render"), endings(made.id, "set_shot_list")], [["error", "done"], ["error"]]);
  assert.deepEqual([front, back].map((relPath) => core.getArtifactByPath(made.id, relPath!)!.meta.final), [true, false]);
  assert.equal(core.getView(made.front.id)!.name, made.front.name);
});

for (const confirmed of [false, true]) {
  test(`the start button's turn ${confirmed ? "does not ask again about changes the user has confirmed" : "asks about the changes the user drew while they are not confirmed, then renders"}`, async () => {
    const made = project();
    api.setSun(made.id, sunRead(45));
    marks.setViewMarks(made.front.id, [mark("path", "line", [[0.3, 0.9], [0.5, 0.6]])]);
    if (confirmed) marks.confirmRequestedChanges(marks.setRequestedChanges(made.id, [{ marks: ["path"], what: "a stone path" }]).id);
    const before = marks.requestedChanges(made.id);
    nextTurnCalls([["set_requested_changes", { changes: [{ marks: ["path"], what: "a gravel path", also_in: [] }] }], ["render_view", renderInput(made.front.relPath)]]);
    await start(made.id, [made.front.id]);
    const pending = () => core.listApprovals(made.id).find((approval) => approval.status === "pending");
    while (agent.isAgentRunning(made.id) && !pending()) await new Promise((done) => setTimeout(done, 10));
    const asked = pending();
    if (asked) core.resolveApproval(asked.id, "approved");
    await turnEnded(made.id);
    assert.equal(asked !== undefined, !confirmed);
    const list = marks.requestedChanges(made.id)!;
    if (confirmed) assert.deepEqual(list, before);
    assert.deepEqual([list.confirmed, list.changes[0]!.what], [true, confirmed ? "a stone path" : "a gravel path"]);
    assert.deepEqual(endings(made.id, "render_view"), ["done"]);
  });
}
