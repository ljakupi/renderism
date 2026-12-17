// Issue #67 (W7b · Tidy the browser test's stand-ins): what the image model's stand-in makes costs
// nothing, so a project made in stub mode shows no money spent. What the real model makes is
// charged as before. "Adds nothing" is the project's spend (costSummary): no ledger row, or a row
// of zero, both meet it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import sharp from "sharp";
import { answerAsTheImageModel } from "./support/image-model-service.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-stand-in-cost-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { deliveryVersion, registerRenderJobs, renderView } = await import("../src/index.ts");
const { ESTIMATED_PRICE_USD } = await import("@renderism/ai");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const realFetch = globalThis.fetch;
const KEYS = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"] as const;
beforeEach(() => {
  for (const key of KEYS) delete process.env[key];
  globalThis.fetch = (async () => {
    throw new Error("network access is not allowed in tests");
  }) as typeof fetch;
  registerRenderJobs(); // as the app registers them: its own image model client, or the stand-in
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of KEYS) delete process.env[key];
});

async function projectWithView(title: string) {
  const { id } = core.createProject({ title });
  const bytes = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#b8a999" } }).png().toBuffer();
  const view = core.saveInput(id, { filename: "front.png", mime: "image/png", bytes, kind: "snapshot" });
  return { id, source: view.relPath };
}
const spent = (projectId: string) => core.costSummary(projectId).spentUsd;
const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, not ${expected}`);

test("a render made by the image model stand-in adds nothing to the project's cost", async () => {
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const { id, source } = await projectWithView("Stand-in render");

  const result = await renderView(id, { source });

  assert.ok(core.getArtifactByPath(id, result.relPath), "the render was made");
  assert.equal(spent(id), 0);
});

test("a 4K version made by the image model stand-in adds nothing to the project's cost", async () => {
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const { id, source } = await projectWithView("Stand-in 4K");
  const { relPath } = await renderView(id, { source });
  const before = spent(id);

  const hires = await deliveryVersion(id, relPath);

  assert.equal(hires.created, true, "the 4K version was made");
  assert.equal(spent(id) - before, 0);
});

test("regression guard: a render and a 4K version made by the real image model are charged their estimated prices", async () => {
  answerAsTheImageModel();
  const { id, source } = await projectWithView("Real model");

  const { relPath } = await renderView(id, { source });
  near(spent(id), ESTIMATED_PRICE_USD["1K"], "after one render");

  const hires = await deliveryVersion(id, relPath);
  assert.equal(hires.created, true);
  near(spent(id), ESTIMATED_PRICE_USD["1K"] + ESTIMATED_PRICE_USD["4K"], "after one render and its 4K version");
});
