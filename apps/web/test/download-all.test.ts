// Issue #44 (W6 · Download all), the route the Deliver page downloads the zip from. What goes in
// the zip is specified in packages/render/test/download-all.test.ts (downloadAll, downloadAllPlan);
// this file checks the route that serves it:
//
//   GET  /api/projects/<id>/download[?size=working|4k][&views=<view id>,<view id>]
//     The zip, as a plain link the browser saves straight to disk: 200, Content-Type
//     application/zip, Content-Disposition "attachment" with a file name ending in ".zip"; the body
//     is the zip, sent as a stream. Without `size`, or with size=working, the working-size zip
//     (downloadAll size "working"). With size=4k, the 4K zip of the chosen views' existing 4K
//     versions. `views` narrows it to the ticked rows; without it, every included view with a
//     render. A GET never makes or charges anything: with size=4k, when a chosen view has no 4K
//     version yet, it is refused with 409 and { error } in a sentence. 404 for a project that does
//     not exist.
//
//   GET  /api/projects/<id>/download/plan[?views=<view id>,<view id>]
//     What "Download all in 4K" would make and charge, from the server (downloadAllPlan), so that
//     what the page's question states is what the POST below will charge: 200 JSON
//     { files, new4k, priceUsd }. A 4K version counts as made only when its file is on the disk;
//     one whose file is gone is new again. Makes and charges nothing. 404 for a project that does
//     not exist; a view that is not one of this project's is refused with a 4xx and { error }.
//
//   POST /api/projects/<id>/download   { size: "4k", confirmedNew4k: number, views?: string[] }
//     Makes the missing 4K versions of the chosen views (deliveryVersion, one charge each; a view
//     that already has one is not charged again) and answers 200 with JSON { made: <how many were
//     made now> }; no zip. The page then saves the zip with the GET above. `confirmedNew4k` is the
//     number of new 4K versions the user said yes to, after the page stated the count and the total
//     price. Refused with a 4xx status and { error } in a sentence, with nothing made or charged:
//     without `confirmedNew4k`, with fewer than would now be made, when their total is more than
//     the budget has left, and for a view that is not one of this project's.
//     When making one of them fails part-way, the 4K versions made before it stay made and are
//     charged once: the answer is an error status with { error }, a sentence that names the view
//     that failed and is not in the program's words; asking again makes only what is still
//     missing, and charges nothing again for what was made.
//
// The image model is stubbed: the render job's client is replaced, and the 4K upscale runs on the
// image model stand-in (RENDERISM_STUB_IMAGE_MODEL, no key set).
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { readZip, type ZipEntry } from "../../../packages/render/test/support/read-zip.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-download-all-route-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_AGENT"]) delete process.env[key];
process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
const core = await import("@renderism/core");
const render = await import("@renderism/render");
// Loaded per test, so that while the route is missing each test fails on its own.
const downloadRoute = import("../app/api/projects/[id]/download/route.ts");
downloadRoute.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");

const HOST = "127.0.0.1:3100";
const PRICE_4K = render.ESTIMATED_PRICE_USD[render.DELIVERY_SIZE];
type View = { id: string; inputId: string | null; relPath: string; name: string };
const shot = core as unknown as { listViews(projectId: string): View[]; updateView(viewId: string, patch: { name?: string }): View };
const spent = (projectId: string) => core.costSummary(projectId).spentUsd;
type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;

let calls = 0;
/** The image model, stubbed in the render job: a flat colour of its own for every render. Registered after the route's own registration. */
async function stubImageModel() {
  await downloadRoute.catch(() => {});
  render.registerRenderJobs({
    generate: (async () => {
      calls += 1;
      const background = { r: (calls * 53) % 256, g: (calls * 101) % 256, b: (calls * 151) % 256 };
      return { png: await sharp({ create: { width: 600, height: 300, channels: 3, background } }).png().toBuffer(), seconds: 0, usage: null };
    }) as never,
  });
}

/** A project with two views, "Street side" then "From above", each rendered once. */
async function project(budgetUsd?: number) {
  await stubImageModel();
  const id = core.createProject({ title: "Download all route" }).id;
  if (budgetUsd !== undefined) core.updateProject(id, { budgetUsd });
  const bytes = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#b8a999" } }).png().toBuffer();
  const renders: string[] = [];
  const views: View[] = [];
  for (const name of ["Street side", "From above"]) {
    const input = core.saveInput(id, { filename: `${name}.png`, mime: "image/png", bytes, kind: "snapshot", size: { width: 600, height: 300 } });
    const view = shot.listViews(id).find((candidate) => candidate.inputId === input.id);
    assert.ok(view);
    views.push(shot.updateView(view.id, { name }));
    renders.push((await render.renderView(id, { source: input.relPath })).relPath);
  }
  return { id, renders, views };
}

const upscaleCharges = (projectId: string) =>
  core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === projectId && row.kind === "upscale").length;
const images = (entries: ZipEntry[]) => entries.filter((entry) => /\.(png|jpe?g)$/i.test(entry.name));

async function get(projectId: string, query = ""): Promise<Response> {
  const { GET } = (await downloadRoute) as { GET?: Handler };
  assert.equal(typeof GET, "function", "the download route answers GET");
  return GET!(new Request(`http://${HOST}/api/projects/${projectId}/download${query}`, { headers: { host: HOST } }), { params: Promise.resolve({ id: projectId }) });
}
async function post(projectId: string, body: unknown): Promise<Response> {
  const { POST } = (await downloadRoute) as { POST?: Handler };
  assert.equal(typeof POST, "function", "the download route answers POST");
  const request = new Request(`http://${HOST}/api/projects/${projectId}/download`, {
    method: "POST",
    headers: { "content-type": "application/json", host: HOST },
    body: JSON.stringify(body),
  });
  return POST!(request, { params: Promise.resolve({ id: projectId }) });
}
/** The zip a response carries, after checking it is served as a zip download. */
async function zipIn(response: Response): Promise<ZipEntry[]> {
  assert.equal(response.status, 200, `the zip is served: ${await response.clone().text().catch(() => "")}`);
  assert.match(response.headers.get("content-type") ?? "", /^application\/zip\b/);
  const disposition = response.headers.get("content-disposition") ?? "";
  assert.match(disposition, /^attachment\b/i, `saved as a file: ${disposition}`);
  assert.match(disposition, /filename\*?=[^;]*\.zip"?\s*(;|$)/i, `under a .zip name: ${disposition}`);
  return readZip(Buffer.from(await response.arrayBuffer()));
}

test("GET: serves the working-size zip of every view with a render, in shot-list order, with the notes file, and charges nothing", async () => {
  const { id } = await project();
  const before = core.costSummary(id).spentUsd;

  const entries = await zipIn(await get(id));

  const files = images(entries);
  assert.equal(files.length, 2, entries.map((e) => e.name).join(", "));
  assert.ok(files[0]!.name.includes("street-side"), files[0]!.name);
  assert.ok(files[1]!.name.includes("from-above"), files[1]!.name);
  const notes = entries.filter((entry) => /\.txt$/i.test(entry.name));
  assert.equal(notes.length, 1, "one notes file");
  assert.equal(core.costSummary(id).spentUsd, before, "nothing was charged");
  assert.equal(upscaleCharges(id), 0, "no 4K version was made");
});

test("GET: with views ticked (and size=working said outright), only those views", async () => {
  const { id, views } = await project();
  const files = images(await zipIn(await get(id, `?size=working&views=${views[1]!.id}`)));
  assert.equal(files.length, 1, files.map((e) => e.name).join(", "));
  assert.ok(files[0]!.name.includes("from-above"), files[0]!.name);
});

test("GET: a project that does not exist is not found", async () => {
  const response = await get("0123456789abcdef0123");
  assert.equal(response.status, 404);
});

/** A refusal: a 4xx status with { error } in a sentence. */
async function assertRefused(response: Response, what: string) {
  assert.ok(response.status >= 400 && response.status < 500, `${what} is refused: ${response.status}`);
  const { error } = (await response.json()) as { error?: string };
  assert.ok(typeof error === "string" && error.trim().length > 0, `${what}: the refusal says why`);
}
/** The 4K file of a render, as stored. */
function fourKFile(projectId: string, renderPath: string): Buffer {
  const hires = core.getArtifactByPath(projectId, renderPath)?.meta.hires as { relPath: string } | undefined;
  assert.ok(hires?.relPath, `${renderPath} has a 4K version`);
  return readFileSync(core.resolveInProject(projectId, hires.relPath));
}

// ---------------------------------------------------------------------------------------------
// POST: makes the missing 4K versions after the user's yes, and nothing else.
// ---------------------------------------------------------------------------------------------

test("POST 4K: without the user's yes, or with a yes to fewer than would be made, it is refused in a sentence, and nothing is made or charged", async () => {
  const { id } = await project();
  const before = spent(id);
  for (const body of [{ size: "4k" }, { size: "4k", confirmedNew4k: 1 }, { size: "4k", confirmedNew4k: 0 }]) {
    await assertRefused(await post(id, body), JSON.stringify(body));
  }
  assert.equal(upscaleCharges(id), 0, "no 4K version was made");
  assert.equal(spent(id), before, "nothing was charged");
});

test("POST 4K: a total larger than what the budget has left is refused before any 4K version is made", async () => {
  // The two renders cost 2 x $0.03; $0.15 is left: enough for one 4K version, not for two.
  const { id } = await project(2 * render.ESTIMATED_PRICE_USD["1K"] + 0.15);
  const before = spent(id);
  await assertRefused(await post(id, { size: "4k", confirmedNew4k: 2 }), "over the budget");
  assert.equal(upscaleCharges(id), 0, "no 4K version was made");
  assert.equal(spent(id), before, "nothing was charged");
});

test("POST 4K: a view that is not one of this project's is refused, and nothing is made or charged", async () => {
  const { id, views } = await project();
  const other = await project();
  const before = spent(id);
  await assertRefused(await post(id, { size: "4k", confirmedNew4k: 2, views: [views[0]!.id, other.views[0]!.id] }), "a foreign view");
  assert.equal(upscaleCharges(id), 0, "no 4K version was made");
  assert.equal(upscaleCharges(other.id), 0, "nothing was made in the other project");
  assert.equal(spent(id), before, "nothing was charged");
});

test("POST 4K: with the user's yes, makes only the missing 4K versions, once each, and answers how many it made, without a zip; again, it makes and charges nothing", async () => {
  const { id, renders } = await project();
  await render.deliveryVersion(id, renders[0]!); // street side already has its 4K version
  const before = spent(id);

  const response = await post(id, { size: "4k", confirmedNew4k: 1 });

  assert.equal(response.status, 200, await response.clone().text());
  assert.doesNotMatch(response.headers.get("content-type") ?? "", /zip/i, "the request that makes the 4K versions does not carry the zip");
  assert.deepEqual(await response.json(), { made: 1 });
  assert.equal(upscaleCharges(id), 2, "one new 4K version; street side's was not made again");
  assert.ok(Math.abs(spent(id) - before - PRICE_4K) < 1e-9, "one 4K version was charged");
  fourKFile(id, renders[1]!);

  const again = await post(id, { size: "4k", confirmedNew4k: 0 });
  assert.equal(again.status, 200, await again.clone().text());
  assert.deepEqual(await again.json(), { made: 0 });
  assert.equal(upscaleCharges(id), 2, "nothing was made again");
  assert.ok(Math.abs(spent(id) - before - PRICE_4K) < 1e-9, "nothing was charged again");
});

test("POST 4K: with views ticked, only their missing 4K versions are made", async () => {
  const { id, views, renders } = await project();
  const response = await post(id, { size: "4k", confirmedNew4k: 1, views: [views[1]!.id] });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual(await response.json(), { made: 1 });
  assert.equal(upscaleCharges(id), 1);
  assert.equal(core.getArtifactByPath(id, renders[0]!)?.meta.hires, undefined, "street side was not ticked: no 4K version made");
});

// ---------------------------------------------------------------------------------------------
// GET ?size=4k: the 4K zip as a plain link, which makes and charges nothing.
// ---------------------------------------------------------------------------------------------

test("GET 4K: once every chosen view has its 4K version, serves their zip as a download and makes or charges nothing", async () => {
  const { id, renders } = await project();
  for (const relPath of renders) await render.deliveryVersion(id, relPath);
  const before = spent(id);

  const entries = await zipIn(await get(id, "?size=4k"));

  const files = images(entries);
  assert.equal(files.length, 2, entries.map((e) => e.name).join(", "));
  files.forEach((entry, i) => assert.ok(fourKFile(id, renders[i]!).equals(entry.data), `${entry.name} is the 4K file of view ${i + 1}`));
  assert.equal(entries.filter((entry) => /\.txt$/i.test(entry.name)).length, 1, "one notes file");
  assert.equal(upscaleCharges(id), 2, "nothing more was made");
  assert.equal(spent(id), before, "nothing was charged");
});

test("GET 4K: when a chosen view has no 4K version yet it is refused in a sentence, and nothing is made or charged", async () => {
  const { id, renders } = await project();
  await render.deliveryVersion(id, renders[0]!); // from above has none
  const before = spent(id);

  const response = await get(id, "?size=4k");

  assert.equal(response.status, 409, `refused, not served: got ${response.status} ${response.headers.get("content-type") ?? ""}`);
  const { error } = (await response.json()) as { error?: string };
  assert.ok(typeof error === "string" && error.trim().length > 0, "the refusal says why");
  assert.equal(upscaleCharges(id), 1, "nothing was made");
  assert.equal(spent(id), before, "nothing was charged");
});

test("GET 4K: with views ticked, only those views, and a view that is not ticked need not have a 4K version", async () => {
  const { id, views, renders } = await project();
  await render.deliveryVersion(id, renders[1]!); // only from above has one
  const before = spent(id);

  const files = images(await zipIn(await get(id, `?size=4k&views=${views[1]!.id}`)));

  assert.equal(files.length, 1, files.map((e) => e.name).join(", "));
  assert.ok(files[0]!.name.includes("from-above"), files[0]!.name);
  assert.ok(fourKFile(id, renders[1]!).equals(files[0]!.data));
  assert.equal(upscaleCharges(id), 1, "nothing more was made");
  assert.equal(spent(id), before, "nothing was charged");
});

// ---------------------------------------------------------------------------------------------
// GET .../download/plan: the count and the price the question states come from the server.
// ---------------------------------------------------------------------------------------------

const planRoute = import("../app/api/projects/[id]/download/plan/route.ts");
planRoute.catch(() => {});
async function getPlan(projectId: string, query = ""): Promise<Response> {
  const { GET } = (await planRoute) as { GET?: Handler };
  assert.equal(typeof GET, "function", "the plan route answers GET");
  return GET!(new Request(`http://${HOST}/api/projects/${projectId}/download/plan${query}`, { headers: { host: HOST } }), { params: Promise.resolve({ id: projectId }) });
}
type Plan = { files: number; new4k: number; priceUsd: number };
async function planIn(response: Response): Promise<Plan> {
  assert.equal(response.status, 200, await response.clone().text());
  const plan = (await response.json()) as Plan;
  assert.deepEqual(Object.keys(plan).sort(), ["files", "new4k", "priceUsd"], JSON.stringify(plan));
  return plan;
}
const closeTo = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual}, not ${expected}`);

test("plan: states how many 4K versions are new and their total price, and makes or charges nothing", async () => {
  const { id, renders } = await project();
  await render.deliveryVersion(id, renders[0]!);
  const before = spent(id);

  const plan = await planIn(await getPlan(id));

  assert.equal(plan.files, 2);
  assert.equal(plan.new4k, 1);
  closeTo(plan.priceUsd, PRICE_4K, "the price of one 4K version");
  assert.equal(upscaleCharges(id), 1, "nothing was made");
  assert.equal(spent(id), before, "nothing was charged");
});

test("plan: with views ticked, for those views only", async () => {
  const { id, views, renders } = await project();
  await render.deliveryVersion(id, renders[0]!);
  const plan = await planIn(await getPlan(id, `?views=${views[1]!.id}`));
  assert.deepEqual({ files: plan.files, new4k: plan.new4k }, { files: 1, new4k: 1 });
  closeTo(plan.priceUsd, PRICE_4K, "the price of one 4K version");
});

test("plan: a project that does not exist is not found, and a view of another project is refused", async () => {
  assert.equal((await getPlan("0123456789abcdef0123")).status, 404);
  const { id } = await project();
  const other = await project();
  await assertRefused(await getPlan(id, `?views=${other.views[0]!.id}`), "a foreign view");
});

test("plan: a 4K version whose file is gone from the disk counts as new, so the yes the page asks for is the one the server accepts, and the 4K zip can then be saved", async () => {
  const { id, renders } = await project();
  for (const relPath of renders) await render.deliveryVersion(id, relPath);
  const hires = core.getArtifactByPath(id, renders[0]!)?.meta.hires as { relPath: string } | undefined;
  assert.ok(hires?.relPath);
  rmSync(core.resolveInProject(id, hires.relPath));
  const before = spent(id);

  const plan = await planIn(await getPlan(id));
  assert.deepEqual({ files: plan.files, new4k: plan.new4k }, { files: 2, new4k: 1 }, "street side's 4K file is gone: it is new again");
  closeTo(plan.priceUsd, PRICE_4K, "the price of one 4K version");

  const made = await post(id, { size: "4k", confirmedNew4k: plan.new4k });
  assert.equal(made.status, 200, await made.clone().text());
  assert.deepEqual(await made.json(), { made: 1 });
  closeTo(spent(id) - before, PRICE_4K, "one 4K version was charged");

  const files = images(await zipIn(await get(id, "?size=4k")));
  assert.equal(files.length, 2);
  assert.ok(fourKFile(id, renders[0]!).equals(files[0]!.data), "street side's new 4K file is in the zip");
});

// ---------------------------------------------------------------------------------------------
// POST: making the 4K versions fails part-way.
// ---------------------------------------------------------------------------------------------

test("POST 4K: when the second view's 4K version cannot be made, the first stays made and charged once, the answer names the failed view in plain words, and asking again charges only what is still missing", async () => {
  const { id, renders } = await project();
  // From above's render becomes a PNG whose header reads but whose picture is cut off: the image
  // model's stand-in fails on it, as the real image model fails on a picture it cannot use.
  const file = core.resolveInProject(id, renders[1]!);
  const original = readFileSync(file);
  writeFileSync(file, original.subarray(0, Math.floor(original.length / 3)));
  const before = spent(id);

  const failed = await post(id, { size: "4k", confirmedNew4k: 2 });

  assert.ok(failed.status >= 400, `the request failed: ${failed.status}`);
  const { error } = (await failed.json()) as { error?: string };
  assert.ok(typeof error === "string" && /[A-Z][^.!?]{8,}[.!?]/.test(error), `the answer is a sentence: ${error}`);
  assert.ok(error.includes("From above"), `it names the view whose 4K version failed: ${error}`);
  assert.doesNotMatch(error, /pngload|libspng|vips|end of stream|renders\/|\.png\b|Error:|\bat \S+:\d+/i, `not in the program's words: ${error}`);
  assert.equal(upscaleCharges(id), 1, "street side's 4K version was made");
  fourKFile(id, renders[0]!);
  closeTo(spent(id) - before, PRICE_4K, "and charged once; the failed one was not charged");
  assert.equal((await planIn(await getPlan(id))).new4k, 1, "one 4K version is still to be made");

  writeFileSync(file, original);
  const again = await post(id, { size: "4k", confirmedNew4k: 1 });
  assert.equal(again.status, 200, await again.clone().text());
  assert.deepEqual(await again.json(), { made: 1 });
  assert.equal(upscaleCharges(id), 2, "street side's 4K version was not made again");
  closeTo(spent(id) - before, 2 * PRICE_4K, "two charges in all");
});

// ---------------------------------------------------------------------------------------------
// Issue #88 (W20 · A refused download link says why). GET .../download?check: the same request,
// only checked, so the page can say why a zip is refused instead of the browser saving the error
// as a file. 204 with no body when the zip would be given; otherwise the same refusal as the
// download itself (409 with { error }). It makes, charges and serves nothing.
// ---------------------------------------------------------------------------------------------

async function refusalIn(response: Response): Promise<string> {
  assert.equal(response.status, 409, `refused: got ${response.status} ${response.headers.get("content-type") ?? ""}`);
  const { error } = (await response.json()) as { error?: string };
  assert.ok(typeof error === "string" && error.trim().length > 0, "the refusal says why");
  return error;
}

test("check: when the zip would be given, answers 204 with no body, at working size and in 4K, and makes or charges nothing", async () => {
  const { id, renders } = await project();
  for (const relPath of renders) await render.deliveryVersion(id, relPath);
  const before = spent(id);

  for (const query of ["?check", "?size=4k&check"]) {
    const response = await get(id, query);
    assert.equal(response.status, 204, `${query}: got ${response.status}`);
    assert.equal((await response.arrayBuffer()).byteLength, 0, `${query}: no body, no zip`);
  }
  assert.equal(upscaleCharges(id), 2, "nothing more was made");
  assert.equal(spent(id), before, "nothing was charged");
});

test("check: when a chosen render's file has gone, gives the same refusal as the working-size download", async () => {
  const { id, renders } = await project();
  rmSync(core.resolveInProject(id, renders[0]!));

  const checked = await refusalIn(await get(id, "?check"));
  const downloaded = await refusalIn(await get(id));
  assert.equal(checked, downloaded, "the sentence the page shows is the download's own");
  assert.ok(checked.includes("Street side"), `names the view whose file has gone: ${checked}`);
});

test("check: when a chosen view's 4K file has gone, gives the same refusal as the 4K download, and makes or charges nothing", async () => {
  const { id, renders } = await project();
  for (const relPath of renders) await render.deliveryVersion(id, relPath);
  const hires = core.getArtifactByPath(id, renders[1]!)?.meta.hires as { relPath: string } | undefined;
  assert.ok(hires?.relPath);
  rmSync(core.resolveInProject(id, hires.relPath));
  const before = spent(id);

  const checked = await refusalIn(await get(id, "?size=4k&check"));
  const downloaded = await refusalIn(await get(id, "?size=4k"));
  assert.equal(checked, downloaded, "the sentence the page shows is the download's own");
  assert.ok(checked.includes("From above"), `names the view whose 4K file has gone: ${checked}`);
  assert.equal(upscaleCharges(id), 2, "nothing was made");
  assert.equal(spent(id), before, "nothing was charged");
});

test("check: with views ticked, only those views are checked: a view not ticked whose file has gone does not refuse it", async () => {
  const { id, views, renders } = await project();
  rmSync(core.resolveInProject(id, renders[0]!));

  assert.equal((await get(id, `?views=${views[1]!.id}&check`)).status, 204, "from above alone is fine");
  await refusalIn(await get(id, `?views=${views[0]!.id}&check`));
});
