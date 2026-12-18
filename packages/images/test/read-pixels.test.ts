// Issue #177, item 6: readPixels opens its picture the way openImage does. Nothing it returns may change,
// so these are regression guards: a file and its bytes, the orientation tag, and tolerance of small damage.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "renderism-read-pixels-"));
process.env.RENDERISM_DATA_DIR = dir;
const { readPixels } = await import("../src/index.ts");
after(() => rmSync(dir, { recursive: true, force: true }));

/** A JPEG stored 400 × 200, left half red and right half blue, tagged to be shown turned a quarter clockwise. */
const sideways = () => sharp(Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="200" height="200" fill="#ff0000"/><rect x="200" width="200" height="200" fill="#0000ff"/></svg>`,
)).jpeg({ quality: 95 }).withMetadata({ orientation: 6 }).toBuffer();

for (const from of ["a file", "its bytes"] as const) {
  test(`6: readPixels of ${from} gives the picture the way up it is shown (regression guard)`, async () => {
    const bytes = await sideways();
    const path = join(dir, "sideways.jpg");
    writeFileSync(path, bytes);
    const { data, width, height } = await readPixels(from === "a file" ? path : bytes);
    assert.deepEqual([width, height, data.length], [200, 400, 200 * 400 * 3]);
    const at = (x: number, y: number) => [...data.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)];
    const [topRed, , topBlue] = at(100, 50);
    const [bottomRed, , bottomBlue] = at(100, 350);
    assert.ok(topRed! > 200 && topBlue! < 60, `the top is red: ${at(100, 50)}`);
    assert.ok(bottomBlue! > 200 && bottomRed! < 60, `the bottom is blue: ${at(100, 350)}`);
  });
}

test("6: readPixels with a largest edge measures it on the picture as shown (regression guard)", async () => {
  const { width, height } = await readPixels(await sideways(), 100);
  assert.deepEqual([width, height], [50, 100]);
});

test("6: readPixels still reads a picture whose last bytes are missing (regression guard)", async () => {
  const bytes = await sideways();
  const { width, height } = await readPixels(bytes.subarray(0, bytes.length - 200));
  assert.deepEqual([width, height], [200, 400]);
});
