// Issue #112 (C9 · Check every render against its source, area by area): a check and the end of its turn.
//
// Once the request is sent, the service may bill it, so the check runs to its end whatever becomes of
// the turn (Stop, or its cap): it is charged once, with its view and its turn, its findings are stored,
// and the closing line of the turn holds the ledger's total. Before the request is sent, Stop means no
// call and no charge. A service that never answers is given up after a time limit of the check's own,
// and charged at the estimate, marked as such, because it may have been billed.
//
// The limit must run on the standard timers (AbortSignal.timeout, or setTimeout as a global), looked up
// when the check is made: the test makes long waits short. Nothing else about how it is built matters.
// The SDK and the checking model are replaced (./support); nothing is paid.
import { replyEnds, replyStarts, scriptTurn, turnEnds } from "./support/live-sdk.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { renderOf, sampleView } from "../../verification/test/support/camera-images.ts";
import { answerChecks, CHECK_USD, type CheckRequest, type Reported } from "./support/checker-service.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-check-stop-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
const core = await import("@renderism/core");
const { PAID_TOOLS, startAgentTurn, stopAgentTurn } = await import("../src/index.ts");
const { projectTools } = await import("../src/tools.ts");
const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const picture = await renderOf(sampleView("street-side.jpg"));
const RENDER = "renders/0a1b2c3d.png";
const DIFFERENCE: Reported = { pair: 1, kind: "missing", source_shows: "a round window", render_shows: "a plain wall", confidence: "high", importance: "important" };

function project() {
  const { id } = core.createProject({ title: "A check and Stop" });
  const source = core.saveInput(id, { filename: "street-side.jpg", mime: "image/jpeg", bytes: sampleView("street-side.jpg"), kind: "snapshot", size: { width: 1480, height: 740 } }).relPath;
  core.ensureProjectDirs(id);
  writeFileSync(core.resolveInProject(id, RENDER), picture);
  core.addArtifact({ projectId: id, kind: "render", relPath: RENDER, meta: { source, camera: { moved: false, scale: 1, shiftX: 0, shiftY: 0 } } });
  return { id, source };
}
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function until(what: string, holds: () => boolean) {
  for (let waited = 0; !holds(); waited += 10) {
    assert.ok(waited < 20_000, `waited for: ${what}`);
    await wait(10);
  }
}
/** A promise, and how to keep it. */
function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open: () => open(), opened };
}

const stored = (id: string) => (core.getArtifactByPath(id, RENDER)!.meta.check as { findings: { id: string; renderShows: string }[] } | undefined)?.findings;
const charges = (id: string) => core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === id && row.kind === "check")
  .map((row) => ({ usd: Number(row.amountUsd.toFixed(6)), view: row.view, turnId: row.turnId, estimated: JSON.parse(row.meta).estimated === true }));
const turnIds = (id: string) => core.listMessages(id).filter((message) => message.role === "user").map((message) => message.id);
const closings = (id: string) => core.listMessages(id).filter((message) => message.kind === "result").map((message) => message.data);
const near = (actual: number | undefined, expected: number, what: string) =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 0.0001, `${what}: ${actual}, not ${expected}`);

/** A turn that has cost `usd`, asks for the check, and goes on with `then` while the service is answering. */
async function turnWithCheck(id: string, requests: CheckRequest[], usd: number, then: () => void | Promise<void>) {
  scriptTurn(async function* ({ callTool }) {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(usd - 0.1);
    void callTool("check_render", { render: RENDER });
    await until("the request to the checker", () => requests.length === 1);
    await then();
    yield replyStarts("reply-2", 0);
    yield replyEnds(0.3);
    yield turnEnds(usd + 0.3);
  });
  await startAgentTurn(id, "Render my view").done;
}
/** The check in flight when its turn ended was finished, charged once to that turn, and stored; the line of the turn says so. */
async function assertFinished(id: string, source: string, requests: CheckRequest[], assistantUsd: number) {
  await until("the check that was in flight to be charged and stored", () => charges(id).length > 0 && stored(id) !== undefined);
  assert.equal(requests.length, 1, "calls to the checker");
  assert.deepEqual(charges(id), [{ usd: CHECK_USD, view: source, turnId: turnIds(id)[0], estimated: false }]);
  assert.deepEqual(stored(id)!.map((finding) => finding.renderShows), ["a plain wall"]);
  const lines = closings(id).filter((line) => line.turnId === turnIds(id)[0]);
  assert.equal(lines.length, 1, "one closing line");
  near(lines[0]!.cost.totalUsd, assistantUsd + CHECK_USD, "the closing line's total");
  near(lines[0]!.cost.totalUsd, core.turnSpending(id, turnIds(id)[0]!).totalUsd, "which is the ledger's");
}

test("Stop while the service is answering: the check finishes, is charged once with its view and its turn, its findings are stored, and the closing line holds the ledger's total", async () => {
  const { id, source } = project();
  const { open, opened } = gate();
  const requests = answerChecks([DIFFERENCE], { until: opened });
  await turnWithCheck(id, requests, 0.3, () => stopAgentTurn(id));
  assert.equal(charges(id).length, 0, "not answered yet");
  open();
  await assertFinished(id, source, requests, 0.3);

  // Asked again in a new turn, the stored findings come back.
  let told = "";
  scriptTurn(async function* ({ guardedCall }) {
    told = (await guardedCall("check_render", { render: RENDER })).text;
    yield turnEnds(0);
  });
  await startAgentTurn(id, "Go on").done;
  assert.ok(told.includes("a plain wall"), told);
  assert.equal(requests.length, 1, "no second call");
  assert.equal(charges(id).length, 1);
});

test("the turn's cap reached while the service is answering: the check finishes, is charged once and stored, and the closing line holds the ledger's total", async () => {
  const { id, source } = project();
  const { open, opened } = gate();
  const requests = answerChecks([DIFFERENCE], { until: opened });
  await turnWithCheck(id, requests, 2.8, () => {}); // the next reply takes it to $3.10
  assert.match(String(closings(id)[0]?.note), /spending cap/);
  open();
  await assertFinished(id, source, requests, 3.1);
});

test("a check asked for again in a new turn, while the one of the stopped turn is still being answered, makes no second call: both get its findings, and the first turn pays", async () => {
  const { id, source } = project();
  const { open, opened } = gate();
  const requests = answerChecks([DIFFERENCE], { until: opened });
  await turnWithCheck(id, requests, 0.3, () => stopAgentTurn(id));

  let told = { ran: false, text: "" };
  scriptTurn(async function* ({ guardedCall }) {
    yield replyStarts("reply-3", 0.05);
    yield replyEnds(0.05);
    const asked = guardedCall("check_render", { render: RENDER });
    await wait(1000); // long enough for a second call to be made
    open();
    told = await asked;
    yield turnEnds(0.1);
  });
  await startAgentTurn(id, "Go on").done;

  await assertFinished(id, source, requests, 0.3);
  assert.equal(told.ran, true, told.text);
  assert.ok(told.text.includes(stored(id)![0]!.id));
  near(closings(id).at(-1)!.cost.totalUsd, 0.1, "the second turn's line: its own work alone");
});

test("Stop before the request is sent: no call, no charge, and the render can be checked in a later turn", async () => {
  const { id, source } = project();
  const requests = answerChecks([DIFFERENCE]);
  let asked: Promise<unknown> | undefined;
  scriptTurn(async function* ({ callTool }) {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(0.2);
    asked = callTool("check_render", { render: RENDER });
    stopAgentTurn(id); // its pictures are still being cut
    yield replyStarts("reply-2", 0);
  });
  await startAgentTurn(id, "Render my view").done;
  await asked;
  assert.equal(requests.length, 0, "calls to the checker");
  assert.deepEqual(charges(id), []);
  assert.equal(stored(id), undefined);

  scriptTurn(async function* ({ callTool }) {
    assert.notEqual((await callTool("check_render", { render: RENDER })).isError, true);
    yield turnEnds(0);
  });
  await startAgentTurn(id, "Go on").done;
  assert.deepEqual(charges(id), [{ usd: CHECK_USD, view: source, turnId: turnIds(id)[1], estimated: false }]);
});

test("a service that never answers: the check gives up by itself, is charged at the estimate, marked as one, and can be made again", async (t) => {
  const { id, source } = project();
  const requests = answerChecks([DIFFERENCE], { until: new Promise(() => {}) });
  // Every wait of ten seconds or more lasts 50 ms.
  const [realTimeout, realAfter] = [globalThis.setTimeout, AbortSignal.timeout];
  const shorter = (ms: number | undefined) => (ms !== undefined && ms >= 10_000 ? 50 : ms ?? 0);
  t.mock.method(AbortSignal, "timeout", (ms: number) => realAfter.call(AbortSignal, shorter(ms)));
  t.mock.method(globalThis, "setTimeout", (run: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => realTimeout(run, shorter(ms), ...args));

  const turnId = core.addMessage({ projectId: id, role: "user", kind: "text", data: { text: "Render my view" } }).id;
  const tool = projectTools(id, new AbortController().signal, turnId).check_render;
  const ask = () => tool.handler({ render: RENDER }, {});
  const ended = await Promise.race([ask(), new Promise<"still waiting">((resolve) => realTimeout(() => resolve("still waiting"), 9_000))]);
  t.mock.restoreAll();

  assert.equal(requests.length, 1, "the request was sent once");
  assert.notEqual(ended, "still waiting", "the check ends by itself");
  assert.equal((ended as { isError?: boolean }).isError, true);
  assert.equal(stored(id), undefined, "the render stays unchecked");
  const estimate = { usd: PAID_TOOLS.check_render!({ render: RENDER }), view: source, turnId, estimated: true };
  assert.deepEqual(charges(id), [estimate]);

  answerChecks([DIFFERENCE]);
  assert.notEqual((await ask()).isError, true);
  assert.deepEqual(charges(id), [estimate, { usd: CHECK_USD, view: source, turnId, estimated: false }]);
});
