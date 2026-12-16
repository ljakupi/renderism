// Issue #32: a file of a few megabytes can hold images that take many gigabytes once they are opened, and
// Blender keeps every image open. So the reader hands on only so many pixels, for all images together.
//
// - An image of at most 8192 x 8192 pixels is handed on; a larger one is not (packages/blender/test/
//   skp-import-edge-cases.test.ts has that limit from both sides).
// - What all images of a model may have together is not prescribed, but 40 images of 8000 x 8000, which take
//   10 GB when open, are over it. The images beyond it are left out and counted under `skipped`; the rest of
//   the model is read. What it takes is known from each image's size: none has to be opened for it.
//
// The total of the images that SketchUp tints has no test here: without a limit, one takes minutes and gigabytes.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { m, newModel } from "./support/skp-writer.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-skp-textures-"));
process.env.RENDERISM_DATA_DIR = join(dir, "data");
const { readSkpModel } = await import("../src/index.ts");
after(() => rmSync(dir, { recursive: true, force: true }));

test("40 textures that would take 10 GB when open are not all handed on: the model is read, and the images left out are counted", { timeout: 360_000 }, async () => {
  const image = await sharp({ create: { width: 8000, height: 8000, channels: 3, background: "#8a5a2b" } }).jpeg({ quality: 40 }).toBuffer();
  const model = newModel();
  for (let i = 0; i < 40; i++) {
    // A byte after the end of the picture makes each a different file of the same size in pixels.
    const bytes = new Uint8Array(Buffer.concat([image, Buffer.from([i])]));
    const material = model.addTextureMaterialBytes(`Material ${i}`, bytes, { appliedWidth: 10, appliedHeight: 10, averageColor: [138, 90, 43], imageName: `image-${i}.jpg`, filename: `image-${i}.jpg` });
    model.addFace([m(i * 2, 0, 0), m(i * 2 + 1, 0, 0), m(i * 2 + 1, 1, 0), m(i * 2, 1, 0)], { material });
  }
  const file = join(dir, "model.skp");
  writeFileSync(file, model.toBytes());
  const { counts, skipped } = await readSkpModel(file, join(dir, "model"));
  assert.equal(counts.materials, 40);
  const leftOut = skipped.filter(({ what, why }) => /image|texture/i.test(`${what} ${why}`)).reduce((sum, { count }) => sum + count, 0);
  assert.ok(leftOut > 0, `no image was left out: ${JSON.stringify(skipped)}`);
  assert.ok(leftOut < 40, "those within the limit are handed on");
});
