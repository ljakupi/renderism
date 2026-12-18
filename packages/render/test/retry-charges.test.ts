// Regression guard, from where #22 (a render whose camera moved is made once more) and #113 (a charge
// is recorded with its view and its request) meet. Every billed call of one render job belongs to the
// view and the request it was made for. The app's own client runs against a stubbed service.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { enlarged, renderOf, sampleView } from "../../verification/test/support/camera-images.ts";
import { answerWithUsage } from "./support/image-model-service.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-retry-charges-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { registerRenderJobs, renderView } = await import("../src/index.ts");
const { NoImageReturned } = await import("@renderism/ai");
const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** At the list prices: $0.052119 for a picture, $0.018819 for an answer in words. */
const PICTURE = { total_input_tokens: 6256, total_thought_tokens: 1218, total_output_tokens: 1120 };
const WORDS = { total_input_tokens: 6256, total_thought_tokens: 1218, total_output_tokens: 40, output_tokens_by_modality: [{ modality: "text", tokens: 40 }] };

function project() {
  const { id } = core.createProject({ title: "Charges of a retry" });
  const source = core.saveInput(id, { filename: "street-side.jpg", mime: "image/jpeg", bytes: sampleView("street-side.jpg"), kind: "snapshot", size: { width: 1480, height: 740 } }).relPath;
  const { id: turnId } = core.addMessage({ projectId: id, role: "user", kind: "text", data: { text: "Render my view" } });
  return { id, source, turnId };
}
/** What was charged, to which view and which request. */
const charges = (projectId: string) =>
  core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === projectId)
    .map(({ kind, view, turnId, amountUsd }) => ({ kind, view, turnId, usd: Number(amountUsd.toFixed(6)) }));
/** The image model answers attempt n with the source enlarged `scales[n]` times, or in words ("none"). */
function answers(...scales: (number | "none")[]) {
  let calls = 0;
  registerRenderJobs({
    generate: async (parts) => {
      const scale = scales[calls++]!;
      if (scale === "none") throw new NoImageReturned("I cannot draw this.", WORDS);
      const source = parts.flatMap((part) => ("image" in part ? [part.image.data] : []))[0]!;
      return { png: await renderOf(Buffer.from(source, "base64"), (image) => enlarged(image, scale)), seconds: 1, usage: PICTURE };
    },
  });
}

test("regression guard: both attempts of a render that was made again because the camera moved are charged to their view and their request", async () => {
  const { id, source, turnId } = project();
  answers(1.17, 1);
  await renderView(id, { source, turnId });
  const charge = { kind: "render", view: source, turnId, usd: 0.052119 };
  assert.deepEqual(charges(id), [charge, charge]);
  assert.equal(core.turnSpending(id, turnId).images, 2);
});

test("regression guard: a retry answered without a picture is charged to the same view and request as the attempt before it", async () => {
  const { id, source, turnId } = project();
  answers(1.17, "none");
  await assert.rejects(renderView(id, { source, turnId }), /returned no image/);
  assert.deepEqual(charges(id), [
    { kind: "render", view: source, turnId, usd: 0.052119 },
    { kind: "render", view: source, turnId, usd: 0.018819 },
  ]);
});

test("regression guard: a billed answer without a picture from the image model's service is charged to its view and its request", async () => {
  const { id, source, turnId } = project();
  registerRenderJobs();
  answerWithUsage(WORDS, "I cannot draw this.");
  await assert.rejects(renderView(id, { source, turnId }), /returned no image/);
  assert.deepEqual(charges(id), [{ kind: "render", view: source, turnId, usd: 0.018819 }]);
});
