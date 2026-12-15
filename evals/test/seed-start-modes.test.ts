// Issue #47 (W9 · Focus the start screen on what works): the seed script makes new projects, and a
// new project can only start from an existing design. A fixture that says anything else is refused
// before a project is made; it is never seeded as if it had said "existing".
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-seed-start-modes-"));
const local = join(dir, "local");
process.env.RENDERISM_DATA_DIR = join(dir, "data");
process.env.RENDERISM_EVALS_LOCAL = local;
const core = await import("@renderism/core");
const { seedFixture } = await import("../seed.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** A fixture that is complete except for how it starts. */
function fixture(name: string, start: { startMode?: unknown }): string {
  mkdirSync(join(local, name), { recursive: true });
  writeFileSync(join(local, name, "house.skp"), "a model file");
  writeFileSync(join(local, name, "fixture.json"), JSON.stringify({ title: name, ...start, inputs: [{ file: "house.skp", kind: "model_3d" }] }));
  return name;
}
const projectFolders = () => {
  const folder = join(dir, "data", "projects");
  return existsSync(folder) ? readdirSync(folder) : [];
};

const REFUSED: [string, { startMode?: unknown }][] = [
  ["starts-from-scratch", { startMode: "scratch" }],
  ["start-not-chosen", { startMode: null }],
  ["start-not-given", {}],
];
for (const [name, start] of REFUSED) {
  test(`seed: a fixture that does not start from an existing design is refused and leaves no project behind (${name})`, async () => {
    const before = { projects: core.listProjects(), folders: projectFolders() };
    await assert.rejects(seedFixture(fixture(name, start)), /existing/, "the refusal says what a fixture has to start from");
    assert.deepEqual({ projects: core.listProjects(), folders: projectFolders() }, before);
  });
}

test("regression guard: seed: the same fixture starting from an existing design becomes a project with its files", async () => {
  const id = await seedFixture(fixture("starts-from-a-design", { startMode: "existing" }));
  assert.equal(core.requireProject(id).startMode, "existing");
  assert.deepEqual(core.listInputs(id).map((input) => input.filename), ["house.skp"]);
});
