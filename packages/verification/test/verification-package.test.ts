// Issue #169 (M21): the image checks in a package of their own, @renderism/verification. The contract:
//   package.json "name": "@renderism/verification", "exports": { ".": "./src/index.ts", "./framing": "./src/framing.ts" };
//   depends on @renderism/images, @renderism/core, sharp and zod.
//   Its entry point exports, unchanged: checkCamera (camera.ts), framingChange and storedCameraReport (framing.ts),
//   compareElement (consistency.ts), checkAreas, checkPairs and OUTSIDE_COLOUR (check-areas.ts), and from
//   src/structure.ts: BLANK, PLANTING, outlineMaps, compareStructure (with the types RegionNote, StructureReport,
//   OutlineMaps). The subpath @renderism/verification/framing holds what @renderism/render/framing held.
//   (That the subpath resolves by its package name is checked from packages/agent/test/package-homes.test.ts.)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-verification-package-"));
process.env.RENDERISM_DATA_DIR = dir;
const verification = await import("../src/index.ts");
const framing = await import("../src/framing.ts");
after(() => rmSync(dir, { recursive: true, force: true }));

test("@renderism/verification exports checkCamera, outlineMaps, compareStructure, compareElement and the check-area functions", () => {
  for (const name of ["checkCamera", "outlineMaps", "compareStructure", "compareElement", "checkAreas", "checkPairs"] as const) {
    assert.equal(typeof verification[name], "function", name);
  }
  assert.equal(verification.OUTSIDE_COLOUR, "cyan");
  assert.deepEqual([verification.BLANK, verification.PLANTING], [1, 2]);
});

test("@renderism/verification/framing exports the names @renderism/render/framing exported", () => {
  assert.deepEqual(Object.keys(framing).sort(), ["framingChange", "storedCameraReport"]);
  assert.deepEqual(framing.storedCameraReport({ moved: true, scale: 1.2, shiftX: 0, shiftY: 0.1 }), { moved: true, scale: 1.2, shiftX: 0, shiftY: 0.1 });
  assert.equal(framing.storedCameraReport("not stored"), null);
});

test("the framing helpers are the same functions from the entry point and from the subpath", () => {
  assert.equal(verification.framingChange, framing.framingChange);
  assert.equal(verification.storedCameraReport, framing.storedCameraReport);
});
