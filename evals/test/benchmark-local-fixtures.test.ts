// Issue #5 (G5 · Benchmark runner), added after code review: "a run that includes any of the owner's views
// writes to evals/local/results/..., so that no image of a real design enters git". A view counts as the owner's
// by where its images are, not by the list it is written in: the committed list may not name a fixture that
// exists only in the owner's local folder, since its run would land in evals/results, which is committed.
// The committed list is replaced by a stand-in through loadBenchmark({ committedDir }); the real evals/local is
// never touched (RENDERISM_EVALS_LOCAL points at a temporary folder).
import assert from "node:assert/strict";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { evalsDir, isolate, tempDir } from "./helpers.ts";

isolate("renderism-benchmark-local-fixtures-");
const local = tempDir("renderism-evals-local-");
process.env.RENDERISM_EVALS_LOCAL = local;
// The owner's fixture: a copy of the sample building under a name that exists only in the local folder.
cpSync(join(evalsDir, "fixtures", "sample-building"), join(local, "owner-house"), { recursive: true });

await import("@renderism/core");
const runner = () => import("../run.ts");

type Entry = { id: string; fixture: string; source: string; kind: string; hero: boolean; brief: string };

/** A stand-in for the committed folder (benchmark.json and briefs/) with the given views, one brief per fixture. */
function committedFolder(entries: Entry[]): string {
  const dir = tempDir("renderism-committed-list-");
  mkdirSync(join(dir, "briefs"));
  for (const fixture of new Set(entries.map((e) => e.fixture))) {
    const views = Object.fromEntries(entries.filter((e) => e.fixture === fixture).map((e) => [e.id, { viewNotes: `Notes for ${e.id}: keep the camera and every outline as in the source.`, crops: [] }]));
    writeFileSync(join(dir, "briefs", `${fixture}.json`), JSON.stringify({
      scene: "A two-storey building with a single-storey wing, light render walls and dark window frames.",
      look: "Soft overcast daylight, natural colours.",
      views,
    }));
  }
  writeFileSync(join(dir, "benchmark.json"), JSON.stringify({ views: entries }));
  return dir;
}

const sampleEntry: Entry = { id: "plain-street", fixture: "sample-building", source: "views/street-side.jpg", kind: "exterior", hero: true, brief: "sample-building.json" };
const ownerEntry: Entry = { id: "owner-street", fixture: "owner-house", source: "views/street-side.jpg", kind: "exterior", hero: true, brief: "owner-house.json" };

test("committed list: loadBenchmark reads the committed list from the folder it is given", async () => {
  const { loadBenchmark } = await runner();
  const ids = loadBenchmark({ committedDir: committedFolder([sampleEntry]) }).map((v: { id: string }) => v.id);
  assert.deepEqual(ids, ["plain-street"]);
});

test("committed list: a view whose fixture exists only in the owner's local folder is refused, naming the fixture", async () => {
  const { loadBenchmark } = await runner();
  assert.throws(() => loadBenchmark({ committedDir: committedFolder([sampleEntry, ownerEntry]) }), /owner-house/);
});
