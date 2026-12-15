// Issue #67: the evals tests' temporary folders (isolate and tempDir in ./helpers.ts) are removed
// when a test file passed and kept for inspection when it failed. Each case runs a small test file
// of its own with the system's temporary folder pointed at an empty one.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { evalsDir, tempDir } from "./helpers.ts";

/** Run a test file that makes three folders and then passes or fails; answers the folders left behind. */
function foldersLeftBy(outcome: "passes" | "fails"): string[] {
  const root = tempDir("renderism-temp-folders-");
  const temp = join(root, "tmp");
  mkdirSync(temp);
  const file = join(root, "sample.test.ts");
  writeFileSync(file, `
    import assert from "node:assert/strict";
    import { writeFileSync } from "node:fs";
    import { join } from "node:path";
    import { test } from "node:test";
    import { isolate, tempDir } from ${JSON.stringify(pathToFileURL(join(evalsDir, "test", "helpers.ts")).href)};
    isolate("sample-");
    test("sample", () => {
      writeFileSync(join(tempDir("sample-results-"), "run.json"), "{}");
      assert.equal(${JSON.stringify(outcome)}, "passes");
    });
  `);
  const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: temp };
  delete env.NODE_TEST_CONTEXT; // a test run of its own, not a part of this one
  const run = spawnSync(process.execPath, ["--test", file], { env, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, outcome === "passes" ? 0 : 1, `${run.stdout}${run.stderr}`);
  return readdirSync(temp).filter((name) => name.startsWith("sample-"));
}

test("regression guard: an evals test file that passes leaves no temporary folder behind", () => {
  assert.deepEqual(foldersLeftBy("passes"), []);
});

test("regression guard: an evals test file that fails keeps its temporary folders", () => {
  assert.equal(foldersLeftBy("fails").length, 3);
});
