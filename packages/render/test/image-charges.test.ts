// Issue #46 (W8 · Real image prices): what a render and a 4K version write to the cost ledger. The
// row holds the cost worked out from the token counts the image model returned, with those counts in
// its meta; only without readable counts does it hold the estimate, marked `estimated`. An answer
// without a picture is charged too when its counts show billed tokens. The app's own client runs
// against a stubbed service (support/image-model-service.ts); nothing is paid.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import sharp from "sharp";
import { answerWithUsage } from "./support/image-model-service.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-image-charges-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const estimates = (await import("@renderism/core/estimates")) as typeof import("@renderism/core/estimates") & {
  renderEstimateUsd: (referenceImages: number) => number;
};
const { deliveryVersion, registerRenderJobs, renderView } = await import("../src/index.ts");
const { ESTIMATED_PRICE_USD, IMAGE_MODEL } = await import("@renderism/ai");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const realFetch = globalThis.fetch;
beforeEach(() => registerRenderJobs());
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.GEMINI_API_KEY;
});

const RENDER_USAGE = {
  total_tokens: 8594, total_input_tokens: 6256, total_cached_tokens: 0, total_thought_tokens: 1218,
  total_output_tokens: 1120, output_tokens_by_modality: [{ modality: "image", tokens: 1120 }],
};
const UPSCALE_USAGE = {
  total_tokens: 4900, total_input_tokens: 1120, total_cached_tokens: 0, total_thought_tokens: 0,
  total_output_tokens: 3780, output_tokens_by_modality: [{ modality: "image", tokens: 3780 }],
};
/** An answer in words: the input, the thinking and 40 tokens of text. */
const REFUSAL_USAGE = {
  total_tokens: 7514, total_input_tokens: 6256, total_cached_tokens: 0, total_thought_tokens: 1218,
  total_output_tokens: 40, output_tokens_by_modality: [{ modality: "text", tokens: 40 }],
};
const ZERO_USAGE = { total_tokens: 0, total_input_tokens: 0, total_cached_tokens: 0, total_thought_tokens: 0, total_output_tokens: 0 };

const picture = () => sharp({ create: { width: 600, height: 300, channels: 3, background: "#b8a999" } }).png().toBuffer();
async function projectWithView() {
  const { id } = core.createProject({ title: "Image charges" });
  const view = core.saveInput(id, { filename: "front.png", mime: "image/png", bytes: await picture(), kind: "snapshot" });
  return { id, source: view.relPath };
}
/** The project's ledger rows of one kind. */
const charges = (projectId: string, kind: "render" | "upscale") =>
  core.db().select().from(core.schema.costLedger).all()
    .filter((row) => row.projectId === projectId && row.kind === kind)
    .map((row) => ({ usd: row.amountUsd, meta: JSON.parse(row.meta) as Record<string, unknown> }));
const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, not ${expected}`);

test("a render is charged from its usage, with its token counts in the row", async () => {
  answerWithUsage(RENDER_USAGE);
  const { id, source } = await projectWithView();

  await renderView(id, { source });

  const rows = charges(id, "render");
  assert.equal(rows.length, 1);
  near(rows[0]!.usd, 0.052119, "the charge");
  assert.deepEqual(rows[0]!.meta.usage, RENDER_USAGE);
  assert.equal(rows[0]!.meta.model, IMAGE_MODEL);
  assert.notEqual(rows[0]!.meta.estimated, true, "a cost worked out from usage is not marked as an estimate");
});

test("a 4K call is priced from its usage, with its token counts in the row", async () => {
  answerWithUsage(RENDER_USAGE);
  const { id, source } = await projectWithView();
  const { relPath } = await renderView(id, { source });

  answerWithUsage(UPSCALE_USAGE);
  await deliveryVersion(id, relPath);

  const rows = charges(id, "upscale");
  assert.equal(rows.length, 1);
  near(rows[0]!.usd, 0.11508, "the charge");
  assert.deepEqual(rows[0]!.meta.usage, UPSCALE_USAGE);
  assert.notEqual(rows[0]!.meta.estimated, true);
});

test("missing usage gives an estimated row: a render's estimate covers the reference images it was sent with", async () => {
  answerWithUsage(null);
  const { id, source } = await projectWithView();
  const styles = [];
  for (const filename of ["mood-1.png", "mood-2.png"]) {
    styles.push(core.saveInput(id, { filename, mime: "image/png", bytes: await picture(), kind: "reference" }).relPath);
  }

  await renderView(id, { source, styleReferences: styles });

  const rows = charges(id, "render");
  assert.equal(rows.length, 1);
  near(rows[0]!.usd, estimates.renderEstimateUsd(2), "the charge");
  assert.equal(rows[0]!.meta.estimated, true);
});

test("usage that cannot be read, or that counts nothing for a picture that came, gives an estimated row, never $0", async () => {
  for (const usage of [{ total_input_tokens: "many" }, ZERO_USAGE]) {
    answerWithUsage(usage);
    const { id, source } = await projectWithView();

    await renderView(id, { source });

    const rows = charges(id, "render");
    assert.equal(rows.length, 1);
    near(rows[0]!.usd, estimates.renderEstimateUsd(0), JSON.stringify(usage));
    assert.equal(rows[0]!.meta.estimated, true);
  }
});

test("regression guard: a 4K version without usage gives a row with the 4K estimate, marked estimated", async () => {
  answerWithUsage(null);
  const { id, source } = await projectWithView();
  const { relPath } = await renderView(id, { source });

  await deliveryVersion(id, relPath);

  const rows = charges(id, "upscale");
  assert.equal(rows.length, 1);
  near(rows[0]!.usd, ESTIMATED_PRICE_USD["4K"], "the charge");
  assert.equal(rows[0]!.meta.estimated, true);
});

test("an answer without an image but with billed usage writes a ledger row, and the render still fails with its message", async () => {
  answerWithUsage(REFUSAL_USAGE, "I cannot draw this.");
  const { id, source } = await projectWithView();

  await assert.rejects(renderView(id, { source }), /returned no image/);

  const rows = charges(id, "render");
  assert.equal(rows.length, 1);
  near(rows[0]!.usd, 0.018819, "the input, the thinking and the text");
  assert.deepEqual(rows[0]!.meta.usage, REFUSAL_USAGE);
  const [job] = core.listJobs(id);
  assert.equal(job?.status, "failed");
  assert.match(job?.error ?? "", /returned no image/);
  assert.match(job?.reason ?? "", /sent back no picture/);
  assert.equal(core.listArtifactsOfKind(id, "render").length, 0, "no render is recorded");
});

test("a 4K call answered without an image but with billed usage writes a ledger row, and still fails with its message", async () => {
  answerWithUsage(RENDER_USAGE);
  const { id, source } = await projectWithView();
  const { relPath } = await renderView(id, { source });

  answerWithUsage(REFUSAL_USAGE, "I cannot enlarge this.");
  await assert.rejects(deliveryVersion(id, relPath), /returned no image/);

  const rows = charges(id, "upscale");
  assert.equal(rows.length, 1);
  near(rows[0]!.usd, 0.018819, "the charge");
});

test("regression guard: an answer without an image whose usage is missing or shows no billed tokens writes no row, and the render fails with its message", async () => {
  for (const usage of [null, ZERO_USAGE]) {
    answerWithUsage(usage, "Nothing was made.");
    const { id, source } = await projectWithView();

    await assert.rejects(renderView(id, { source }), /returned no image/);

    assert.deepEqual(charges(id, "render"), []);
  }
});

// The issue has two rules for an answer without a picture. Whether it gets a row: "when its usage
// shows billed tokens". What the row holds: the cost, or the estimate "when usage is missing or cannot
// be read". So counts that show billed tokens but cannot be priced give an estimated row, and usage
// that shows no billed tokens at all gives none.
test("an answer without an image whose usage shows billed tokens but cannot be read gives an estimated row, never nothing, and the render still fails with its message", async () => {
  const usage = { ...REFUSAL_USAGE, total_thought_tokens: "many" };
  answerWithUsage(usage, "I cannot draw this.");
  const { id, source } = await projectWithView();

  await assert.rejects(renderView(id, { source }), /returned no image/);

  const rows = charges(id, "render");
  assert.equal(rows.length, 1, "the billed call is in the ledger");
  near(rows[0]!.usd, estimates.renderEstimateUsd(0), "the charge");
  assert.equal(rows[0]!.meta.estimated, true);
});

test("a 4K call answered without an image whose usage shows billed tokens but cannot be read gives a row with the 4K estimate", async () => {
  answerWithUsage(RENDER_USAGE);
  const { id, source } = await projectWithView();
  const { relPath } = await renderView(id, { source });

  answerWithUsage({ ...REFUSAL_USAGE, total_thought_tokens: "many" }, "I cannot enlarge this.");
  await assert.rejects(deliveryVersion(id, relPath), /returned no image/);

  const rows = charges(id, "upscale");
  assert.equal(rows.length, 1, "the billed call is in the ledger");
  near(rows[0]!.usd, ESTIMATED_PRICE_USD["4K"], "the charge");
  assert.equal(rows[0]!.meta.estimated, true);
});

test("regression guard: an answer without an image whose unreadable usage shows no billed tokens writes no row", async () => {
  for (const usage of [{ stub: true }, { total_input_tokens: "many" }]) {
    answerWithUsage(usage, "Nothing was made.");
    const { id, source } = await projectWithView();

    await assert.rejects(renderView(id, { source }), /returned no image/);

    assert.deepEqual(charges(id, "render"), [], JSON.stringify(usage));
  }
});

// 1,120 and 3,780 output tokens are exactly one picture at 1K and 4K, so without the list by modality
// the answer still says what it cost: all of its output is the picture.
test("output tokens without a list by modality, in an answer with a picture, are charged as the picture: a render and a 4K version cost the same as with the list", async () => {
  const { output_tokens_by_modality: _render, ...renderUsage } = RENDER_USAGE;
  const { output_tokens_by_modality: _upscale, ...upscaleUsage } = UPSCALE_USAGE;
  answerWithUsage(renderUsage);
  const { id, source } = await projectWithView();
  const { relPath } = await renderView(id, { source });
  answerWithUsage(upscaleUsage);
  await deliveryVersion(id, relPath);

  for (const [kind, usd] of [["render", 0.052119], ["upscale", 0.11508]] as const) {
    const rows = charges(id, kind);
    assert.equal(rows.length, 1, kind);
    near(rows[0]!.usd, usd, kind);
    assert.notEqual(rows[0]!.meta.estimated, true, `${kind}: worked out from usage, not an estimate`);
  }
});
