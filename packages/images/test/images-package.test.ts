// Issue #169 (M21): image files and pixels in a package of their own, @renderism/images. The contract:
//   package.json "name": "@renderism/images", "exports": { ".": "./src/index.ts" }, depends on sharp only.
//   Its entry point exports, unchanged from packages/render/src/images.ts (first half) and pixels.ts:
//     Box, EncodedImage (types), imageSize, measureImage, encodeImage, readPart, boxSize, writeWebCopy,
//     THUMBNAIL_MAX_PIXELS, thumbnailJpeg; Pixels (type), readPixels, fromPixels, pngFromPixels.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import type { Box, EncodedImage } from "../src/index.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-images-package-"));
process.env.RENDERISM_DATA_DIR = dir;
const images = await import("../src/index.ts");
after(() => rmSync(dir, { recursive: true, force: true }));

async function png(name: string, width: number, height: number): Promise<string> {
  const path = join(dir, name);
  await sharp({ create: { width, height, channels: 3, background: "#b8a999" } }).png().toFile(path);
  return path;
}

test("@renderism/images exports imageSize, encodeImage, readPart, writeWebCopy and thumbnailJpeg", () => {
  for (const name of ["imageSize", "encodeImage", "readPart", "writeWebCopy", "thumbnailJpeg"] as const) {
    assert.equal(typeof images[name], "function", name);
  }
});

test("@renderism/images exports the rest of the image helpers and pixels.ts", () => {
  for (const name of ["measureImage", "boxSize", "readPixels", "fromPixels", "pngFromPixels"] as const) {
    assert.equal(typeof images[name], "function", name);
  }
  assert.equal(images.THUMBNAIL_MAX_PIXELS, 50_000_000);
});

test("imageSize of a generated 37 x 19 PNG returns { width: 37, height: 19 }", async () => {
  assert.deepEqual(await images.imageSize(await png("small.png", 37, 19)), { width: 37, height: 19 });
});

test("the Box and EncodedImage types are those of the helpers: an encoded image and a boxed part keep their sizes", async () => {
  const path = await png("wide.png", 200, 100);
  const encoded: EncodedImage = await images.encodeImage(path, { maxEdge: 100 });
  assert.deepEqual([encoded.mimeType, encoded.width, encoded.height], ["image/jpeg", 100, 50]);
  const left: Box = [0, 0, 0.5, 1];
  const part = await images.readPart(path, left);
  assert.deepEqual([part.width, part.height], [100, 100]);
});
