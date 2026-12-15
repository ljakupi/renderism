// Issue #73 (W19 · Views panel names and honest counts). The decisions behind the panel's names and
// the "8 of 20" of Look and Render, kept pure so they are tested without a browser. The flow in the
// page is apps/web/e2e/names-counts.spec.ts. How much of a name the panel shows (two lines, or cut
// in the middle), the row height and the layout at each width are reviewed in the running app.
//
// The contract:
//
//   lib/shot-list.ts
//     viewName(file: Pick<InputFile, "filename">, listed?: Pick<View, "name"> | null): string
//       The name a view is shown under: its name in the shot list when it has a place there, as
//       stored (whatever the user typed); else, for a view whose place has not arrived yet, the name
//       the list will give it, `defaultViewName(file.filename)` of @renderism/core: never the file
//       name with its extension.
//
//   lib/render-states.ts
//     renderCoverage(views: readonly Pick<InputFile, "relPath">[], artifacts: readonly Artifact[]): { rendered: number; total: number }
//       total: how many views were given; rendered: how many of them have at least one render
//       (artifact kind "render" whose meta.source is the view's relPath), however many renders each
//       has and whatever its latest job did. Renders of anything that is not among the views do not count.
//     coverageLine(coverage: { rendered: number; total: number }): string
//       The sentence Look and Render show: how many views have a render out of how many there are
//       ("8 of 20 views have a render", or equivalent words). While some view has none, it never
//       says all or every view is rendered.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Artifact, InputFile } from "@renderism/core";

const dir = mkdtempSync(join(tmpdir(), "renderism-names-counts-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
// Loaded per test, so that while an export is missing each test fails on its own instead of the file not loading.
type ShotList = { viewName?: (file: { filename: string }, listed?: { name: string } | null) => string };
type Coverage = { rendered: number; total: number };
type States = {
  renderCoverage?: (views: readonly { relPath: string }[], artifacts: readonly Artifact[]) => Coverage;
  coverageLine?: (coverage: Coverage) => string;
};
const shotList = import("../lib/shot-list.ts") as Promise<ShotList>;
shotList.catch(() => {});
const states = import("../lib/render-states.ts") as Promise<States>;
states.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

async function viewNameFn() {
  const { viewName } = await shotList;
  assert.equal(typeof viewName, "function", "lib/shot-list.ts exports viewName");
  return viewName!;
}
async function coverageFns() {
  const { renderCoverage } = await states;
  assert.equal(typeof renderCoverage, "function", "lib/render-states.ts exports renderCoverage");
  return { renderCoverage: renderCoverage! };
}
async function lineFns() {
  const { coverageLine } = await states;
  assert.equal(typeof coverageLine, "function", "lib/render-states.ts exports coverageLine");
  return { coverageLine: coverageLine! };
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

/** A project with `count` views, saved as the upload route saves them. */
function views(count: number): InputFile[] {
  const id = core.createProject({ title: `${count} views` }).id;
  return Array.from({ length: count }, (_, index) =>
    core.saveInput(id, { filename: `view-${String(index + 1).padStart(2, "0")}.jpg`, mime: "image/jpeg", bytes: JPEG, kind: "snapshot", size: { width: 1480, height: 740 } }),
  );
}

let clock = 1_800_000_000_000;
function render(source: string, projectId = "p", kind = "render"): Artifact {
  const at = (clock += 1_000);
  return {
    id: `render-${at}`, projectId, kind, relPath: `renders/${at}-view.png`, label: "",
    meta: { source, width: 1426, height: 713, web: `renders/${at}-view.web.jpg` }, jobId: null, createdAt: at,
  } as Artifact;
}

const EXTENSION = /\.(?:jpe?g|png|webp|avif|gif)\s*$/i;

// ---------------------------------------------------------------------------------------------
// Criterion: the file extension is not shown in the panel.
// ---------------------------------------------------------------------------------------------

test("panel name: a view with its place in the shot list is shown under its name there", async () => {
  const viewName = await viewNameFn();
  assert.equal(viewName({ filename: "street-side.jpg" }, { name: "Entrance court" }), "Entrance court");
});

test("panel name: a name the user typed is shown as typed, even with a full stop in it", async () => {
  const viewName = await viewNameFn();
  assert.equal(viewName({ filename: "street-side.jpg" }, { name: "Level 2.5 lobby" }), "Level 2.5 lobby");
});

test("panel name: a view whose place has not arrived yet is shown without the file extension, under the name the list will give it", async () => {
  const viewName = await viewNameFn();
  for (const filename of ["View 08 - Garden side looking north.jpg", "garden_side_looking_north_09.JPEG", "From above.png", "terrace.webp"]) {
    const shown = viewName({ filename }, undefined);
    assert.doesNotMatch(shown, EXTENSION, `${filename} is shown without its extension`);
    assert.equal(shown, core.defaultViewName(filename), `${filename} is shown under the name the shot list gives it`);
  }
});

test("panel name: null for the place in the list is the same as no place yet", async () => {
  const viewName = await viewNameFn();
  assert.equal(viewName({ filename: "From above.png" }, null), core.defaultViewName("From above.png"));
});

// ---------------------------------------------------------------------------------------------
// Criterion: with 20 views and 8 rendered, Look and Render state "8 of 20" and never claim every
// view is rendered.
// ---------------------------------------------------------------------------------------------

test("counts: with 20 views and 8 rendered, 8 of 20 have a render", async () => {
  const { renderCoverage } = await coverageFns();
  const twenty = views(20);
  const artifacts = twenty.slice(0, 8).map((view) => render(view.relPath, view.projectId));
  assert.deepEqual(renderCoverage(twenty, artifacts), { rendered: 8, total: 20 });
});

test("counts: a view with several renders counts once", async () => {
  const { renderCoverage } = await coverageFns();
  const three = views(3);
  const [first, second] = three as [InputFile, InputFile, InputFile];
  const artifacts = [render(first.relPath), render(first.relPath), render(first.relPath), render(second.relPath)];
  assert.deepEqual(renderCoverage(three, artifacts), { rendered: 2, total: 3 });
});

test("counts: renders of something that is not one of the views, and records that are not renders, do not count", async () => {
  const { renderCoverage } = await coverageFns();
  const three = views(3);
  const artifacts = [render("inputs/removed-view.jpg"), render(three[0]!.relPath, "p", "render-4k"), render(three[1]!.relPath, "p", "reference")];
  assert.deepEqual(renderCoverage(three, artifacts), { rendered: 0, total: 3 });
});

test("counts: every view rendered is all of them; no views is 0 of 0", async () => {
  const { renderCoverage } = await coverageFns();
  const four = views(4);
  assert.deepEqual(renderCoverage(four, four.map((view) => render(view.relPath))), { rendered: 4, total: 4 });
  assert.deepEqual(renderCoverage([], [render("inputs/any.jpg")]), { rendered: 0, total: 0 });
});

test('counts: the sentence for 8 of 20 states both figures, 8 before 20 ("8 of 20" or equivalent words)', async () => {
  const { coverageLine } = await lineFns();
  const line = coverageLine({ rendered: 8, total: 20 });
  assert.match(line, /(?<!\d)8(?!\d)\D*(?<!\d)20(?!\d)/, `"${line}" states 8 of 20`);
  assert.doesNotMatch(line.replace(/(?<!\d)8(?!\d)|(?<!\d)20(?!\d)/g, ""), /\d/, `"${line}" holds no other figure`);
});

test("counts: the sentence follows the figures (19 of 20, 1 of 2)", async () => {
  const { coverageLine } = await lineFns();
  assert.match(coverageLine({ rendered: 19, total: 20 }), /(?<!\d)19(?!\d)\D*(?<!\d)20(?!\d)/);
  assert.match(coverageLine({ rendered: 1, total: 2 }), /(?<!\d)1(?!\d)\D*(?<!\d)2(?!\d)/);
  assert.notEqual(coverageLine({ rendered: 8, total: 20 }), coverageLine({ rendered: 9, total: 20 }));
});

test("counts: while some view has no render, the sentence never says all or every view is rendered (0 to 19 of 20)", async () => {
  const { coverageLine } = await lineFns();
  for (let rendered = 0; rendered < 20; rendered++) {
    const line = coverageLine({ rendered, total: 20 });
    assert.ok(line.trim().length > 0, `a sentence for ${rendered} of 20`);
    assert.doesNotMatch(line, /\b(?:all|every)\b/i, `"${line}" (${rendered} of 20) does not claim every view is rendered`);
    assert.doesNotMatch(line, /first renders are made/i, `"${line}" (${rendered} of 20)`);
  }
});
