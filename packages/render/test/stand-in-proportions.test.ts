// Issue #67 (W7b · Tidy the browser test's stand-ins), as the owner made it precise on 2026-12-15:
// the image model's stand-in keeps the proportions of its source up to 21:9, wide or tall. Beyond
// that it answers in the nearest proportions the model accepts (docs/phase0-findings.md): 21:9, 4:1
// or 8:1 for a wide view, 1:4 or 1:8 for a tall one. This is an assumption about the real model.
// The sources below are nearest to one of these however "nearest" is measured; 6:1 is not (it lies
// as far from 4:1 as from 8:1), so either is accepted there.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "renderism-stand-in-proportions-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { registerRenderJobs, renderView } = await import("../src/index.ts");
const { encodeImage } = await import("@renderism/images");
const { generateImage, upscaleImage } = await import("@renderism/ai");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const KEYS = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"] as const;
beforeEach(() => {
  for (const key of KEYS) delete process.env[key];
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
});
afterEach(() => {
  for (const key of KEYS) delete process.env[key];
});

const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#b8a999" } }).png().toBuffer();
async function encoded(width: number, height: number) {
  const path = join(dir, `${width}x${height}.png`);
  await sharp(await picture(width, height)).toFile(path);
  return encodeImage(path, { maxEdge: 1920, quality: 95 });
}
/** Width and height of what the stand-in answers to a render request for a source of this size. */
async function answered(width: number, height: number) {
  const { png } = await generateImage([{ text: "Render." }, { image: await encoded(width, height) }], { size: "1K" });
  const size = await sharp(png).metadata();
  return { width: size.width!, height: size.height! };
}
/** Within 1 %: the stand-in answers in whole pixels. */
const hasRatio = (size: { width: number; height: number }, ratio: number) => Math.abs(size.width / size.height / ratio - 1) <= 0.01;

for (const { name, source, ratio } of [
  { name: "2.6:1 comes back 21:9", source: [1560, 600], ratio: 21 / 9 },
  { name: "3:1 comes back 21:9", source: [1800, 600], ratio: 21 / 9 },
  { name: "3.5:1 comes back 4:1", source: [1750, 500], ratio: 4 },
  { name: "5:1 comes back 4:1", source: [1500, 300], ratio: 4 },
  { name: "7:1 comes back 8:1", source: [1750, 250], ratio: 8 },
  { name: "12:1 comes back 8:1, the widest", source: [1800, 150], ratio: 8 },
  { name: "1:3 comes back 1:4", source: [600, 1800], ratio: 1 / 4 },
  { name: "1:5 comes back 1:4", source: [300, 1500], ratio: 1 / 4 },
  { name: "1:7 comes back 1:8", source: [250, 1750], ratio: 1 / 8 },
  { name: "1:12 comes back 1:8, the tallest", source: [150, 1800], ratio: 1 / 8 },
] as const) {
  test(`stand-in proportions: a view beyond 21:9 snaps to the nearest the model accepts: ${name}`, async () => {
    const size = await answered(source[0], source[1]);
    assert.ok(hasRatio(size, ratio), `${source.join(" x ")} came back ${size.width} x ${size.height}`);
    const long = Math.max(size.width, size.height);
    assert.ok(long >= 1200 && long <= 1600, `still the working size: ${size.width} x ${size.height}`);
  });
}

for (const [width, height] of [[1866, 800], [800, 1866], [1600, 800], [800, 1600], [1400, 900], [900, 900]] as const) {
  test(`regression guard, stand-in proportions: a view of ${width} x ${height}, not beyond 21:9, keeps its proportions`, async () => {
    const size = await answered(width, height);
    assert.ok(hasRatio(size, width / height), `came back ${size.width} x ${size.height}`);
  });
}

test("stand-in proportions: a render job of a 6:1 panorama gives a render in other proportions and reports that they changed", async () => {
  registerRenderJobs();
  const { id } = core.createProject({ title: "Panorama" });
  const view = core.saveInput(id, { filename: "panorama.png", mime: "image/png", bytes: await picture(1800, 300), kind: "snapshot" });

  const result = await renderView(id, { source: view.relPath });

  assert.ok(hasRatio(result, 4) || hasRatio(result, 8), `the render is ${result.width} x ${result.height}`);
  assert.equal(result.aspectChanged, true);
  assert.equal(core.getArtifactByPath(id, result.relPath)?.meta.aspectChanged, true, "stored with the render");
});

for (const [width, height] of [[1426, 178], [1426, 713], [357, 1426]] as const) {
  test(`regression guard, stand-in proportions: the 4K version of a ${width} x ${height} render keeps the render's proportions`, async () => {
    const { png } = await upscaleImage(await encoded(width, height), { size: "4K" });
    const size = await sharp(png).metadata();
    assert.ok(hasRatio({ width: size.width!, height: size.height! }, width / height), `came back ${size.width} x ${size.height}`);
  });
}
