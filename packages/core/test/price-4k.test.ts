// Issue #85 (W17 · The 4K price in one place): the price of one 4K version is defined once, as
//
//   PRICE_4K_USD: number        exported from @renderism/core/estimates (and so from @renderism/core)
//
// next to the other cost figures shown before money is spent. estimates.ts is free of Node imports,
// so the page can read it as well as the server. Everything that states or charges the 4K price
// reads it: the image model's price table in @renderism/render, the plan the 4K question states,
// and the page (apps/web/test/price-4k.test.ts checks those). Changing the price is out of scope.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-price-4k-"));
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

test("the 4K price is defined in the estimates the page and the server both read, unchanged at $0.11", async () => {
  const { PRICE_4K_USD } = (await estimates) as { PRICE_4K_USD?: unknown };
  assert.equal(typeof PRICE_4K_USD, "number", "@renderism/core/estimates exports PRICE_4K_USD");
  assert.equal(PRICE_4K_USD, 0.11, "the price itself is not changed by this issue");
});

test("the 4K price from @renderism/core is that same definition", async () => {
  const { PRICE_4K_USD } = (await estimates) as { PRICE_4K_USD?: unknown };
  const fromIndex = ((await core) as { PRICE_4K_USD?: unknown }).PRICE_4K_USD;
  assert.equal(typeof fromIndex, "number", "@renderism/core exports PRICE_4K_USD");
  assert.equal(fromIndex, PRICE_4K_USD);
});
