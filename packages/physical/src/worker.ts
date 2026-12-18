// The Mitsuba worker (workers/mitsuba/server.py): one long-lived Python process, reached over a Unix socket
// with one JSON object per line, one request at a time. Started on first use.
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, readdirSync, statSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { FailureWithReason, findRoot, runDir } from "@renderism/core";
import { z } from "zod";
import { workerStatusSchema, type WorkerLine, type WorkerStatus } from "./schema.ts";

const VARIANTS = ["metal_ad_rgb", "llvm_ad_rgb", "scalar_rgb"];
const START_LIMIT_MS = 120_000;
const RENDER_LIMIT_MS = 300_000;
/** How long a process told to shut down may take before it is killed, and a killed one before it is given up. */
const SHUTDOWN_LIMIT_MS = 5_000;
const EXIT_LIMIT_MS = 10_000;

export const RENDER_FAILED = "The image could not be made. Try again; if it keeps happening, restart the app.";
const STOPPED = "The program that makes the image stopped before it was finished. Try again; if it keeps happening, restart the app.";
const NOT_INSTALLED = "The program that makes the images is not installed on this computer yet. It has to be set up once before a view can be rendered.";

type RenderParams = Extract<WorkerLine, { method: "render" }>["params"];
type Request = { method: "status" } | { method: "render"; params: RenderParams };
type Limits = { timeoutMs?: number; signal?: AbortSignal };
type Waiting = { id: number; resolve: (result: unknown) => void; reject: (error: unknown) => void };
type Running = { child: ChildProcess; version: string; socket?: Socket };

const replySchema = z.union([z.strictObject({ id: z.number().nullable(), result: z.unknown() }), z.strictObject({ id: z.number().nullable(), error: z.string() })]);

/**
 * A render cannot be interrupted inside Mitsuba, so a timeout or the caller's signal ends the process; after
 * that, after a crash and after an edit to its scripts, the next request starts a new one.
 */
export class PhysicalWorker {
  #running: Running | null = null;
  #waiting: Waiting | null = null;
  #nextId = 1;
  #queue: Promise<unknown> = Promise.resolve();
  // Unix socket paths are limited to about 100 characters, so it is in the temporary folder.
  readonly #socketPath = join(tmpdir(), `rfy-mitsuba-${process.pid}.sock`);

  /** Which Mitsuba runs, on which variant; starts it if needed. */
  async status(): Promise<WorkerStatus> {
    return workerStatusSchema.parse(await this.#request({ method: "status" }));
  }

  /** Render into `params.outputFolder`. */
  async render(params: RenderParams, limits: Limits = {}): Promise<void> {
    await this.#request({ method: "render", params }, limits);
  }

  /** Let a request that runs finish, then end the process. The next request starts a new one. */
  stop(): Promise<void> {
    return this.#inTurn(async () => {
      const running = this.#running;
      if (!running?.socket || !isAlive(running)) return this.#end();
      running.socket.write(line({ id: this.#nextId++, method: "shutdown" }));
      await this.#end(SHUTDOWN_LIMIT_MS);
    });
  }

  /** End the process at once, for when this one exits. */
  kill() {
    this.#running?.child.kill("SIGKILL");
  }

  #request(request: Request, limits: Limits = {}): Promise<unknown> {
    return this.#inTurn(() => this.#send(request, limits));
  }

  /** Requests wait for each other, so the worker only ever has one. */
  #inTurn<T>(run: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(run);
    this.#queue = result.catch(() => {});
    return result;
  }

  async #send(request: Request, { timeoutMs = RENDER_LIMIT_MS, signal }: Limits): Promise<unknown> {
    signal?.throwIfAborted();
    const socket = await this.#start(signal);
    const id = this.#nextId++;
    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    try {
      return await new Promise((resolve, reject) => {
        this.#waiting = { id, resolve, reject };
        timer = setTimeout(() => reject(timedOut(request.method, timeoutMs)), timeoutMs);
        onAbort = () => reject(signal?.reason);
        signal?.addEventListener("abort", onAbort, { once: true });
        socket.write(line({ id, ...request }));
      });
    } catch (error) {
      // The worker refused the request and is free again, or it is gone, or it is still busy and has to go.
      if (!(error instanceof WorkerRefusal)) await this.#end();
      throw error;
    } finally {
      this.#waiting = null;
      clearTimeout(timer);
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
  }

  /** The socket of a running worker that is up to date; starts one if there is none. */
  async #start(signal: AbortSignal | undefined): Promise<Socket> {
    const variant = chosenVariant();
    const folder = join(findRoot(), "workers/mitsuba");
    const python = join(folder, ".venv/bin/python");
    if (!existsSync(python)) throw new FailureWithReason("The Mitsuba environment is not installed. Run `uv sync --frozen` in workers/mitsuba.", NOT_INSTALLED);
    const version = `${scriptsVersion(folder)} ${variant ?? ""}`;
    if (this.#running?.version === version && this.#running.socket && isAlive(this.#running)) return this.#running.socket;
    await this.#end();

    const log = createWriteStream(join(runDir(), "mitsuba.log"), { flags: "a" });
    log.write(`\n--- worker start ${new Date().toISOString()} ---\n`);
    const child = spawn(python, ["-I", join(folder, "server.py"), "--socket", this.#socketPath, ...(variant ? ["--variant", variant] : [])], {
      cwd: folder, stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH, HOME: process.env.HOME }, // and no keys: it reads files from outside
    });
    const running: Running = { child, version };
    this.#running = running;
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    child.once("error", (error) => this.#lost(running, `could not be started: ${error.message}`));
    child.once("close", (code, stoppedBy) => {
      log.end(`--- worker exit code=${code} signal=${stoppedBy} ---\n`);
      this.#lost(running, `exited (${code ?? stoppedBy})`);
    });
    try {
      running.socket = await this.#connect(running, signal);
      return running.socket;
    } catch (error) {
      await this.#end();
      throw error;
    }
  }

  /** The socket appears once Mitsuba is loaded. */
  async #connect(running: Running, signal: AbortSignal | undefined): Promise<Socket> {
    const deadline = Date.now() + START_LIMIT_MS;
    for (;;) {
      signal?.throwIfAborted();
      if (this.#running !== running) throw new FailureWithReason("The Mitsuba worker stopped while starting. See data/run/mitsuba.log.", STOPPED);
      const socket = await tryConnect(this.#socketPath);
      if (socket) {
        this.#listen(running, socket);
        return socket;
      }
      if (Date.now() > deadline) throw timedOut("start", START_LIMIT_MS);
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  #listen(running: Running, socket: Socket) {
    socket.on("error", () => {}); // "close" follows
    socket.once("close", () => this.#lost(running, "closed its connection"));
    createInterface({ input: socket }).on("line", (line) => this.#answer(line)).on("error", () => {});
  }

  #answer(line: string) {
    let reply: z.infer<typeof replySchema>;
    try {
      reply = replySchema.parse(JSON.parse(line));
    } catch {
      this.#waiting?.reject(new FailureWithReason(`The Mitsuba worker answered something else than JSON: ${line.slice(0, 200)}`, RENDER_FAILED));
      return;
    }
    if (reply.id !== this.#waiting?.id) return;
    if ("error" in reply) this.#waiting.reject(new WorkerRefusal(reply.error, RENDER_FAILED));
    else this.#waiting.resolve(reply.result);
  }

  /** The process is gone or cannot be reached: whoever waits for it is told. */
  #lost(running: Running, how: string) {
    if (this.#running !== running) return;
    if (gone(running.child)) this.#running = null;
    this.#waiting?.reject(new FailureWithReason(`The Mitsuba worker ${how}. See data/run/mitsuba.log.`, STOPPED));
  }

  /** End the process, after `graceMs` when it was told to shut down, and wait until it is gone, so that it writes nothing more. */
  async #end(graceMs = 0) {
    const running = this.#running;
    this.#running = null;
    if (!running) return;
    if (!gone(running.child)) {
      const exit = new Promise<true>((done) => running.child.once("exit", () => done(true)));
      if (!graceMs || !(await within(exit, graceMs))) {
        running.child.kill("SIGKILL");
        await within(exit, EXIT_LIMIT_MS);
      }
    }
    running.socket?.destroy();
  }
}

/** The worker answered that it could not do the request; it goes on running. */
class WorkerRefusal extends FailureWithReason {}

const line = (request: WorkerLine) => `${JSON.stringify(request)}\n`;
const isAlive = ({ child, socket }: Running) => !gone(child) && !socket?.destroyed;
const gone = (child: ChildProcess) => child.pid === undefined || child.exitCode !== null || child.signalCode !== null;

const timedOut = (what: string, ms: number) => new FailureWithReason(
  `The Mitsuba worker did not finish "${what}" within ${ms / 1000} s and was stopped.`,
  "Making the image took too long, so it was stopped. Try again, or with fewer details in the model.",
);

/** Whether a promise resolves within a time. */
async function within(promise: Promise<true>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<false>((done) => { timer = setTimeout(() => done(false), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

function tryConnect(path: string): Promise<Socket | null> {
  return new Promise((done) => {
    const socket = connect(path);
    socket.once("connect", () => done(socket));
    socket.once("error", () => done(null));
  });
}

/** RENDERISM_MITSUBA_VARIANT, when it is set; the worker then tries no other. */
function chosenVariant(): string | undefined {
  const name = process.env.RENDERISM_MITSUBA_VARIANT?.trim();
  if (!name || VARIANTS.includes(name)) return name || undefined;
  throw new FailureWithReason(
    `RENDERISM_MITSUBA_VARIANT is "${name}", which is not a known variant. Use one of ${VARIANTS.join(", ")}, or remove it.`,
    "A setting of this computer for making images is wrong, so nothing was rendered. Whoever set up the app has to correct it.",
  );
}

/** Changes with every edit to the worker's scripts: a process has read them once, when it started. */
const scriptsVersion = (folder: string) => readdirSync(folder).filter((name) => name.endsWith(".py")).sort()
  .map((name) => `${name}:${statSync(join(folder, name)).mtimeMs}`).join(" ");

// One worker per process, also across Next.js dev reloads.
declare global {
  var __renderismMitsuba: PhysicalWorker | undefined;
}

export function physicalWorker(): PhysicalWorker {
  if (!globalThis.__renderismMitsuba) {
    const worker = new PhysicalWorker();
    globalThis.__renderismMitsuba = worker;
    process.once("exit", () => worker.kill());
  }
  return globalThis.__renderismMitsuba;
}
