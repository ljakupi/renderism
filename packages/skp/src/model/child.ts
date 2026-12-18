// The process that reads a SketchUp file's geometry, started by run.ts. It is sent one task, answers with
// what was read or why it was refused, and ends.
import { readFile } from "node:fs/promises";
import { reasonOf } from "@renderism/core";
import { readSkpScene } from "../scene/read.ts";
import { readModel } from "./read.ts";
import { taskSchema, type Outcome } from "./task.ts";

if (!process.send) throw new Error("this script is started by the app, which sends it a task");

async function outcome(message: unknown): Promise<Outcome> {
  try {
    const task = taskSchema.parse(message);
    const bytes = await readFile(task.file);
    if (task.output === "model") return { done: await readModel(bytes, task.outDir, task.limits) };
    await readSkpScene(bytes, task);
    return { done: null };
  } catch (error) {
    return { refused: { message: error instanceof Error ? error.message : String(error), reason: reasonOf(error) ?? null } };
  }
}
process.once("message", async (message) => process.send?.(await outcome(message), () => process.disconnect()));
