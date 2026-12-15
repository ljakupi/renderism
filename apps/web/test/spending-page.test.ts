// Issue #113 (W23 · Spending overview): what the page is served and told about spending.
//   - GET /api/projects/<id>/spending answers spendingOverview of the project; an unknown project is
//     refused with an error.
//   - The page estimates the next run with estimateFrom(state.requestHistory, views). The events of a turn
//     keep that history up to date (lib/store.ts, reduce), so an open page needs no reload for it.
// The agent's SDK is the stand-in in ./support.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ProjectEvent } from "@renderism/core";
import type { ViewState } from "../lib/store.ts";
import { scriptNextTurn } from "./support/route-loader.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-spending-page-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const agent = await import("@renderism/agent");
const { projectState } = await import("../lib/state.ts");
const { reduce } = await import("../lib/store.ts");
const { GET } = await import("../app/api/projects/[id]/spending/route.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const overTheWire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const imageOf = (projectId: string, turnId: string) =>
  core.addCost(projectId, { provider: "gemini", kind: "render", amountUsd: 0.05, turnId, view: "inputs/front.jpg" });

test("an open page is told the new estimate when a turn of its project ends, without reading its state again", async () => {
  for (const usd of [2, 2.2, 2.4, 2.6]) {
    const past = core.createProject({ title: "Past work" }).id;
    const turnId = core.addMessage({ projectId: past, role: "user", kind: "text", data: { text: "Render my view" } }).id;
    imageOf(past, turnId);
    core.addCost(past, { provider: "anthropic", kind: "agent_turn", amountUsd: usd, turnId, meta: { subtype: "success" } });
  }
  const { id } = core.createProject({ title: "Open in the browser" });
  let page: ViewState = overTheWire({ ...projectState(core.requireProject(id)), streaming: {}, connected: true });
  assert.equal(core.estimateFrom(page.requestHistory, 1).basis, "fixed", "four similar requests are too few");
  const events: ProjectEvent[] = [];
  const stopListening = core.subscribe(id, (event) => events.push(overTheWire(event)));

  // The fifth request about one view: 100,000 output tokens, $2.00, and one image.
  scriptNextTurn([{
    type: "assistant", parent_tool_use_id: null, session_id: "stub",
    message: { id: "reply-1", role: "assistant", usage: { input_tokens: 0, output_tokens: 100_000 }, content: [{ type: "text", text: "Done." }] },
  }], { runTools: true, beforeTools: () => void imageOf(id, core.listMessages(id).find((message) => message.role === "user")!.id) });
  await agent.startAgentTurn(id, "Render my view").done;
  stopListening();
  for (const event of events) page = reduce(page, event);

  const told = core.estimateFrom(page.requestHistory, 1);
  assert.equal(told.basis, "history", "the request that just ended is the fifth");
  assert.deepEqual(told, core.estimateRequest(1), "the page's estimate is the server's");
});

async function spendingOf(projectId: string) {
  const response = await GET(new Request(`http://127.0.0.1:3100/api/projects/${projectId}/spending`), { params: Promise.resolve({ id: projectId }) });
  return { status: response.status, body: (await response.json()) as Record<string, unknown> };
}

test("the spending route answers a request for an unknown project with an error and no figures", async () => {
  for (const unknown of ["00000000-0000-4000-8000-000000000000", "no such project"]) {
    const { status, body } = await spendingOf(unknown);
    assert.equal(status, 404, unknown);
    assert.deepEqual(Object.keys(body), ["error"], unknown);
    assert.ok(typeof body.error === "string" && body.error.trim(), "the error says something");
  }
});

test("the spending route answers a request for a project with its overview", async () => {
  const { id } = core.createProject({ title: "Known" });
  core.addCost(id, { provider: "anthropic", kind: "agent_turn", amountUsd: 0.61 });
  assert.deepEqual(await spendingOf(id), { status: 200, body: overTheWire(core.spendingOverview(id)) });
});
