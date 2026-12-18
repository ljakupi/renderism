// Issue #174, item 7: one way of opening an image file, exported from @renderism/images as openImage, so
// that the crops (this package) and the outline maps (@renderism/verification) cannot disagree about a
// picture's orientation. The contract:
//   openImage(path: string): sharp.Sharp
//     A sharp pipeline of the file, tolerant of small damage (failOn "none"), with the camera's
//     orientation tag applied: a photo stored on its side comes out the way it is displayed.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "renderism-open-image-"));
process.env.RENDERISM_DATA_DIR = dir;
const images = await import("../src/index.ts");
after(() => rmSync(dir, { recursive: true, force: true }));

/** A JPEG stored 40 × 20 with the orientation tag `orientation`: left half red, right half blue as stored. */
async function tagged(name: string, orientation: number): Promise<string> {
  const path = join(dir, name);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="20" height="20" fill="#ff0000"/><rect x="20" width="20" height="20" fill="#0000ff"/></svg>`;
  await sharp(Buffer.from(svg)).jpeg({ quality: 95 }).withMetadata({ orientation }).toFile(path);
  return path;
}
const openImage = () => (images as unknown as { openImage?: (path: string) => sharp.Sharp }).openImage;

test("7: @renderism/images exports openImage", () => {
  assert.equal(typeof openImage(), "function");
});

test("7: openImage applies the camera's orientation tag: a picture stored 40 × 20 and tagged as turned a quarter comes out 20 × 40", async () => {
  const open = openImage();
  assert.ok(open, "openImage is exported");
  const { info } = await open(await tagged("sideways.jpg", 6)).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [20, 40]);
});

test("7: openImage turns the picture the way the tag says: with tag 6 (turn clockwise) the stored left half, red, is at the top", async () => {
  const open = openImage();
  assert.ok(open, "openImage is exported");
  const { data, info } = await open(await tagged("clockwise.jpg", 6)).raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3));
  const [topR, , topB] = at(10, 5);
  const [bottomR, , bottomB] = at(10, 35);
  assert.ok(topR! > 200 && topB! < 60, `top is red: ${at(10, 5)}`);
  assert.ok(bottomB! > 200 && bottomR! < 60, `bottom is blue: ${at(10, 35)}`);
});

test("7: openImage leaves an untagged picture as it is stored", async () => {
  const open = openImage();
  assert.ok(open, "openImage is exported");
  const { info } = await open(await tagged("upright.jpg", 1)).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [40, 20]);
});

test("7: a crop made by encodeImage follows the same orientation as openImage (regression guard)", async () => {
  const path = await tagged("crop.jpg", 6);
  const top = await images.encodeImage(path, { maxEdge: 100, box: [0, 0, 1, 0.5] });
  assert.deepEqual([top.width, top.height], [20, 20]);
  const { data } = await sharp(Buffer.from(top.data, "base64")).raw().toBuffer({ resolveWithObject: true });
  assert.ok(data[0]! > 200 && data[2]! < 60, `the top half of the displayed picture is red: ${Array.from(data.subarray(0, 3))}`);
});
