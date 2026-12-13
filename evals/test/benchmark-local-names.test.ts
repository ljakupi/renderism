// Issue #5 (G5 · Benchmark runner), added after code review: a fixture name that exists both in evals/fixtures
// and in the owner's local folder is refused. Otherwise the owner's list would silently render the committed
// images and report them as the owner's design. The real evals/local is never touched (RENDERISM_EVALS_LOCAL
// points at a temporary folder).
import assert from "node:assert/strict";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { evalsDir, isolate, tempDir } from "./helpers.ts";

isolate("renderism-benchmark-local-names-");
const local = tempDir("renderism-evals-local-");
process.env.RENDERISM_EVALS_LOCAL = local;
// The owner's fixture carries the name of a committed one.
cpSync(join(evalsDir, "fixtures", "sample-building"), join(local, "sample-building"), { recursive: true });
mkdirSync(join(local, "briefs"));
writeFileSync(join(local, "briefs", "owner.json"), JSON.stringify({
  scene: "OWNER SCENE: a two-storey house in pale lime render with a dark zinc roof.",
  look: "OWNER LOOK: late afternoon, low sun from the left.",
  views: { "owner-street": { viewNotes: "OWNER NOTES: eye level from the street, the boundary wall across the foreground.", crops: [] } },
}));
writeFileSync(join(local, "benchmark.json"), JSON.stringify({
  // An interior view, so that its group (fixture and kind) does not meet the committed exterior group of the same name.
  views: [{ id: "owner-street", fixture: "sample-building", source: "views/street-side.jpg", kind: "interior", hero: true, brief: "owner.json" }],
}));

await import("@renderism/core");

test("local list: a fixture name that exists both in evals/fixtures and in the owner's local folder is refused, naming it", async () => {
  const { loadBenchmark } = await import("../run.ts");
  assert.throws(() => loadBenchmark(), /sample-building/);
});
