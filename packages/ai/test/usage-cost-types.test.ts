// Issue #174, item 11: packages/ai/src/usage-cost.ts exports mergeUsage and usageCost typed `any`; they
// get real types (the type check is part of the criterion). Their results do not change: the guards
// below pin what they compute.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const source = () => readFileSync(fileURLToPath(new URL("../src/usage-cost.ts", import.meta.url)), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

test("11: no `any` in packages/ai/src/usage-cost.ts", () => {
  const anys = source().split("\n").filter((line) => /\bany\b/.test(line));
  assert.deepEqual(anys, []);
});

test("11: usageCost prices each kind of token as before (regression guard)", async () => {
  const { usageCost } = await import("../src/index.ts");
  const usd = usageCost([
    { input_tokens: 1_000_000, output_tokens: 100_000, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 300_000, cache_creation: { ephemeral_1h_input_tokens: 100_000 } },
    { input_tokens: 500_000, cache_creation_input_tokens: 200_000 },
  ]);
  // 4 + 2 + 0.2 + 0.2 × 5 + 0.1 × 8, then 2 + 0.2 × 5
  assert.ok(Math.abs(usd - (4 + 2 + 0.2 + 1 + 0.8 + 2 + 1)) < 1e-9, String(usd));
  assert.equal(usageCost([]), 0);
});

test("11: mergeUsage keeps the largest of each count and the latest cache breakdown (regression guard)", async () => {
  const { mergeUsage } = await import("../src/index.ts");
  const first = { input_tokens: 10, output_tokens: 1, cache_read_input_tokens: 5, cache_creation: { ephemeral_5m_input_tokens: 3 } };
  const later = { output_tokens: 40, cache_creation_input_tokens: 7 };
  assert.deepEqual(mergeUsage(undefined, later), later);
  const merged = mergeUsage(first, later);
  assert.equal(merged.input_tokens, 10);
  assert.equal(merged.output_tokens, 40);
  assert.equal(merged.cache_read_input_tokens, 5);
  assert.equal(merged.cache_creation_input_tokens, 7);
  assert.deepEqual(merged.cache_creation, { ephemeral_5m_input_tokens: 3 });
});
