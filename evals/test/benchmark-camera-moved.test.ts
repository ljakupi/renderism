// Issue #22 (C2 · Automatic retry when the camera moved), the benchmark's side: a render whose camera
// moved is made once more by the render job and charged twice, so the run records the cost of both
// calls on that render. (The most a run can cost: benchmark-cost-maximum.test.ts.)
// The image model is a stub; nothing is paid.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { enlarged, renderOf } from "../../packages/verification/test/support/camera-images.ts";
import { NOW, approx, isolate, readRun, repoRoot, stubImageModel, tempDir } from "./helpers.ts";

isolate("renderism-benchmark-camera-");
const core = await import("@renderism/core");
const { ESTIMATED_PRICE_USD, WORKING_SIZE } = await import(join(repoRoot, "packages/ai/src/index.ts"));
const PRICE: number = ESTIMATED_PRICE_USD[WORKING_SIZE];

/** Runs one view twice; call n of the image model shows the building `scales[n]` times as large as its source. */
async function costsOf(scales: number[]) {
  const { parseRunArgs, runBenchmark } = await import("../run.ts");
  const { generate, calls } = stubImageModel((call, n) => renderOf(Buffer.from(call.images[0]!.data, "base64"), (image) => enlarged(image, scales[n]!)));
  const result = await runBenchmark(parseRunArgs(["--views", "sample-street-side", "--repeat", "2", "--label", "camera", "--yes"]), {
    generate: generate as never, log: () => {}, now: NOW, resultsDir: tempDir("renderism-results-"),
  });
  const [view] = readRun(result.dir!).views;
  assert.equal(view.missing, undefined);
  return { calls: calls.length, costs: view.renders.map((render: { estimatedCostUsd: number }) => render.estimatedCostUsd) as number[] };
}

test("a render made twice because the camera moved is recorded with both charges, and one made once with one", async () => {
  const { calls, costs } = await costsOf([1.17, 1, 1]);
  assert.equal(calls, 3, "calls to the image model");
  assert.equal(costs.length, 2, "one render recorded per repeat");
  approx(costs[0], 2 * PRICE, "the render made twice");
  approx(costs[1], PRICE, "the render made once");
  const ledger = core.db().select().from(core.schema.costLedger).all().filter((row) => row.kind === "render");
  assert.equal(ledger.length, 3, "every call is in the ledger");
});

test("a render whose camera moved in both attempts is recorded with both charges", async () => {
  const { calls, costs } = await costsOf([1.17, 1.25, 1]);
  assert.equal(calls, 3, "calls to the image model");
  approx(costs[0], 2 * PRICE, "the render made twice");
  approx(costs[1], PRICE, "the render made once");
});
