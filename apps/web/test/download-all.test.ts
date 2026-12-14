// Issue #44 (W6 · Download all), the route the Deliver page downloads the zip from. What goes in
// the zip is specified in packages/render/test/download-all.test.ts (downloadAll, downloadAllPlan);
// this file checks the route that serves it:
//
//   GET  /api/projects/<id>/download[?views=<view id>,<view id>]
//     The working-size zip (downloadAll size "working"): 200, Content-Type application/zip,
//     Content-Disposition "attachment" with a file name ending in ".zip"; the body is the zip,
//     sent as a stream. `views` narrows it to the ticked rows; without it, every included view
//     with a render. Makes and charges nothing. 404 for a project that does not exist.
//
//   POST /api/projects/<id>/download   { size: "4k", confirmedNew4k: number, views?: string[] }
//     The 4K zip (downloadAll size "4k"), answered the same way once the missing 4K versions are
//     made. `confirmedNew4k` is the number of new 4K versions the user said yes to, after the page
//     stated the count and the total price. Without it, or with fewer than would now be made, it
//     is refused with a 4xx status and { error } in a sentence, and nothing is made or charged.
//
// The image model is stubbed: the render job's client is replaced, and the 4K upscale runs on the
// image model stand-in (RENDERISM_STUB_IMAGE_MODEL, no key set).
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
async function project() {
  await stubImageModel();
  const id = core.createProject({ title: "Download all route" }).id;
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

test("GET: with views ticked, only those views", async () => {
  const { id, views } = await project();
  const files = images(await zipIn(await get(id, `?views=${views[1]!.id}`)));
  assert.equal(files.length, 1, files.map((e) => e.name).join(", "));
  assert.ok(files[0]!.name.includes("from-above"), files[0]!.name);
});

test("GET: a project that does not exist is not found", async () => {
  const response = await get("0123456789abcdef0123");
  assert.equal(response.status, 404);
});

test("POST 4K: without the user's yes it is refused in a sentence, and nothing is made or charged", async () => {
  const { id } = await project();
  const before = core.costSummary(id).spentUsd;
  for (const body of [{ size: "4k" }, { size: "4k", confirmedNew4k: 1 }]) {
    const response = await post(id, body);
    assert.ok(response.status >= 400 && response.status < 500, `${JSON.stringify(body)} is refused: ${response.status}`);
    const { error } = (await response.json()) as { error?: string };
    assert.ok(typeof error === "string" && error.trim().length > 0, "the refusal says why");
  }
  assert.equal(upscaleCharges(id), 0, "no 4K version was made");
  assert.equal(core.costSummary(id).spentUsd, before, "nothing was charged");
});

test("POST 4K: with the user's yes, makes the missing 4K versions once each and serves their zip", async () => {
  const { id, renders } = await project();
  await render.deliveryVersion(id, renders[0]!); // street side already has its 4K version
  const before = core.costSummary(id).spentUsd;

  const entries = await zipIn(await post(id, { size: "4k", confirmedNew4k: 1 }));

  assert.equal(upscaleCharges(id), 2, "one new 4K version, street side's was not made again");
  assert.ok(Math.abs(core.costSummary(id).spentUsd - before - PRICE_4K) < 1e-9, "one 4K version was charged");
  const files = images(entries);
  assert.equal(files.length, 2);
  files.forEach((entry, i) => {
    const hires = core.getArtifactByPath(id, renders[i]!)?.meta.hires as { relPath: string } | undefined;
    assert.ok(hires?.relPath);
    assert.ok(readFileSync(core.resolveInProject(id, hires.relPath)).equals(entry.data), `${entry.name} is the 4K file`);
  });
});
