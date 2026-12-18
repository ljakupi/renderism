// Issue #155 (M6 · The Mitsuba worker), the restart side. Physical work is free and local, so a
// physical.inspect or physical.render job that a restart of the app interrupted is queued again, once,
// with the same payload. Every other type, physical.deliver (the user's click) included, fails as today.
//
// The contract these tests use:
//   - "A restart" is what the other restart tests use: the database is closed, the rows a previous run
//     left are written as they would be, and the next call of the package opens it again.
//   - At that moment every physical/.attempt-* folder of every project is removed (other entries of
//     physical/ are left alone), and "physical" is one of PROJECT_SUBDIRS.
//   - A job queued again is the same job (same id, same payload), back in status "queued". It runs once
//     a handler for its type is registered, whether that happened before the restart or after it.
//   - How "already queued again once" is remembered is the implementer's choice (a column, say); it
//     must survive a restart, since the second restart is a new process. See physical-restart-twice.test.ts.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import Database from "better-sqlite3";

const dir = mkdtempSync(join(tmpdir(), "renderism-physical-restart-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Call = { id: string; payload: unknown };
const calls: Record<string, Call[]> = { "physical.render": [], "physical.deliver": [], "physical.inspect": [] };
// Registered at start, as the app does; physical.inspect only later, in its own test.
for (const type of ["physical.render", "physical.deliver"] as const) {
  core.registerJobHandler(type, async (job) => {
    calls[type]!.push({ id: job.id, payload: job.payload });
    return { ran: job.id };
  });
}

/** What a previous run of the app left in the jobs table, then the database opened again. */
function restartWith(rows: { id: string; projectId: string; type: string; status: "queued" | "running"; payload: unknown }[]) {
  core.closeDb();
  const raw = new Database(join(dir, "renderism.sqlite"));
  const insert = raw.prepare("INSERT INTO jobs (id, project_id, type, status, payload, created_at, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)");
  rows.forEach((row, i) => insert.run(row.id, row.projectId, row.type, row.status, JSON.stringify(row.payload), 1_800_000_000_000 + i, row.status === "running" ? 1_800_000_000_000 + i : null));
  raw.close();
}

const within = <T>(promise: Promise<T>, ms: number, what: string) => Promise.race([
  promise,
  new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} did not happen within ${ms} ms`)), ms)),
]);

test("physical is one of the project folders, made with the others", () => {
  assert.ok((core.PROJECT_SUBDIRS as readonly string[]).includes("physical"));
  const project = core.createProject({ title: "Folders" });
  core.ensureProjectDirs(project.id);
  assert.ok(existsSync(core.resolveInProject(project.id, "physical")));
});

test("after a restart every physical/.attempt-* folder is gone, in every project; other entries of physical/ stay", () => {
  const projects = [core.createProject({ title: "Attempts one" }), core.createProject({ title: "Attempts two" })];
  for (const [i, project] of projects.entries()) {
    core.ensureProjectDirs(project.id);
    const physical = core.resolveInProject(project.id, "physical");
    for (const name of [`.attempt-${i}a1b2c3d`, `.attempt-${i}feedfac`]) {
      mkdirSync(join(physical, name, "nested"), { recursive: true });
      writeFileSync(join(physical, name, "beauty.f32"), Buffer.alloc(64));
      writeFileSync(join(physical, name, "nested", "depth.f32"), Buffer.alloc(16));
    }
    mkdirSync(join(physical, "kept-result"), { recursive: true });
    writeFileSync(join(physical, "kept-result", "passes.json"), "{}");
  }
  restartWith([]);
  core.listProjects();
  for (const project of projects) {
    const physical = core.resolveInProject(project.id, "physical");
    assert.deepEqual(readdirSync(physical).sort(), ["kept-result"], "only the attempt folders are removed");
    assert.ok(existsSync(join(physical, "kept-result", "passes.json")));
  }
});

test("after a restart a physical.render job left running is queued again with the same payload, and runs", async () => {
  const project = core.createProject({ title: "Render again" });
  const payload = { viewId: "view-7", purpose: "draft", recipe: { spp: 64, seed: 3 } };
  restartWith([{ id: "render-left-running", projectId: project.id, type: "physical.render", status: "running", payload }]);

  const job = core.getJob("render-left-running");
  assert.ok(job, "it is the same job");
  assert.notEqual(job.status, "failed", job.error ?? "");
  assert.deepEqual(job.payload, payload);
  const done = await within(core.waitForJob("render-left-running"), 10_000, "the job queued again running");
  assert.equal(done.status, "succeeded", done.error ?? "");
  assert.deepEqual(calls["physical.render"]!.filter((c) => c.id === "render-left-running"), [{ id: "render-left-running", payload }]);
});

test("after a restart a physical.inspect job left queued is queued again, and runs once its handler is registered", async () => {
  const project = core.createProject({ title: "Inspect again" });
  const payload = { viewId: "view-2", cameraKey: "0123456789abcdef" };
  restartWith([{ id: "inspect-left-queued", projectId: project.id, type: "physical.inspect", status: "queued", payload }]);

  const job = core.getJob("inspect-left-queued");
  assert.equal(job?.status, "queued");
  assert.deepEqual(job?.payload, payload);
  core.registerJobHandler("physical.inspect", async (j) => {
    calls["physical.inspect"]!.push({ id: j.id, payload: j.payload });
    return null;
  });
  const done = await within(core.waitForJob("inspect-left-queued"), 10_000, "the queued job running after its handler was registered");
  assert.equal(done.status, "succeeded", done.error ?? "");
  assert.deepEqual(calls["physical.inspect"], [{ id: "inspect-left-queued", payload }]);
});

test("regression guard: after a restart a physical.deliver job left running is failed at once with the interrupted reason, and not run", async () => {
  const project = core.createProject({ title: "Deliver" });
  restartWith([{ id: "deliver-left-running", projectId: project.id, type: "physical.deliver", status: "running", payload: { viewId: "view-1" } }]);
  const job = core.getJob("deliver-left-running");
  assert.equal(job?.status, "failed");
  assert.equal(job?.reason, core.INTERRUPTED_REASON);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(calls["physical.deliver"], [], "the user's click is not repeated by itself");
});

test("regression guard: after a restart a job of another type left running or queued fails as today", () => {
  const project = core.createProject({ title: "Other types" });
  restartWith([
    { id: "other-running", projectId: project.id, type: "render.view", status: "running", payload: {} },
    { id: "other-queued", projectId: project.id, type: "scene.import", status: "queued", payload: { source: "inputs/a.skp", label: "a.skp" } },
  ]);
  for (const id of ["other-running", "other-queued"]) {
    const job = core.getJob(id);
    assert.equal(job?.status, "failed", id);
    assert.match(job?.error ?? "", /Interrupted: the app was restarted/);
    assert.equal(job?.reason, core.INTERRUPTED_REASON);
  }
});
