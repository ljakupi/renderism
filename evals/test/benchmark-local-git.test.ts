// Issue #5 (G5 · Benchmark runner), owner's decision of 2026-12-13: the runner refuses an owner's-views folder
// (evals/local or RENDERISM_EVALS_LOCAL) that git does not ignore, so the owner's images cannot reach git through
// a misconfigured folder. A folder outside any git working tree cannot reach git and is accepted (every other
// test keeps its stand-in folder in the system's temporary directory).
// Here the stand-in folder sits inside a temporary git repository; the real evals/local is never touched.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { NOW, isolate, ownerFolder, tempDir } from "./helpers.ts";

isolate("renderism-benchmark-local-git-");
const repo = tempDir("renderism-git-repo-");
execFileSync("git", ["init", "-q", repo]);
const local = join(repo, "owner-views");
ownerFolder(local);
process.env.RENDERISM_EVALS_LOCAL = local;

await import("@renderism/core");

async function dryRun(resultsDir: string) {
  const { parseRunArgs, runBenchmark } = await import("../run.ts");
  return runBenchmark(parseRunArgs(["--dry", "--views", "owner-street", "--label", "git-check"]), {
    resultsDir, now: NOW, log: () => {}, confirm: async () => true,
  });
}

const isEmpty = (dir: string) => !existsSync(dir) || readdirSync(dir).length === 0;

test("local folder: inside a git working tree it is refused until git ignores it", async () => {
  const committed = tempDir("renderism-results-");
  await assert.rejects(dryRun(committed), /ignore/i, "an owner's folder that git would track was used");
  assert.ok(isEmpty(join(local, "results")), "the refused run wrote into the owner's folder");
  assert.ok(isEmpty(committed), "the refused run wrote into the committed results");

  writeFileSync(join(repo, ".gitignore"), "owner-views/\n");
  const { dir } = await dryRun(committed);
  assert.equal(dirname(dir!), resolve(local, "results"), "once ignored, the run goes to the owner's results folder");
});
