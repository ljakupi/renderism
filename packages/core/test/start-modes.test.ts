// Issue #47 (W9 · Focus the start screen on what works): how a project may start.
//
// The contract:
//   createProject(input)                          a new project is stored with startMode "existing".
//   updateProject(id, { startMode: "scratch" })   throws, with a sentence for the user, unless the project
//                                                 is in "scratch" mode already. A refusal changes nothing,
//                                                 also not the other fields of the same patch.
//   updateProject(id, { startMode: null })        throws too, for every project: how a project starts cannot be
//                                                 made undecided again. Nothing changes.
//   A project stored in "scratch" mode before this issue keeps it and can be changed as before.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-core-start-modes-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** A project as an earlier version of the app left it: its start written straight into the database. */
function oldProject(title: string, startMode: "scratch" | null) {
  const { id } = core.createProject({ title });
  core.db().run(`UPDATE projects SET start_mode = ${startMode ? `'${startMode}'` : "NULL"} WHERE id = '${id}'`);
  return core.requireProject(id);
}

/** The refusal is written for the user: a sentence, without the app's internal names. */
function readsAsASentence(error: unknown) {
  assert.ok(error instanceof Error);
  assert.match(error.message, /^[A-Z].*\s.*[.!]$/s, `not a sentence: ${error.message}`);
  assert.doesNotMatch(error.message, /startMode|start_mode|invalid/i);
  return true;
}

test("a new project starts from an existing design", () => {
  const project = core.createProject({ title: "New" });
  assert.equal(project.startMode, "existing");
  assert.equal(core.requireProject(project.id).startMode, "existing", "and is stored so");
});

test("a new project cannot be changed to start from scratch, and the refusal changes nothing", () => {
  const project = core.createProject({ title: "Stays" });
  const before = core.requireProject(project.id);
  const events: string[] = [];
  const off = core.subscribe(project.id, (event) => events.push(event.type));
  try {
    assert.throws(() => core.updateProject(project.id, { title: "Changed", startMode: "scratch" }), readsAsASentence);
  } finally {
    off();
  }
  assert.deepEqual(core.requireProject(project.id), before);
  assert.deepEqual(events, [], "no change is announced");
});

test("an older project that never said how it starts cannot start from scratch either, and can start from an existing design", () => {
  const project = oldProject("Undecided", null);
  assert.equal(project.startMode, null);
  assert.throws(() => core.updateProject(project.id, { startMode: "scratch" }), readsAsASentence);
  assert.equal(core.requireProject(project.id).startMode, null);
  assert.equal(core.updateProject(project.id, { startMode: "existing" }).startMode, "existing");
});

test("regression guard: an existing project in scratch mode keeps it through changes, also one that names its mode again", () => {
  const project = oldProject("Old scratch", "scratch");
  assert.equal(project.startMode, "scratch");
  const renamed = core.updateProject(project.id, { title: "Renamed", budgetUsd: 40 });
  assert.deepEqual([renamed.title, renamed.budgetUsd, renamed.startMode], ["Renamed", 40, "scratch"]);
  const saved = core.updateProject(project.id, { description: "Two floors", startMode: "scratch" });
  assert.deepEqual([saved.description, saved.startMode], ["Two floors", "scratch"]);
});

test("how a project starts cannot be set back to not chosen, and the refusal changes nothing", () => {
  for (const project of [core.createProject({ title: "Decided" }), oldProject("Old scratch, decided", "scratch")]) {
    const events: string[] = [];
    const off = core.subscribe(project.id, (event) => events.push(event.type));
    try {
      assert.throws(() => core.updateProject(project.id, { title: "Changed", startMode: null } as object), `${project.startMode} was cleared`);
    } finally {
      off();
    }
    assert.deepEqual(core.requireProject(project.id), project);
    assert.deepEqual(events, [], "no change is announced");
  }
});
