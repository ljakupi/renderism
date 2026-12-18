// Issue #155 (M6 · The Mitsuba worker): the worker process is replaced after an edit to its scripts, so a
// developer never renders with the code from before. Starts the real Mitsuba worker; skips itself where the
// environment is not installed. Contract as in mitsuba-camera.test.ts.
//
// The scripts that are edited are a copy: a temporary repository root (found through core's `findRoot`, by
// RENDERISM_ROOT) with the worker's files, its contract and a link to its environment. The real files are
// never touched, and the workers of the test files that run beside this one are not replaced.
import assert from "node:assert/strict";
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { mitsubaSkip, ROOT, temporaryData, WORKER_DIR } from "./support/physical.ts";

const skip = mitsubaSkip();
const dir = temporaryData();
delete process.env.RENDERISM_PHYSICAL_STUB;
delete process.env.RENDERISM_MITSUBA_VARIANT;
const root = join(dir, "root");
const worker = join(root, "workers/mitsuba");
process.env.RENDERISM_ROOT = root;
const load = () => import("../src/index.ts");
after(async () => {
  await load().then(({ physicalWorker }) => physicalWorker().stop()).catch(() => {});
  rmSync(dir, { recursive: true, force: true }); // removes the link to the environment, not what it points at
});

if (!skip && existsSync(WORKER_DIR)) {
  mkdirSync(worker, { recursive: true });
  writeFileSync(join(root, "pnpm-workspace.yaml"), "");
  cpSync(join(ROOT, "contracts"), join(root, "contracts"), { recursive: true });
  for (const name of readdirSync(WORKER_DIR).filter((file) => file.endsWith(".py"))) cpSync(join(WORKER_DIR, name), join(worker, name));
  symlinkSync(join(WORKER_DIR, ".venv"), join(worker, ".venv"));
}

test("the worker is replaced after an edit to its scripts, and kept while they stay as they are", { skip }, async () => {
  const { physicalWorker } = await load();
  let { pid } = await physicalWorker().status();
  assert.equal((await physicalWorker().status()).pid, pid, "no edit, the same process");
  for (const script of ["server.py", "scene.py"]) {
    appendFileSync(join(worker, script), "\n# edited\n");
    const next = (await physicalWorker().status()).pid;
    assert.notEqual(next, pid, `a new process after an edit to ${script}`);
    assert.equal((await physicalWorker().status()).pid, next, "replaced once, not at every request");
    pid = next;
  }
});
