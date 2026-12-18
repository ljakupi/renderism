// Starts the process that reads a SketchUp file's geometry, and holds it to a time and an amount of
// memory: the file comes from outside, and a large or malicious one must not take the app down.
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { FailureWithReason, findRoot } from "@renderism/core";
import { tooLarge, unreadableGeometry } from "../refusals.ts";
import { summarySchema, type ModelSummary, type ReadLimits } from "./format.ts";
import { outcomeSchema, type Task } from "./task.ts";

/** The sample house (4.9 MB) takes about 2 s and 600 MB. */
const MAX_MINUTES = 5;
/** What the process may fill with objects. Buffers come on top; they are held down by the limit on what a file unpacks to (read.ts). */
const MAX_HEAP_MB = 4096;

/** Read the .skp at `file` and write the model into `outDir` (format.ts), in a process of its own. */
export async function readSkpModel(file: string, outDir: string, { signal, limits = {} }: { signal?: AbortSignal; limits?: ReadLimits } = {}): Promise<ModelSummary> {
  return summarySchema.parse(await runReader(file, { output: "model", outDir, limits }, signal));
}

/** Read the .skp at `file` as a task says, in a process of its own; resolves with its answer once its last file is written. */
export function runReader(file: string, task: Task, signal?: AbortSignal): Promise<unknown> {
  return new Promise((done, failed) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${MAX_HEAP_MB}`, resolve(findRoot(), "packages/skp/src/model/child.ts"), file], {
      stdio: ["ignore", "ignore", "pipe", "ipc"],
      env: { NODE_ENV: process.env.NODE_ENV }, // and no keys: it reads a file from outside
      timeout: MAX_MINUTES * 60_000, killSignal: "SIGKILL", signal,
    });
    // Sent, not given on the command line, which every program of the machine can see: it can hold the location.
    child.send(task, () => {}); // a process that did not start, or has ended, is told of below
    let message: unknown;
    let stderr = "";
    let failure: Error | undefined;
    child.on("message", (received) => (message = received));
    child.stderr!.on("data", (chunk: Buffer) => (stderr = (stderr + chunk).slice(-2000)));
    child.once("error", (error) => (failure = error)); // not started, or stopped by `signal`
    // Only now has the process written its last file.
    child.once("close", (code, stoppedBy) => {
      if (failure) return failed(failure);
      const { data: outcome } = outcomeSchema.safeParse(message);
      if (outcome && "done" in outcome) return done(outcome.done);
      if (outcome) {
        const { message: error, reason } = outcome.refused;
        return failed(reason ? new FailureWithReason(error, reason) : unreadableGeometry(error));
      }
      if (stoppedBy) return failed(tooLarge(`reading its geometry was stopped (${stoppedBy}): it took more than ${MAX_MINUTES} minutes or ${MAX_HEAP_MB} MB`));
      failed(unreadableGeometry(`the reader ended with code ${code}: ${stderr.trim()}`));
    });
  });
}
