// Issue #96 (follow-ups of W17, W18, W22 · prices). The price of one render at working size is
// defined once, next to the 4K price, as
//
//   PRICE_RENDER_USD: number      exported from @renderism/core/estimates (and so from @renderism/core)
//
// estimates.ts is free of Node imports, so the page can read it as well as the server. The image
// model's price table in @renderism/render charges it, and the page states it
// (apps/web/test/price-render.test.ts checks those). Changing the price is out of scope.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-price-render-"));
process.env.RENDERISM_DATA_DIR = dir;
// Loaded per test, so that while the definition is missing each test fails on its own.
const estimates = import("../src/estimates.ts");
estimates.catch(() => {});
const core = import("../src/index.ts");
core.catch(() => {});
after(async () => {
  (await core).closeDb();
  rmSync(dir, { recursive: true, force: true });
});

test("the working-size price is defined in the estimates the page and the server both read, unchanged at $0.03", async () => {
  const { PRICE_RENDER_USD } = (await estimates) as { PRICE_RENDER_USD?: unknown };
  assert.equal(typeof PRICE_RENDER_USD, "number", "@renderism/core/estimates exports PRICE_RENDER_USD");
  assert.equal(PRICE_RENDER_USD, 0.03, "the price itself is not changed by this issue");
});

test("the working-size price from @renderism/core is that same definition", async () => {
  const { PRICE_RENDER_USD } = (await estimates) as { PRICE_RENDER_USD?: unknown };
  const fromIndex = ((await core) as { PRICE_RENDER_USD?: unknown }).PRICE_RENDER_USD;
  assert.equal(typeof fromIndex, "number", "@renderism/core exports PRICE_RENDER_USD");
  assert.equal(fromIndex, PRICE_RENDER_USD);
});

test("regression guard: the 4K price is unchanged at $0.11", async () => {
  const { PRICE_4K_USD } = await estimates;
  assert.equal(PRICE_4K_USD, 0.11);
});
