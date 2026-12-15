// Issue #113 (W23 · Spending overview): what a render and a 4K version charge is recorded with the view
// they are of (contract in packages/core/test/spending.test.ts). The image model's service is stubbed.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { answerWithUsage } from "./support/image-model-service.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-render-spending-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { deliveryVersion, registerRenderJobs, renderView } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** At the list prices: $0.052119 for the render, $0.11508 for the 4K version. */
const RENDER_USAGE = { total_input_tokens: 6256, total_thought_tokens: 1218, total_output_tokens: 1120 };
const UPSCALE_USAGE = { total_input_tokens: 1120, total_thought_tokens: 0, total_output_tokens: 3780 };
const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, not ${expected}`);

test("a render and its 4K version are charged to their view, and the 4K version is told apart", async () => {
  registerRenderJobs();
  const { id } = core.createProject({ title: "Spending by view" });
  const bytes = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#b8a999" } }).png().toBuffer();
  const [front, garden] = ["front.png", "garden.png"].map((filename) => core.saveInput(id, { filename, mime: "image/png", bytes, kind: "snapshot" }).relPath);
  answerWithUsage(RENDER_USAGE);
  const { relPath } = await renderView(id, { source: front! });
  await renderView(id, { source: garden! });
  answerWithUsage(UPSCALE_USAGE);
  await deliveryVersion(id, relPath);

  const { views, fourK, withoutViewUsd } = core.spendingOverview(id);
  near(views.find((view) => view.view === front)!.totalUsd, 0.167199, "the front, with its 4K version");
  near(views.find((view) => view.view === garden)!.totalUsd, 0.052119, "the garden");
  assert.equal(fourK.count, 1);
  near(fourK.usd, 0.11508, "the 4K version");
  near(withoutViewUsd, 0, "nothing without a view");
});
