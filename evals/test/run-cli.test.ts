// Issue #5 (G5 · Benchmark runner), owner's decision of 2026-12-13: with input closed (not a terminal, nothing
// to read), the cost question ends with "Nothing was run" and a clean exit, spending nothing.
// The command line is run as the owner would run it, on a stand-in for evals/local in a temporary folder, so a
// run that went ahead would write there and not into the repository. The image model's key is a dummy and the
// network is blocked in the child process, so nothing can be paid for even if the question were skipped.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { evalsDir, ownerFolder, tempDir } from "./helpers.ts";

test("cost question: with input closed, the run ends with \"Nothing was run\" and a clean exit, spending nothing", () => {
  const local = tempDir("renderism-evals-local-");
  ownerFolder(local);
  const blocker = join(tempDir("renderism-no-network-"), "block-network.mjs");
  writeFileSync(blocker, `globalThis.fetch = async () => { throw new Error("network blocked in this test"); };\n`);
  const env: NodeJS.ProcessEnv = { ...process.env, RENDERISM_DATA_DIR: tempDir("renderism-cli-data-"), RENDERISM_EVALS_LOCAL: local, GEMINI_API_KEY: "dummy-key-for-a-free-test" };
  delete env.ANTHROPIC_API_KEY;

  const child = spawnSync(process.execPath, ["--import", pathToFileURL(blocker).href, "run.ts", "--views", "owner-street", "--label", "closed-input"], {
    cwd: evalsDir, env, input: "", encoding: "utf8", timeout: 60_000,
  });
  const output = `${child.stdout}${child.stderr}`;
  assert.equal(child.error, undefined, `the run did not end by itself: ${child.error?.message}`);
  assert.match(output, /Nothing was run/, output);
  assert.equal(child.status, 0, output);
  const results = join(local, "results");
  assert.ok(!existsSync(results) || readdirSync(results).length === 0, "a run folder was made although nothing was confirmed");
});
