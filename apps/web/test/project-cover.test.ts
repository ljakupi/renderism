// Issue #30, review: the cover picture of a project in the list of projects. What is read from a SketchUp
// file is registered as an artifact too, but it is a list, not a picture.
//
//   apps/web/lib/cover.ts
//   projectCover(projectId) -> Artifact | null
//     the newest artifact of the project that is a picture (a PNG, JPEG or WebP file) and was not rejected;
//     null when it has none, and the page then says that there are no renders yet. However many other
//     artifacts are newer, they do not hide it.
//
// The page of projects (app/page.tsx) takes every cover from here.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-cover-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Made = { kind: string; relPath: string; meta?: Record<string, unknown> };
const render = (name: string, meta = {}): Made => ({ kind: "render", relPath: `renders/${name}.png`, meta });
const list = (name: string): Made => ({ kind: "materials", relPath: `materials/${name}/materials.json` });

/** The path of the cover of a project with these artifacts, oldest first, one second apart; null without a cover. */
async function coverOf(...made: Made[]): Promise<string | null> {
  const { id } = core.createProject({ title: "Cover" });
  made.forEach(({ kind, relPath, meta = {} }, i) =>
    core.db().insert(core.schema.artifacts).values({ id: core.newId(), projectId: id, kind, relPath, label: "", meta: JSON.stringify(meta), jobId: null, createdAt: 1_790_000_000_000 + i * 1000 }).run());
  const { projectCover } = await import("../lib/cover.ts");
  const cover = projectCover(id);
  return cover && cover.relPath;
}

test("cover: a project with only a material list has none, as a project with nothing in it", async () => {
  assert.equal(await coverOf(list("a")), null);
  assert.equal(await coverOf(), null);
});

test("cover: a render stays the cover when a material list is added after it", async () => {
  assert.equal(await coverOf(render("street"), list("a")), "renders/street.png");
});

test("cover: a render stays the cover however many material lists are newer", async () => {
  for (const count of [10, 11, 250]) {
    assert.equal(await coverOf(render("street"), ...Array.from({ length: count }, (_, i) => list(`${i}`))), "renders/street.png", `${count} lists`);
  }
});

test("cover: a rejected render is not the cover: an older one that was kept is, and without one there is none", async () => {
  const rejected = render("rejected", { rejected: true });
  assert.equal(await coverOf(render("kept"), rejected, list("a")), "renders/kept.png");
  assert.equal(await coverOf(rejected, list("a")), null);
});

test("cover: it is the newest picture, of any kind, and only a picture", async () => {
  assert.equal(await coverOf(render("first"), render("second")), "renders/second.png");
  assert.equal(await coverOf(render("first"), { kind: "preview", relPath: "previews/scene.png" }), "previews/scene.png");
  assert.equal(await coverOf(render("first"), { kind: "notes", relPath: "logs/notes.txt" }), "renders/first.png");
});

test("cover: one project's render is never another's cover", async () => {
  await coverOf(render("other"));
  assert.equal(await coverOf(list("a")), null);
});
