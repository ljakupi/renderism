// Issue #155 (M6 · The Mitsuba worker): the Python side checks every request again against
// contracts/worker/mitsuba-request.schema.json. This test starts workers/mitsuba/server.py itself, as
// the issue says it is run (`python -I server.py --socket <path>`), and writes to its socket past the
// client. Skips itself where the environment is not installed. Wire format as in contracts.test.ts.
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { boxMesh, filesUnder, mitsubaSkip, publishScene, renderLine, sleep, temporaryData, WORKER_DIR, WORKER_PYTHON } from "./support/physical.ts";

const skip = mitsubaSkip();
const dir = temporaryData();
const core = await import("@renderism/core");
const project = core.createProject({ title: "Requests" });
const revision = await publishScene(project.id, "requests-block", {
  materials: [{ name: "Concrete", color: [180, 180, 175] }],
  meshes: [boxMesh([-1, -1, 0], [1, 1, 2])],
  occurrences: [{ name: "Block", mesh: 0 }],
});
const sceneFolder = core.resolveInProject(project.id, `scenes/${revision}`);
const outputFolder = (name: string) => core.resolveInProject(project.id, `physical/.attempt-${name}`);

let child: ChildProcess | undefined;
let socket: Socket | undefined;
const replies: Record<string, unknown>[] = [];
let waiting: (() => void) | undefined;

let startError = "";
before(async () => {
  if (skip) return;
  try {
    await start();
  } catch (error) {
    startError = error instanceof Error ? error.message : String(error);
  }
});

async function start() {
  if (!existsSync(join(WORKER_DIR, "server.py"))) throw new Error("workers/mitsuba/server.py does not exist");
  const socketDir = mkdtempSync(join(tmpdir(), "rmq-"));
  const socketPath = join(socketDir, "w.sock");
  child = spawn(WORKER_PYTHON, ["-I", "server.py", "--socket", socketPath], {
    cwd: WORKER_DIR, stdio: "ignore", env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
  });
  child.on("error", () => {});
  const deadline = Date.now() + 120_000;
  while (!existsSync(socketPath)) {
    if (child.exitCode !== null) throw new Error(`server.py exited with ${child.exitCode} while starting`);
    if (Date.now() > deadline) throw new Error("server.py did not open its socket within 120 s");
    await sleep(100);
  }
  socket = connect(socketPath);
  await new Promise<void>((resolve, reject) => socket!.once("connect", resolve).once("error", reject));
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => {
    buffer += chunk;
    let at: number;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      if (line.trim()) replies.push(JSON.parse(line));
      waiting?.();
    }
  });
}
after(() => {
  socket?.destroy();
  child?.kill("SIGKILL");
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** Send one line and wait for the answer with its id. */
async function send(line: { id: number }): Promise<Record<string, unknown>> {
  if (!socket) throw new Error(`the worker was not reached: ${startError}`);
  socket.write(`${JSON.stringify(line)}\n`);
  const deadline = Date.now() + 300_000;
  for (;;) {
    const reply = replies.find((r) => r.id === line.id);
    if (reply) return reply;
    if (Date.now() > deadline) throw new Error(`no answer to request ${line.id}`);
    await new Promise<void>((resolve) => {
      waiting = resolve;
      setTimeout(resolve, 200);
    });
  }
}

const folders = (name: string) => ({ sceneFolder, outputFolder: outputFolder(name) });

test("the Python side refuses a render with spp as text, naming the field, and renders nothing", { skip }, async () => {
  const reply = await send({ ...renderLine({ sceneRevision: revision, spp: "64" }, folders("text-spp")), id: 11 });
  assert.equal(reply.result, undefined);
  assert.match(JSON.stringify(reply.error ?? ""), /spp/);
  assert.deepEqual(filesUnder(outputFolder("text-spp")), [], "nothing was rendered");
});

test("the Python side refuses a render with an unknown field, naming it, and renders nothing", { skip }, async () => {
  const reply = await send({ ...renderLine({ sceneRevision: revision, plugin: "custom_bsdf" }, folders("unknown-field")), id: 12 });
  assert.equal(reply.result, undefined);
  assert.match(JSON.stringify(reply.error ?? ""), /plugin/);
  assert.deepEqual(filesUnder(outputFolder("unknown-field")), [], "nothing was rendered");
});

test("the Python side refuses spp of 0, naming the field, and renders nothing", { skip }, async () => {
  const reply = await send({ ...renderLine({ sceneRevision: revision, spp: 0 }, folders("zero-spp")), id: 13 });
  assert.equal(reply.result, undefined);
  assert.match(JSON.stringify(reply.error ?? ""), /spp/);
  assert.deepEqual(filesUnder(outputFolder("zero-spp")), []);
});

test("the same line with valid values is rendered: the refusals above were the check's", { skip }, async () => {
  const reply = await send({ ...renderLine({ sceneRevision: revision }, folders("valid")), id: 14 });
  assert.equal(reply.error, undefined, JSON.stringify(reply.error));
  assert.ok(filesUnder(outputFolder("valid")).includes("passes.json"), "the worker wrote its result into the folder it was given");
});
