// Issue #47 (W9 · Focus the start screen on what works): what the agent is told about how a project
// starts. In "scratch" and "not chosen" it may build a 3D model, which is parked for new projects.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-start-modes-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { projectStateBlock } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

test("the agent is told that a new project starts from an existing design, also while nothing is added to it", () => {
  const { id } = core.createProject({ title: "New", description: "A house by a lake, nothing drawn yet" });
  assert.match(projectStateBlock(id), /^start: existing$/m);
});

test("regression guard: the agent is still told that an existing project in scratch mode starts from scratch", () => {
  const { id } = core.createProject({ title: "Old scratch" });
  core.db().run(`UPDATE projects SET start_mode = 'scratch' WHERE id = '${id}'`);
  assert.match(projectStateBlock(id), /^start: scratch$/m);
});
