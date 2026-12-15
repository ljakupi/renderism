// Issue #113 (W23 · Spending overview): a turn's cost is in the ledger from its first reply on, once,
// however the turn ends; its images are recorded with it; and the line under the reply is the ledger's.
// The figures are read through @renderism/core (contract in packages/core/test/spending.test.ts).
//
// The contract here.
//   - A request's turnId is the id of the user's message that started it. The turn has one ledger row
//     (provider "anthropic", kind "agent_turn"), updated as usage arrives. `running` is true in
//     spendingOverview and turnSpending until the turn ends, or the app is started again.
//   - render_view's image belongs to the turn that called it. A 4K version never belongs to a turn.
//   - The message that closes a turn (kind "result") holds the ledger's figures as data.cost:
//       { assistantUsd, images, imagesUsd, totalUsd, estimatedUsd }
//     also when an image of the turn is charged after the turn was stopped. A turn that fails after it
//     cost something is closed the same way, after its error.
//   - A turn started again because its conversation was lost is still one turn: one row, one limit.
//   - projectStateBlock gives the assistant the app's estimate for rendering the included views, both
//     ends of the range in dollars with two decimals.
//
// Whole turns run with the SDK replaced (./support/live-sdk.ts) and the image model's service stubbed.
import { errorResult, replyEnds, replyStarts, scriptTurn, turnEnds, type Script } from "./support/live-sdk.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { answerWithUsage } from "../../render/test/support/image-model-service.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-spending-"));
process.env.RENDERISM_DATA_DIR = dir;
/** At the list prices this render costs $0.052119. */
answerWithUsage({ total_input_tokens: 6256, total_thought_tokens: 1218, total_output_tokens: 1120 });
const IMAGE_USD = 0.052119;
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const { deliveryVersion, renderView } = await import("@renderism/render");
const { projectStateBlock, startAgentTurn, stopAgentTurn, SYSTEM_PROMPT } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const near = (actual: number | undefined, expected: number, what: string) =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 0.00005, `${what}: ${actual}, not ${expected}`);
const newProject = () => core.createProject({ title: "Spending of turns" }).id;
const addView = (projectId: string, filename = "front.jpg") =>
  core.saveInput(projectId, { filename, mime: "image/jpeg", bytes: readFileSync(fileURLToPath(new URL("./fixtures/front.jpg", import.meta.url))), kind: "snapshot" }).relPath;
const render = (source: string) => ({ source, view_notes: "", style_references: [], samples: [], label: "" });

const runTurn = (projectId: string, script: Script, text = "Render my views") => {
  scriptTurn(script);
  return startAgentTurn(projectId, text).done;
};
const errors = (projectId: string) => core.listMessages(projectId).filter((message) => message.kind === "error").map((message) => message.data.text);
const turnRows = (projectId: string) =>
  core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === projectId && row.kind === "agent_turn");
/** The closing message of the last turn. */
const closing = (projectId: string) => core.listMessages(projectId).filter((message) => message.kind === "result").at(-1);

/** The project has one request, over, whose cost is in the ledger once. */
function assertChargedOnce(projectId: string, usd: number) {
  assert.equal(turnRows(projectId).length, 1, "one ledger row for the turn");
  near(core.costSummary(projectId).spentUsd, usd, "the project's total");
  const { requests } = core.spendingOverview(projectId);
  assert.equal(requests.length, 1);
  near(requests[0]?.assistantUsd, usd, "the request");
  assert.equal(requests[0]?.running, false, "it is not running any more");
}

test("the summary includes a running turn's cost so far, marked as running, from the start of its first reply", async () => {
  const id = newProject();
  const seen: { spentUsd: number; running: boolean | undefined }[] = [];
  const look = () => seen.push({ spentUsd: core.costSummary(id).spentUsd, running: core.spendingOverview(id).requests[0]?.running });
  await runTurn(id, async function* () {
    yield replyStarts("reply-1", 0.1);
    look();
    yield replyEnds(0.2);
    look();
    yield replyStarts("reply-2", 0.04);
    yield replyEnds(0.3);
    look();
    yield turnEnds(0.64);
  });
  assert.deepEqual(errors(id), []);
  assert.deepEqual(seen.map((at) => [at.spentUsd.toFixed(4), at.running]), [["0.1000", true], ["0.3000", true], ["0.6400", true]]);
  assertChargedOnce(id, 0.64);
});

test("the page is told the total while the turn runs, not only at its end", async () => {
  const id = newProject();
  const told: number[] = [];
  const stopListening = core.subscribe(id, (event) => event.type === "cost.updated" && told.push(event.cost.spentUsd));
  let duringTheTurn: number[] = [];
  await runTurn(id, async function* () {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(0.2);
    duringTheTurn = [...told];
    yield turnEnds(0.3);
  });
  stopListening();
  near(duringTheTurn.at(-1), 0.3, "the last total sent before the end");
});

test("the budget check counts a running turn's cost so far", async () => {
  const id = newProject();
  core.updateProject(id, { budgetUsd: 1 });
  const decisions: boolean[] = [];
  await runTurn(id, async function* () {
    decisions.push(core.checkBudget(id, 0.4).allowed);
    yield replyStarts("reply-1", 0.2);
    yield replyEnds(0.5);
    decisions.push(core.checkBudget(id, 0.4).allowed, core.checkBudget(id, 0.2).allowed);
    yield turnEnds(0.7);
  });
  assert.deepEqual(errors(id), []);
  assert.deepEqual(decisions, [true, false, true]);
});

test("a turn that ends settles on the SDK's figure when a new conversation cost more than was counted, in the same row", async () => {
  const id = newProject();
  await runTurn(id, async function* () {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(0.2);
    yield turnEnds(0.35);
  });
  assertChargedOnce(id, 0.35);
});

test("a turn that is stopped leaves its cost so far in the ledger exactly once", async () => {
  const id = newProject();
  await runTurn(id, async function* () {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(0.2);
    stopAgentTurn(id);
    yield replyStarts("reply-2", 0);
  });
  assertChargedOnce(id, 0.3);
});

test("a turn that reaches its cap leaves its cost so far in the ledger exactly once", async () => {
  const id = newProject();
  await runTurn(id, async function* () {
    yield replyStarts("reply-1", 0.5);
    yield replyEnds(1);
    yield replyStarts("reply-2", 0.5);
    yield replyEnds(1.2);
    throw new Error("the turn went on past its cap");
  });
  assert.deepEqual(errors(id), []);
  assertChargedOnce(id, 3.2);
});

test("a turn that fails leaves its cost so far in the ledger exactly once", async () => {
  const crashed = newProject();
  await runTurn(crashed, async function* () {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(0.2);
    throw new Error("the connection was lost");
  });
  assert.equal(errors(crashed).length, 1, "the failure is shown");
  assertChargedOnce(crashed, 0.3);

  const ended = newProject();
  await runTurn(ended, async function* () {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(0.2);
    yield turnEnds(0, "error_during_execution");
  });
  assertChargedOnce(ended, 0.3);
});

test("a turn that is cut off by a restart leaves its cost so far in the ledger exactly once, and the next turn adds its own", async () => {
  const id = newProject();
  core.closeDb();
  const child = spawn(process.execPath, [fileURLToPath(new URL("./support/turn-to-kill.ts", import.meta.url)), id], { env: process.env, stdio: ["ignore", "pipe", "inherit"] });
  const ended = once(child, "exit");
  const said = await Promise.race([once(child.stdout, "data").then(([chunk]) => String(chunk)), ended.then(() => "the process ended by itself")]);
  child.kill("SIGKILL");
  await ended;
  assert.match(said, /spent/);

  assertChargedOnce(id, 0.3);
  core.closeDb();
  assertChargedOnce(id, 0.3); // and after one more restart

  await runTurn(id, async function* () {
    yield replyStarts("reply-after", 0.1);
    yield replyEnds(0.4);
    yield turnEnds(0.8);
  }, "Go on");
  assert.deepEqual(errors(id), []);
  assert.equal(turnRows(id).length, 2, "one row per turn");
  near(core.costSummary(id).spentUsd, 0.8, "both turns");
  const log = core.resolveInProject(id, "logs/agent-tools.jsonl");
  assert.doesNotMatch(existsSync(log) ? readFileSync(log, "utf8") : "", /"warning"/, "the cut-off turn raises no false alarm about the next one's cost");
});

test("a failed turn that cost something gets its cost line after the error: assistant, images and total from the ledger", async () => {
  const id = newProject();
  const source = addView(id);
  await runTurn(id, async function* ({ callTool }) {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(0.2);
    await callTool("render_view", render(source));
    throw new Error("the connection was lost");
  });
  const kinds = core.listMessages(id).map((message) => message.kind).filter((kind) => kind === "error" || kind === "result");
  assert.deepEqual(kinds, ["error", "result"], "the error, then the line that closes the turn");
  const cost = closing(id)?.data.cost;
  near(cost?.assistantUsd, 0.3, "the assistant");
  assert.equal(cost?.images, 1);
  near(cost?.imagesUsd, IMAGE_USD, "images");
  near(cost?.totalUsd, 0.3 + IMAGE_USD, "the total");
  near(core.costSummary(id).spentUsd, 0.3 + IMAGE_USD, "the ledger");
});

// A conversation can turn out to be lost after some of the turn's usage was counted. The app then starts
// the turn again in a new conversation; for the user it is one request, with one cost and one limit.
const CONVERSATION_LOST = "No conversation found with session ID: gone";
/** A project whose conversation has begun, with a first turn of $0.10, so that the next turn resumes it. */
async function projectWithConversation() {
  const id = newProject();
  await runTurn(id, async function* () {
    yield replyStarts("reply-0", 0);
    yield replyEnds(0.1);
    yield turnEnds(0.1);
  });
  return id;
}
/** The next turn's first attempt: it costs `usd`, then its conversation is lost. */
const scriptLostAttempt = (usd: number) =>
  scriptTurn(async function* () {
    yield replyStarts("reply-lost", 0);
    yield replyEnds(usd);
    throw new Error(CONVERSATION_LOST);
  });

test("a turn started again because its conversation was lost keeps the usage counted before: one ledger row, the whole cost", async () => {
  const id = await projectWithConversation();
  scriptLostAttempt(0.3);
  await runTurn(id, async function* () {
    yield replyStarts("reply-again", 0.1);
    yield replyEnds(0.3);
    yield turnEnds(0.4);
  });
  assert.deepEqual(errors(id), []);
  assert.equal(turnRows(id).length, 2, "one row per turn");
  near(core.costSummary(id).spentUsd, 0.8, "the project: $0.10, and $0.30 and $0.40");
  near(closing(id)?.data.cost?.totalUsd, 0.7, "the line under the reply");
  assert.deepEqual(core.spendingOverview(id).requests.map((request) => request.running), [false, false]);
});

test("a turn started again: when the SDK's figure for the new conversation is above our count, the usage before the loss is added to it", async () => {
  const id = await projectWithConversation();
  scriptLostAttempt(0.3);
  await runTurn(id, async function* () {
    yield replyStarts("reply-again", 0.1);
    yield replyEnds(0.3);
    yield turnEnds(0.5);
  });
  near(closing(id)?.data.cost?.totalUsd, 0.8, "$0.30 before the loss and the SDK's $0.50 after it");
});

test("a turn started again raises no false alarm about its cost: the SDK's figure covers the new conversation only", async () => {
  const id = await projectWithConversation();
  scriptLostAttempt(0.3);
  await runTurn(id, async function* () {
    yield replyStarts("reply-again", 0.1);
    yield replyEnds(0.3);
    yield turnEnds(0.4);
  });
  const log = core.resolveInProject(id, "logs/agent-tools.jsonl");
  assert.doesNotMatch(existsSync(log) ? readFileSync(log, "utf8") : "", /"warning"/);
});

test("a turn started again is stopped when both attempts together reach the turn's limit, and not before", async () => {
  const id = await projectWithConversation();
  let wentOnBelowTheLimit = false;
  scriptLostAttempt(1.6);
  await runTurn(id, async function* () {
    yield replyStarts("reply-again", 0);
    yield replyEnds(1.2); // 2.80 of 3.00
    wentOnBelowTheLimit = true;
    yield replyStarts("reply-last", 0);
    yield replyEnds(0.4); // 3.20
    throw new Error("the turn went on past its limit");
  });
  assert.equal(wentOnBelowTheLimit, true, "$2.80 is within the limit");
  assert.deepEqual(errors(id), []);
  near(closing(id)?.data.cost?.totalUsd, 3.2, "the turn");
});

test("a turn started again in a project with little budget left may spend all that was left, and no more: the first attempt is not counted twice", async () => {
  const id = await projectWithConversation();
  core.updateProject(id, { budgetUsd: 1 }); // 0.90 left for the turn
  let wentOnBelowTheLimit = false;
  scriptLostAttempt(0.4);
  await runTurn(id, async function* () {
    yield replyStarts("reply-again", 0);
    yield replyEnds(0.4); // 0.80 of 0.90
    wentOnBelowTheLimit = true;
    yield replyStarts("reply-last", 0);
    yield replyEnds(0.2); // 1.00
    throw new Error("the turn went on past what was left of the budget");
  });
  assert.equal(wentOnBelowTheLimit, true, "$0.80 is within the $0.90 that was left");
  assert.deepEqual(errors(id), []);
  near(closing(id)?.data.cost?.totalUsd, 1, "the turn");
});

/** A turn that costs $0.30 and is stopped while the image model is making its image, which arrives afterwards. */
async function stopDuringRender(id: string, source: string) {
  const answer = globalThis.fetch;
  let arrive = () => {};
  const arrived = new Promise<void>((resolve) => (arrive = resolve));
  let asked = () => {};
  const requested = new Promise<void>((resolve) => (asked = resolve));
  globalThis.fetch = async (...args) => {
    asked();
    await arrived;
    return answer(...args);
  };
  try {
    await runTurn(id, async function* ({ callTool }) {
      yield replyStarts("reply-1", 0.1);
      yield replyEnds(0.2);
      void callTool("render_view", render(source));
      await requested;
      stopAgentTurn(id);
      yield replyStarts("reply-2", 0);
    });
    arrive();
    await Promise.all(core.listJobs(id).map((job) => core.waitForJob(job.id)));
  } finally {
    globalThis.fetch = answer;
  }
}

/** The closing messages of the project's turns, oldest first, each with the total it states. */
const closingTotals = (projectId: string) =>
  core.listMessages(projectId).filter((message) => message.kind === "result").map((message) => message.data.cost?.totalUsd.toFixed(4));

for (const [how, subtype, text] of [
  ["fails while it runs", "error_during_execution", "API Error 500"],
  ["reaches its last step", "error_max_turns", "Reached maximum number of turns (60)"],
  ["fails at the API", "success", "API Error: 529 overloaded"],
] as const) {
  test(`a turn that ${how}, which the SDK reports as an error result and then throws, has exactly one closing line`, async () => {
    const id = newProject();
    await runTurn(id, async function* () {
      yield replyStarts("reply-1", 0.1);
      yield replyEnds(0.2);
      yield turnEnds(0.3, subtype, true);
      throw errorResult(text);
    });
    assertChargedOnce(id, 0.3);
    assert.deepEqual(closingTotals(id), ["0.3000"]);
  });
}

/** The next turn's first attempt: its conversation is lost, reported as the SDK does, before it cost anything. */
const scriptLostConversation = () =>
  scriptTurn(async function* () {
    yield turnEnds(0, "error_during_execution");
    throw errorResult(CONVERSATION_LOST);
  });

test("a turn started again after the SDK reported the lost conversation as an error result has one closing line, after its reply, with the ledger's total", async () => {
  const id = newProject();
  core.setAgentSessionId(id, "gone");
  scriptLostConversation();
  await runTurn(id, async function* () {
    yield replyStarts("reply-again", 0.1);
    yield { type: "assistant", parent_tool_use_id: null, message: { id: "reply-again", content: [{ type: "text", text: "Done." }] } };
    yield replyEnds(0.2);
    yield turnEnds(0.3);
  });
  assert.deepEqual(errors(id), []);
  assertChargedOnce(id, 0.3);
  assert.deepEqual(closingTotals(id), ["0.3000"]);
  assert.deepEqual(core.listMessages(id).map((message) => message.kind).slice(-2), ["text", "result"]);
});

test("a turn started again, then stopped while an image is made: its one closing line holds the ledger's total once the image arrives", async () => {
  const id = newProject();
  const source = addView(id);
  core.setAgentSessionId(id, "gone");
  scriptLostConversation();
  await stopDuringRender(id, source);
  const charged = core.costSummary(id).spentUsd;
  near(charged, 0.3 + IMAGE_USD, "the ledger");
  near(closing(id)?.data.cost?.totalUsd, charged, "the line of the stopped turn");
  assert.equal(closing(id)?.data.cost?.images, 1);
  assert.equal(closingTotals(id).length, 1, "closing lines of the one turn");
});

test("an image the assistant renders belongs to its request and its view, and the line under the reply gives assistant, images and total from the ledger", async () => {
  const id = newProject();
  const source = addView(id);
  await runTurn(id, async function* ({ callTool }) {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(0.2);
    await callTool("render_view", render(source));
    yield turnEnds(0.3);
  }, "Render the front");
  assert.deepEqual(errors(id), []);
  const overview = core.spendingOverview(id);
  const request = overview.requests[0];
  assert.equal(overview.requests.length, 1);
  assert.equal(request?.turnId, core.listMessages(id).find((message) => message.role === "user")?.id);
  assert.equal(request?.text, "Render the front");
  assert.equal(request?.images, 1);
  near(request?.imagesUsd, IMAGE_USD, "the request's image");
  near(overview.views.find((view) => view.view === source)?.totalUsd, IMAGE_USD, "the view");

  const cost = closing(id)?.data.cost;
  near(cost?.assistantUsd, 0.3, "the line: the assistant");
  assert.equal(cost?.images, 1);
  near(cost?.imagesUsd, IMAGE_USD, "the line: images");
  near(cost?.totalUsd, 0.3 + IMAGE_USD, "the line: the total");
});

test("the line under a reply with no new images still gives the assistant's cost, and not the images of the request before", async () => {
  const id = newProject();
  const source = addView(id);
  await runTurn(id, async function* ({ callTool }) {
    await callTool("render_view", render(source));
    yield replyStarts("reply-a", 0.1);
    yield replyEnds(0.2);
    yield turnEnds(0.3);
  });
  await runTurn(id, async function* () {
    yield replyStarts("reply-b", 0.21);
    yield replyEnds(0.4);
    yield turnEnds(0.91);
  }, "Which materials are these?");
  const cost = closing(id)?.data.cost;
  near(cost?.assistantUsd, 0.61, "the assistant");
  assert.deepEqual([cost?.images, cost?.imagesUsd], [0, 0]);
  near(cost?.totalUsd, 0.61, "the total");
});

test("an image still being made when the user stops is charged to its request once it arrives, in the overview and in the line", async () => {
  const id = newProject();
  await stopDuringRender(id, addView(id));
  const charged = core.costSummary(id).spentUsd;
  const request = core.spendingOverview(id).requests[0];
  near(request?.totalUsd, charged, "the request holds all that was charged");
  near(request?.assistantUsd, 0.3, "the assistant");
  near(closing(id)?.data.cost?.totalUsd, charged, "the line under the reply");
});

test("a 4K version and a render made outside the turn while it runs are not part of its request", async () => {
  const id = newProject();
  const source = addView(id);
  const { relPath } = await renderView(id, { source });
  await runTurn(id, async function* () {
    yield replyStarts("reply-1", 0.1);
    await deliveryVersion(id, relPath);
    yield replyEnds(0.2);
    yield turnEnds(0.3);
  });
  assert.deepEqual(errors(id), []);
  const overview = core.spendingOverview(id);
  assert.equal(overview.fourK.count, 1);
  assert.equal(overview.requests[0]?.images, 0);
  assert.equal(overview.other.images, 2);
  near(closing(id)?.data.cost?.totalUsd, 0.3, "the line under the reply");
});

/** A request recorded for an estimate's history: the assistant's work on `views` views, at `usd` with the images. */
function pastRequest(views: number, usd: number) {
  const id = newProject();
  const turnId = core.addMessage({ projectId: id, role: "user", kind: "text", data: { text: "Render my views" } }).id;
  for (let i = 0; i < views; i++) core.addCost(id, { provider: "gemini", kind: "render", amountUsd: 0.05, turnId, view: `inputs/view-${i}.png` });
  core.addCost(id, { provider: "anthropic", kind: "agent_turn", amountUsd: usd - views * 0.05, turnId, meta: { subtype: "success" } });
}

test("a running request is no history for the estimate until it has ended", async () => {
  for (const usd of [4, 5, 6, 7]) pastRequest(7, usd);
  const id = newProject();
  let whileRunning: string | undefined;
  await runTurn(id, async function* () {
    const turnId = core.listMessages(id).find((message) => message.role === "user")!.id;
    for (let i = 0; i < 7; i++) core.addCost(id, { provider: "gemini", kind: "render", amountUsd: 0.05, turnId, view: `inputs/view-${i}.png` });
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(0.2);
    whileRunning = core.estimateRequest(7).basis;
    yield turnEnds(0.3);
  });
  assert.deepEqual(errors(id), []);
  assert.equal(whileRunning, "fixed");
  assert.equal(core.estimateRequest(7).basis, "history");
});

test("requests that failed at the API are no history for the estimate, though the SDK calls their result a success", async () => {
  for (let request = 0; request < 5; request++) {
    const id = newProject();
    await runTurn(id, async function* () {
      const turnId = core.listMessages(id).find((message) => message.role === "user")!.id;
      for (let i = 0; i < 6; i++) core.addCost(id, { provider: "gemini", kind: "render", amountUsd: 0.05, turnId, view: `inputs/view-${i}.png` });
      yield replyStarts("reply-1", 0.05);
      yield replyEnds(0.05);
      yield turnEnds(0.1, "success", true);
      throw errorResult("API Error: 529 overloaded");
    });
  }
  const { basis, usd } = core.estimateRequest(6);
  assert.deepEqual([basis, usd.toFixed(4)], ["fixed", (6 * core.AGENT_USD_PER_VIEW).toFixed(4)], "five failed requests");
  for (const total of [4, 5, 6, 7, 8]) pastRequest(6, total);
  near(core.estimateRequest(6).usd, 6, "the median of the five that were finished");
});

test("the assistant is given the app's estimate for rendering the included views, its own work counted", () => {
  for (const usd of [3.1, 3.7, 4.3, 4.9, 5.5]) pastRequest(3, usd);
  const id = newProject();
  for (const name of ["front.jpg", "garden.jpg", "street.jpg", "left-out.jpg"]) addView(id, name);
  core.updateView(core.listViews(id).at(-1)!.id, { included: false });
  const { lowUsd, highUsd } = core.estimateRequest(3);
  const state = projectStateBlock(id);
  for (const usd of [lowUsd, highUsd]) assert.ok(state.includes(`$${usd.toFixed(2)}`), `the state names $${usd.toFixed(2)}:\n${state}`);
});

test("the assistant is told not to state what a turn cost", () => {
  const sentences = SYSTEM_PROMPT.split(/(?<=[.:;])\s+|\n/);
  assert.ok(
    sentences.some((sentence) => /\b(not|never)\b/i.test(sentence) && /\b(cost|costs|spent)\b/i.test(sentence) && /\b(turn|reply|request|run|work)\b/i.test(sentence)),
    "a sentence of the instructions says so",
  );
});
