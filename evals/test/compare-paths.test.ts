// Issue #5 (G5 · Benchmark runner), added after code review: names read from a run's run.json must not
// steer where the comparison page writes its files.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { test } from "node:test";
import { isolate, sharp, snapshot, tempDir } from "./helpers.ts";

isolate("renderism-compare-paths-");
await import("@renderism/core");

/** A run folder whose run.json names one view with the given id and a real render file. */
async function runFolder(dir: string, viewId: string, colour: string) {
  mkdirSync(join(dir, "renders"), { recursive: true });
  await sharp({ create: { width: 320, height: 160, channels: 3, background: colour } }).jpeg().toFile(join(dir, "renders", "x.jpg"));
  writeFileSync(join(dir, "run.json"), JSON.stringify({ views: [{ id: viewId, renders: [{ file: "renders/x.jpg" }] }] }));
  return dir;
}

test("comparison page: a run whose view id climbs out of the folder (../) is refused, and nothing is written outside the page folder", async () => {
  const { comparePage } = await import("../compare.ts");
  const root = tempDir("renderism-compare-escape-");
  const runA = await runFolder(join(root, "runs", "2026-12-12-a"), "../../escaped", "#a04040");
  const runB = await runFolder(join(root, "runs", "2026-12-12-b"), "../../escaped", "#4040a0");
  const outDir = join(root, "pages", "out");
  const before = snapshot(root);

  await assert.rejects(comparePage(runA, runB, { outDir }), /escaped/, "the refusal names the view id");

  const outside = [...snapshot(root).keys()].filter((file) => !before.has(file) && !file.startsWith(join("pages", "out") + sep));
  assert.deepEqual(outside, [], "files were written outside the page folder");
});
