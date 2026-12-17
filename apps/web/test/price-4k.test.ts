// Issue #85 (W17 · The 4K price in one place). The price of one 4K version is defined once, as
// PRICE_4K_USD in @renderism/core/estimates (packages/core/test/price-4k.test.ts), and every place
// that states or charges it reads that definition:
//
//   - the server: ESTIMATED_PRICE_USD[DELIVERY_SIZE] in @renderism/render, which the 4K charge
//     (deliveryVersion) records in the ledger and the plan of "Download all in 4K" multiplies;
//   - the page: the price it states beside "Download 4K" and in the footer of Deliver comes from
//
//       fourKPrice(count: number): string                              (lib/deliver.ts)
//
//     the price of `count` new 4K versions as the page writes it, in dollars with two decimals
//     ("$0.11" for one at today's price, "$0.22" for two), computed from PRICE_4K_USD.
//
// So what the page states before the yes is what the plan route states and what the ledger
// records. The image model is stubbed: the render job's client is replaced, and the 4K upscale is
// answered by image-model-service.ts (no network, a fake key), because what the app's own stand-in
// makes is not charged (issue #67).
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { answerAsTheImageModel } from "../../../packages/render/test/support/image-model-service.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-price-4k-route-"));
process.env.RENDERISM_DATA_DIR = dir;
answerAsTheImageModel();
const core = await import("@renderism/core");
const render = await import("@renderism/render");
const ai = await import("@renderism/ai");
// Loaded per test, so that while a part is missing each test fails on its own.
const estimates = import("@renderism/core/estimates");
estimates.catch(() => {});
const deliver = import("../lib/deliver.ts");
deliver.catch(() => {});
const downloadRoute = import("../app/api/projects/[id]/download/route.ts");
downloadRoute.catch(() => {});
const planRoute = import("../app/api/projects/[id]/download/plan/route.ts");
planRoute.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");

const HOST = "127.0.0.1:3100";
type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
type Plan = { files: number; new4k: number; priceUsd: number };

/** The one definition of the 4K price. */
async function price4kUsd(): Promise<number> {
  const { PRICE_4K_USD } = (await estimates) as { PRICE_4K_USD?: unknown };
  assert.equal(typeof PRICE_4K_USD, "number", "@renderism/core/estimates exports PRICE_4K_USD");
  return PRICE_4K_USD as number;
}

/** The page's statement of the price of `count` new 4K versions. */
async function pagePrice(count: number): Promise<string> {
  const { fourKPrice } = (await deliver) as { fourKPrice?: (count: number) => string };
  assert.equal(typeof fourKPrice, "function", "lib/deliver.ts exports fourKPrice");
  return fourKPrice!(count);
}

const dollars = (amount: number) => `$${amount.toFixed(2)}`;

let calls = 0;
/** The image model, stubbed in the render job. Registered after the routes' own registration. */
async function stubImageModel() {
  await Promise.allSettled([downloadRoute, planRoute]);
  render.registerRenderJobs({
    generate: (async () => {
      calls += 1;
      const background = { r: (calls * 53) % 256, g: (calls * 101) % 256, b: (calls * 151) % 256 };
      return { png: await sharp({ create: { width: 600, height: 300, channels: 3, background } }).png().toBuffer(), seconds: 0, usage: null };
    }) as never,
  });
}

/** A project with `count` views, each rendered once at working size. */
async function project(count: number) {
  await stubImageModel();
  const id = core.createProject({ title: "4K price" }).id;
  const bytes = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#b8a999" } }).png().toBuffer();
  for (let i = 0; i < count; i++) {
    const input = core.saveInput(id, { filename: `View ${i + 1}.png`, mime: "image/png", bytes, kind: "snapshot", size: { width: 600, height: 300 } });
    await render.renderView(id, { source: input.relPath });
  }
  return id;
}

async function plan(projectId: string): Promise<Plan> {
  const { GET } = (await planRoute) as { GET?: Handler };
  assert.equal(typeof GET, "function", "the plan route answers GET");
  const response = await GET!(new Request(`http://${HOST}/api/projects/${projectId}/download/plan`, { headers: { host: HOST } }), { params: Promise.resolve({ id: projectId }) });
  assert.equal(response.status, 200, await response.clone().text());
  return (await response.json()) as Plan;
}

async function make4k(projectId: string, confirmedNew4k: number) {
  const { POST } = (await downloadRoute) as { POST?: Handler };
  assert.equal(typeof POST, "function", "the download route answers POST");
  const response = await POST!(
    new Request(`http://${HOST}/api/projects/${projectId}/download`, {
      method: "POST",
      headers: { "content-type": "application/json", host: HOST },
      body: JSON.stringify({ size: "4k", confirmedNew4k }),
    }),
    { params: Promise.resolve({ id: projectId }) },
  );
  assert.equal(response.status, 200, await response.clone().text());
}

/** The amounts of the 4K charges in the project's ledger. */
const fourKCharges = (projectId: string) =>
  core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === projectId && row.kind === "upscale").map((row) => row.amountUsd);

test("the 4K price is defined once: the price the server charges for a 4K version is the definition in the estimates", async () => {
  const defined = await price4kUsd();
  assert.equal(ai.ESTIMATED_PRICE_USD[ai.DELIVERY_SIZE], defined);
});

test("the 4K price is defined once: the plan route's price equals what one 4K charge records (image model stubbed)", async () => {
  const defined = await price4kUsd();
  const id = await project(1);

  const planned = await plan(id);
  assert.equal(planned.new4k, 1);
  assert.equal(planned.priceUsd, defined, "the plan states the defined price of one 4K version");

  await make4k(id, planned.new4k);
  assert.deepEqual(fourKCharges(id), [planned.priceUsd], "the ledger records one charge of exactly the price the plan stated");
});

test("the 4K price is defined once: the price the page states for one 4K version is the defined price", async () => {
  const defined = await price4kUsd();
  assert.equal(await pagePrice(1), dollars(defined));
});

test("the 4K price is defined once: the page's price for several new 4K versions is what the plan route states for them", async () => {
  const id = await project(3);
  const planned = await plan(id);
  assert.equal(planned.new4k, 3);
  assert.equal(await pagePrice(planned.new4k), dollars(planned.priceUsd), "the page states the server's total before the yes");
  assert.equal(await pagePrice(planned.new4k), dollars(3 * (await price4kUsd())));
});
