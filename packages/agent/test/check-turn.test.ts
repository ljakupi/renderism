// Issue #112 (C9 · Check every render against its source, area by area): the check within a whole turn.
// What a check costs counts towards the most one turn may spend (TURN_CAP_USD), though it has a ledger
// row of its own, beside the turn's. The SDK and the checking model are replaced; nothing is paid.
import { replyEnds, replyStarts, scriptTurn, turnEnds, type Script } from "./support/live-sdk.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { renderOf, sampleView } from "../../verification/test/support/camera-images.ts";
import { answerChecks } from "./support/checker-service.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-check-turn-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
const core = await import("@renderism/core");
const { registerRenderJobs } = await import("@renderism/render");
const { startAgentTurn } = await import("../src/index.ts");
const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const picture = await renderOf(sampleView("street-side.jpg"));
const RENDER = "renders/0a1b2c3d.png";
const CHECK_OF_30_CENTS = { input_tokens: 50_000, output_tokens: 5_000 };
function project() {
  const { id } = core.createProject({ title: "A turn with a check" });
  const source = core.saveInput(id, { filename: "street-side.jpg", mime: "image/jpeg", bytes: sampleView("street-side.jpg"), kind: "snapshot", size: { width: 1480, height: 740 } }).relPath;
  core.ensureProjectDirs(id);
  writeFileSync(core.resolveInProject(id, RENDER), picture);
  core.addArtifact({ projectId: id, kind: "render", relPath: RENDER, meta: { source, camera: { moved: false, scale: 1, shiftX: 0, shiftY: 0 } } });
  return id;
}
const runTurn = (projectId: string, script: Script, onlyView?: { source: string; name: string }) => {
  scriptTurn(script);
  return startAgentTurn(projectId, "Render my view", "", onlyView).done;
};
/** The assistant calls a tool, and what the tool returned, as the SDK reports them. */
const calls = (...uses: { id: string; name: string; input: unknown }[]) =>
  ({ type: "assistant", parent_tool_use_id: null, message: { id: `reply-${uses[0]!.id}`, usage: { input_tokens: 0, output_tokens: 0 }, content: uses.map((use) => ({ type: "tool_use", ...use, name: `mcp__renderism__${use.name}` })) } });
const returned = (id: string, text: string) =>
  ({ type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }], is_error: false }] } });
const errors = (projectId: string) => core.listMessages(projectId).filter((message) => message.kind === "error").map((message) => message.data.text);
const closing = (projectId: string) => core.listMessages(projectId).filter((message) => message.kind === "result").at(-1);
const near = (actual: number | undefined, expected: number, within: number, what: string) =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) <= within, `${what}: ${actual}, not ${expected}`);

test("a check counts towards the turn cap: a turn that reaches it through a check is paused", async () => {
  const id = project();
  answerChecks([], { usage: CHECK_OF_30_CENTS });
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

test("a turn whose cap is reached by a check is paused as soon as the check returned, before the assistant's next reply", async () => {
  const id = project();
  const requests = answerChecks([], { usage: CHECK_OF_30_CENTS });
  let wentOn = false;
  await runTurn(id, async function* ({ guardedCall }) {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(2.7);
    yield calls({ id: "call-1", name: "check_render", input: { render: RENDER } });
    yield returned("call-1", (await guardedCall("check_render", { render: RENDER })).text);
    wentOn = true;
    yield turnEnds(2.8);
  });
  assert.deepEqual(errors(id), []);
  assert.equal(requests.length, 1, "the check was made");
  assert.equal(wentOn, false, "the turn went on after its cap was reached");
  assert.match(String(closing(id)?.data.note), /spending cap/);
  near(closing(id)?.data.cost.totalUsd, 3.1, 0.0001, "the line under the reply");
});

test("when a check reaches the turn's cap, a second paid step asked for in the same reply is not made", async () => {
  const id = project();
  const second = "renders/4e5f6a7b.png";
  const { meta } = core.getArtifactByPath(id, RENDER)!;
  writeFileSync(core.resolveInProject(id, second), picture);
  core.addArtifact({ projectId: id, kind: "render", relPath: second, meta });
  const requests = answerChecks([], { usage: CHECK_OF_30_CENTS });
  await runTurn(id, async function* ({ guardedCall }) {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(2.7);
    yield calls({ id: "call-1", name: "check_render", input: { render: RENDER } }, { id: "call-2", name: "check_render", input: { render: second } });
    // One after the other, and only then are the results reported.
    const first = await guardedCall("check_render", { render: RENDER });
    const next = await guardedCall("check_render", { render: second });
    yield returned("call-1", first.text);
    yield returned("call-2", next.text);
  });
  assert.deepEqual(errors(id), []);
  assert.equal(requests.length, 1, "paid calls to the checker");
  assert.match(String(closing(id)?.data.note), /spending cap/);
});

test("when a check reaches the turn's cap, a render asked for in the same reply is not made", async () => {
  const id = project();
  const source = String(core.getArtifactByPath(id, RENDER)!.meta.source);
  answerChecks([], { usage: CHECK_OF_30_CENTS });
  let pictures = 0;
  let refused: { ran: boolean; text: string } | undefined;
  await runTurn(id, async function* ({ guardedCall }) {
    // The turn registered the app's own client when it started.
    registerRenderJobs({ generate: async () => { pictures++; return { png: picture, seconds: 1, usage: null }; } });
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(2.7);
    const input = { source, view_notes: "", style_references: [], samples: [], label: "" };
    yield calls({ id: "call-1", name: "check_render", input: { render: RENDER } }, { id: "call-2", name: "render_view", input });
    const checked = await guardedCall("check_render", { render: RENDER });
    refused = await guardedCall("render_view", input);
    yield returned("call-1", checked.text);
    yield returned("call-2", refused.text);
  });
  assert.deepEqual(errors(id), []);
  assert.equal(pictures, 0, "calls to the image model");
  assert.equal(refused?.ran, false);
  assert.match(refused!.text, /cap/);
  assert.equal(core.listJobsOfType(id, "render.view").length, 0, "no render is queued");
  assert.match(String(closing(id)?.data.note), /spending cap/);
});

test("in a turn about one view, a check of another view's render is refused with the reason and costs nothing; one of the view's own render is made", async () => {
  const id = project();
  const own = String(core.getArtifactByPath(id, RENDER)!.meta.source);
  const garden = core.saveInput(id, { filename: "garden.jpg", mime: "image/jpeg", bytes: sampleView("from-above.jpg"), kind: "snapshot", size: { width: 1480, height: 740 } }).relPath;
  const other = "renders/8c9d0e1f.png";
  writeFileSync(core.resolveInProject(id, other), picture);
  core.addArtifact({ projectId: id, kind: "render", relPath: other, meta: { ...core.getArtifactByPath(id, RENDER)!.meta, source: garden } });
  const requests = answerChecks([]);
  const results: { ran: boolean; text: string }[] = [];
  const asked: number[] = [];
  await runTurn(id, async function* ({ guardedCall }) {
    for (const render of [RENDER, other]) {
      results.push(await guardedCall("check_render", { render }));
      asked.push(requests.length);
    }
    yield turnEnds(0);
  }, { source: own, name: "Main entrance" });

  assert.deepEqual(errors(id), []);
  assert.equal(results[0]?.ran, true, results[0]?.text);
  assert.deepEqual([results[1]?.ran, ...asked], [false, 1, 1], "the other view's render is refused without a paid call");
  assert.match(results[1]!.text, /Main entrance/);
  assert.match(results[1]!.text, /\bonly\b/i);
  assert.equal(core.getArtifactByPath(id, other)!.meta.check, undefined);
  assert.equal(core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === id && row.kind === "check").length, 1);
});
