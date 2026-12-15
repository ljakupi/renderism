// Issue #46 (W8 · Real image prices): what one call to the image model costs, worked out from the
// token counts it returns, and the estimate used before a render. Both live in @renderism/core,
// because the render jobs price new calls and the database correction prices the stored ones:
//
//   imageUsageCost(model: string, usage: unknown): number | null       (from @renderism/core)
//     USD of one image call: input, thinking (and text output) and output image tokens, each at its
//     own price. null when the usage is missing or cannot be read. Throws for a model that has no
//     price. `usage` is what the API returns: total_input_tokens, total_thought_tokens,
//     total_output_tokens (thinking not included), total_cached_tokens (part of the input), and
//     the *_by_modality lists.
//
//   renderEstimateUsd(referenceImages: number): number                 (from @renderism/core/estimates)
//     What one render at working size is expected to cost, with that many images sent besides the
//     source view. PRICE_RENDER_USD is this estimate for a render without references.
//
// List prices, read on https://ai.google.dev/gemini-api/docs/pricing on 2026-12-15 for
// gemini-nano-banana-3, USD per million tokens: input 1.50, output text and thinking 7.50, output
// image 30.00. The page gives no price for cached input.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-image-prices-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = (await import("../src/index.ts")) as typeof import("../src/index.ts") & {
  imageUsageCost: (model: string, usage: unknown) => number | null;
};
const estimates = (await import("../src/estimates.ts")) as typeof import("../src/estimates.ts") & {
  renderEstimateUsd: (referenceImages: number) => number;
};
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const MODEL = "gemini-nano-banana-3";
/** A real render of 2026-12-13, as the ledger holds it: four images sent. */
const RENDER_USAGE = {
  total_tokens: 8594, total_input_tokens: 6256, input_tokens_by_modality: [{ modality: "image", tokens: 4480 }, { modality: "text", tokens: 1776 }],
  total_cached_tokens: 0, total_output_tokens: 1120, output_tokens_by_modality: [{ modality: "image", tokens: 1120 }],
  total_tool_use_tokens: 0, total_thought_tokens: 1218,
};
const near = (actual: number | null, expected: number) =>
  assert.ok(typeof actual === "number" && Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test("usage of 6,256 input, 1,218 thinking and 1,120 output image tokens costs $0.0521", () => {
  const usd = core.imageUsageCost(MODEL, RENDER_USAGE);
  assert.equal(usd?.toFixed(4), "0.0521");
  near(usd, 0.052119);
});

test("a 4K call is priced from its usage: 1,120 input and 3,780 output image tokens cost $0.1151", () => {
  near(core.imageUsageCost(MODEL, {
    total_input_tokens: 1120, input_tokens_by_modality: [{ modality: "image", tokens: 1120 }], total_cached_tokens: 0,
    total_output_tokens: 3780, output_tokens_by_modality: [{ modality: "image", tokens: 3780 }], total_thought_tokens: 0,
  }), 0.11508);
});

test("output text is priced as text, beside the output image", () => {
  near(core.imageUsageCost(MODEL, {
    ...RENDER_USAGE, total_output_tokens: 1320,
    output_tokens_by_modality: [{ modality: "text", tokens: 200 }, { modality: "image", tokens: 1120 }],
  }), 0.053619);
});

test("cached input tokens are part of the input: they are not counted twice", () => {
  near(core.imageUsageCost(MODEL, { ...RENDER_USAGE, total_cached_tokens: 2000 }), 0.052119);
});

test("an unknown model is refused with a message that names it, never priced by a guess", () => {
  for (const model of ["gemini-imaginary-9", "constructor", ""]) {
    assert.throws(() => core.imageUsageCost(model, RENDER_USAGE), (error: unknown) => {
      assert.ok(error instanceof Error && !(error instanceof TypeError), String(error));
      assert.match(error.message, /price/i);
      assert.ok(error.message.includes(model), `"${error.message}" names the model`);
      return true;
    });
  }
});

test("usage that is missing or cannot be read has no price: null, not zero and not a partial sum", () => {
  const unreadable: unknown[] = [
    null, undefined, {}, "6256 tokens", { stub: true }, { total_input_tokens: 6256 },
    { ...RENDER_USAGE, total_input_tokens: "many" }, { ...RENDER_USAGE, total_thought_tokens: -1 }, { ...RENDER_USAGE, total_output_tokens: Number.NaN },
  ];
  for (const usage of unreadable) assert.equal(core.imageUsageCost(MODEL, usage), null, JSON.stringify(usage));
});

test("the estimate before a render rises with every reference image, by at least what its 1,120 tokens cost", () => {
  for (let images = 0; images < 15; images++) {
    const step = estimates.renderEstimateUsd(images + 1) - estimates.renderEstimateUsd(images);
    assert.ok(step >= 0.00168 - 1e-9, `image ${images + 1} adds ${step}`);
  }
});

test("the estimate before a render covers the inputs and the thinking: it is in the range real renders cost", () => {
  // Renders with three to seven references cost $0.050 to $0.070 (the issue's two runs).
  for (const images of [3, 5, 7]) {
    const usd = estimates.renderEstimateUsd(images);
    assert.ok(usd >= 0.05 && usd <= 0.07, `${images} references: ${usd}`);
  }
  // Without references there are still the source view, the text and the thinking, besides $0.0336 for the picture.
  const alone = estimates.renderEstimateUsd(0);
  assert.ok(alone >= 0.04 && alone <= 0.06, `no references: ${alone}`);
});

test("the price stated for one render is the estimate of a render without references", () => {
  assert.equal(estimates.PRICE_RENDER_USD, estimates.renderEstimateUsd(0));
});
