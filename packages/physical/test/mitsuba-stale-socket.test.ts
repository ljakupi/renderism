// Issue #155 (M6 · The Mitsuba worker): a worker can be killed at any moment, also while it is starting and has only
// half made its socket. What it leaves must not keep the next one from starting. Starts the real Mitsuba worker;
// skips itself where the environment is not installed. Contract as in mitsuba-camera.test.ts.
import assert from "node:assert/strict";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { mitsubaSkip, temporaryData } from "./support/physical.ts";

const skip = mitsubaSkip();
const dir = temporaryData("rms-");
process.env.TMPDIR = dir; // the socket is made in the temporary folder: one of its own, to look into
delete process.env.RENDERISM_PHYSICAL_STUB;
delete process.env.RENDERISM_MITSUBA_VARIANT;
const load = () => import("../src/index.ts");
after(async () => {
  await load().then(({ physicalWorker }) => physicalWorker().stop()).catch(() => {});
  rmSync(dir, { recursive: true, force: true });
});

test("after a worker was killed while it was making its socket, the next request succeeds", { skip }, async () => {
  const { physicalWorker } = await load();
  const { pid } = await physicalWorker().status();
  const name = readdirSync(dir).find((file) => file.endsWith(".sock"));
  assert.ok(name, `the worker's socket is in the temporary folder: ${readdirSync(dir).join(", ")}`);
  await physicalWorker().stop();
  // The worker makes the socket under this name and then renames it; killed in between, it leaves this file.
  const halfMade = join(dir, `${name}.new`);
  writeFileSync(halfMade, "");
  assert.ok(existsSync(halfMade));
  const next = await physicalWorker().status();
  assert.equal(next.mitsubaVersion, "3.9.1");
  assert.notEqual(next.pid, pid);
});
