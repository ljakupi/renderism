// Issue #32: a file of a few megabytes can hold images that take many gigabytes once they are opened, and
// Blender keeps every image open. So the reader hands on only so many pixels, for all images together.
//
// - An image of at most 8192 x 8192 pixels is handed on; a larger one is not (packages/blender/test/
//   skp-import-edge-cases.test.ts has that limit from both sides).
// - What all images of a model may have together is not prescribed, but 40 images of 8000 x 8000, which take
//   10 GB when open, are over it. The images beyond it are left out and counted under `skipped`; the rest of
//   the model is read. What it takes is known from each image's size: none has to be opened for it.
//
// - Images that SketchUp tints are opened and tinted here, with a copy for each material that tints one. These
//   copies may take 1 GB together when open: four of 8192 x 8192 are exactly that. JPEG images beyond it are
//   handed on untinted and counted. PNG images are tinted inside OpenSKP, which cannot leave one out, so a
//   file with more of them is refused as too large. Without the limit five take minutes, so these tests end
//   the reading after a while. That tinting itself works is shown with the sample house
//   (packages/blender/test/skp-import.test.ts).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { m, newModel, rewrite } from "./support/skp-writer.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-skp-textures-"));
process.env.RENDERISM_DATA_DIR = join(dir, "data");
const { reasonOf } = await import("@renderism/core");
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

/** What a material with a texture is in its material.xml, and what one is whose texture SketchUp tints. */
const [PLAIN, TINTED] = ['type="1"', 'type="2"'];
const A_MINUTE_AND_A_HALF = { timeout: 90_000 };

/** A file in which `count` materials each tint the same image of 8192 x 8192 pixels, on a face each or on none. */
async function tinting(count: number, format: "png" | "jpeg", onFaces: boolean): Promise<string> {
  const image = new Uint8Array(await sharp({ create: { width: 8192, height: 8192, channels: 3, background: "#8a5a2b" } }).toFormat(format).toBuffer());
  const model = newModel();
  const materials = Array.from({ length: count }, (_, i) =>
    model.addTextureMaterialBytes(`Material ${i}`, image, { appliedWidth: 10, appliedHeight: 10, averageColor: [40 * i, 90, 43], imageName: `image-${i}.${format}`, filename: `image-${i}.${format}` }));
  const square = (x: number) => [m(x, 0, 0), m(x + 1, 0, 0), m(x + 1, 1, 0), m(x, 1, 0)];
  model.addFace(square(-2));
  if (onFaces) for (const [i, material] of materials.entries()) model.addFace(square(i * 2), { material });
  let changed = 0;
  const bytes = await rewrite(model.toBytes(), (entry) => {
    const xml = entry.name.endsWith("/material.xml") ? Buffer.from(entry.data).toString("utf8") : "";
    if (!xml.includes(PLAIN)) return entry;
    changed++;
    return { ...entry, data: xml.replace(PLAIN, TINTED) };
  });
  assert.equal(changed, count, "each material is tinted");
  const file = join(dir, `${count}-${format}.skp`);
  writeFileSync(file, bytes);
  return file;
}
const tintsLeftOut = (skipped: { what: string; count: number; why: string }[]) => skipped.filter(({ what }) => /tint/i.test(what)).map(({ count }) => count);

test("four materials that tint a PNG of 8192 x 8192, exactly 1 GB, are not refused", A_MINUTE_AND_A_HALF, async ({ signal }) => {
  // On no face, so that nothing is really tinted, which would take a minute.
  const { counts } = await readSkpModel(await tinting(4, "png", false), join(dir, "four"), { signal });
  assert.equal(counts.materials, 4);
});

test("five materials that tint a PNG of 8192 x 8192, more than 1 GB, are refused as too large", A_MINUTE_AND_A_HALF, async ({ signal }) => {
  await assert.rejects(readSkpModel(await tinting(5, "png", true), join(dir, "five-png"), { signal }), (error) => {
    assert.match(reasonOf(error) ?? String(error), /more than can be opened|too (large|big|much|many)/i);
    return true;
  });
});

test("five materials that tint a JPEG of 8192 x 8192, more than 1 GB, are read with the image as it is in the file, and the tints left out are counted", A_MINUTE_AND_A_HALF, async ({ signal }) => {
  const { counts, skipped } = await readSkpModel(await tinting(5, "jpeg", true), join(dir, "five-jpeg"), { signal });
  assert.equal(counts.materials, 5);
  assert.deepEqual(tintsLeftOut(skipped), [5], JSON.stringify(skipped));
  const { materials } = JSON.parse(readFileSync(join(dir, "five-jpeg", "model.json"), "utf8")) as { materials: { name: string; image: unknown }[] };
  assert.deepEqual(materials.filter(({ name, image }) => name.startsWith("Material") && !image), [], "each still has its image");
});
