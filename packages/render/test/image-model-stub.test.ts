// Issue #45: a stub mode for the image model, for the browser test of the whole flow.
// RENDERISM_STUB_IMAGE_MODEL=1 makes generateImage and upscaleImage return a tinted copy of the
// source at the size that was asked for, with no network call. It is refused while a real key is set.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "renderism-stub-image-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { renderView, registerRenderJobs } = await import("../src/index.ts");
const { compareStructure } = await import("@renderism/verification");
const { encodeImage } = await import("@renderism/images");
const { generateImage, upscaleImage, WORKING_SIZE } = await import("@renderism/ai");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

// No test may reach the network. Every call to fetch is recorded and fails.
const realFetch = globalThis.fetch;
let fetchCalls: string[] = [];
const KEYS = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"] as const;
beforeEach(() => {
  fetchCalls = [];
  globalThis.fetch = (async (input: unknown) => {
    fetchCalls.push(String(input instanceof Request ? input.url : input));
    throw new Error("network access is not allowed in tests");
  }) as typeof fetch;
  for (const key of KEYS) delete process.env[key];
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of KEYS) delete process.env[key];
});

/** A flat "building" in the given size: sky, a wall with two windows, a green ground strip. */
async function building(name: string, width: number, height: number): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300" viewBox="0 0 600 300" preserveAspectRatio="none">
    <rect width="600" height="300" fill="#ffffff"/>
    <rect x="100" y="70" width="400" height="150" fill="#b8a999" stroke="#111" stroke-width="3"/>
    <rect x="140" y="110" width="90" height="70" fill="#2b3a4a" stroke="#111" stroke-width="3"/>
    <rect x="290" y="110" width="90" height="70" fill="#2b3a4a" stroke="#111" stroke-width="3"/>
    <rect x="0" y="220" width="600" height="80" fill="#7f9a28"/></svg>`;
  const path = join(dir, name);
  await sharp(Buffer.from(svg)).resize(width, height, { fit: "fill" }).png().toFile(path);
  return path;
}

/** Something else entirely: a circle and a diagonal, for checking which input the stub copied. */
async function other(name: string): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400">
    <rect width="400" height="400" fill="#dddddd"/>
    <circle cx="200" cy="200" r="120" fill="#aa3333" stroke="#000" stroke-width="4"/>
    <path d="M0 0 L400 400" stroke="#000" stroke-width="5"/></svg>`;
  const path = join(dir, name);
  await sharp(Buffer.from(svg)).png().toFile(path);
  return path;
}

const save = (name: string, png: Buffer) => {
  const path = join(dir, name);
  writeFileSync(path, png);
  return path;
};
const meta = (png: Buffer) => sharp(png).metadata();
const longSide = (m: { width?: number; height?: number }) => Math.max(m.width ?? 0, m.height ?? 0);
const ratio = (m: { width?: number; height?: number }) => (m.width ?? 0) / (m.height ?? 1);
/** Mean of each colour channel of an image, both images brought to the same size first. */
async function channelMeans(path: string): Promise<number[]> {
  const stats = await sharp(path).resize(300, 150, { fit: "fill" }).removeAlpha().stats();
  return stats.channels.slice(0, 3).map((c) => c.mean);
}

// Measured on the real model (docs/phase0-findings.md, docs/STATUS.md): 1K with a 2:1 source gives
// 1426 x 704; the 4K upscale gives 5704 x 2816 or 5760 x 2852. The stub has to land near those.
const WORKING_LONG_SIDE = [1200, 1600] as const;
const DELIVERY_LONG_SIDE = [5000, 6200] as const;

test("image model stub: returns a tinted copy of the first image at working size, with its proportions", async () => {
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const source = await building("source-wide.png", 600, 300);
  const reference = await other("reference.png");

  const generated = await generateImage(
    [
      { text: "Turn IMAGE 1 into a photograph." },
      { image: await encodeImage(source, { maxEdge: 1920, quality: 95 }) },
      { text: "The next image is a style reference." },
      { image: await encodeImage(reference, { maxEdge: 1280, quality: 88 }) },
    ],
    { size: WORKING_SIZE },
  );

  const m = await meta(generated.png);
  assert.equal(m.format, "png", "the stub returns a PNG, like the real model");
  assert.ok(longSide(m) >= WORKING_LONG_SIDE[0] && longSide(m) <= WORKING_LONG_SIDE[1], `working size long side was ${longSide(m)} (${m.width}x${m.height}); the 600x300 source must not be copied at its own size`);
  assert.ok(Math.abs(ratio(m) - 2) / 2 <= 0.03, `proportions ${m.width}x${m.height} differ from the 2:1 source`);

  const out = save("stub-wide.png", generated.png);
  const fromSource = await compareStructure(source, out);
  const fromReference = await compareStructure(reference, out);
  assert.ok(fromSource.score >= 0.8, `the stub output should keep the source's outlines; structure match was ${fromSource.score}`);
  assert.ok(fromSource.score > fromReference.score + 0.2, `the stub copied the wrong image (source ${fromSource.score}, reference ${fromReference.score})`);

  const [before, afterTint] = [await channelMeans(source), await channelMeans(out)];
  const shift = Math.max(...before.map((value, i) => Math.abs(value - afterTint[i]!)));
  assert.ok(shift >= 8, `the copy must be visibly tinted so the compare slider shows a difference; largest channel shift was ${shift.toFixed(1)}`);

  assert.deepEqual(fetchCalls, [], "the stub made a network call");
});

test("image model stub: a portrait source gives a portrait working-size copy", async () => {
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const source = await building("source-tall.png", 300, 600);
  const generated = await generateImage([{ text: "Render." }, { image: await encodeImage(source, { maxEdge: 1920 }) }]);
  const m = await meta(generated.png);
  assert.ok(longSide(m) >= WORKING_LONG_SIDE[0] && longSide(m) <= WORKING_LONG_SIDE[1], `long side was ${longSide(m)} (${m.width}x${m.height})`);
  assert.ok((m.height ?? 0) > (m.width ?? 0), `a 300x600 source gave ${m.width}x${m.height}`);
  assert.ok(Math.abs(ratio(m) - 0.5) / 0.5 <= 0.03, `proportions ${m.width}x${m.height} differ from the 1:2 source`);
  assert.deepEqual(fetchCalls, []);
});

test("image model stub: the 4K upscale returns a delivery-size copy with the same proportions", async () => {
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const working = await building("working.png", 1426, 713);
  const image = await encodeImage(working, { maxEdge: 1426, quality: 95 });

  const upscaled = await upscaleImage(image, { size: "4K" });

  const m = await meta(upscaled.png);
  assert.equal(m.format, "png");
  assert.ok(longSide(m) >= DELIVERY_LONG_SIDE[0] && longSide(m) <= DELIVERY_LONG_SIDE[1], `4K long side was ${longSide(m)} (${m.width}x${m.height})`);
  assert.ok(Math.abs(ratio(m) - 2) / 2 <= 0.03, `proportions ${m.width}x${m.height} differ from the 2:1 render`);
  assert.deepEqual(fetchCalls, [], "the stub made a network call");
});

test("image model stub: a render job of an uploaded view produces a working-size render that keeps the framing", async () => {
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  registerRenderJobs();
  const project = core.createProject({ title: "Stubbed render" });
  const bytes = await sharp(await building("upload.png", 900, 450)).jpeg().toBuffer();
  const input = core.saveInput(project.id, { filename: "front.jpg", mime: "image/jpeg", bytes, kind: "snapshot" });

  const result = await renderView(project.id, { source: input.relPath, viewNotes: "Front view.", label: "Front" });

  assert.ok(Math.max(result.width, result.height) >= WORKING_LONG_SIDE[0] && Math.max(result.width, result.height) <= WORKING_LONG_SIDE[1], `render was ${result.width}x${result.height}`);
  assert.equal(result.aspectChanged, false);
  assert.ok(result.structure.score >= 0.8, `structure match ${result.structure.score}`);
  const artifact = core.listArtifacts(project.id).find((a) => a.relPath === result.relPath);
  assert.equal(artifact?.kind, "render");
  assert.equal(artifact?.meta.source, input.relPath);
  assert.deepEqual(fetchCalls, [], "the stub made a network call");
});

test("image model stub: an empty key, as in .env.example, does not count as a real key", async () => {
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  process.env.GEMINI_API_KEY = "";
  process.env.ANTHROPIC_API_KEY = "";
  const source = await building("source-empty-key.png", 600, 300);
  const generated = await generateImage([{ text: "Render." }, { image: await encodeImage(source, { maxEdge: 1920 }) }]);
  assert.ok(longSide(await meta(generated.png)) >= WORKING_LONG_SIDE[0]);
  assert.deepEqual(fetchCalls, []);
});

// GOOGLE_API_KEY is the other name the Google client accepts for its key, so it is a real key too.
for (const key of ["GEMINI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_API_KEY"] as const) {
  test(`stubs cannot be switched on when real keys are present: the image model stub is refused while ${key} is set`, async () => {
    process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
    process.env[key] = "a-real-looking-key-1234567890";
    const source = await building(`source-refused-${key}.png`, 600, 300);
    const image = await encodeImage(source, { maxEdge: 1920 });
    const parts = [{ text: "Render." }, { image }];
    const refusal = new RegExp(`(?=[\\s\\S]*RENDERISM_STUB_IMAGE_MODEL)(?=[\\s\\S]*${key})`);

    await assert.rejects(generateImage(parts), refusal, "generateImage must refuse, naming the stub variable and the key");
    await assert.rejects(upscaleImage(image, { size: "4K" }), refusal, "upscaleImage must refuse, naming the stub variable and the key");
    assert.deepEqual(fetchCalls, [], "a refused stub must not fall through to the real model either");
  });
}

test("regression guard: with the stub off and no key, the image model still says the key is missing", async () => {
  const source = await building("source-off.png", 600, 300);
  await assert.rejects(generateImage([{ text: "Render." }, { image: await encodeImage(source, { maxEdge: 1920 }) }]), /GEMINI_API_KEY is not set/);
  assert.deepEqual(fetchCalls, []);
});
