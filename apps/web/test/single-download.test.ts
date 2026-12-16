// Issue #87 (W19 · Readable file names on a single download). One render, downloaded from the app
// on its own (One view's "Download" and "Download 4K", the rail's Download), is saved under a
// readable name built the same way as the files in the zip of "Download all" (#44): the view's
// name in the shot list and the render's version, at working size or in 4K.
//
// The contract these tests set:
//
//   GET /api/projects/<id>/renders?render=<the render's relPath>[&size=working|4k]
//     The file of one render, as a plain link the browser saves straight to disk: 200, the file's
//     own Content-Type, and Content-Disposition "attachment" with the readable name. Without
//     `size`, or with size=working, the stored working-size render (the same file the zip holds);
//     with size=4k, its 4K version, which must have been made already (POST on the same route).
//     A GET never makes or charges anything: with size=4k, when the render has no 4K version yet,
//     it is refused with 409 and { error } in a sentence.
//     The name is "<view name as file words>-v<version><-4k when 4K><the served file's extension>",
//     the file words of fileWords() ("@renderism/render/file-names"), as in the zip, without the
//     zip's place in the list in front: "Street side", version 2, gives "street-side-v2.png" and
//     "street-side-v2-4k.png". The version is the render's place among its view's versions, the
//     oldest being 1. The view's name is read when the file is asked for, so a renamed view
//     downloads under its new name. A name that is not plain ASCII is sent in `filename*`
//     (RFC 6266/5987, UTF-8); `filename`, when present, is ASCII.
//     Refused with a 4xx and { error }: a render that is not one of this project's (another
//     project's, an unknown path, a path out of the folder, a file that is not a render), a request
//     without `render`, and a `size` other than working or 4k. 404 for a project that does not exist.
//
// The image model is stubbed: the render job's client is replaced, and the 4K upscale is
// answered by image-model-service.ts (no network, a fake key), because what the app's own stand-in
// makes is not charged (issue #67).
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test as unlimited } from "node:test";
import { fileURLToPath } from "node:url";
import { answerAsTheImageModel } from "../../../packages/render/test/support/image-model-service.ts";
import { collect, readZip } from "../../../packages/render/test/support/read-zip.ts";

/**
 * How long one test may take. A test needs about a second of processor time (each of its renders is
 * compared with its view), many times that on a very busy machine (issue #131). One that hangs is ended here.
 */
const TEST_LIMIT_MS = 120_000;
const test = (name: string, run: () => Promise<void>) => unlimited(name, { timeout: TEST_LIMIT_MS }, run);

const dir = mkdtempSync(join(tmpdir(), "renderism-single-download-"));
process.env.RENDERISM_DATA_DIR = dir;
answerAsTheImageModel();
const core = await import("@renderism/core");
const render = await import("@renderism/render");
// Loaded per test, so that while the GET is missing each test fails on its own.
const rendersRoute = import("../app/api/projects/[id]/renders/route.ts");
rendersRoute.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

// sharp is a dependency of @renderism/render; the web app does not depend on it directly.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const sharp: any = createRequire(join(repoRoot, "packages/render/package.json"))("sharp");

const HOST = "127.0.0.1:3100";
type View = { id: string; inputId: string | null; relPath: string; name: string };
const shot = core as unknown as { listViews(projectId: string): View[]; updateView(viewId: string, patch: { name?: string }): View };
type Handler = (request: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;

let calls = 0;
/** The image model, stubbed in the render job: a flat colour of its own for every render. Registered after the route's own registration. */
async function stubImageModel() {
  await rendersRoute.catch(() => {});
  render.registerRenderJobs({
    generate: (async () => {
      calls += 1;
      const background = { r: (calls * 53) % 256, g: (calls * 101) % 256, b: (calls * 151) % 256 };
      return { png: await sharp({ create: { width: 600, height: 300, channels: 3, background } }).png().toBuffer(), seconds: 0, usage: null };
    }) as never,
  });
}

/**
 * A project with the views of `names`, in this order, each named so in the shot list. The first
 * view is rendered twice, the others once. Answers the views and, per view, its renders oldest first.
 */
async function project(names: string[] = ["Street side", "From above"]) {
  await stubImageModel();
  const id = core.createProject({ title: "Single download" }).id;
  const bytes = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#b8a999" } }).png().toBuffer();
  const views: View[] = [];
  const renders: string[][] = [];
  for (const [i, name] of names.entries()) {
    const input = core.saveInput(id, { filename: `view-${i}.png`, mime: "image/png", bytes, kind: "snapshot", size: { width: 600, height: 300 } });
    const view = shot.listViews(id).find((candidate) => candidate.inputId === input.id);
    assert.ok(view);
    views.push(shot.updateView(view.id, { name }));
    const versions: string[] = [];
    for (let n = 0; n < (i === 0 ? 2 : 1); n++) versions.push((await render.renderView(id, { source: input.relPath })).relPath);
    renders.push(versions);
  }
  return { id, views, renders };
}

/** One project for the tests that only read it or are refused, made once: making it is most of a test's work. A test that changes anything makes its own. */
let read: ReturnType<typeof project> | undefined;
const projectToRead = () => (read ??= project());

const upscales = (projectId: string) =>
  core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === projectId && row.kind === "upscale").length;
const fileBytes = (projectId: string, relPath: string) => readFileSync(core.resolveInProject(projectId, relPath));

async function get(projectId: string, query: string): Promise<Response> {
  const { GET } = (await rendersRoute) as { GET?: Handler };
  assert.equal(typeof GET, "function", "the renders route answers GET");
  return GET!(new Request(`http://${HOST}/api/projects/${projectId}/renders${query}`, { headers: { host: HOST } }), { params: Promise.resolve({ id: projectId }) });
}
const one = (relPath: string, size?: "working" | "4k" | string) => `?render=${encodeURIComponent(relPath)}${size === undefined ? "" : `&size=${encodeURIComponent(size)}`}`;

/**
 * The name the browser saves a download under, from its Content-Disposition: the UTF-8 name of
 * `filename*` when there is one (it wins over `filename`), else the plain `filename`.
 */
function savedName(disposition: string): string {
  const extended = /filename\*\s*=\s*UTF-8''([^;\s]+)/i.exec(disposition);
  if (extended) return decodeURIComponent(extended[1]!);
  const plain = /filename\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(disposition);
  assert.ok(plain, `a file name in "${disposition}"`);
  return plain[1] ?? plain[2]!;
}
/** The file a response carries and the name it is saved under, after checking it is served as a download. */
async function download(response: Response): Promise<{ name: string; bytes: Buffer; type: string; disposition: string }> {
  assert.equal(response.status, 200, `the file is served: ${await response.clone().text().catch(() => "")}`);
  const disposition = response.headers.get("content-disposition") ?? "";
  assert.match(disposition, /^attachment\b/i, `saved as a file: "${disposition}"`);
  return { name: savedName(disposition), bytes: Buffer.from(await response.arrayBuffer()), type: response.headers.get("content-type") ?? "", disposition };
}
async function refused(response: Response, status: number | "4xx", what: string) {
  if (status === "4xx") assert.ok(response.status >= 400 && response.status < 500, `${what}: refused with a 4xx, got ${response.status}`);
  else assert.equal(response.status, status, `${what}: refused with ${status}`);
  assert.equal(response.headers.get("content-disposition"), null, `${what}: nothing is saved`);
  const body = (await response.json()) as { error?: unknown };
  assert.equal(typeof body.error, "string", `${what}: says why`);
  assert.ok((body.error as string).length > 0, `${what}: says why`);
}
/** The names of a zip's image files, with their place in the shot list ("01-") taken off. */
async function zipWords(zip: AsyncIterable<Uint8Array>): Promise<string[]> {
  return readZip(await collect(zip))
    .map((entry) => entry.name)
    .filter((name) => /\.(png|jpe?g)$/i.test(name))
    .map((name) => name.replace(/^\d+-/, ""));
}

// ---------------------------------------------------------------------------------------------
// Criterion: downloading one render, at working size or in 4K, saves it under the view's list
// name and version, the same words as in the zip.
// ---------------------------------------------------------------------------------------------

test("working size: one render is saved as <view name>-v<version>.png, with the render's own file", async () => {
  const { id, renders } = await projectToRead();
  const newest = renders[0]![1]!;

  const saved = await download(await get(id, one(newest, "working")));

  assert.equal(saved.name, "street-side-v2.png");
  assert.match(saved.type, /^image\/png\b/);
  assert.ok(saved.bytes.equals(fileBytes(id, newest)), "the stored working-size render, unchanged");
});

test("working size: the version in the name is the render's own place among its view's versions, oldest first, whichever version is chosen", async () => {
  const { id, renders } = await project();
  const [oldest, newest] = renders[0]! as [string, string];
  render.setFinalRender(id, newest);

  const first = await download(await get(id, one(oldest, "working")));
  const second = await download(await get(id, one(newest, "working")));
  const other = await download(await get(id, one(renders[1]![0]!, "working")));

  assert.equal(first.name, "street-side-v1.png");
  assert.ok(first.bytes.equals(fileBytes(id, oldest)), "version 1's own file");
  assert.equal(second.name, "street-side-v2.png");
  assert.equal(other.name, "from-above-v1.png", "each view by its own name and its own count of versions");
});

test("working size: without a size the working-size file is served, under the same name", async () => {
  const { id, renders } = await projectToRead();
  const relPath = renders[1]![0]!;

  const plain = await download(await get(id, one(relPath)));

  assert.equal(plain.name, "from-above-v1.png");
  assert.ok(plain.bytes.equals(fileBytes(id, relPath)));
});

test("4K: a render's 4K version is saved as <view name>-v<version>-4k with the 4K file's extension, and the download charges nothing", async () => {
  const { id, renders } = await project();
  const relPath = renders[0]![1]!;
  const hires = await render.deliveryVersion(id, relPath);
  const spent = core.costSummary(id).spentUsd;
  const made = upscales(id);

  const saved = await download(await get(id, one(relPath, "4k")));

  const extension = /\.[a-z0-9]+$/i.exec(hires.relPath)![0].toLowerCase();
  assert.equal(saved.name, `street-side-v2-4k${extension}`);
  assert.ok(saved.bytes.equals(fileBytes(id, hires.relPath)), "the 4K file, not the working-size one");
  assert.equal(core.costSummary(id).spentUsd, spent, "nothing charged by the download");
  assert.equal(upscales(id), made, "no 4K version made by the download");
});

test("4K: a render without a 4K version is refused with 409 and a sentence, and nothing is made or charged", async () => {
  const { id, renders } = await projectToRead();
  const relPath = renders[1]![0]!;
  const spent = core.costSummary(id).spentUsd;
  const files = readdirSync(dirname(core.resolveInProject(id, relPath))).sort();

  await refused(await get(id, one(relPath, "4k")), 409, "a 4K download before the 4K version is made");

  assert.equal(core.costSummary(id).spentUsd, spent, "nothing charged");
  assert.equal(upscales(id), 0, "no 4K version made");
  assert.equal(render.storedDeliveryVersion(id, core.getArtifactByPath(id, relPath)!), null, "no 4K version recorded");
  assert.deepEqual(readdirSync(dirname(core.resolveInProject(id, relPath))).sort(), files, "no file written");
});

test("same words as in the zip: each view's single download, at working size and in 4K, is its zip file's name without the place in the list", async () => {
  const { id, renders } = await project();
  for (const versions of renders) await render.deliveryVersion(id, versions.at(-1)!);
  // The zip holds each view's chosen render: the newest, as none is marked.
  const chosen = renders.map((versions) => versions.at(-1)!);

  const working = await Promise.all(chosen.map(async (relPath) => (await download(await get(id, one(relPath, "working")))).name));
  const fourK = await Promise.all(chosen.map(async (relPath) => (await download(await get(id, one(relPath, "4k")))).name));

  assert.deepEqual(working, await zipWords(await render.downloadAll(id, { size: "working" })));
  assert.deepEqual(fourK, await zipWords(await render.downloadAll(id, { size: "4k-made" })));
  assert.deepEqual(working, ["street-side-v2.png", "from-above-v1.png"], "regression guard on the words themselves");
});

test("a view's name in another script or with accents is saved under its file words, in filename* as UTF-8, with a plain ASCII filename beside it", async () => {
  const { id, renders } = await project(["東側 立面", "Süd-Fassade «Nacht»"]);

  const eastern = await download(await get(id, one(renders[0]![0]!, "working")));
  const southern = await download(await get(id, one(renders[1]![0]!, "working")));

  assert.equal(eastern.name, "東側-立面-v1.png");
  assert.match(eastern.disposition, /filename\*\s*=\s*UTF-8''/i, `the name not in ASCII goes in filename*: "${eastern.disposition}"`);
  assert.equal(southern.name, "sud-fassade-nacht-v1.png");
  for (const { disposition } of [eastern, southern]) {
    const plain = /filename\s*=\s*"([^"]*)"/i.exec(disposition)?.[1];
    if (plain !== undefined) assert.match(plain, /^[\x20-\x7e]+$/, `filename is plain ASCII: "${plain}"`);
  }
});

// ---------------------------------------------------------------------------------------------
// Criterion: a renamed view downloads under its new name.
// ---------------------------------------------------------------------------------------------

test("a renamed view downloads under its new name, at working size and in 4K", async () => {
  const { id, views, renders } = await project();
  const relPath = renders[0]![1]!;
  await render.deliveryVersion(id, relPath);
  assert.equal((await download(await get(id, one(relPath, "working")))).name, "street-side-v2.png", "before the rename");

  shot.updateView(views[0]!.id, { name: "North court, evening" });

  const working = await download(await get(id, one(relPath, "working")));
  const fourK = await download(await get(id, one(relPath, "4k")));
  assert.equal(working.name, "north-court-evening-v2.png");
  assert.match(fourK.name, /^north-court-evening-v2-4k\.[a-z0-9]+$/);
  assert.ok(working.bytes.equals(fileBytes(id, relPath)), "the same file as before the rename");
});

// ---------------------------------------------------------------------------------------------
// What the download refuses.
// ---------------------------------------------------------------------------------------------

test("refused: a render that is not one of this project's, an unknown path, a path out of the folder, and a file that is not a render", async () => {
  const mine = await projectToRead();
  const theirs = await project();
  const view = shot.listViews(mine.id)[0]!;

  const foreign = theirs.renders[0]![0]!;
  assert.equal(core.getArtifactByPath(mine.id, foreign), undefined, "the other project's render is not one of this project's");
  await refused(await get(mine.id, one(foreign, "working")), "4xx", "a render of another project");
  await refused(await get(mine.id, one("renders/not-a-render.png", "working")), "4xx", "an unknown path");
  await refused(await get(mine.id, one("../../../etc/passwd", "working")), "4xx", "a path out of the project's folder");
  await refused(await get(mine.id, one(view.relPath, "working")), "4xx", "a view (an input), not a render");
});

test("refused: a request without a render, and a size other than working or 4k", async () => {
  const { id, renders } = await projectToRead();

  await refused(await get(id, ""), 400, "no render named");
  await refused(await get(id, one(renders[0]![0]!, "8k")), 400, "size=8k");
});

test("refused: a project that does not exist is 404", async () => {
  const { renders } = await projectToRead();

  await refused(await get("0000000000000000", one(renders[0]![0]!, "working")), 404, "an unknown project");
});

test("regression guard: choosing a version (PATCH) and making a 4K version (POST) on the same route still work", async () => {
  const { id, renders } = await project();
  const { PATCH, POST } = (await rendersRoute) as { PATCH: Handler; POST: Handler };
  const send = (handler: Handler, body: unknown, method: string) =>
    handler(new Request(`http://${HOST}/api/projects/${id}/renders`, { method, headers: { "content-type": "application/json", host: HOST }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

  const chosen = await send(PATCH, { render: renders[0]![0]! }, "PATCH");
  assert.equal(chosen.status, 200);
  assert.equal(core.getArtifactByPath(id, renders[0]![0]!)!.meta.final, true);
  const made = await send(POST, { render: renders[0]![0]! }, "POST");
  assert.equal(made.status, 200);
  const { hires } = (await made.json()) as { hires: { relPath: string } };
  assert.ok(existsSync(core.resolveInProject(id, hires.relPath)), "the 4K file is made");
});

// ---------------------------------------------------------------------------------------------
// Added after GREEN, at the implementer's request: a render whose view has left the list, and a
// render whose file is gone from the disk.
// ---------------------------------------------------------------------------------------------

test("a render whose view has left the list still downloads, under a readable name with its version, not its stored file name", async () => {
  const { id, views, renders } = await project();
  const relPath = renders[0]![1]!;
  core.deleteInput(views[0]!.inputId!);
  assert.equal(shot.listViews(id).some((view) => view.id === views[0]!.id), false, "the view has left the list");

  const saved = await download(await get(id, one(relPath, "working")));

  assert.match(saved.name, /^[\p{L}\p{N}]+(-[\p{L}\p{N}]+)*-v2\.png$/u, `a readable name with the version: "${saved.name}"`);
  const stored = relPath.split("/").at(-1)!.replace(/\.[^.]+$/, "");
  assert.ok(!saved.name.includes(stored), `not the stored file name "${stored}": "${saved.name}"`);
  assert.ok(saved.bytes.equals(fileBytes(id, relPath)), "the render's own file");
});

test("refused: a render whose working-size file is gone from the disk is a 4xx with a sentence, not a crash", async () => {
  const { id, renders } = await project();
  const relPath = renders[1]![0]!;
  rmSync(core.resolveInProject(id, relPath));

  await refused(await get(id, one(relPath, "working")), "4xx", "a render whose file is missing");
});

test("refused: a 4K download whose 4K file is gone from the disk is a 4xx with a sentence, and nothing is made or charged", async () => {
  const { id, renders } = await project();
  const relPath = renders[1]![0]!;
  const hires = await render.deliveryVersion(id, relPath);
  rmSync(core.resolveInProject(id, hires.relPath));
  const spent = core.costSummary(id).spentUsd;
  const made = upscales(id);

  await refused(await get(id, one(relPath, "4k")), "4xx", "a 4K file that is missing");

  assert.equal(core.costSummary(id).spentUsd, spent, "nothing charged");
  assert.equal(upscales(id), made, "no 4K version made");
  assert.equal(existsSync(core.resolveInProject(id, hires.relPath)), false, "the 4K file is not made again by a download");
});
