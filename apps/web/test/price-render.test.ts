// Issue #96 (follow-ups of W17, W18, W22 · prices). The price of one render at working size is
// defined once, as PRICE_RENDER_USD in @renderism/core/estimates (packages/core/test/price-render.test.ts),
// and the server reads that definition: ESTIMATED_PRICE_USD[WORKING_SIZE] in @renderism/render is it,
// and a render job records it in the ledger (kind "render") for a render without references whose
// token counts are missing (with them, the ledger holds the real cost: issue #46,
// packages/render/test/image-charges.test.ts). The page does not state the price of a render alone:
// what it says before a run is the estimate of the whole request, the assistant's work included
// (issue #113, packages/core/test/spending.test.ts).
//
// The image model is stubbed: the render job's client is replaced. No browser spec keeps its own copy
// of the 4K price either: they read PRICE_4K_USD from @renderism/core/estimates.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "renderism-price-render-web-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
const core = await import("@renderism/core");
const render = await import("@renderism/render");
const ai = await import("@renderism/ai");
// Loaded per test, so that while a part is missing each test fails on its own.
const estimates = import("@renderism/core/estimates");
estimates.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../..");
// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");

/** The one definition of the working-size price. */
async function priceRenderUsd(): Promise<number> {
  const { PRICE_RENDER_USD } = (await estimates) as { PRICE_RENDER_USD?: unknown };
  assert.equal(typeof PRICE_RENDER_USD, "number", "@renderism/core/estimates exports PRICE_RENDER_USD");
  return PRICE_RENDER_USD as number;
}

let calls = 0;
/** A project whose one view is rendered `count` times at working size, with the image model stubbed. */
async function renderedProject(count: number) {
  render.registerRenderJobs({
    generate: (async () => {
      calls += 1;
      const background = { r: (calls * 53) % 256, g: (calls * 101) % 256, b: (calls * 151) % 256 };
      return { png: await sharp({ create: { width: 600, height: 300, channels: 3, background } }).png().toBuffer(), seconds: 0, usage: null };
    }) as never,
  });
  const id = core.createProject({ title: "Render price" }).id;
  const bytes = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#b8a999" } }).png().toBuffer();
  const input = core.saveInput(id, { filename: "Street side.png", mime: "image/png", bytes, kind: "snapshot", size: { width: 600, height: 300 } });
  for (let i = 0; i < count; i++) await render.renderView(id, { source: input.relPath });
  return id;
}

/** The amounts of the render charges in the project's ledger. */
const renderCharges = (projectId: string) =>
  core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === projectId && row.kind === "render").map((row) => row.amountUsd);

test("the working-size price is defined once: the price the server charges for a render is the definition in the estimates", async () => {
  const defined = await priceRenderUsd();
  assert.equal(ai.ESTIMATED_PRICE_USD[ai.WORKING_SIZE], defined);
});

test("one render charges the defined price in the ledger when the token counts are missing (image model stubbed)", async () => {
  assert.deepEqual(renderCharges(await renderedProject(1)), [await priceRenderUsd()]);
});

test("regression guard: no browser spec contains its own copy of the 4K price", async () => {
  const e2e = join(here, "../e2e");
  const files = readdirSync(e2e, { recursive: true, encoding: "utf8" }).filter((name) => /\.ts$/.test(name));
  assert.ok(files.some((name) => name.endsWith("deliver.spec.ts")), "the browser specs are found");
  const copies = files.filter((name) => /(?<![\d.])0\.11(?!\d)/.test(readFileSync(join(e2e, name), "utf8")));
  assert.deepEqual(copies, [], "the specs read PRICE_4K_USD from @renderism/core/estimates instead of writing 0.11");
});
