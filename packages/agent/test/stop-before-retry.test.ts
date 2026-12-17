// Issue #22 (C2 · Automatic retry when the camera moved): the user's Stop and the automatic retry.
//
// After Stop no further paid call is started. The call already in flight is paid for whatever happens,
// so it runs to its end: its charge is recorded with its view and the request (the turn) it belongs
// to, and its picture is kept. When its camera moved, that first attempt stands, not rejected, as it
// does when the budget does not allow a retry: the view is not left without a render. A render that
// still waits in the queue (renders are made one at a time, whatever project they are for) is
// canceled and never makes its paid call. The one line that closes the turn holds what the ledger holds.
//
// Whole turns run with the SDK replaced (./support/live-sdk.ts), and once with the browser test's
// stand-in agent. The image model is stubbed and, as the real client, gives up when its signal is
// aborted. Nothing is paid.
import { replyEnds, replyStarts, scriptTurn, turnEnds } from "./support/live-sdk.ts";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { enlarged, renderOf, sampleView } from "../../verification/test/support/camera-images.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-stop-before-retry-"));
process.env.RENDERISM_DATA_DIR = dir;
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
const core = await import("@renderism/core");
const { registerRenderJobs, renderView } = await import("@renderism/render");
const { startAgentTurn, stopAgentTurn } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
  delete process.env.RENDERISM_STUB_AGENT;
});

const USAGE = { total_input_tokens: 6256, total_thought_tokens: 1218, total_output_tokens: 1120 };
const IMAGE_USD = 0.052119; // what USAGE costs (issue #46)
const ASSISTANT_USD = 0.3;
const near = (actual: number | undefined, expected: number, what: string) =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 0.00005, `${what}: ${actual}, not ${expected}`);

function projectWithView() {
  const { id } = core.createProject({ title: "Stop before the retry" });
  core.updateProject(id, { startMode: "existing" });
  const view = core.saveInput(id, {
    filename: "street-side.jpg", mime: "image/jpeg", bytes: sampleView("street-side.jpg"), kind: "snapshot", size: { width: 1480, height: 740 },
  });
  return { id, source: view.relPath };
}

/**
 * The image model, stubbed: the first picture shows the building 17 % larger than its source, any
 * later one is right. `asked(n)` is called while call n is in flight. A turn registers the app's own
 * client when it starts, so this is called once the turn is running.
 */
function imageModel(asked: (call: number) => void = () => {}) {
  const model = { calls: 0 };
  registerRenderJobs({
    generate: async (parts, opts = {}) => {
      const call = (model.calls += 1);
      const source = parts.flatMap((part) => ("image" in part ? [part.image.data] : []))[0]!;
      asked(call);
      const png = await renderOf(Buffer.from(source, "base64"), (image) => enlarged(image, call === 1 ? 1.17 : 1));
      opts.signal?.throwIfAborted();
      return { png, seconds: 1, usage: USAGE };
    },
  });
  return model;
}

/** Every render job of the project has come to its end, also one that outlived its turn. */
const jobsOver = (id: string) => Promise.all(core.listJobsOfType(id, "render.view").map((job) => core.waitForJob(job.id)));

/** A turn of the real session that costs $0.30 and renders the view, stopped when `stopWhen` says so. */
async function liveTurn(id: string, source: string, stopWhen: (stop: () => void) => ReturnType<typeof imageModel>) {
  let model = { calls: 0 };
  scriptTurn(async function* ({ callTool }) {
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(0.2);
    const stopped = new Promise<void>((resolve) => {
      model = stopWhen(() => {
        stopAgentTurn(id);
        resolve();
      });
    });
    const rendered = callTool("render_view", { source, view_notes: "", style_references: [], samples: [], label: "" });
    await Promise.race([stopped, rendered]);
    yield replyStarts("reply-2", 0); // the SDK ends here when the turn was stopped
    yield turnEnds(ASSISTANT_USD);
  });
  await startAgentTurn(id, "Render my view").done;
  await jobsOver(id);
  return model;
}

/** What the project holds after the turn: its renders (oldest first), charges for images, and closing lines. */
const held = (id: string) => ({
  renders: core.listArtifactsOfKind(id, "render").reverse(),
  charges: core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === id && row.kind === "render"),
  closings: core.listMessages(id).filter((message) => message.kind === "result"),
  request: core.listMessages(id).find((message) => message.role === "user")!,
});

/** Stop came before the retry: one call, paid, recorded, its picture standing as the view's render. */
function assertFirstAttemptStands(id: string, source: string, calls: number, assistantUsd: number) {
  assert.equal(calls, 1, "calls to the image model: none is started after Stop");
  const { renders, charges, closings, request } = held(id);

  assert.equal(charges.length, 1, "the call in flight is in the ledger");
  near(charges[0]!.amountUsd, IMAGE_USD, "its charge");
  assert.equal(charges[0]!.view, source, "with its view");
  assert.equal(charges[0]!.turnId, request.id, "and its request");

  assert.equal(renders.length, 1);
  const [render] = renders;
  assert.ok(existsSync(core.resolveInProject(id, render!.relPath)), "its picture is kept");
  assert.equal((render!.meta.camera as { moved: boolean }).moved, true);
  assert.notEqual(render!.meta.rejected, true, "it is not rejected");
  assert.equal(core.chosenRender(renders)?.id, render!.id, "the view has a render");

  assert.equal(closings.length, 1, "one closing line");
  const cost = closings[0]!.data.cost;
  assert.equal(cost?.images, 1);
  near(cost?.totalUsd, assistantUsd + IMAGE_USD, "the closing line's total");
  near(cost?.totalUsd, core.costSummary(id).spentUsd, "which is the ledger's");
}

test("Stop while the first picture is being made: no second paid call, and the first attempt stands, charged and closed with the turn", async () => {
  const { id, source } = projectWithView();
  const { calls } = await liveTurn(id, source, (stop) => imageModel(() => stop()));
  assertFirstAttemptStands(id, source, calls, ASSISTANT_USD);
});

test("Stop after the first picture has come back and is being checked: no second paid call, and the first attempt stands", async () => {
  const { id, source } = projectWithView();
  const { calls } = await liveTurn(id, source, (stop) => {
    const unsubscribe = core.subscribe(id, (event) => {
      if (event.type !== "cost.updated" || held(id).charges.length === 0) return;
      unsubscribe();
      stop();
    });
    return imageModel();
  });
  assertFirstAttemptStands(id, source, calls, ASSISTANT_USD);
});

test("Stop while the first picture is being made, in a turn of the browser test's stand-in agent: the same", async () => {
  delete process.env.ANTHROPIC_API_KEY;
  process.env.RENDERISM_STUB_AGENT = "1";
  const { id, source } = projectWithView();
  const { done } = startAgentTurn(id, "Make a photoreal render of my view.");
  const model = imageModel(() => stopAgentTurn(id));
  await done;
  await jobsOver(id);
  assertFirstAttemptStands(id, source, model.calls, 0);
});

test("regression guard: a turn that is not stopped makes its one retry, and its closing line holds both images", async () => {
  const { id, source } = projectWithView();
  const { calls } = await liveTurn(id, source, () => imageModel());
  assert.equal(calls, 2);
  const { renders, charges, closings } = held(id);
  assert.deepEqual(renders.map((render) => render.meta.rejected === true), [true, false]);
  assert.equal(charges.length, 2);
  assert.equal(closings.length, 1);
  assert.equal(closings[0]!.data.cost?.images, 2);
  near(closings[0]!.data.cost?.totalUsd, ASSISTANT_USD + 2 * IMAGE_USD, "the total");
});

test("regression guard: Stop while the retry is already in flight: it is recorded when it returns, its picture is the view's render, and the closing line holds both images", async () => {
  const { id, source } = projectWithView();
  const { calls } = await liveTurn(id, source, (stop) => imageModel((call) => call === 2 && stop()));
  assert.equal(calls, 2);
  const { renders, charges, closings } = held(id);
  assert.deepEqual(charges.map((charge) => charge.view), [source, source]);
  assert.deepEqual(renders.map((render) => render.meta.rejected === true), [true, false]);
  assert.ok(existsSync(core.resolveInProject(id, renders[1]!.relPath)), "its picture is kept");
  assert.equal(closings.length, 1);
  assert.equal(closings[0]!.data.cost?.images, 2);
  near(closings[0]!.data.cost?.totalUsd, core.costSummary(id).spentUsd, "the closing line and the ledger");
});

/** The image model, stubbed: every picture is right, and is made only once `finish()` is called. */
function slowImageModel() {
  let finish = () => {};
  const finished = new Promise<void>((resolve) => (finish = resolve));
  let started = () => {};
  const inFlight = new Promise<void>((resolve) => (started = resolve));
  const model = { calls: 0, finish, inFlight, register };
  function register() {
    registerRenderJobs({
      generate: async (parts, opts = {}) => {
        model.calls += 1;
        started();
        await finished;
        opts.signal?.throwIfAborted();
        const source = parts.flatMap((part) => ("image" in part ? [part.image.data] : []))[0]!;
        return { png: await renderOf(Buffer.from(source, "base64")), seconds: 1, usage: USAGE };
      },
    });
  }
  return model;
}
const renderCall = (source: string) => ({ source, view_notes: "", style_references: [], samples: [], label: "" });
const jobOf = (id: string, source: string) => core.listJobsOfType(id, "render.view").find((job) => (job.payload as { source: string }).source === source);

test("Stop while the turn's render waits for another project's: it is canceled, with no call, no charge and no render, the closing line holds the ledger's total, and the other project's render is made", async () => {
  const other = projectWithView();
  const { id, source } = projectWithView();
  const model = slowImageModel();
  model.register();
  const othersRender = renderView(other.id, { source: other.source });
  await model.inFlight;

  let before: string | undefined;
  scriptTurn(async function* ({ callTool }) {
    model.register(); // the turn registered the app's own client when it started
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(0.2);
    void callTool("render_view", renderCall(source));
    before = jobOf(id, source)?.status;
    stopAgentTurn(id);
    yield replyStarts("reply-2", 0); // the SDK ends here
  });
  await startAgentTurn(id, "Render my view").done;
  model.finish();
  await othersRender;
  await jobsOver(id);

  assert.equal(before, "queued", "the render was waiting when Stop was pressed");
  assert.equal(jobOf(id, source)?.status, "canceled");
  assert.equal(model.calls, 1, "calls to the image model: the other project's only");
  const { renders, charges, closings } = held(id);
  assert.equal(renders.length, 0);
  assert.equal(charges.length, 0);
  assert.equal(closings.length, 1, "one closing line");
  assert.equal(closings[0]!.data.cost?.images, 0);
  near(closings[0]!.data.cost?.totalUsd, ASSISTANT_USD, "the closing line's total");
  near(closings[0]!.data.cost?.totalUsd, core.costSummary(id).spentUsd, "which is the ledger's");
  assert.equal(held(other.id).renders.length, 1, "the other project's render is made");
  assert.equal(held(other.id).charges.length, 1, "and charged");
});

test("Stop while one render of the turn is being made and the next one waits: the first is finished and recorded, the second is canceled and never paid for", async () => {
  const { id, source } = projectWithView();
  const waiting = core.saveInput(id, {
    filename: "from-above.jpg", mime: "image/jpeg", bytes: sampleView("from-above.jpg"), kind: "snapshot", size: { width: 1480, height: 740 },
  }).relPath;
  const model = slowImageModel();

  let before: string | undefined;
  scriptTurn(async function* ({ callTool }) {
    model.register();
    yield replyStarts("reply-1", 0.1);
    yield replyEnds(0.2);
    void callTool("render_view", renderCall(source));
    void callTool("render_view", renderCall(waiting));
    await model.inFlight;
    before = jobOf(id, waiting)?.status;
    stopAgentTurn(id);
    yield replyStarts("reply-2", 0); // the SDK ends here
  });
  await startAgentTurn(id, "Render my views").done;
  model.finish();
  await jobsOver(id);

  assert.equal(before, "queued", "the second render was waiting when Stop was pressed");
  assert.equal(jobOf(id, waiting)?.status, "canceled");
  assert.equal(model.calls, 1, "calls to the image model");
  const { renders, charges, closings } = held(id);
  assert.deepEqual(renders.map((render) => render.meta.source), [source]);
  assert.deepEqual(charges.map((charge) => charge.view), [source]);
  assert.equal(closings.length, 1, "one closing line");
  assert.equal(closings[0]!.data.cost?.images, 1);
  near(closings[0]!.data.cost?.totalUsd, ASSISTANT_USD + IMAGE_USD, "the closing line's total");
  near(closings[0]!.data.cost?.totalUsd, core.costSummary(id).spentUsd, "which is the ledger's");
});
