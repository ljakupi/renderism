// Issue #115 (W25 · Sun control for uploaded images): the turn that finds the sides of the building is
// paused at the figure its button states: findSidesLimit(requestHistory(), the number of included views)
// of @renderism/core/estimates, which the page and the server both take. A file of its own, with its own
// data folder, because the history is that of every project.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { agentCalls, scriptNextTurn } from "./support/route-loader.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-sun-limit-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const agent = await import("@renderism/agent");
const estimates = (await import("@renderism/core/estimates")) as unknown as { findSidesLimit: (history: object, views: number) => number };
const { POST } = await import("../app/api/projects/[id]/chat/route.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** A project with one view to render and one that is left out. */
function project() {
  const { id } = core.createProject({ title: "Limit" });
  for (const filename of ["main-entrance.jpg", "terrace.jpg"]) core.saveInput(id, { filename, mime: "image/jpeg", bytes: Buffer.from(filename), kind: "snapshot", size: { width: 1480, height: 740 } });
  core.updateView(core.listViews(id)[1]!.id, { included: false });
  return id;
}

let replies = 0;
/** The turn's model gives one reply at this price ($20 for a million output tokens) and is done; like the real SDK it breaks off once the app pauses the turn. */
function* replyAt(usd: number) {
  yield { type: "assistant", parent_tool_use_id: null, session_id: "stub", message: { id: `reply-${(replies += 1)}`, role: "assistant", usage: { input_tokens: 0, output_tokens: Math.round((usd * 1e6) / 20) }, content: [{ type: "text", text: "Done." }] } };
  if ((agentCalls().at(-1)!.options.abortController as AbortController).signal.aborted) throw new Error("The operation was aborted");
}
/** Whether a turn whose one reply costs this much is paused at its limit. */
async function paused(usd: number, body: object): Promise<boolean> {
  const id = project();
  scriptNextTurn(replyAt(usd) as unknown as unknown[]);
  const response = await POST(new Request("http://localhost:3100/api/x", { method: "POST", body: JSON.stringify({ text: "Work out the sides of the building.", ...body }), headers: { host: "localhost:3100" } }), { params: Promise.resolve({ id }) });
  assert.equal(response.status, 202, await response.text());
  while (agent.isAgentRunning(id)) await new Promise((done) => setTimeout(done, 10));
  assert.deepEqual(core.listMessages(id).filter((message) => message.kind === "error"), []);
  return core.listMessages(id).some((message) => message.kind === "result" && /spending cap/.test(String(message.data.note ?? "")));
}
const stated = () => estimates.findSidesLimit(core.requestHistory(), 1);

test("without a history, finding the sides is paused at the figure the button states and not before; an ordinary turn goes on", async () => {
  assert.equal(core.estimateRequest(1).basis, "fixed");
  assert.equal(stated(), 1.2);
  assert.equal(await paused(stated() - 0.01, { findSides: true }), false);
  assert.equal(await paused(stated() + 0.001, { findSides: true }), true);
  assert.equal(await paused(stated() + 0.001, {}), false);
});

test("with a history, finding the sides is paused at the figure the button states then", async () => {
  for (const usd of [0.4, 0.5, 0.6, 0.71, 0.9]) {
    const { id } = core.createProject({ title: "Past work" });
    const turnId = core.addMessage({ projectId: id, role: "user", kind: "text", data: { text: "Render my view" } }).id;
    core.addCost(id, { provider: "gemini", kind: "render", amountUsd: 0.05, turnId, view: "inputs/view.png" });
    core.addCost(id, { provider: "anthropic", kind: "agent_turn", amountUsd: usd - 0.05, turnId, meta: { subtype: "success" } });
  }
  assert.equal(core.estimateRequest(1).basis, "history");
  assert.equal(stated(), 0.71);
  assert.equal(await paused(stated() - 0.01, { findSides: true }), false);
  assert.equal(await paused(stated() + 0.001, { findSides: true }), true);
});
