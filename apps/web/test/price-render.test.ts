// Issue #96 (follow-ups of W17, W18, W22 · prices). The price of one render at working size is
// defined once, as PRICE_RENDER_USD in @renderism/core/estimates (packages/core/test/price-render.test.ts),
// and every place that states or charges it reads that definition:
//
//   - the server: ESTIMATED_PRICE_USD[WORKING_SIZE] in @renderism/render, which a render job
//     records in the ledger (kind "render");
//   - the page: the price it states for a render (the "needs changes" note that starts one) comes from
//
//       renderPrice(count: number): string                             (lib/deliver.ts, beside fourKPrice)
//
//     the price of `count` renders as the page writes it, in dollars with two decimals ("$0.03"
//     for one at today's price, "$0.09" for three), computed from PRICE_RENDER_USD.
//
// So what the page states before a render is started is what the ledger records for it. The image
// model is stubbed: the render job's client is replaced. No browser spec keeps its own copy of the
// 4K price either: they read PRICE_4K_USD from @renderism/core/estimates.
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
// Loaded per test, so that while a part is missing each test fails on its own.
const estimates = import("@renderism/core/estimates");
estimates.catch(() => {});
const deliver = import("../lib/deliver.ts");
deliver.catch(() => {});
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

/** The page's statement of the price of `count` renders. */
async function pagePrice(count: number): Promise<string> {
  const { renderPrice } = (await deliver) as { renderPrice?: (count: number) => string };
  assert.equal(typeof renderPrice, "function", "lib/deliver.ts exports renderPrice");
  return renderPrice!(count);
}

const dollars = (amount: number) => `$${amount.toFixed(2)}`;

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
  assert.equal(render.ESTIMATED_PRICE_USD[render.WORKING_SIZE], defined);
});

test("the working-size price is defined once: the price the page states for one render is the defined price", async () => {
  const defined = await priceRenderUsd();
  assert.equal(await pagePrice(1), dollars(defined));
  assert.equal(await pagePrice(1), "$0.03", "the price itself is not changed by this issue");
});

test("the working-size price is defined once: the page's price for several renders is that many times the defined price", async () => {
  const defined = await priceRenderUsd();
  assert.equal(await pagePrice(3), dollars(3 * defined));
  assert.equal(await pagePrice(3), "$0.09");
});

test("the price the page states for one render equals what one render charges in the ledger (image model stubbed)", async () => {
  const stated = await pagePrice(1);
  const id = await renderedProject(1);
  const charges = renderCharges(id);
  assert.equal(charges.length, 1, "one render, one charge");
  assert.equal(dollars(charges[0]!), stated, "the ledger records the price the page stated");
  assert.equal(charges[0], await priceRenderUsd(), "the charge is exactly the defined price");
});

test("the price the page states for two renders equals what two renders charge in the ledger (image model stubbed)", async () => {
  const id = await renderedProject(2);
  const charges = renderCharges(id);
  assert.equal(charges.length, 2);
  assert.equal(await pagePrice(charges.length), dollars(charges.reduce((sum, amount) => sum + amount, 0)));
});

test("regression guard: no browser spec contains its own copy of the 4K price", async () => {
  const e2e = join(here, "../e2e");
  const files = readdirSync(e2e, { recursive: true, encoding: "utf8" }).filter((name) => /\.ts$/.test(name));
  assert.ok(files.some((name) => name.endsWith("deliver.spec.ts")), "the browser specs are found");
  const copies = files.filter((name) => /(?<![\d.])0\.11(?!\d)/.test(readFileSync(join(e2e, name), "utf8")));
  assert.deepEqual(copies, [], "the specs read PRICE_4K_USD from @renderism/core/estimates instead of writing 0.11");
});
