// Issue #67: a passing browser run removes its temporary folder; any other run keeps it for
// inspection. What decides that is the reporter e2e/support/run-folder.ts, which Playwright calls
// with the outcome of the run.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-run-folder-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const { default: RunFolder } = await import("../e2e/support/run-folder.ts");

function runFolder(name: string) {
  const folder = join(dir, name);
  mkdirSync(join(folder, "data"), { recursive: true });
  writeFileSync(join(folder, "data", "render.png"), "a render");
  return folder;
}
/** The run ends with this outcome, as Playwright tells a reporter. */
async function endRun(folder: string, status: "passed" | "failed" | "timedout" | "interrupted") {
  const reporter = new RunFolder({ dir: folder });
  reporter.onEnd({ status });
  await reporter.onExit();
}

test("regression guard: a passing browser run leaves no temporary folder behind", async () => {
  const folder = runFolder("passed");
  await endRun(folder, "passed");
  assert.equal(existsSync(folder), false);
});

for (const status of ["failed", "timedout", "interrupted"] as const) {
  test(`regression guard: a browser run that ${status === "failed" ? "failed" : `ended ${status}`} keeps its folder`, async () => {
    const folder = runFolder(status);
    await endRun(folder, status);
    assert.equal(existsSync(join(folder, "data", "render.png")), true);
  });
}
