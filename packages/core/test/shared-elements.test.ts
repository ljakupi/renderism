// Issue #24, as amended: the stored list of what the views of a project share. The list is an aid, so one that cannot be
// read must not keep a project, or the list of all projects, from opening: it counts as none, which the assistant is told.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { eq } from "drizzle-orm";

const dir = mkdtempSync(join(tmpdir(), "renderism-shared-elements-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

test("a project whose stored list of shared elements is damaged has none, and all projects are still listed", (t) => {
  t.mock.method(console, "error", () => {}); // the app may log it
  const whole = core.createProject({ title: "Whole" }).id;
  core.setSharedElements(whole, ["Deck"]);
  const damaged = ["[\"Deck\"", "{\"names\":[\"Deck\"]}", "[1, 2]", ""].map((stored) => {
    const { id } = core.createProject({ title: `Damaged ${stored}` });
    core.db().update(core.schema.projects).set({ sharedElements: stored }).where(eq(core.schema.projects.id, id)).run();
    return id;
  });

  const lists = new Map(core.listProjects().map(({ id, sharedElements }) => [id, sharedElements]));
  assert.deepEqual([...lists.keys()].sort(), [whole, ...damaged].sort());
  assert.deepEqual(lists.get(whole), ["Deck"]);
  for (const id of damaged) {
    assert.equal(lists.get(id), null);
    assert.equal(core.requireProject(id).sharedElements, null);
    core.setSharedElements(id, ["Roof"]);
    assert.deepEqual(core.requireProject(id).sharedElements, ["Roof"], "saving the list again repairs it");
  }
});
