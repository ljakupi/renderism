// Issue #5 (G5 · Benchmark runner), owner's decision after review (2026-12-13): when git cannot answer (git
// missing, or refusing the folder) and the owner's folder is inside the repository, the run is refused, not let
// through. The stand-in owner's folder is made inside this repository, under evals/node_modules (ignored by git,
// so with git answering it is accepted), and removed afterwards. The real evals/local is never touched.
// "Git missing" is a PATH without git; "git refusing" is a broken global git configuration, which makes every git
// command fail with exit code 128, as git's refusal of a folder for its ownership does.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { NOW, evalsDir, isolate, ownerFolder, tempDir } from "./helpers.ts";

isolate("renderism-local-git-unanswered-");
const local = mkdtempSync(join(evalsDir, "node_modules", ".renderism-test-owner-"));
after(() => rmSync(local, { recursive: true, force: true }));
ownerFolder(local);
process.env.RENDERISM_EVALS_LOCAL = local;

await import("@renderism/core");

async function dryRun() {
  const { parseRunArgs, runBenchmark } = await import("../run.ts");
  return runBenchmark(parseRunArgs(["--dry", "--views", "owner-street", "--label", "git-unanswered"]), {
    resultsDir: tempDir("renderism-results-"), now: NOW, log: () => {}, confirm: async () => true,
  });
}

/** Runs `action` with some environment variables replaced, and puts them back afterwards. */
async function withEnv<T>(changes: Record<string, string>, action: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(changes).map((key) => [key, process.env[key]]));
  Object.assign(process.env, changes);
  try {
    return await action();
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("local folder inside the repository: refused when git cannot be run", async () => {
  const noGit = tempDir("renderism-path-without-git-");
  await assert.rejects(withEnv({ PATH: noGit }, dryRun), /git/i);
});

test("local folder inside the repository: refused when git refuses to answer", async () => {
  const broken = join(tempDir("renderism-broken-git-config-"), "gitconfig");
  writeFileSync(broken, "[core\nthis is not a git configuration\n");
  await assert.rejects(withEnv({ GIT_CONFIG_GLOBAL: broken }, dryRun), /git/i);
});

test("regression guard: the same folder is accepted while git answers that it is ignored", async () => {
  const { dir } = await dryRun();
  assert.equal(dirname(dir!), resolve(local, "results"));
});
