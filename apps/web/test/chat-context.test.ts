// Issue #60: "The chat route passes that context to the agent's turn and the user's own text is
// stored and shown unchanged." Tested on the route itself (app/api/projects/[id]/chat/route.ts),
// with the agent replaced at its boundary: ./support/route-loader.ts swaps the Claude Agent SDK for
// a stand-in that records the prompt it is given and ends the turn at once, at no cost.
//
// The contract of the route:
//
//   POST /api/projects/<id>/chat   { text: string, about?: { render: string } }
//
//     `about` is the chip in the composer: the render (its relPath, "renders/....png") of the view
//     and version on screen in One view. The route finds that render in the project, its view (the
//     input whose relPath is the render's meta.source) and its version number (its place among the
//     view's renders, oldest first, from 1), and adds viewContextBlock({ view: <the view's name in
//     the shot list (issue #39; "garden-side.jpg" is "Garden side" until renamed)>, version,
//     render: <the render's relPath> }) (from @renderism/agent) to what the agent's
//     turn is sent. The user's message is stored with its own text only.
//     Without `about` (the chip removed) nothing is added: the turn is sent what it was sent before.
//     A render that is not a render of this project is refused with { error } and a 4xx status;
//     no turn starts and nothing is stored.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { agentCalls } from "./support/route-loader.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-chat-context-"));
process.env.RENDERISM_DATA_DIR = dir;
// The real agent path runs (not the browser test's scripted stand-in), against the SDK's stand-in:
// a key must be present for a turn to start, and this one can reach nothing.
delete process.env.RENDERISM_STUB_AGENT;
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
const core = await import("@renderism/core");
const agent = await import("@renderism/agent");
// Loaded per test, so a route that cannot load fails each test on its own.
const chatRoute = import("../app/api/projects/[id]/chat/route.ts");
chatRoute.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const TEXT = "Make the garage door white, as in the model.";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type About = { view: string; version: number; render: string };
const viewContextBlock = (about: About | null | undefined): string => {
  const exported = agent as unknown as { viewContextBlock?: (about: About | null | undefined) => string };
  assert.equal(typeof exported.viewContextBlock, "function", "@renderism/agent exports viewContextBlock");
  return exported.viewContextBlock!(about);
};

let renderCount = 0;
/** A project with two views: the garden side with three versions, the street side with one. */
async function project() {
  const id = core.createProject({ title: "Chat about a view" }).id;
  const add = (filename: string) => core.saveInput(id, { filename, mime: "image/jpeg", bytes: JPEG, kind: "snapshot", size: { width: 1480, height: 740 } });
  const garden = add("garden-side.jpg");
  const street = add("street-side.jpg");
  const render = async (view: typeof garden) => {
    await pause(5); // each render its own moment, so the order of versions is certain
    // Unique across projects, as the render job's own names are: a path names one render of one project.
    const name = `renders/${(renderCount += 1).toString(16).padStart(8, "0")}`;
    return core.addArtifact({
      projectId: id, kind: "render", relPath: `${name}.png`, label: view.filename.replace(/\.jpg$/, ""),
      meta: { source: view.relPath, width: 1426, height: 713, web: `${name}.web.jpg` },
    });
  };
  const gardenVersions = [await render(garden), await render(garden), await render(garden)];
  const streetVersion = await render(street);
  return { id, garden, street, gardenVersions, streetVersion };
}

async function post(projectId: string, body: unknown): Promise<Response> {
  const { POST } = await chatRoute;
  const request = new Request(`http://127.0.0.1:3100/api/projects/${projectId}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", host: "127.0.0.1:3100" },
    body: JSON.stringify(body),
  });
  return POST(request, { params: Promise.resolve({ id: projectId }) });
}

/** Wait until the project's turn has ended. */
async function turnEnded(projectId: string) {
  for (let waited = 0; agent.isAgentRunning(projectId); waited += 10) {
    if (waited > 10_000) throw new Error("the turn did not end");
    await pause(10);
  }
}

/** Send a message and return what the agent's turn was sent. */
async function promptOf(projectId: string, body: unknown): Promise<string> {
  const before = agentCalls().length;
  const response = await post(projectId, body);
  assert.equal(response.status, 202, `the message is accepted: ${await response.clone().text()}`);
  await turnEnded(projectId);
  const calls = agentCalls().slice(before);
  assert.equal(calls.length, 1, "one turn was sent to the agent");
  return calls[0]!.prompt;
}

const userTexts = (projectId: string) => core.listMessages(projectId).filter((m) => m.role === "user").map((m) => m.data.text as unknown);

// ---------------------------------------------------------------------------------------------
// Criterion: the chat route passes the context to the agent's turn.
// ---------------------------------------------------------------------------------------------

test("chat route: a message sent with the chip passes the view, the version and the render's file to the agent's turn", async () => {
  const { id, gardenVersions } = await project();
  const second = gardenVersions[1]!;
  const prompt = await promptOf(id, { text: TEXT, about: { render: second.relPath } });
  const context = viewContextBlock({ view: "Garden side", version: 2, render: second.relPath });
  assert.ok(context.trim().length > 0, "viewContextBlock adds something for a view and version");
  assert.ok(prompt.includes(context), `the turn is sent the context built by viewContextBlock:\n${prompt}`);
  assert.ok(prompt.includes(TEXT), "and the user's text");
});

test("chat route: the version number counts the view's own renders, oldest first, and the view is the render's own", async () => {
  const { id, gardenVersions, streetVersion } = await project();
  for (const [render, view, version] of [
    [gardenVersions[0]!, "Garden side", 1],
    [gardenVersions[2]!, "Garden side", 3],
    [streetVersion, "Street side", 1],
  ] as const) {
    const prompt = await promptOf(id, { text: TEXT, about: { render: render.relPath } });
    const context = viewContextBlock({ view, version, render: render.relPath });
    assert.ok(prompt.includes(context), `${render.relPath} is version ${version} of ${view}:\n${prompt}`);
  }
});

// ---------------------------------------------------------------------------------------------
// Criterion: the user's own text is stored and shown unchanged.
// ---------------------------------------------------------------------------------------------

test("chat route: the user's own text is stored unchanged, without the view, the version or the render's file", async () => {
  const { id, gardenVersions } = await project();
  await promptOf(id, { text: TEXT, about: { render: gardenVersions[1]!.relPath } });
  assert.deepEqual(userTexts(id), [TEXT], "the transcript holds the text as typed, and only it");
});

// ---------------------------------------------------------------------------------------------
// Criterion (with the pure function): with the chip removed nothing is added.
// ---------------------------------------------------------------------------------------------

test("chat route (regression guard): without the chip the turn is sent what it was sent before, the project state and the user's text", async () => {
  const { id, gardenVersions } = await project();
  const prompt = await promptOf(id, { text: TEXT });
  assert.equal(prompt, `${agent.projectStateBlock(id)}\n\n${TEXT}`);
  assert.ok(!prompt.includes(gardenVersions[1]!.relPath), "no render of a version is named");
  assert.deepEqual(userTexts(id), [TEXT]);
});

test("chat route: a message without the chip, after one with it, carries no context", async () => {
  const { id, gardenVersions } = await project();
  await promptOf(id, { text: TEXT, about: { render: gardenVersions[0]!.relPath } });
  const prompt = await promptOf(id, { text: "And the fence?" });
  assert.equal(prompt, `${agent.projectStateBlock(id)}\n\nAnd the fence?`);
});

// ---------------------------------------------------------------------------------------------
// The route never trusts a path from the request (web-ui.md).
// ---------------------------------------------------------------------------------------------

test("chat route: a render that is not a render of this project is refused with a sentence, and no turn starts", async () => {
  const { id } = await project();
  const other = await project();
  for (const render of ["renders/not-here.png", other.gardenVersions[0]!.relPath, "../../other/renders/x.png"]) {
    const before = agentCalls().length;
    const response = await post(id, { text: TEXT, about: { render } });
    assert.ok(response.status >= 400 && response.status < 500, `${render}: refused with a 4xx status, not ${response.status}`);
    const body = (await response.json()) as { error?: unknown };
    assert.equal(typeof body.error, "string", `${render}: the answer says why`);
    assert.ok(String(body.error).trim().length > 0);
    await turnEnded(id);
    assert.equal(agentCalls().length, before, `${render}: no turn was sent to the agent`);
  }
  assert.deepEqual(userTexts(id), [], "nothing was stored");
});

// ---------------------------------------------------------------------------------------------
// A version's number is the same everywhere and for good: on the page (the state it is sent,
// numbered by viewRenders in lib/render-states.ts, as the tiles, the strip, the chip and the
// address do) and for the agent, however many newer renders other views have.
// ---------------------------------------------------------------------------------------------

test("version numbers: with more newer renders of other views than any list holds, a view's versions keep their numbers, and the agent is told the number the page shows", async () => {
  const { id, garden, street, gardenVersions } = await project();
  // 1,050 newer renders of the other view: more than the page's 200 newest and the 1,000 newest.
  for (let n = 0; n < 1_050; n++) {
    const name = `renders/${(renderCount += 1).toString(16).padStart(8, "0")}`;
    core.addArtifact({ projectId: id, kind: "render", relPath: `${name}.png`, label: "street-side", meta: { source: street.relPath, width: 1426, height: 713, web: `${name}.web.jpg` } });
  }
  const { projectState } = await import("../lib/state.ts");
  const { viewRenders } = await import("../lib/render-states.ts");
  const state = projectState(core.requireProject(id));
  const { renders } = viewRenders(garden, state.artifacts);
  assert.deepEqual(renders.map((render) => render.relPath), gardenVersions.map((render) => render.relPath), "the page is sent every version of the view, oldest first");

  const second = gardenVersions[1]!;
  const shown = renders.findIndex((render) => render.relPath === second.relPath) + 1;
  assert.equal(shown, 2, "the page numbers the second render version 2");
  const prompt = await promptOf(id, { text: TEXT, about: { render: second.relPath } });
  assert.ok(prompt.includes(viewContextBlock({ view: "Garden side", version: shown, render: second.relPath })), `the agent is told version ${shown}, as the page shows:\n${prompt.slice(-400)}`);
});
