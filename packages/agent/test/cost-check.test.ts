// Issue #7 (G7 · Verify agent cost accounting on live turns): at the end of each turn, the cost
// recorded for it is compared with the SDK's own figure, the increase of total_cost_usd since the
// previous turn of the same conversation.
//
// The contract. When the two differ by more than 2 % and by more than $0.01:
//   - one line is appended to the project's logs/agent-tools.jsonl:
//       { at, warning: <sentence>, recordedUsd, sdkTurnUsd }
//   - the turn's ledger row holds both figures: amountUsd (what was recorded, unchanged by the
//     comparison) and meta.sdkTurnUsd (the SDK's increase).
// Otherwise no line is appended. A turn whose increase cannot be known gives no warning.
//
// Whole turns are run with the SDK replaced (./support/priced-sdk.ts), at no cost. A test about a
// turn that gives no warning ends with a turn that is 10 % off, so it also shows the comparison ran.
import { resumed, scriptTurn, type ScriptedTurn } from "./support/priced-sdk.ts";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-cost-check-"));
process.env.RENDERISM_DATA_DIR = dir;
delete process.env.RENDERISM_STUB_AGENT;
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const { startAgentTurn, stopAgentTurn, resetAgentSession, toolAudit } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const newProject = () => core.createProject({ title: "Cost check" }).id;

async function runTurn(projectId: string, ...script: ScriptedTurn[]) {
  scriptTurn(...script);
  await startAgentTurn(projectId, "hello").done;
  const errors = core.listMessages(projectId).filter((message) => message.kind === "error");
  assert.deepEqual(errors, [], "the turn ran without an error");
}

type LogLine = { at?: string; tool?: string; warning?: string; recordedUsd?: number; sdkTurnUsd?: number };
function logLines(projectId: string): LogLine[] {
  let text = "";
  try {
    text = readFileSync(core.resolveInProject(projectId, "logs/agent-tools.jsonl"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as LogLine);
}

/** The figures of each warning, oldest first, to the hundredth of a cent. */
const cents = (usd: unknown) => (typeof usd === "number" ? usd.toFixed(4) : usd);
const warnings = (projectId: string) =>
  logLines(projectId).filter((line) => line.warning).map((line) => ({ recorded: cents(line.recordedUsd), sdk: cents(line.sdkTurnUsd) }));

/** The ledger's rows for the agent's turns, oldest first. */
const ledger = (projectId: string) =>
  core.db().select().from(core.schema.costLedger).all()
    .filter((row) => row.projectId === projectId && row.kind === "agent_turn")
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((row) => ({ amountUsd: row.amountUsd, meta: JSON.parse(row.meta) as Record<string, unknown> }));

test("a 10 % gap on a resumed turn gives one warning in the project's log, with both figures", async () => {
  const id = newProject();
  await runTurn(id, { usd: 0.5, sdkTotalUsd: 0.5 });
  await runTurn(id, { usd: 1, sdkTotalUsd: 1.6 });
  assert.deepEqual(warnings(id), [{ recorded: "1.0000", sdk: "1.1000" }]);
  const line = logLines(id).find((entry) => entry.warning);
  assert.ok(!Number.isNaN(Date.parse(line?.at ?? "")), "the line says when, like the log's other lines");
});

test("a gap is stored in the turn's ledger row: both figures, and the recorded cost is not changed", async () => {
  const id = newProject();
  await runTurn(id, { usd: 0.5, sdkTotalUsd: 0.5 });
  await runTurn(id, { usd: 1, sdkTotalUsd: 1.6 });
  const rows = ledger(id);
  assert.equal(rows.length, 2, "one row per turn");
  assert.equal(cents(rows[1]?.amountUsd), "1.0000");
  assert.equal(cents(rows[1]?.meta.sdkTurnUsd), "1.1000");
  assert.equal(rows[1]?.meta.sdkRunningTotalUsd, 1.6, "the running total is still stored");
});

test("the gap counts in both directions: an SDK figure 10 % below the recorded cost gives a warning", async () => {
  const id = newProject();
  await runTurn(id, { usd: 0.5, sdkTotalUsd: 0.5 });
  await runTurn(id, { usd: 1, sdkTotalUsd: 1.4 });
  assert.deepEqual(warnings(id), [{ recorded: "1.0000", sdk: "0.9000" }]);
});

test("the first turn of a conversation is compared with the whole of the SDK's total", async () => {
  const id = newProject();
  await runTurn(id, { usd: 1, sdkTotalUsd: 0.9 });
  assert.deepEqual(warnings(id), [{ recorded: "1.0000", sdk: "0.9000" }]);
});

test("equal figures give no warning, turn after turn of one conversation", async () => {
  const id = newProject();
  await runTurn(id, { usd: 0.4, sdkTotalUsd: 0.4 });
  await runTurn(id, { usd: 0.3, sdkTotalUsd: 0.7 });
  await runTurn(id, { usd: 1, sdkTotalUsd: 1.7 });
  await runTurn(id, { usd: 1, sdkTotalUsd: 2.8 }); // 10 % off
  assert.deepEqual(warnings(id), [{ recorded: "1.0000", sdk: "1.1000" }]);
});

test("a gap of more than $0.01 gives a warning only above 2 %", async () => {
  const id = newProject();
  await runTurn(id, { usd: 1, sdkTotalUsd: 1 });
  await runTurn(id, { usd: 1, sdkTotalUsd: 2.019 });
  await runTurn(id, { usd: 1, sdkTotalUsd: 3 }); // an increase of 0.981
  await runTurn(id, { usd: 1, sdkTotalUsd: 4.021 });
  await runTurn(id, { usd: 1, sdkTotalUsd: 5 }); // an increase of 0.979
  assert.deepEqual(warnings(id), [{ recorded: "1.0000", sdk: "1.0210" }, { recorded: "1.0000", sdk: "0.9790" }]);
});

test("a gap of more than 2 % gives a warning only above $0.01", async () => {
  const id = newProject();
  await runTurn(id, { usd: 0.02, sdkTotalUsd: 0.02 });
  await runTurn(id, { usd: 0.02, sdkTotalUsd: 0.049 }); // 45 % off, but $0.009
  await runTurn(id, { usd: 0.02, sdkTotalUsd: 0.08 }); // $0.011
  assert.deepEqual(warnings(id), [{ recorded: "0.0200", sdk: "0.0310" }]);
});

test("after \"new conversation\", the first turn is not measured against the old conversation's total", async () => {
  const id = newProject();
  await runTurn(id, { usd: 0.2, sdkTotalUsd: 0.2 });
  resetAgentSession(id);
  await runTurn(id, { usd: 1, sdkTotalUsd: 1 });
  assert.equal(resumed.at(-1), undefined, "a new conversation was started");
  await runTurn(id, { usd: 1, sdkTotalUsd: 2.1 }); // 10 % off
  assert.deepEqual(warnings(id), [{ recorded: "1.0000", sdk: "1.1000" }]);
});

test("a conversation that was lost and started again is not measured against the lost one's total", async () => {
  const id = newProject();
  await runTurn(id, { usd: 0.2, sdkTotalUsd: 0.2 });
  await runTurn(id, { usd: 0, conversationLost: true }, { usd: 1, sdkTotalUsd: 1 });
  assert.equal(resumed.at(-1), undefined, "a new conversation was started");
  await runTurn(id, { usd: 1, sdkTotalUsd: 2.1 }); // 10 % off
  assert.deepEqual(warnings(id), [{ recorded: "1.0000", sdk: "1.1000" }]);
});

test("a new conversation whose first turn was stopped before it cost anything is not measured against the old one's total", async () => {
  const id = newProject();
  await runTurn(id, { usd: 0.2, sdkTotalUsd: 0.2 });
  resetAgentSession(id);
  await runTurn(id, { usd: 0, stop: () => stopAgentTurn(id) });
  await runTurn(id, { usd: 1, sdkTotalUsd: 1 });
  assert.ok(resumed.at(-1), "the new conversation was resumed");
  await runTurn(id, { usd: 1, sdkTotalUsd: 2.1 }); // 10 % off
  assert.deepEqual(warnings(id), [{ recorded: "1.0000", sdk: "1.1000" }]);
});

// A stopped turn ends without the SDK's total, so the increase of the turn after it is not known:
// the next total may or may not hold what the stopped turn cost. Neither may raise a false alarm.
for (const [holds, total] of [["holds", 1.8], ["leaves out", 1.5]] as const) {
  test(`the turn after a stopped one gives no false warning when the SDK's total ${holds} the stopped turn's cost`, async () => {
    const id = newProject();
    await runTurn(id, { usd: 0.5, sdkTotalUsd: 0.5 });
    await runTurn(id, { usd: 0.3, stop: () => stopAgentTurn(id) });
    await runTurn(id, { usd: 1, sdkTotalUsd: total });
    await runTurn(id, { usd: 1, sdkTotalUsd: total + 1.1 }); // 10 % off
    assert.deepEqual(warnings(id), [{ recorded: "1.0000", sdk: "1.1000" }]);
  });
}

test("a failed turn for which the SDK reports a total of zero gives no false warning, nor does the turn after it", async () => {
  const id = newProject();
  await runTurn(id, { usd: 0.5, sdkTotalUsd: 0.5 });
  await runTurn(id, { usd: 0.3, sdkTotalUsd: 0, subtype: "error_during_execution" });
  await runTurn(id, { usd: 1, sdkTotalUsd: 1.8 });
  await runTurn(id, { usd: 1, sdkTotalUsd: 2.9 }); // 10 % off
  assert.deepEqual(warnings(id), [{ recorded: "1.0000", sdk: "1.1000" }]);
});

test("turns of another project do not enter the comparison", async () => {
  const [id, other] = [newProject(), newProject()];
  await runTurn(id, { usd: 0.5, sdkTotalUsd: 0.5 });
  await runTurn(other, { usd: 0.8, sdkTotalUsd: 0.8 });
  await runTurn(id, { usd: 1, sdkTotalUsd: 1.5 });
  await runTurn(id, { usd: 1, sdkTotalUsd: 2.6 }); // 10 % off
  assert.deepEqual(warnings(id), [{ recorded: "1.0000", sdk: "1.1000" }]);
  assert.deepEqual(warnings(other), []);
});

test("the warning is appended: the tool calls already in the log stay", async () => {
  const id = newProject();
  const call = { hook_event_name: "PostToolUse", tool_name: "mcp__renderism__look_at", tool_input: {}, tool_response: {}, tool_use_id: "t1", session_id: "s", transcript_path: "", cwd: "" } as const;
  await toolAudit(id)(call, "t1", { signal: new AbortController().signal });
  await runTurn(id, { usd: 1, sdkTotalUsd: 0.9 });
  const lines = logLines(id);
  assert.equal(lines.length, 2);
  assert.equal(lines[0]?.tool, "mcp__renderism__look_at");
  assert.ok(lines[1]?.warning);
});

test("a turn stopped before it cost anything leaves a $0 ledger row, and the turn after it gives no false warning", async () => {
  const id = newProject();
  await runTurn(id, { usd: 0.5, sdkTotalUsd: 0.5 });
  await runTurn(id, { usd: 0, stop: () => stopAgentTurn(id) });
  assert.deepEqual(ledger(id).map((row) => cents(row.amountUsd)), ["0.5000", "0.0000"]);
  // The SDK may count the request that was cut off, here $0.30, though no usage of it reached us.
  await runTurn(id, { usd: 1, sdkTotalUsd: 1.8 });
  await runTurn(id, { usd: 1, sdkTotalUsd: 2.9 }); // 10 % off
  assert.deepEqual(warnings(id), [{ recorded: "1.0000", sdk: "1.1000" }]);
});

test("a resumed turn we counted as zero while the SDK's total rose gets a ledger row with the SDK's figure, and one warning", async () => {
  const id = newProject();
  await runTurn(id, { usd: 0.5, sdkTotalUsd: 0.5 });
  await runTurn(id, { usd: 0, sdkTotalUsd: 0.8 });
  const rows = ledger(id);
  assert.equal(rows.length, 2, "one row per turn");
  assert.equal(cents(rows[1]?.amountUsd), "0.0000", "the comparison does not change the recorded cost");
  assert.equal(cents(rows[1]?.meta.sdkTurnUsd), "0.3000");
  assert.deepEqual(warnings(id), [{ recorded: "0.0000", sdk: "0.3000" }]);
});

test("a resumed turn we counted as zero gets its ledger row but no warning when the SDK's total rose by less than $0.01", async () => {
  const id = newProject();
  await runTurn(id, { usd: 0.5, sdkTotalUsd: 0.5 });
  await runTurn(id, { usd: 0, sdkTotalUsd: 0.509 });
  assert.deepEqual(ledger(id).map((row) => cents(row.meta.sdkTurnUsd)).at(-1), "0.0090");
  assert.equal(ledger(id).length, 2, "one row per turn");
  assert.deepEqual(warnings(id), []);
});

// Two ways a log cannot be written. The second fails with ENOENT, which on a resumed turn is also
// how a missing conversation shows, and that one is started again: the turn must not be run twice.
for (const [how, block] of [
  ["a folder is in its place", (log: string) => void mkdirSync(log)],
  ["it points to a place that is gone", (log: string) => symlinkSync(join(dir, "gone", "log.jsonl"), log)],
] as const) {
  test(`a log that cannot be written (${how}) does not fail the turn or record its cost twice`, async (t) => {
    t.mock.method(console, "error", () => {}); // the app may report it there
    const id = newProject();
    await runTurn(id, { usd: 0.5, sdkTotalUsd: 0.5 });
    block(core.resolveInProject(id, "logs/agent-tools.jsonl"));
    const callsBefore = resumed.length;
    await runTurn(id, { usd: 1, sdkTotalUsd: 1.6 }); // 10 % off: there is a warning to write
    assert.equal(resumed.length, callsBefore + 1, "the turn ran once");
    assert.deepEqual(ledger(id).map((row) => cents(row.amountUsd)), ["0.5000", "1.0000"]);
    assert.equal(cents(ledger(id)[1]?.meta.sdkTurnUsd), "1.1000");
    assert.equal(core.listMessages(id).filter((message) => message.kind === "result").length, 2, "both turns ended with their result");
  });
}
