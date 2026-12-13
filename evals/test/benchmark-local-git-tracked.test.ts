// Issue #5 (G5 · Benchmark runner), owner's decision after review (2026-12-13): when any file in the owner's
// folder is already tracked by git (committed before the folder was ignored), the run is refused, naming that the
// files are tracked. Ignoring the folder afterwards does not take those files out of git.
// The stand-in folder sits inside a temporary git repository; the real evals/local is never touched.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { NOW, isolate, ownerFolder, tempDir } from "./helpers.ts";

isolate("renderism-local-git-tracked-");
const repo = tempDir("renderism-git-repo-");
const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { stdio: "pipe" });
git("init", "-q");
const local = join(repo, "owner-views");
ownerFolder(local);
// One of the owner's images is committed, and only then is the folder ignored.
git("add", "owner-views/owner-house/views/street-side.jpg");
git("commit", "-q", "-m", "an image of the owner's design, committed by mistake");
writeFileSync(join(repo, ".gitignore"), "owner-views/\n");
process.env.RENDERISM_EVALS_LOCAL = local;

await import("@renderism/core");

test("local folder: a run is refused while files in the owner's folder are tracked by git, even though the folder is ignored", async () => {
  const { parseRunArgs, runBenchmark } = await import("../run.ts");
  const committed = tempDir("renderism-results-");
  await assert.rejects(
    runBenchmark(parseRunArgs(["--dry", "--views", "owner-street", "--label", "git-tracked"]), { resultsDir: committed, now: NOW, log: () => {}, confirm: async () => true }),
    /tracked/i,
  );
  const results = join(local, "results");
  assert.ok(!existsSync(results) || readdirSync(results).length === 0, "the refused run wrote into the owner's folder");
  assert.ok(readdirSync(committed).length === 0, "the refused run wrote into the committed results");
});
