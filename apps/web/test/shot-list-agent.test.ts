// Issue #39 (W1 · Shot list): "The agent refers to views by their names from the list (visible in
// its messages and in the tool log)."
//
// What the agent writes in its own words needs a paid run. What the app controls is tested here,
// with the Claude Agent SDK replaced by the stand-in in ./support (no model, no cost):
//
// - The tool log: each tool call of the agent is a row in the transcript with a one-line summary.
//   A call about a view (render_view with its `source`, look_at with one view's file) names the view
//   by its name in the shot list, not by its file name, whatever label the agent passed or left out.
// - The chip in the composer of One view: the <on_screen> block sent to the agent names the view by
//   its name in the list (chat-context.test.ts has the rest of that contract).
// - The project state sent with every message is projectStateBlock, which lists the shot list
//   (packages/agent/test/shot-list.test.ts).
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { agentCalls, scriptNextTurn } from "./support/route-loader.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-shot-list-agent-"));
process.env.RENDERISM_DATA_DIR = dir;
delete process.env.RENDERISM_STUB_AGENT;
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
const core = await import("@renderism/core");
const agent = await import("@renderism/agent");
const chatRoute = import("../app/api/projects/[id]/chat/route.ts");
chatRoute.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type View = { id: string; inputId: string | null; relPath: string; name: string };
const shot = core as unknown as {
  listViews(projectId: string): View[];
  updateView(viewId: string, patch: { name?: string }): View;
};

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function project() {
  const id = core.createProject({ title: "Names in the tool log" }).id;
  const add = (filename: string) => core.saveInput(id, { filename, mime: "image/jpeg", bytes: JPEG, kind: "snapshot", size: { width: 1480, height: 740 } });
  const street = add("street-side.jpg");
  const above = add("from-above.jpg");
  const viewOf = (input: { id: string }) => {
    const view = shot.listViews(id).find((candidate) => candidate.inputId === input.id);
    assert.ok(view, "every uploaded view is in the shot list");
    return view;
  };
  return { id, street, above, viewOf };
}

async function send(projectId: string, body: unknown) {
  const { POST } = await chatRoute;
  const request = new Request(`http://127.0.0.1:3100/api/projects/${projectId}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", host: "127.0.0.1:3100" },
    body: JSON.stringify(body),
  });
  const response = await POST(request, { params: Promise.resolve({ id: projectId }) });
  assert.equal(response.status, 202, await response.clone().text());
  for (let waited = 0; agent.isAgentRunning(projectId); waited += 10) {
    if (waited > 10_000) throw new Error("the turn did not end");
    await pause(10);
  }
}

/** One reply of the model that calls the project's tools, as the SDK reports it. */
const toolCalls = (calls: { name: string; input: Record<string, unknown> }[]) => ({
  type: "assistant",
  parent_tool_use_id: null,
  session_id: "stub",
  message: {
    id: `msg-${Math.random().toString(36).slice(2, 10)}`,
    role: "assistant",
    usage: { input_tokens: 0, output_tokens: 0 },
    content: calls.map((call, index) => ({ type: "tool_use", id: `tool-${index}-${Math.random().toString(36).slice(2, 8)}`, name: `mcp__renderism__${call.name}`, input: call.input })),
  },
});

const toolRows = (projectId: string) => core.listMessages(projectId).filter((message) => message.role === "tool");

test("tool log: a render of a view is logged under the view's name in the list, not its file name, when the agent passes no label", async () => {
  const { id, street, viewOf } = project();
  shot.updateView(viewOf(street).id, { name: "Main entrance" });
  scriptNextTurn([toolCalls([{ name: "render_view", input: { source: street.relPath, view_notes: "" } }])]);
  await send(id, { text: "Render the street view." });

  const rows = toolRows(id).filter((row) => row.data.name === "render_view");
  assert.equal(rows.length, 1, "the call is in the tool log");
  const summary = String(rows[0]!.data.summary ?? "");
  assert.ok(summary.includes("Main entrance"), `the tool log names the view by its name in the list: "${summary}"`);
  assert.ok(!/street-side/.test(summary), `not by its file name: "${summary}"`);
});

test("tool log: a render is logged under the list's name even when the agent's label says something else", async () => {
  const { id, above, viewOf } = project();
  shot.updateView(viewOf(above).id, { name: "Bird's-eye from the north" });
  scriptNextTurn([toolCalls([{ name: "render_view", input: { source: above.relPath, view_notes: "", label: "aerial" } }])]);
  await send(id, { text: "Render the view from above." });

  const summary = String(toolRows(id).find((row) => row.data.name === "render_view")?.data.summary ?? "");
  assert.ok(summary.includes("Bird's-eye from the north"), `the tool log names the view by its name in the list: "${summary}"`);
});

test("tool log: looking at one view is logged under the view's name in the list", async () => {
  const { id, above, viewOf } = project();
  shot.updateView(viewOf(above).id, { name: "Bird's-eye from the north" });
  scriptNextTurn([toolCalls([{ name: "look_at", input: { images: [{ file: above.relPath }] } }])]);
  await send(id, { text: "Have a look at the view from above." });

  const summary = String(toolRows(id).find((row) => row.data.name === "look_at")?.data.summary ?? "");
  assert.ok(summary.includes("Bird's-eye from the north"), `the tool log names the view by its name in the list: "${summary}"`);
  assert.ok(!/from-above/.test(summary), `not by its file name: "${summary}"`);
});

test("chip: the view on screen is named to the agent by its name in the list", async () => {
  const { id, street, viewOf } = project();
  shot.updateView(viewOf(street).id, { name: "West garden" });
  const render = core.addArtifact({ projectId: id, kind: "render", relPath: "renders/5ee0a1b2.png", label: "street-side", meta: { source: street.relPath, web: "renders/5ee0a1b2.web.jpg" } });
  const before = agentCalls().length;
  await send(id, { text: "Make the door white.", about: { render: render.relPath } });
  const prompt = agentCalls().slice(before)[0]?.prompt ?? "";
  assert.ok(prompt.includes(agent.viewContextBlock({ view: "West garden", version: 1, render: render.relPath })), `the on-screen block names the view "West garden":\n${prompt}`);
});
