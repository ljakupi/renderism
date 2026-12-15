// Issue #47 (W9 · Focus the start screen on what works), the app's API. The rule itself is
// @renderism/core's: packages/core/test/start-modes.test.ts.
//
//   POST  /api/projects        { title } -> 201 { project } with startMode "existing". A body that asks for
//                              "scratch" never makes such a project (it is ignored or refused).
//   PATCH /api/projects/<id>   { startMode: "scratch" } -> a 4xx with { error: a sentence for the user },
//                              and nothing changes, unless the project is in "scratch" mode already.
//                              { startMode: null } -> a 4xx with { error }, and nothing changes.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-web-start-modes-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const projects = await import("../app/api/projects/route.ts");
const project = await import("../app/api/projects/[id]/route.ts");
const state = await import("../app/api/projects/[id]/state/route.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const send = (method: string, json: unknown) =>
  new Request("http://localhost:3100/api/projects", { method, body: JSON.stringify(json), headers: { "Content-Type": "application/json" } });
const patch = (id: string, json: unknown) => project.PATCH(send("PATCH", json), ctx(id));

/** A project as an earlier version of the app left it: its start written straight into the database. */
function oldProject(title: string, startMode: "scratch" | null): string {
  const { id } = core.createProject({ title });
  core.db().run(`UPDATE projects SET start_mode = ${startMode ? `'${startMode}'` : "NULL"} WHERE id = '${id}'`);
  return id;
}

test("a project created through the app starts from an existing design, before anything is added to it", async () => {
  const response = await projects.POST(send("POST", { title: "New" }), undefined);
  assert.equal(response.status, 201);
  assert.equal((await response.json()).project.startMode, "existing");
});

test("a new project cannot be created from scratch, whatever the request asks for", async () => {
  await projects.POST(send("POST", { title: "Plain" }), undefined);
  await projects.POST(send("POST", { title: "Asks for scratch", startMode: "scratch" }), undefined);
  const modes = new Set(core.listProjects().map((stored) => stored.startMode));
  assert.deepEqual([...modes], ["existing"]);
});

test("choosing to start from scratch is refused for a new project with a sentence, and nothing changes", async () => {
  const { id } = core.createProject({ title: "Stays" });
  const before = core.requireProject(id);
  const response = await patch(id, { title: "Changed", startMode: "scratch" });
  const { error } = await response.json();
  assert.ok(response.status >= 400 && response.status < 500, `answered ${response.status}`);
  assert.match(error, /^[A-Z].*\s.*[.!]$/s);
  assert.doesNotMatch(error, /startMode|start_mode|invalid/i);
  assert.deepEqual(core.requireProject(id), before);
});

test("regression guard: an existing project in scratch mode still opens and can be changed, and keeps its mode", async () => {
  const id = oldProject("Old scratch", "scratch");
  const changed = await patch(id, { title: "Renamed", description: "Two floors" });
  assert.equal(changed.status, 200);
  const opened = await state.GET(new Request(`http://localhost:3100/api/projects/${id}/state`), ctx(id));
  assert.equal(opened.status, 200);
  const { project: shown } = await opened.json();
  assert.deepEqual([shown.title, shown.description, shown.startMode], ["Renamed", "Two floors", "scratch"]);
});

test("setting how a project starts back to not chosen is refused, and nothing changes", async () => {
  const { id } = core.createProject({ title: "Decided" });
  const before = core.requireProject(id);
  const response = await patch(id, { title: "Changed", startMode: null });
  const { error } = await response.json();
  assert.ok(response.status >= 400 && response.status < 500, `answered ${response.status}`);
  assert.ok(typeof error === "string" && error.length > 0, "the refusal says why");
  assert.deepEqual(core.requireProject(id), before);
});

test("regression guard: an older project stored without saying how it starts still opens and can be changed", async () => {
  const id = oldProject("Undecided", null);
  const changed = await patch(id, { title: "Renamed" });
  assert.equal(changed.status, 200);
  const opened = await state.GET(new Request(`http://localhost:3100/api/projects/${id}/state`), ctx(id));
  assert.equal(opened.status, 200);
  const { project: shown } = await opened.json();
  assert.deepEqual([shown.title, shown.startMode], ["Renamed", null]);
});
