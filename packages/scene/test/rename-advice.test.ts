// Issue #174, item 6: on a format mismatch, the advice to rename the file points only at a reader that
// is available on this computer. When the reader for the file's real format is not available, the
// architect is not told to rename it to that reader's extension; they are given the reader-unavailable
// wording instead (the code of the refusal is not fixed by the issue: format-mismatch or reader-unavailable).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Refusal, SceneAdapter } from "../src/index.ts";
import { fbxBinaryHeader, INTERNAL_WORDS, mockAdapter, skpHeader } from "./support/scene-files.ts";

const load = () => import("../src/index.ts");

/** Both mock readers registered; each one's availability can be switched by the test. */
const available = { skp: true, fbx: true };
let registered: Promise<void> | undefined;
const readers = () => (registered ??= (async () => {
  const scene = await load();
  const state = (ok: boolean) => (ok ? { ok: true as const } : { ok: false as const, reason: "the worker is not built" });
  scene.registerSceneAdapter(mockAdapter({ kind: "sketchup", sceneRevision: scene.sceneRevision, available: () => state(available.skp) }));
  scene.registerSceneAdapter(mockAdapter({ kind: "archicad", sceneRevision: scene.sceneRevision, available: () => state(available.fbx) }));
})());

function assertRefusal(result: SceneAdapter | Refusal): Refusal {
  assert.ok(!("extract" in result), `refused, not given to ${"id" in result ? result.id : "a reader"}`);
  assert.ok(["format-mismatch", "reader-unavailable"].includes(result.code), `refused with ${result.code}: ${result.message}`);
  assert.match(result.message, /^[A-Z].{14,}[.!]$/s, "the reason is a sentence");
  assert.doesNotMatch(result.message, INTERNAL_WORDS, "in plain words");
  return result;
}

test("6: with the FBX reader unavailable, an FBX file named .skp is refused with advice that does not tell the architect to rename it to .fbx", async () => {
  const { adapterFor } = await load();
  await readers();
  Object.assign(available, { skp: true, fbx: false });
  const { message } = assertRefusal(adapterFor("house.skp", new Uint8Array(fbxBinaryHeader())));
  assert.doesNotMatch(message, /rename/i, message);
  assert.doesNotMatch(message, /\.fbx\b/i, message);
  assert.match(message, /FBX/, `says what the file is: ${message}`);
});

test("6: with the SketchUp reader unavailable, a SketchUp file named .fbx is refused with advice that does not tell the architect to rename it to .skp", async () => {
  const { adapterFor } = await load();
  await readers();
  Object.assign(available, { skp: false, fbx: true });
  const { message } = assertRefusal(adapterFor("house.fbx", new Uint8Array(skpHeader())));
  assert.doesNotMatch(message, /rename/i, message);
  assert.doesNotMatch(message, /\.skp\b/i, message);
  assert.match(message, /SketchUp/, `says what the file is: ${message}`);
});

test("6: with the FBX reader available, an FBX file named .skp is still told to rename it to .fbx (regression guard)", async () => {
  const { adapterFor } = await load();
  await readers();
  Object.assign(available, { skp: true, fbx: true });
  const result = assertRefusal(adapterFor("house.skp", new Uint8Array(fbxBinaryHeader())));
  assert.equal(result.code, "format-mismatch");
  assert.match(result.message, /rename/i);
  assert.match(result.message, /\.fbx/);
});
