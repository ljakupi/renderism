// Issue #71 (W17 · Plain words in the chat): failures of a tool call that carry no stored sentence
// and whose text is the program's or is written for the assistant. The chat's sentence is
// toolFailureReason(data) in lib/phases.ts (contract in plain-chat.test.ts). It says what happened
// (.claude/rules/web-ui.md, "Wording"), so it is not the sentence for a failure without any reason.
//
// Where the cause can be brought about without Blender and at no cost, the row is the one a turn
// stores: the Claude Agent SDK is the stand-in in ./support, and the project's own hooks and tools run.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { scriptNextTurn } from "./support/route-loader.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-plain-chat-causes-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
// No Blender can start from this file.
process.env.BLENDER_BIN = join(dir, "no-such-blender");
const core = await import("@renderism/core");
const agent = await import("@renderism/agent");
const { failureReason, toolFailureReason } = await import("../lib/phases.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** Run one tool call in a turn; the data of the failed row the transcript keeps of it. */
async function failedCall(projectId: string, name: string, input: Record<string, unknown>, beforeTools?: () => void) {
  scriptNextTurn([{
    type: "assistant", parent_tool_use_id: null, session_id: "stub",
    message: { id: `msg-${name}`, role: "assistant", usage: { input_tokens: 0, output_tokens: 0 }, content: [{ type: "tool_use", id: `tool-${name}`, name: `mcp__renderism__${name}`, input }] },
  }], { runTools: true, beforeTools });
  await agent.startAgentTurn(projectId, "Go on.").done;
  const rows = core.listMessages(projectId).filter((m) => m.role === "tool");
  assert.deepEqual(rows.map((m) => m.data.status), ["error"], "the call failed and is in the transcript");
  return rows[0]!.data;
}

/** The sentence says something, and is neither the raw text nor "no reason was given". */
function assertPlain(shown: string, raw: string) {
  assert.ok(shown.trim(), "a sentence is shown");
  assert.ok(!shown.includes(raw), `the raw text is not shown: "${shown}"`);
  assert.notEqual(shown, failureReason(null), "the sentence says what happened");
}

// =============================================================================================
// Blender stopped or does not answer.
// =============================================================================================

const PROGRAM_WORDS = /data\/run|\.log\b|\.env|BLENDER_BIN|\bworker\b|\bcode\b|SIGKILL|"exec"/;

// The errors packages/blender/src/worker.ts raises, as `failure` in packages/agent hands them on.
for (const error of [
  "Blender exited (code 1). See data/run/blender.log.",
  "Blender exited (code SIGKILL). See data/run/blender.log.",
  "Blender exited while starting. See data/run/blender.log.",
  "Blender did not start within 90 seconds.",
  'Blender did not answer "exec" within 300 s; the worker was restarted.',
  "Lost the connection to Blender.",
]) {
  test(`failed tool call: the chat shows a plain sentence, never the program's text: ${error}`, () => {
    const shown = toolFailureReason({ name: "blender_exec", status: "error", summary: "Build the walls", images: [], output: `Error: ${error}` });
    assertPlain(shown, error);
    assert.doesNotMatch(shown, PROGRAM_WORDS);
    assert.equal(shown, failureReason(error), "the same sentence failureReason gives");
  });
}

test("failed tool call: a turn that cannot start Blender stores the technical text, and the chat shows a plain sentence, with or without one stored", async () => {
  const projectId = core.createProject({ title: "No Blender" }).id;
  const data = await failedCall(projectId, "scene_info", {});
  assert.match(String(data.output), /Blender not found at .*no-such-blender/, "the technical text stays stored");
  // As the turn stored it (the job queue gives such a failure a general sentence), and as an older row.
  for (const shown of [toolFailureReason(data), toolFailureReason({ ...data, reason: undefined })]) {
    assertPlain(shown, String(data.output).replace(/^Error: /, ""));
    assert.doesNotMatch(shown, PROGRAM_WORDS);
    assert.ok(!shown.includes("no-such-blender"), "no path of this machine");
  }
});

// =============================================================================================
// A step refused because of the budget (budgetGuard in packages/agent/src/hooks.ts).
// =============================================================================================

const FOR_THE_ASSISTANT = /do not retry|stop here|the user\b|let them decide|they can/i;

/** Spend the project's budget down to `leftUsd`. */
const spendDownTo = (projectId: string, leftUsd: number) =>
  void core.addCost(projectId, { provider: "gemini", kind: "render", amountUsd: core.costSummary(projectId).remainingUsd - leftUsd });

test("failed tool call: a render refused because too little of the budget is left shows a plain sentence about the budget, not the text written for the assistant", async () => {
  const projectId = core.createProject({ title: "Little left" }).id;
  spendDownTo(projectId, 0.01);
  const data = await failedCall(projectId, "render_view", { source: "inputs/0a1b2c3d-front.jpg", view_notes: "" });
  assert.match(String(data.output), /^This step is estimated at .* Do not retry\./, "the assistant was given the refusal, and it stays stored");
  const shown = toolFailureReason(data);
  assertPlain(shown, String(data.output));
  assert.doesNotMatch(shown, FOR_THE_ASSISTANT);
  assert.match(shown, /budget/i);
});

test("failed tool call: a step refused because the budget is used up during the turn shows a plain sentence about the budget, not the text written for the assistant", async () => {
  const projectId = core.createProject({ title: "Nothing left" }).id;
  const data = await failedCall(projectId, "set_brief", { look: "Soft daylight" }, () => spendDownTo(projectId, 0));
  assert.match(String(data.output), /^The project budget is used up\. Stop here/, "the assistant was given the refusal, and it stays stored");
  const shown = toolFailureReason(data);
  assertPlain(shown, String(data.output));
  assert.doesNotMatch(shown, FOR_THE_ASSISTANT);
  assert.match(shown, /budget/i);
});

// =============================================================================================
// An error that reads like a sentence, but is written for the assistant (set_shot_list in
// packages/agent/src/tools.ts).
// =============================================================================================

/** The sentences shown for a failed row as the turn stored it, and for the same row without a stored sentence, as an older one. */
const shownFor = (data: Record<string, unknown>) => [toolFailureReason(data), toolFailureReason({ ...data, reason: undefined })];

function projectWithView() {
  const projectId = core.createProject({ title: "Names and order" }).id;
  core.saveInput(projectId, { filename: "street-side.jpg", mime: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), kind: "snapshot", size: { width: 1480, height: 740 } });
  return projectId;
}

test("failed tool call: naming a view by its name instead of its file shows a plain sentence, not the error written for the assistant", async () => {
  const data = await failedCall(projectWithView(), "set_shot_list", { views: [{ view: "Street side", name: "A" }] });
  assert.match(String(data.output), /Street side is not a view of the design/, "the technical text stays stored");
  for (const shown of shownFor(data)) {
    assert.ok(shown.trim(), "a sentence is shown");
    assert.doesNotMatch(shown, /Street side is not a view of the design|project_state|files listed under/);
  }
});

test("failed tool call: an order that leaves out views shows a plain sentence, not the error written for the assistant", async () => {
  const data = await failedCall(projectWithView(), "set_shot_list", { views: [], order: [] });
  assert.match(String(data.output), /The order must list all 1 views/, "the technical text stays stored");
  for (const shown of shownFor(data)) {
    assert.ok(shown.trim(), "a sentence is shown");
    assert.doesNotMatch(shown, /order must list|it lists 0|project_state/);
  }
});

test("failed tool call: an order that names one view twice shows a plain sentence, not the error written for the assistant", async () => {
  const projectId = projectWithView();
  core.saveInput(projectId, { filename: "garden.jpg", mime: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), kind: "snapshot", size: { width: 1480, height: 740 } });
  const [first] = core.listViews(projectId);
  const data = await failedCall(projectId, "set_shot_list", { views: [], order: [first!.relPath, first!.relPath] });
  assert.match(String(data.output), /The new order must name every view/, "the technical text stays stored");
  for (const shown of shownFor(data)) {
    assert.ok(shown.trim(), "a sentence is shown");
    assert.doesNotMatch(shown, /new order must name|exactly once/);
  }
});

// Since issue #74 a sentence is stored with the next two; rows from before it have none.
test("failed tool call: a render asked for by a view's name instead of its file shows a plain sentence, also in an older row without one stored", async () => {
  const data = await failedCall(projectWithView(), "render_view", { source: "Street side", view_notes: "" });
  assert.match(String(data.output), /Street side is not a file of this project as it is listed/, "the technical text stays stored");
  for (const shown of shownFor(data)) {
    assert.ok(shown.trim(), "a sentence is shown");
    assert.doesNotMatch(shown, /as it is listed|project_state|as a tool returned it/);
  }
});

test("failed tool call: an older row of a render whose reference crop was too small shows a plain sentence, not the error written for the assistant", () => {
  // As packages/render/src/jobs.ts words it.
  const error = 'The reference crop "facade render" is only 30x15 px, too small to carry a material or an object. Choose a larger box (at least 100 px on each side; the render is 1424 px wide).';
  const shown = toolFailureReason({ name: "render_view", status: "error", summary: "Rendering: Street side", images: [], output: `Error: ${error}` });
  assert.ok(shown.trim(), "a sentence is shown");
  assert.doesNotMatch(shown, /reference crop|larger box|\bpx\b/);
});
