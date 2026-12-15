// Issue #113 (W23 · Spending overview): how the page writes the figures it is given. They come from
// @renderism/core (packages/core/test/spending.test.ts); the page computes none.
//
// The contract, in lib/spending.ts (a module Node can run: no JSX, relative imports with ".ts"):
//   replyCostLine(data): string | null    the line under a reply, from the data of the message that closes
//       a turn: assistant, images and total from data.cost (packages/agent/test/spending.test.ts). A turn
//       closed before this issue has only data.costUsd, the assistant's cost. Null when neither is there.
//   estimateRange({ lowUsd, highUsd }): string    the price said before a run: both ends in dollars, or
//       one figure when the two read the same.
// Amounts are in dollars with two decimals. The words around them are not tested.
import assert from "node:assert/strict";
import { test } from "node:test";

const spending = import("../lib/spending.ts");
spending.catch(() => {});
const amounts = (line: string | null): string[] => line?.match(/\$\d+\.\d{2}/g) ?? [];

test("the line under a reply gives assistant, images and total", async () => {
  const { replyCostLine } = await spending;
  const line = replyCostLine({ cost: { assistantUsd: 0.21, images: 3, imagesUsd: 1.05, totalUsd: 1.26, estimatedUsd: 0 } });
  for (const usd of ["$0.21", "$1.05", "$1.26"]) assert.ok(amounts(line).includes(usd), `${usd} in "${line}"`);
  assert.match(line ?? "", /\b3\b/, "the number of images");
});

test("the line under a reply with no new images still shows the assistant's cost", async () => {
  const { replyCostLine } = await spending;
  const line = replyCostLine({ cost: { assistantUsd: 0.61, images: 0, imagesUsd: 0, totalUsd: 0.61, estimatedUsd: 0 } });
  assert.ok(amounts(line).includes("$0.61"), `$0.61 in "${line}"`);
});

test("the line of a reply with an estimated figure reads differently from one worked out from usage", async () => {
  const { replyCostLine } = await spending;
  const cost = { assistantUsd: 0.21, images: 1, imagesUsd: 0.05, totalUsd: 0.26, estimatedUsd: 0 };
  assert.notEqual(replyCostLine({ cost: { ...cost, estimatedUsd: 0.05 } }), replyCostLine({ cost }));
});

test("a turn closed before images were recorded with it shows the assistant's cost it stored; one without a cost shows no line", async () => {
  const { replyCostLine } = await spending;
  assert.deepEqual([...new Set(amounts(replyCostLine({ costUsd: 0.61, turns: 4 })))], ["$0.61"]);
  assert.equal(replyCostLine({ note: "Stopped." }), null);
});

test("an estimate is written as a range, or as one figure when both ends read the same", async () => {
  const { estimateRange } = await spending;
  assert.deepEqual(amounts(estimateRange({ lowUsd: 1.2, highUsd: 2.4 })), ["$1.20", "$2.40"]);
  assert.deepEqual(amounts(estimateRange({ lowUsd: 1.201, highUsd: 1.202 })), ["$1.20"]);
});
