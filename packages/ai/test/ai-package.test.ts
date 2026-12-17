// Issue #169 (M21): the AI clients in a package of their own, @renderism/ai. The contract:
//   package.json "name": "@renderism/ai", "exports": { ".": "./src/index.ts" }; depends on @renderism/images,
//   @renderism/core, @google/genai and zod.
//   Its entry point exports, unchanged: from packages/render/src/nano-banana.ts generateImage, upscaleImage,
//   WORKING_SIZE, DELIVERY_SIZE, IMAGE_SIZES, ESTIMATED_PRICE_USD, NoImageReturned, imageModelReason (and
//   IMAGE_MODEL, as before); from packages/agent/src askModel (ask-model.ts), usageCost, mergeUsage and
//   CHECK_ESTIMATE_USD (usage-cost.ts); and MODEL, now defined in packages/ai/src/models.ts.
//   The stand-in (RENDERISM_STUB_IMAGE_MODEL, switched through stubSwitchedOn in core) is unchanged.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { after, test } from "node:test";

// sharp through @renderism/images, which depends on it: this test only reads the pictures it makes.
const sharp = createRequire(new URL("../../images/package.json", import.meta.url))("sharp") as typeof import("../../images/node_modules/sharp");
const dir = mkdtempSync(join(tmpdir(), "renderism-ai-package-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"]) delete process.env[key];
const realFetch = globalThis.fetch;
const fetched: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  fetched.push(String(input instanceof Request ? input.url : input));
  throw new Error("network access is not allowed in tests");
}) as typeof fetch;
const ai = await import("../src/index.ts");
after(() => {
  globalThis.fetch = realFetch;
  delete process.env.RENDERISM_STUB_IMAGE_MODEL;
  rmSync(dir, { recursive: true, force: true });
});

test("@renderism/ai exports generateImage, upscaleImage, WORKING_SIZE, DELIVERY_SIZE, askModel, usageCost and MODEL", () => {
  for (const name of ["generateImage", "upscaleImage", "askModel", "usageCost"] as const) assert.equal(typeof ai[name], "function", name);
  assert.equal(ai.WORKING_SIZE, "1K");
  assert.equal(ai.DELIVERY_SIZE, "4K");
});

test("regression guard: MODEL is unchanged by the move", () => {
  assert.equal(ai.MODEL, "claude-opus-5-5");
});

test("usageCost counts as before the move", () => {
  assert.ok(Math.abs(ai.usageCost([{ cache_creation_input_tokens: 1000 }]) - 0.005) < 1e-9);
  assert.equal(ai.usageCost([]), 0);
});

/** The same picture every run: sky, a wall with two windows, a ground strip, 600 x 300. */
const SOURCE = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="300">
    <rect width="600" height="300" fill="#ffffff"/>
    <rect x="100" y="70" width="400" height="150" fill="#b8a999" stroke="#111111" stroke-width="3"/>
    <rect x="140" y="110" width="90" height="70" fill="#2b3a4a"/>
    <rect x="290" y="110" width="90" height="70" fill="#2b3a4a"/>
    <rect x="0" y="220" width="600" height="80" fill="#7f9a28"/></svg>`;

test("with the image model stubbed, generateImage returns the stub's image, as before the move", async () => {
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const png = await sharp(Buffer.from(SOURCE)).png().toBuffer();
  const out = await ai.generateImage([{ text: "A photograph." }, { image: { data: png.toString("base64"), mimeType: "image/png", width: 600, height: 300 } }], { size: ai.WORKING_SIZE });
  assert.equal(out.standIn, true);
  assert.equal(out.usage, null);
  const { width, height } = await sharp(out.png).metadata();
  assert.deepEqual([width, height], [1426, 713]);
  // The PNG packages/render's generateImage returned for this request before the move, byte for byte.
  assert.equal(createHash("sha256").update(out.png).digest("hex"), "1db8afe406c0fba481c4cfeef38232029cdddf0d826b37a0ba78f3dbb635a872");
  assert.deepEqual(fetched, [], "the stand-in makes no network call");
});
