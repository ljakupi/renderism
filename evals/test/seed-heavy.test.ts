// Issue #55 (W10 · Keep the app fast with many renders): "A script that seeds a heavy project at no
// cost: 20 views with 6 versions each (generated images at real sizes, some with a 4K file), 300
// chat messages and 200 tool events", and the criterion "No paid call is made by the seed script".
//
// Contract: `node evals/seed-heavy.ts`, no arguments, RENDERISM_DATA_DIR naming the data folder.
//   - Prints `project <id>` on a line of its own, like evals/seed.ts, and exits with 0. It has to
//     finish well within this file's time limit (aim for under a minute).
//   - Every version is stored as a real render is (packages/render/src/jobs.ts): an artifact of kind
//     "render" with meta.source, width, height, web (the browser copy) and, where it has a 4K file,
//     hires. At the size of a 1K render (about 1 megapixel), and of a 4K one (about 16).
//   - Messages: 300 of kind "text" (user and assistant) and 200 tool events (role and kind "tool"),
//     each tool event with the name, summary and finished status its row in the chat needs.
//   - Without RENDERISM_DATA_DIR it never writes to the repository's data/: it may refuse, saying so
//     by that name, or make a temporary folder.
//
// The script is run as it would be by hand, in a child process. The network guard of the browser
// tests is loaded into it, and dummy keys are set, so that a paid call would be tried and seen.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { evalsDir, isolate, repoRoot, sharp, tempDir } from "./helpers.ts";

const dataDir = isolate("renderism-seed-heavy-");
const core = await import("@renderism/core");
const { storedDeliveryVersion } = await import("@renderism/render");

/**
 * How long the script may take. It needs about 15 seconds of processor time: 7 seconds on a machine with
 * room, and more than 100 on one with a load of 200 to 375 (issue #131). One that hangs is ended here.
 */
const SEED_LIMIT_MS = 300_000;

const guard = pathToFileURL(join(repoRoot, "apps/web/e2e/support/offline.mjs")).href;

function runSeed(env: Record<string, string | undefined>, limitMs: number) {
  const networkLog = join(tempDir("renderism-seed-heavy-net-"), "network.log");
  const child = spawnSync(process.execPath, ["seed-heavy.ts"], {
    cwd: evalsDir,
    env: {
      ...process.env,
      GEMINI_API_KEY: "dummy-key-for-a-free-test", ANTHROPIC_API_KEY: "dummy-key-for-a-free-test",
      NODE_OPTIONS: `--import ${guard}`, RENDERISM_E2E_NET_LOG: networkLog,
      ...env,
    },
    encoding: "utf8",
    timeout: limitMs,
  });
  const network = existsSync(networkLog) ? readFileSync(networkLog, "utf8").split("\n").filter(Boolean) : [];
  const ended = child.error ? `\n${child.error.message} (it may take ${limitMs / 1000} s)` : "";
  return { status: child.status, output: `${child.stdout}${child.stderr}${ended}`, network };
}

// One heavy project for every test below: it is only read. It is made once and before the tests, so that
// its time counts for none of them, and a script that hangs is waited for once, not again by every test.
const seeded = runSeed({ RENDERISM_DATA_DIR: dataDir }, SEED_LIMIT_MS);
function heavyProject() {
  const { status, output, network } = seeded;
  assert.equal(status, 0, `node evals/seed-heavy.ts did not finish:\n${output}`);
  const projectId = /^project ([a-z0-9-]{8,64})$/m.exec(output)?.[1];
  assert.ok(projectId, `the script prints the project id:\n${output}`);
  return { projectId, network };
}
const renders = () => core.listArtifactsOfKind(heavyProject().projectId, "render");
const fileOf = (relPath: unknown) => core.resolveInProject(heavyProject().projectId, String(relPath));
const measured = async (relPath: unknown) => {
  const { width, height } = await sharp(fileOf(relPath)).metadata();
  return { width, height } as { width: number; height: number };
};
const megapixels = ({ width, height }: { width: number; height: number }) => (width * height) / 1e6;

test("heavy project: 20 views in the shot list, all included, each with its file and stored size", async () => {
  const { projectId } = heavyProject();
  const views = core.listViews(projectId);
  assert.equal(views.length, 20);
  assert.ok(views.every((view) => view.included), "no view is left out of the renders");
  const uploads = core.listInputs(projectId).filter((input) => input.kind === "snapshot");
  assert.equal(uploads.length, 20);
  for (const upload of uploads) {
    assert.deepEqual({ width: upload.width, height: upload.height }, await measured(upload.relPath), upload.filename);
  }
});

test("heavy project: every view has 6 versions, each a file of its own", () => {
  const all = renders();
  const perView = core.listViews(heavyProject().projectId).map((view) => all.filter((render) => render.meta.source === view.relPath).length);
  assert.deepEqual(perView, Array.from({ length: 20 }, () => 6));
  assert.equal(all.length, 120, "no render belongs to anything else");
  assert.equal(new Set(all.map((render) => render.relPath)).size, 120);
});

test("heavy project: every version is at the size of a real working render, and its stored size is its file's", async () => {
  const all = renders();
  assert.equal(all.length, 120);
  for (const render of all) {
    const size = await measured(render.relPath);
    assert.deepEqual({ width: render.meta.width, height: render.meta.height }, size, render.relPath);
    assert.ok(megapixels(size) >= 0.9 && megapixels(size) <= 1.4, `${render.relPath} is ${size.width} x ${size.height}, not the size of a 1K render`);
  }
});

test("heavy project: every version has its browser copy, of the same size and as heavy as a picture, not a flat colour", async () => {
  const all = renders();
  assert.equal(all.length, 120);
  for (const render of all) {
    assert.notEqual(render.meta.web, render.relPath);
    assert.deepEqual(await measured(render.meta.web), { width: render.meta.width, height: render.meta.height }, String(render.meta.web));
    const bytes = statSync(fileOf(render.meta.web)).size;
    assert.ok(bytes >= 50_000, `${render.meta.web} is ${bytes} bytes; a real one is hundreds of kilobytes`);
  }
});

test("heavy project: some versions have a 4K file, at a real 4K size and the render's proportions, and some have none", async () => {
  const { projectId } = heavyProject();
  const all = renders();
  const withFile = all.filter((render) => storedDeliveryVersion(projectId, render));
  assert.ok(withFile.length >= 1 && withFile.length < all.length, `${withFile.length} of ${all.length} versions have a 4K file`);
  assert.equal(all.filter((render) => render.meta.hires).length, withFile.length, "every 4K file recorded is on the disk");
  for (const render of withFile) {
    const stored = storedDeliveryVersion(projectId, render)!;
    const size = await measured(stored.relPath);
    assert.deepEqual({ width: stored.width, height: stored.height }, size, stored.relPath);
    assert.ok(megapixels(size) >= 14, `${stored.relPath} is ${size.width} x ${size.height}, not 4K`);
    const [own, ofRender] = [size.width / size.height, Number(render.meta.width) / Number(render.meta.height)];
    assert.ok(Math.abs(own / ofRender - 1) < 0.02, `${stored.relPath} has other proportions than its render`);
  }
});

test("heavy project: 300 chat messages with text, from the user and the assistant", () => {
  const texts = core.listMessages(heavyProject().projectId).filter((message) => message.kind === "text");
  assert.equal(texts.length, 300);
  assert.ok(texts.every((message) => typeof message.data.text === "string" && message.data.text.trim() !== ""), "every message says something");
  assert.deepEqual([...new Set(texts.map((message) => message.role))].sort(), ["assistant", "user"]);
});

test("heavy project: 200 tool events, each finished and with what its row in the chat shows", () => {
  const tools = core.listMessages(heavyProject().projectId).filter((message) => message.role === "tool" && message.kind === "tool");
  assert.equal(tools.length, 200);
  for (const { data } of tools) {
    assert.ok(typeof data.name === "string" && data.name !== "", "the tool's name");
    assert.ok(typeof data.summary === "string" && data.summary.trim() !== "", "the line of its row");
    assert.ok(["done", "error", "stopped"].includes(data.status), `a finished status, not ${data.status}`);
  }
});

test("no paid call: the seed script connects to nothing outside this machine, also with keys set, and records no cost", () => {
  const { projectId, network } = heavyProject();
  assert.ok(network.some((line) => line.startsWith("loaded ")), "the network guard was loaded into the script");
  assert.deepEqual(network.filter((line) => line.startsWith("connect ")), []);
  assert.equal(core.costSummary(projectId).spentUsd, 0);
});

test("the real data/: without RENDERISM_DATA_DIR the script leaves the repository's data folder alone", () => {
  const root = tempDir("renderism-seed-heavy-root-"); // stands in for the repository
  const temporary = join(root, "tmp");
  mkdirSync(temporary);
  const realData = join(repoRoot, "data");
  const existed = existsSync(realData);
  const { output } = runSeed({ RENDERISM_DATA_DIR: undefined, RENDERISM_ROOT: root, TMPDIR: temporary }, 100_000);
  assert.match(output, /RENDERISM_DATA_DIR|^project /m, `the script says which folder it needs, or makes the project elsewhere:\n${output}`);
  assert.equal(existsSync(join(root, "data")), false, "the repository's data/ was written to");
  assert.equal(existsSync(realData), existed, "data/ was made in the repository");
});
