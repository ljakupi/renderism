import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, statSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { findRoot, runDir } from "@renderism/core";

export const blenderBin = () => process.env.BLENDER_BIN || "/Applications/Blender.app/Contents/MacOS/Blender";

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

/**
 * One long-lived headless Blender, reached over a Unix socket. Requests run one at a
 * time. If Blender crashes or a request times out, the process is replaced on the
 * next request.
 */
export class BlenderWorker {
  private child: ChildProcess | null = null;
  private socket: Socket | null = null;
  private starting: Promise<void> | null = null;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private queue: Promise<unknown> = Promise.resolve();
  private buffer = "";
  // Unix socket paths are limited to ~100 characters, so keep it in the temp folder.
  private socketPath = join(tmpdir(), `rfy-blender-${process.pid}.sock`);
  private script = resolve(findRoot(), "packages/blender/worker/server.py");
  private scriptVersion = 0;

  get running() {
    return this.child !== null && this.child.exitCode === null && this.socket !== null;
  }

  private start(): Promise<void> {
    // The worker script is loaded once per Blender process: pick up an edited script by starting a new one.
    if (this.running && statSync(this.script).mtimeMs !== this.scriptVersion) this.dispose();
    if (this.running) return Promise.resolve();
    return (this.starting ??= this.spawn().finally(() => (this.starting = null)));
  }

  private async spawn() {
    this.dispose();
    const bin = blenderBin();
    if (!existsSync(bin)) throw new Error(`Blender not found at ${bin}. Set BLENDER_BIN in .env.local.`);
    const script = this.script;
    this.scriptVersion = statSync(script).mtimeMs;
    const log = createWriteStream(join(runDir(), "blender.log"), { flags: "a" });
    log.write(`\n--- worker start ${new Date().toISOString()} ---\n`);
    const child = spawn(bin, ["-b", "--factory-startup", "--python-exit-code", "1", "--python", script, "--", "--socket", this.socketPath], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    child.stdout!.pipe(log, { end: false });
    child.stderr!.pipe(log, { end: false });
    child.once("exit", (code, signal) => {
      log.end(`--- worker exit code=${code} signal=${signal} ---\n`);
      if (this.child === child) this.fail(new Error(`Blender exited (code ${code ?? signal}). See data/run/blender.log.`));
    });

    const deadline = Date.now() + 90_000;
    for (;;) {
      if (child.exitCode !== null) throw new Error("Blender exited while starting. See data/run/blender.log.");
      const socket = await this.tryConnect();
      if (socket) {
        this.attach(socket);
        return;
      }
      if (Date.now() > deadline) {
        this.dispose();
        throw new Error("Blender did not start within 90 seconds.");
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  private tryConnect(): Promise<Socket | null> {
    if (!existsSync(this.socketPath)) return Promise.resolve(null);
    return new Promise((done) => {
      const socket = connect(this.socketPath);
      socket.once("connect", () => done(socket));
      socket.once("error", () => done(null));
    });
  }

  private attach(socket: Socket) {
    this.socket = socket;
    this.buffer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      this.buffer += chunk;
      let index: number;
      while ((index = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, index);
        this.buffer = this.buffer.slice(index + 1);
        if (!line.trim()) continue;
        const reply = JSON.parse(line) as { id: number; result?: unknown; error?: string };
        const waiter = this.pending.get(reply.id);
        if (!waiter) continue;
        this.pending.delete(reply.id);
        clearTimeout(waiter.timer);
        if (reply.error !== undefined) waiter.reject(new Error(reply.error));
        else waiter.resolve(reply.result);
      }
    });
    socket.on("error", () => {});
    socket.on("close", () => {
      if (this.socket === socket) this.fail(new Error("Lost the connection to Blender."));
    });
  }

  private fail(error: Error) {
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.pending.clear();
    this.dispose();
  }

  private dispose() {
    this.socket?.destroy();
    this.socket = null;
    if (this.child && this.child.exitCode === null) this.child.kill("SIGKILL");
    this.child = null;
  }

  /** Send one request; requests are queued so Blender only ever handles one. */
  request<T = any>(method: string, params: Record<string, unknown> = {}, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<T> {
    const run = async (): Promise<T> => {
      if (options.signal?.aborted) throw new Error("canceled");
      await this.start();
      const id = this.nextId++;
      const timeoutMs = options.timeoutMs ?? 120_000;
      return new Promise<T>((resolvePromise, reject) => {
        const timer = setTimeout(() => {
          // A stuck Blender cannot be interrupted from outside: replace it.
          this.fail(new Error(`Blender did not answer "${method}" within ${Math.round(timeoutMs / 1000)} s; the worker was restarted.`));
        }, timeoutMs);
        this.pending.set(id, { resolve: resolvePromise, reject, timer });
        options.signal?.addEventListener("abort", () => {
          if (this.pending.has(id)) this.fail(new Error("canceled"));
        }, { once: true });
        this.socket!.write(JSON.stringify({ id, method, params }) + "\n");
      });
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => {});
    return result;
  }

  async stop() {
    if (!this.running) return this.dispose();
    await this.request("shutdown", {}, { timeoutMs: 5000 }).catch(() => {});
    this.dispose();
  }
}

/** The app's single worker, also across Next.js dev reloads. */
export function blenderWorker(): BlenderWorker {
  const g = globalThis as any;
  if (!g.__renderismBlender) {
    g.__renderismBlender = new BlenderWorker();
    process.once("exit", () => g.__renderismBlender?.["dispose"]());
  }
  return g.__renderismBlender;
}
