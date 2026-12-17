// Issue #150: the size of a frame from its aspect and long edge (packages/scene/src/sizes.ts).
import assert from "node:assert/strict";
import { test } from "node:test";

const load = () => import("../src/index.ts");

test("the working long edge is 1400 px and the delivery long edge 3840 px", async () => {
  const { WORKING_LONG_EDGE, DELIVERY_LONG_EDGE } = await load();
  assert.equal(WORKING_LONG_EDGE, 1400);
  assert.equal(DELIVERY_LONG_EDGE, 3840);
});

test("frameSize gives the sizes of the table in the issue", async () => {
  const { frameSize } = await load();
  const table: [[number, number], number, { width: number; height: number }][] = [
    [[16, 9], 1400, { width: 1400, height: 788 }],
    [[3, 2], 1400, { width: 1400, height: 934 }],
    [[4, 5], 1400, { width: 1120, height: 1400 }],
    [[21, 9], 1400, { width: 1400, height: 600 }],
    [[16, 9], 3840, { width: 3840, height: 2160 }],
    [[3, 2], 3840, { width: 3840, height: 2560 }],
  ];
  for (const [aspect, longEdge, size] of table) assert.deepEqual(frameSize(aspect, longEdge), size, `${aspect.join(":")} at ${longEdge}`);
});

test("frameSize puts the long edge on the longer side and rounds the other to the nearest even number", async () => {
  const { frameSize } = await load();
  assert.deepEqual(frameSize([1, 1], 1400), { width: 1400, height: 1400 });
  assert.deepEqual(frameSize([9, 16], 1400), { width: 788, height: 1400 });
  assert.deepEqual(frameSize([2, 3], 3840), { width: 2560, height: 3840 });
  // 1400 × 7 / 9 = 1088.9 → 1088 (nearest even), not 1089 (nearest integer) or 1090
  assert.deepEqual(frameSize([9, 7], 1400), { width: 1400, height: 1088 });
  // 1400 × 2 / 3 = 933.3 → 934: rounded to the nearest even, not down
  assert.deepEqual(frameSize([3, 2], 1400), { width: 1400, height: 934 });
});
