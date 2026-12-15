// Issue #112 (C9 · Check every render against its source, area by area): the check within a whole turn.
// What a check costs counts towards the most one turn may spend (TURN_CAP_USD), though it has a ledger
// row of its own, beside the turn's. The SDK and the checking model are replaced; nothing is paid.
import { replyEnds, replyStarts, scriptTurn, turnEnds, type Script } from "./support/live-sdk.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { renderOf, sampleView } from "../../render/test/support/camera-images.ts";
import { answerChecks } from "./support/checker-service.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-check-turn-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
const core = await import("@renderism/core");
const { startAgentTurn } = await import("../src/index.ts");
const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const picture = await renderOf(sampleView("street-side.jpg"));
const RENDER = "renders/0a1b2c3d.png";
function project() {
  const { id } = core.createProject({ title: "A turn with a check" });
  const source = core.saveInput(id, { filename: "street-side.jpg", mime: "image/jpeg", bytes: sampleView("street-side.jpg"), kind: "snapshot", size: { width: 1480, height: 740 } }).relPath;
  core.ensureProjectDirs(id);
  writeFileSync(core.resolveInProject(id, RENDER), picture);
  core.addArtifact({ projectId: id, kind: "render", relPath: RENDER, meta: { source, camera: { moved: false, scale: 1, shiftX: 0, shiftY: 0 } } });
  return id;
}
const runTurn = (projectId: string, script: Script) => {
  scriptTurn(script);
  return startAgentTurn(projectId, "Render my view").done;
};
const errors = (projectId: string) => core.listMessages(projectId).filter((message) => message.kind === "error").map((message) => message.data.text);
const closing = (projectId: string) => core.listMessages(projectId).filter((message) => message.kind === "result").at(-1);
const near = (actual: number | undefined, expected: number, within: number, what: string) =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) <= within, `${what}: ${actual}, not ${expected}`);

test("a check counts towards the turn cap: a turn that reaches it through a check is paused", async () => {
  const id = project();
  answerChecks([], { usage: { input_tokens: 50_000, output_tokens: 5_000 } }); // $0.30
  let checked = false;
  await runTurn(id, async function* ({ callTool }) {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(2.7);
    checked = !(await callTool("check_render", { render: RENDER })).isError;
    yield replyStarts("reply-2", 0.001);
    yield replyEnds(0.001);
    throw new Error("the turn went on past its cap");
  });
  assert.deepEqual(errors(id), []);
  assert.ok(checked, "the check was made");
  assert.match(String(closing(id)?.data.note), /spending cap/);
  near(core.spendingOverview(id).requests[0]?.assistantUsd, 3.1, 0.005, "the request: the turn and the check, each once");
});

test("a turn whose replies and checks stay below the cap runs to its end, and its cost holds both once", async () => {
  const id = project();
  answerChecks([]); // $0.14
  await runTurn(id, async function* ({ callTool }) {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(2.7);
    assert.notEqual((await callTool("check_render", { render: RENDER })).isError, true);
    yield replyStarts("reply-2", 0.001);
    yield replyEnds(0.001);
    yield turnEnds(2.802);
  });
  assert.deepEqual(errors(id), []);
  assert.equal(closing(id)?.data.note, undefined);
  near(closing(id)?.data.cost.totalUsd, 2.942, 0.0001, "the line under the reply");
  const rows = core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === id);
  assert.deepEqual(rows.map((row) => [row.kind, row.amountUsd.toFixed(3)]).sort(), [["agent_turn", "2.802"], ["check", "0.140"]]);
});

test("the chat names a check in words, not by the tool's internal name", async () => {
  const id = project();
  await runTurn(id, async function* () {
    yield { type: "assistant", parent_tool_use_id: null, message: { id: "reply-1", usage: { input_tokens: 0, output_tokens: 0 }, content: [{ type: "tool_use", id: "call-1", name: "mcp__renderism__check_render", input: { render: RENDER } }] } };
    yield turnEnds(0);
  });
  const row = core.listMessages(id).find((message) => message.role === "tool");
  assert.ok(String(row?.data.summary).trim());
  assert.doesNotMatch(String(row?.data.summary), /check_render|\bagent\b/);
});
