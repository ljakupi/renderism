// Issue #150: canonical JSON, the scene revision and the keys every later step is cached by
// (packages/scene/src/revision.ts and keys.ts).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

const load = () => import("../src/index.ts");
const HEX16 = /^[0-9a-f]{16}$/;

const camera = (x = 12.5) => ({ position: [x, -20, 1.6], target: [0, 0, 1.6], up: [0, 0, 1], projection: "perspective", fovDeg: 50, fovAxis: "horizontal", shift: null, aspect: [16, 9] });
const renderer = { variant: "scalar_rgb", mitsubaVersion: "3.7.1", spp: 256, seed: 7, denoiser: null };
const size = { width: 1400, height: 788 };
const visibility = { hiddenLayers: ["Furniture"], hiddenOccurrences: [] };
const sectionState = { planes: [] };

test("canonicalJson gives the same text for objects whose keys are in a different order", async () => {
  const { canonicalJson } = await load();
  const a = canonicalJson({ b: 1, a: { d: [1, 2], c: "x" } });
  const b = canonicalJson({ a: { c: "x", d: [1, 2] }, b: 1 });
  assert.equal(a, b);
  assert.notEqual(canonicalJson({ a: [1, 2] }), canonicalJson({ a: [2, 1] }), "array order is kept");
});

test("canonicalJson sorts keys, keeps array order, writes -0 as 0 and drops undefined", async () => {
  const { canonicalJson } = await load();
  assert.equal(canonicalJson({ b: 1, a: [3, { d: undefined, c: -0 }], e: null }), '{"a":[3,{"c":0}],"b":1,"e":null}');
  assert.equal(canonicalJson(-0), "0");
});

test("sceneRevision is the first 16 hex characters of SHA-256 over the canonical file hash, adapter id, version and settings", async () => {
  const { sceneRevision, canonicalJson } = await load();
  const input = { fileSha256: "ab".repeat(32), adapterId: "skp", adapterVersion: "1.0.0", settings: { smoothing: true, scale: 1 } };
  const expected = createHash("sha256").update(canonicalJson(input)).digest("hex").slice(0, 16);
  assert.equal(sceneRevision(input), expected);
  assert.equal(sceneRevision({ ...input, settings: { scale: 1, smoothing: true } }), expected, "the order of the settings does not count");
});

test("a different adapter version, adapter, settings or file gives a different scene revision", async () => {
  const { sceneRevision } = await load();
  const input = { fileSha256: "ab".repeat(32), adapterId: "skp", adapterVersion: "1.0.0", settings: { smoothing: true } };
  const base = sceneRevision(input);
  assert.match(base, HEX16);
  assert.notEqual(sceneRevision({ ...input, adapterVersion: "1.0.1" }), base);
  assert.notEqual(sceneRevision({ ...input, adapterId: "fbx" }), base);
  assert.notEqual(sceneRevision({ ...input, settings: { smoothing: false } }), base);
  assert.notEqual(sceneRevision({ ...input, fileSha256: "cd".repeat(32) }), base);
});

test("cameraKey changes when the camera's position changes by 1 mm; geometryKey does not", async () => {
  const { geometryKey, cameraKey } = await load();
  const geometry = geometryKey("0123456789abcdef", visibility, sectionState);
  assert.match(geometry, HEX16);
  const before = cameraKey(geometry, camera(12.5), [16, 9]);
  const after = cameraKey(geometry, camera(12.501), [16, 9]);
  assert.match(before, HEX16);
  assert.notEqual(after, before);
  assert.equal(cameraKey(geometry, camera(12.5), [16, 9]), before, "the same camera gives the same key");
  assert.equal(geometryKey("0123456789abcdef", visibility, sectionState), geometry);
});

test("geometryKey changes with the scene revision, the visibility and the section state, and not with key order", async () => {
  const { geometryKey } = await load();
  const base = geometryKey("0123456789abcdef", visibility, sectionState);
  assert.notEqual(geometryKey("fedcba9876543210", visibility, sectionState), base);
  assert.notEqual(geometryKey("0123456789abcdef", { hiddenLayers: [], hiddenOccurrences: [] }, sectionState), base);
  assert.notEqual(geometryKey("0123456789abcdef", visibility, { planes: [{ point: [0, 0, 1], normal: [0, 0, 1] }] }), base);
  assert.equal(geometryKey("0123456789abcdef", { hiddenOccurrences: [], hiddenLayers: ["Furniture"] }, sectionState), base);
});

test("cameraKey changes with the geometry and the aspect", async () => {
  const { geometryKey, cameraKey } = await load();
  const geometry = geometryKey("0123456789abcdef", visibility, sectionState);
  const base = cameraKey(geometry, camera(), [16, 9]);
  assert.notEqual(cameraKey(geometryKey("fedcba9876543210", visibility, sectionState), camera(), [16, 9]), base);
  assert.notEqual(cameraKey(geometry, camera(), [3, 2]), base);
});

test("lookKey and recipeKey change with the material overlay revision; cameraKey does not", async () => {
  const { geometryKey, cameraKey, lookKey, recipeKey } = await load();
  const camKey = cameraKey(geometryKey("0123456789abcdef", visibility, sectionState), camera(), [16, 9]);
  const lookA = lookKey("materials-1", "light-1", null);
  const lookB = lookKey("materials-2", "light-1", null);
  assert.match(lookA, HEX16);
  assert.notEqual(lookB, lookA);
  const recipeA = recipeKey(camKey, lookA, renderer, size);
  assert.match(recipeA, HEX16);
  assert.notEqual(recipeKey(camKey, lookB, renderer, size), recipeA);
  assert.equal(cameraKey(geometryKey("0123456789abcdef", visibility, sectionState), camera(), [16, 9]), camKey);
});

test("lookKey takes null for any of its revisions and tells their places apart", async () => {
  const { lookKey } = await load();
  const none = lookKey(null, null, null);
  assert.match(none, HEX16);
  const keys = [none, lookKey("r1", null, null), lookKey(null, "r1", null), lookKey(null, null, "r1")];
  assert.equal(new Set(keys).size, 4, keys.join(" "));
});

test("recipeKey changes with the camera, the renderer's samples, seed and variant, and the size", async () => {
  const { recipeKey } = await load();
  const base = recipeKey("0123456789abcdef", "fedcba9876543210", renderer, size);
  const others = [
    recipeKey("1123456789abcdef", "fedcba9876543210", renderer, size),
    recipeKey("0123456789abcdef", "fedcba9876543210", { ...renderer, spp: 512 }, size),
    recipeKey("0123456789abcdef", "fedcba9876543210", { ...renderer, seed: 8 }, size),
    recipeKey("0123456789abcdef", "fedcba9876543210", { ...renderer, variant: "metal_ad_rgb" }, size),
    recipeKey("0123456789abcdef", "fedcba9876543210", renderer, { width: 3840, height: 2160 }),
  ];
  for (const other of others) assert.notEqual(other, base);
  assert.equal(recipeKey("0123456789abcdef", "fedcba9876543210", { denoiser: null, seed: 7, spp: 256, mitsubaVersion: "3.7.1", variant: "scalar_rgb" }, size), base);
});
