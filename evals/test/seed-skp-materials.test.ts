// Issue #30: a project made with `node evals/seed.ts modern-house` has the materials of its SketchUp
// file when the command ends, as one made in the app has. The script runs as the owner runs it, in a
// child process, with the data folder pointed at a temporary directory.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { evalsDir, isolate } from "./helpers.ts";

const dataDir = isolate("renderism-seed-skp-");
const core = await import("@renderism/core");

test("seed: `node evals/seed.ts modern-house` makes a project with the material list of its SketchUp file", () => {
  const out = execFileSync(process.execPath, ["seed.ts", "modern-house"], { cwd: evalsDir, env: { ...process.env, RENDERISM_DATA_DIR: dataDir }, encoding: "utf8" });
  const id = /^project ([a-z0-9-]{8,64})$/m.exec(out)?.[1];
  assert.ok(id, out);
  const [list, ...more] = core.listArtifactsOfKind(id, "materials");
  assert.ok(list, "the material list is registered");
  assert.equal(more.length, 0);
  assert.equal(list.meta.source, core.listInputs(id)[0]?.relPath);
  const { materials } = JSON.parse(readFileSync(core.resolveInProject(id, list.relPath), "utf8")) as { materials: unknown[] };
  assert.equal(materials.length, 27);
});
