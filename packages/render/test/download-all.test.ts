// Issue #44 (W6 · Download all): one zip of the chosen render of every included view, at working
// size or in 4K, with a text file of each view's name and the agent's notes on it.
//
// The contract, exported from @renderism/render:
//
//   downloadAllPlan(projectId: string, options?: { views?: string[] }): Plan | Promise<Plan>
//     Plan = { files: number; new4k: number; priceUsd: number }
//     What "Download all in 4K" would do, before anything is charged: `files` views go in the zip;
//     `new4k` of their chosen renders have no 4K version yet and would be made; `priceUsd` is
//     new4k x ESTIMATED_PRICE_USD[DELIVERY_SIZE]. Planning makes and charges nothing.
//
//   downloadAll(projectId: string, options: { size: "working" | "4k"; views?: string[]; confirmedNew4k?: number }):
//       Promise<AsyncIterable<Uint8Array>>      (a web ReadableStream or a Node Readable: the zip as a stream)
//     The zip of the chosen render (the version marked final, as setFinalRender marks it) of every
//     view in the shot list that is included and has a render; `views` (view ids) narrows that to
//     the rows the user ticked. One image per view, in shot-list order, under a readable name
//     made from the view's name in the list, so that the names sort in shot-list order; plus one
//     text file (.txt) listing each view by its name with the agent's notes on its chosen render
//     (the render's `caveats`).
//     size "working": the stored working-size file (the render's PNG or its stored JPEG copy, byte
//       for byte: no other format). Makes and charges nothing.
//     size "4k": the 4K version of each chosen render, made with deliveryVersion where it is
//       missing (one charge each); a view that already has one is not charged again. Refused,
//       before anything is made or charged, when `confirmedNew4k` (the number of new 4K versions
//       the user said yes to, from the plan) is missing or smaller than the number that would now
//       be made, and when their total is more than the project's budget has left.
//     A view id that is not a view of this project is refused.
//
// The image model is stubbed: the working-size render's client is passed to registerRenderJobs,
// and the 4K upscale is answered by support/image-model-service.ts, because what the app's own
// stand-in makes is not charged (issue #67). Charges are read from the project's cost ledger.
// No network: fetch is replaced.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import sharp from "sharp";
import { answerAsTheImageModel } from "./support/image-model-service.ts";
import { collect, readZip, type ZipEntry } from "./support/read-zip.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-download-all-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const render = await import("../src/index.ts");
const { registerRenderJobs, renderView, setFinalRender, deliveryVersion } = render;
const { DELIVERY_SIZE, ESTIMATED_PRICE_USD } = await import("@renderism/ai");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const realFetch = globalThis.fetch;
before(answerAsTheImageModel);
after(() => {
  globalThis.fetch = realFetch;
});

const PRICE_4K = ESTIMATED_PRICE_USD[DELIVERY_SIZE];

type Plan = { files: number; new4k: number; priceUsd: number };
type Options = { size: "working" | "4k"; views?: string[]; confirmedNew4k?: number };
type View = { id: string; inputId: string | null; relPath: string; name: string; included: boolean };
const api = render as unknown as {
  downloadAllPlan?: (projectId: string, options?: { views?: string[] }) => Plan | Promise<Plan>;
  downloadAll?: (projectId: string, options: Options) => Promise<unknown>;
};
const shot = core as unknown as {
  listViews(projectId: string): View[];
  updateView(viewId: string, patch: { name?: string; included?: boolean }): View;
  reorderViews(projectId: string, viewIds: readonly string[]): View[];
};

async function plan(projectId: string, options?: { views?: string[] }): Promise<Plan> {
  assert.equal(typeof api.downloadAllPlan, "function", "@renderism/render exports downloadAllPlan");
  return await api.downloadAllPlan!(projectId, options);
}
/** The zip's entries, read from the stream downloadAll gives. */
async function zipOf(projectId: string, options: Options): Promise<ZipEntry[]> {
  assert.equal(typeof api.downloadAll, "function", "@renderism/render exports downloadAll");
  return readZip(await collect(await api.downloadAll!(projectId, options)));
}
/** Asking for this zip is refused (at the call or while it is read). */
async function refused(projectId: string, options: Options, what: RegExp | null = null) {
  assert.equal(typeof api.downloadAll, "function", "@renderism/render exports downloadAll");
  await assert.rejects(async () => collect(await api.downloadAll!(projectId, options)), (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    assert.ok(message.trim().length > 0, "the refusal says why");
    if (what) assert.match(message, what);
    return true;
  });
}

// Every render is a flat colour of its own, so two versions never have the same bytes.
let calls = 0;
registerRenderJobs({
  generate: async () => {
    calls += 1;
    const background = { r: (calls * 53) % 256, g: (calls * 101) % 256, b: (calls * 151) % 256 };
    const png = await sharp({ create: { width: 600, height: 300, channels: 3, background } }).png().toBuffer();
    return { png, seconds: 0, usage: null };
  },
});
const viewImage = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#b8a999" } }).png().toBuffer();

const isImage = (entry: ZipEntry) => /\.(png|jpe?g)$/i.test(entry.name);
const images = (entries: ZipEntry[]) => entries.filter(isImage);
const notesOf = (entries: ZipEntry[]) => {
  const texts = entries.filter((entry) => /\.txt$/i.test(entry.name));
  assert.equal(texts.length, 1, `one notes file (.txt) in the zip: ${entries.map((e) => e.name).join(", ")}`);
  assert.equal(entries.length, images(entries).length + 1, `the zip holds images and the notes file only: ${entries.map((e) => e.name).join(", ")}`);
  return texts[0]!.data.toString("utf8");
};
const fileOf = (projectId: string, relPath: string) => readFileSync(core.resolveInProject(projectId, relPath));
const upscaleCharges = (projectId: string) =>
  core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === projectId && row.kind === "upscale").length;
const spent = (projectId: string) => core.costSummary(projectId).spentUsd;

type Rendered = { view: View; versions: string[]; chosen: string };

/**
 * A project with one view per name, uploaded in this order, each rendered `versions` times; the
 * chosen version of each is the first one (not the newest), marked with `caveats[i]` as its notes.
 */
async function project(names: string[], options: { versions?: number; caveats?: string[]; budgetUsd?: number } = {}) {
  const projectId = core.createProject({ title: "Download all" }).id;
  if (options.budgetUsd !== undefined) core.updateProject(projectId, { budgetUsd: options.budgetUsd });
  const rendered: Rendered[] = [];
  for (const [i, name] of names.entries()) {
    const input = core.saveInput(projectId, { filename: `view-${i + 1}.png`, mime: "image/png", bytes: viewImage, kind: "snapshot", size: { width: 600, height: 300 } });
    const view = shot.listViews(projectId).find((candidate) => candidate.inputId === input.id);
    assert.ok(view, "every uploaded view is in the shot list");
    shot.updateView(view.id, { name });
    const versions: string[] = [];
    for (let v = 0; v < (options.versions ?? 1); v++) versions.push((await renderView(projectId, { source: input.relPath })).relPath);
    setFinalRender(projectId, versions[0]!, options.caveats?.[i] ?? "");
    rendered.push({ view: { ...view, name }, versions, chosen: versions[0]! });
  }
  return { projectId, rendered };
}

/** The words of a simple view name as they appear in a file name: "Street side" gives "street-side". */
const slug = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join("-");

// =============================================================================================
// Criterion: the working-size zip has one file per included view with readable names in
// shot-list order.
// =============================================================================================

test("working-size zip: one file per included view with a render, each the chosen version's stored file, in shot-list order", async () => {
  const { projectId, rendered } = await project(["Street side", "From above", "Garden side"], { versions: 2 });
  // The user's order: garden side, street side, from above.
  shot.reorderViews(projectId, [rendered[2]!.view.id, rendered[0]!.view.id, rendered[1]!.view.id]);
  const expected = [rendered[2]!, rendered[0]!, rendered[1]!];

  const entries = images(await zipOf(projectId, { size: "working" }));

  assert.equal(entries.length, 3, `one image per view: ${entries.map((e) => e.name).join(", ")}`);
  entries.forEach((entry, i) => {
    const { chosen, versions, view } = expected[i]!;
    const chosenFiles = [fileOf(projectId, chosen), fileOf(projectId, render.webCopyPath(chosen))];
    assert.ok(chosenFiles.some((file) => file.equals(entry.data)), `${entry.name} is the stored file of ${view.name}'s chosen version (the first, not the newest)`);
    const other = versions[1]!;
    assert.ok(![fileOf(projectId, other), fileOf(projectId, render.webCopyPath(other))].some((file) => file.equals(entry.data)), `${entry.name} is not the newest version`);
    assert.ok(entry.name.includes(slug(view.name)), `entry ${i + 1}, "${entry.name}", is named after ${view.name}, the view at place ${i + 1} of the shot list`);
  });
});

test("working-size zip: each file's name ends in the extension of its format", async () => {
  const { projectId } = await project(["Street side"]);
  const [entry] = images(await zipOf(projectId, { size: "working" }));
  assert.ok(entry, "one image");
  const format = (await sharp(entry.data).metadata()).format;
  const extension = /\.([a-z]+)$/i.exec(entry.name)?.[1]?.toLowerCase();
  assert.equal(extension === "jpg" ? "jpeg" : extension, format, `${entry.name} holds a ${format} file`);
});

test("working-size zip: with twelve views the names sort in shot-list order and are readable file names", async () => {
  const names = ["Entrance", "Street side", "Corner", "From above", "Garden side", "Terrace", "Courtyard", "Roof", "North side", "Canal", "Bridge", "Dusk"];
  const { projectId, rendered } = await project(names);
  // Reversed, so upload order and shot-list order differ everywhere.
  shot.reorderViews(projectId, [...rendered].reverse().map((r) => r.view.id));
  const order = [...names].reverse();

  const entries = images(await zipOf(projectId, { size: "working" }));
  const entryNames = entries.map((entry) => entry.name);

  assert.equal(entryNames.length, 12);
  assert.deepEqual([...entryNames].sort(), entryNames, `the names sort in the order of the zip, which is the shot list's: ${entryNames.join(", ")}`);
  entryNames.forEach((name, i) => {
    assert.ok(name.includes(slug(order[i]!)), `place ${i + 1}: "${name}" is named after ${order[i]}`);
    assert.doesNotMatch(name, /[/\\:*?"<>|\u0000-\u001f\s]/, `"${name}" is a plain file name: no folder, no space, no character a file system refuses`);
    assert.doesNotMatch(name, /^[.-]/, `"${name}" is not hidden`);
  });
});

test("working-size zip: two views with the same name get two different files, both named after it", async () => {
  const { projectId } = await project(["Street side", "Street side"]);
  const entries = images(await zipOf(projectId, { size: "working" }));
  assert.equal(entries.length, 2);
  assert.notEqual(entries[0]!.name, entries[1]!.name);
  for (const entry of entries) assert.ok(entry.name.includes("street-side"), entry.name);
});

test("working-size zip: a view left out of the shot list and a view without a render are not in it", async () => {
  const { projectId, rendered } = await project(["Street side", "From above", "Garden side"]);
  shot.updateView(rendered[1]!.view.id, { included: false });
  core.saveInput(projectId, { filename: "living-room.png", mime: "image/png", bytes: viewImage, kind: "snapshot", size: { width: 600, height: 300 } });

  const entries = images(await zipOf(projectId, { size: "working" }));

  assert.equal(entries.length, 2, `the two included views with a render: ${entries.map((e) => e.name).join(", ")}`);
  assert.ok(entries[0]!.name.includes("street-side"), entries[0]!.name);
  assert.ok(entries[1]!.name.includes("garden-side"), entries[1]!.name);
  assert.ok(!entries.some((entry) => entry.name.includes("from-above")), "the left-out view is not in the zip");
});

test("working-size zip: the chosen views only, in shot-list order whatever order they were ticked in", async () => {
  const { projectId, rendered } = await project(["Street side", "From above", "Garden side"]);
  const entries = images(await zipOf(projectId, { size: "working", views: [rendered[2]!.view.id, rendered[0]!.view.id] }));
  assert.equal(entries.length, 2, entries.map((e) => e.name).join(", "));
  assert.ok(entries[0]!.name.includes("street-side"), entries[0]!.name);
  assert.ok(entries[1]!.name.includes("garden-side"), entries[1]!.name);
});

test("working-size zip: a view that is not one of this project's is refused", async () => {
  const { projectId } = await project(["Street side"]);
  const other = await project(["Elsewhere"]);
  await refused(projectId, { size: "working", views: [other.rendered[0]!.view.id] });
  await refused(projectId, { size: "working", views: ["no-such-view"] });
});

test("working-size zip: makes no 4K version and charges nothing", async () => {
  const { projectId, rendered } = await project(["Street side", "From above"]);
  const before = spent(projectId);
  await zipOf(projectId, { size: "working" });
  assert.equal(upscaleCharges(projectId), 0, "no 4K version was made");
  assert.equal(spent(projectId), before, "nothing was charged");
  for (const { chosen } of rendered) assert.equal(core.getArtifactByPath(projectId, chosen)?.meta.hires, undefined, "no 4K version is recorded");
});

// =============================================================================================
// Criterion: the notes file lists every view.
// =============================================================================================

test("notes file: lists every view in the zip by its name in the list, in shot-list order, with the agent's notes on its chosen render", async () => {
  const caveats = ["The neighbouring wall is invented.", "", "The trees are assumed to be birches."];
  const { projectId, rendered } = await project(["Street side", "From above", "Garden side"], { caveats });
  shot.reorderViews(projectId, [rendered[2]!.view.id, rendered[1]!.view.id, rendered[0]!.view.id]);

  const notes = notesOf(await zipOf(projectId, { size: "working" }));

  const at = ["Garden side", "From above", "Street side"].map((name) => notes.indexOf(name));
  assert.ok(at.every((i) => i >= 0), `every view is named in the notes:\n${notes}`);
  assert.ok(at[0]! < at[1]! && at[1]! < at[2]!, `the views are in shot-list order:\n${notes}`);
  assert.ok(notes.includes(caveats[0]!), `street side's notes are there:\n${notes}`);
  assert.ok(notes.includes(caveats[2]!), `garden side's notes are there:\n${notes}`);
  assert.ok(notes.indexOf(caveats[2]!) < at[1]!, "garden side's notes come with garden side, before the next view");
});

// Issue #112: the assistant's notes on what a check found are kept one by one in meta.notes, beside the caveats.
test("notes file: holds every note on what the check of the chosen render found, with the caveats and without", async () => {
  const { projectId, rendered } = await project(["Street side", "From above"], { caveats: ["The sky is invented.", ""] });
  const note = (relPath: string, ...notes: string[]) =>
    core.updateArtifactMeta(core.getArtifactByPath(projectId, relPath)!.id, { notes: notes.map((text, i) => ({ finding: `finding-${i}`, note: text })) });
  note(rendered[0]!.chosen, "The round window is missing.", "The railing has one bar more.");
  note(rendered[1]!.chosen, "The stairs are of stone.");

  const notes = notesOf(await zipOf(projectId, { size: "working" }));

  const second = notes.indexOf("From above");
  for (const text of ["The sky is invented.", "The round window is missing.", "The railing has one bar more."]) {
    assert.ok(notes.includes(text) && notes.indexOf(text) < second, `street side has "${text}":\n${notes}`);
  }
  assert.ok(notes.indexOf("The stairs are of stone.") > second, `from above has its note:\n${notes}`);
});

test("notes file: the notes are those of the chosen version, not of another version of the view", async () => {
  const { projectId, rendered } = await project(["Street side"], { versions: 2 });
  const [first, second] = rendered[0]!.versions as [string, string];
  setFinalRender(projectId, second, "Old note on the newest version.");
  setFinalRender(projectId, first, "The note on the chosen version.");

  const notes = notesOf(await zipOf(projectId, { size: "working" }));

  assert.ok(notes.includes("The note on the chosen version."), notes);
  assert.ok(!notes.includes("Old note on the newest version."), `a note of a version that is not chosen is not there:\n${notes}`);
});

test("notes file: a renamed view is listed under its new name, and a view left out is not listed", async () => {
  const { projectId, rendered } = await project(["Street side", "From above"]);
  shot.updateView(rendered[0]!.view.id, { name: "Front from the street" });
  shot.updateView(rendered[1]!.view.id, { included: false });

  const notes = notesOf(await zipOf(projectId, { size: "working" }));

  assert.ok(notes.includes("Front from the street"), notes);
  assert.ok(!notes.includes("From above"), `the left-out view is not listed:\n${notes}`);
});

// =============================================================================================
// Criterion: the 4K option states count and total price before anything is charged; cancelling
// charges nothing.
// =============================================================================================

test("4K plan: states how many 4K versions are still to be made and their total price, and charges nothing", async () => {
  const { projectId, rendered } = await project(["Street side", "From above", "Garden side"]);
  await deliveryVersion(projectId, rendered[0]!.chosen); // street side already has its 4K version
  const before = spent(projectId);
  const made = upscaleCharges(projectId);

  const result = await plan(projectId);

  assert.equal(result.files, 3);
  assert.equal(result.new4k, 2);
  assert.ok(Math.abs(result.priceUsd - 2 * PRICE_4K) < 1e-9, `the total is two 4K versions: ${result.priceUsd}`);
  assert.equal(spent(projectId), before, "planning charged nothing");
  assert.equal(upscaleCharges(projectId), made, "planning made nothing");
});

test("4K plan: with every 4K version made there is nothing to make and nothing to pay", async () => {
  const { projectId, rendered } = await project(["Street side", "From above"]);
  for (const { chosen } of rendered) await deliveryVersion(projectId, chosen);
  assert.deepEqual(await plan(projectId), { files: 2, new4k: 0, priceUsd: 0 });
});

test("4K plan: counts the chosen version, not another version that has a 4K file, and leaves out views left out of the shot list", async () => {
  const { projectId, rendered } = await project(["Street side", "From above", "Garden side"], { versions: 2 });
  await deliveryVersion(projectId, rendered[0]!.versions[1]!); // a 4K version of street side's other version
  shot.updateView(rendered[2]!.view.id, { included: false });

  const result = await plan(projectId);

  assert.equal(result.files, 2);
  assert.equal(result.new4k, 2, "street side's chosen version still needs its 4K version; garden side is left out");
  assert.ok(Math.abs(result.priceUsd - 2 * PRICE_4K) < 1e-9, String(result.priceUsd));
});

test("4K plan: for the chosen views only", async () => {
  const { projectId, rendered } = await project(["Street side", "From above", "Garden side"]);
  await deliveryVersion(projectId, rendered[0]!.chosen);
  const result = await plan(projectId, { views: [rendered[0]!.view.id, rendered[1]!.view.id] });
  assert.equal(result.files, 2);
  assert.equal(result.new4k, 1);
  assert.ok(Math.abs(result.priceUsd - PRICE_4K) < 1e-9, String(result.priceUsd));
});

test("4K zip: without the user's yes it is refused, and nothing is made or charged", async () => {
  const { projectId } = await project(["Street side", "From above"]);
  const before = spent(projectId);
  await refused(projectId, { size: "4k" });
  assert.equal(upscaleCharges(projectId), 0, "no 4K version was made");
  assert.equal(spent(projectId), before, "nothing was charged");
});

test("4K zip: a yes to fewer new 4K versions than would now be made is refused, and nothing is made or charged", async () => {
  const { projectId } = await project(["Street side", "From above", "Garden side"]);
  const before = spent(projectId);
  await refused(projectId, { size: "4k", confirmedNew4k: 2 });
  await refused(projectId, { size: "4k", confirmedNew4k: 0 });
  assert.equal(upscaleCharges(projectId), 0, "no 4K version was made");
  assert.equal(spent(projectId), before, "nothing was charged");
});

test("4K zip: a total larger than what the budget has left is refused before any 4K version is made", async () => {
  // The renders cost 3 x $0.03; $0.20 is left for 4K: enough for one 4K version, not for three.
  const budgetUsd = 3 * ESTIMATED_PRICE_USD["1K"] + 0.2;
  const { projectId, rendered } = await project(["Street side", "From above", "Garden side"], { budgetUsd });
  await deliveryVersion(projectId, rendered[0]!.chosen);
  // One 4K version is made ($0.11): $0.09 is left, and the two still missing would cost $0.22.
  const before = spent(projectId);
  const made = upscaleCharges(projectId);
  await refused(projectId, { size: "4k", confirmedNew4k: 2 }, /budget/i);
  assert.equal(upscaleCharges(projectId), made, "no 4K version was made");
  assert.equal(spent(projectId), before, "nothing was charged");
});

// =============================================================================================
// Criterion: views that already have a 4K version are not charged again (ledger check with the
// image model stubbed).
// =============================================================================================

test("4K zip: makes only the missing 4K versions, one charge each; a view that already has one is not charged again", async () => {
  const { projectId, rendered } = await project(["Street side", "From above", "Garden side"]);
  await deliveryVersion(projectId, rendered[1]!.chosen); // from above already has its 4K version
  assert.equal(upscaleCharges(projectId), 1);
  const before = spent(projectId);

  const entries = await zipOf(projectId, { size: "4k", confirmedNew4k: 2 });

  assert.equal(upscaleCharges(projectId), 3, "two new 4K versions were made, from above's was not made again");
  assert.ok(Math.abs(spent(projectId) - before - 2 * PRICE_4K) < 1e-9, `two 4K versions were charged: ${spent(projectId) - before}`);
  const files = images(entries);
  assert.equal(files.length, 3, files.map((e) => e.name).join(", "));
  files.forEach((entry, i) => {
    const hires = core.getArtifactByPath(projectId, rendered[i]!.chosen)?.meta.hires as { relPath: string } | undefined;
    assert.ok(hires?.relPath, `${rendered[i]!.view.name}'s chosen render has a 4K version`);
    assert.ok(fileOf(projectId, hires.relPath).equals(entry.data), `${entry.name} is ${rendered[i]!.view.name}'s 4K file`);
    assert.ok(entry.name.includes(slug(rendered[i]!.view.name)), entry.name);
  });
  notesOf(entries);
});

test("4K zip: asked for a second time, it makes and charges nothing", async () => {
  const { projectId } = await project(["Street side", "From above"]);
  await zipOf(projectId, { size: "4k", confirmedNew4k: 2 });
  const made = upscaleCharges(projectId);
  const before = spent(projectId);

  assert.equal((await plan(projectId)).new4k, 0);
  const entries = images(await zipOf(projectId, { size: "4k", confirmedNew4k: 0 }));

  assert.equal(entries.length, 2);
  assert.equal(upscaleCharges(projectId), made, "no 4K version was made again");
  assert.equal(spent(projectId), before, "nothing was charged again");
});

test("4K zip: a yes to more than is now needed (one was made in the meantime) charges only what is made", async () => {
  const { projectId, rendered } = await project(["Street side", "From above"]);
  await deliveryVersion(projectId, rendered[0]!.chosen);
  const before = spent(projectId);
  await zipOf(projectId, { size: "4k", confirmedNew4k: 2 });
  assert.ok(Math.abs(spent(projectId) - before - PRICE_4K) < 1e-9, `one 4K version was charged: ${spent(projectId) - before}`);
});

test("4K plan (regression guard): a 4K version whose file is gone from the disk counts as new", async () => {
  const { projectId, rendered } = await project(["Street side", "From above"]);
  for (const { chosen } of rendered) await deliveryVersion(projectId, chosen);
  const hires = core.getArtifactByPath(projectId, rendered[0]!.chosen)?.meta.hires as { relPath: string } | undefined;
  assert.ok(hires?.relPath);
  rmSync(core.resolveInProject(projectId, hires.relPath));
  const result = await plan(projectId);
  assert.equal(result.new4k, 1);
  assert.ok(Math.abs(result.priceUsd - PRICE_4K) < 1e-9, String(result.priceUsd));
});
