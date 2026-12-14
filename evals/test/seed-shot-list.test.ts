// Issue #39 (W1 · Shot list): "The seeded sample building shows two named views in the user's
// order." `node evals/seed.ts sample-building` is run as the owner runs it, in a child process, with
// the data folder pointed at a temporary directory; the project's shot list is then read back with
// listViews from @renderism/core (contract in packages/core/test/shot-list.test.ts).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { evalsDir, isolate, tempDir } from "./helpers.ts";

const dataDir = isolate("renderism-seed-shot-list-");
const core = await import("@renderism/core");

type View = { id: string; inputId: string | null; relPath: string; name: string; group: string | null; included: boolean };
const shot = core as unknown as { listViews(projectId: string): View[]; reorderViews(projectId: string, ids: string[]): View[] };

function seed(fixture: string): string {
  const out = execFileSync(process.execPath, ["seed.ts", fixture], {
    cwd: evalsDir,
    env: { ...process.env, RENDERISM_DATA_DIR: dataDir, RENDERISM_EVALS_LOCAL: tempDir("renderism-seed-shot-list-local-") },
    encoding: "utf8",
  });
  const id = /^project ([a-z0-9-]{8,64})$/m.exec(out)?.[1];
  assert.ok(id, `the seed script prints the project id:\n${out}`);
  return id;
}

test("seed: the sample building has two named views in its shot list, street side then from above, both included; the style references are not views", () => {
  const projectId = seed("sample-building");
  core.closeDb(); // read what the seed script's own process stored
  const views = shot.listViews(projectId);
  assert.deepEqual(views.map((view) => view.name), ["Street side", "From above"]);
  const snapshots = core.listInputs(projectId).filter((input) => input.kind === "snapshot");
  const byName = new Map(snapshots.map((input) => [input.filename, input]));
  assert.deepEqual(views.map((view) => view.inputId), [byName.get("street-side.jpg")?.id, byName.get("from-above.jpg")?.id]);
  assert.ok(views.every((view) => view.included), "both are included");
});

test("seed: the order the user gives the sample building's views is the order read back", () => {
  const projectId = seed("sample-building");
  core.closeDb();
  const [street, above] = shot.listViews(projectId);
  assert.ok(street && above);
  shot.reorderViews(projectId, [above.id, street.id]);
  core.closeDb();
  assert.deepEqual(shot.listViews(projectId).map((view) => view.name), ["From above", "Street side"]);
});
