// The process that reads a SketchUp file's geometry, started by run.ts. It is given the file, is
// sent one task, answers with what was read or why it was refused, and ends.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { reasonOf } from "@renderism/core";
import { readSkpScene } from "../scene/read.ts";
import { readModel } from "./read.ts";
import { taskSchema, type Outcome } from "./task.ts";

const file = process.argv[2];
if (!file || !process.send) throw new Error("this script is started by the app, with a file, and sent a task");

async function outcome(file: string, message: unknown): Promise<Outcome> {
  try {
    const task = taskSchema.parse(message);
    const bytes = await readFile(file);
    if (task.output === "model") return { done: await readModel(bytes, task.outDir, task.limits) };
    await readSkpScene(bytes, basename(file), task);
    return { done: null };
  } catch (error) {
    return { refused: { message: error instanceof Error ? error.message : String(error), reason: reasonOf(error) ?? null } };
  }
}
process.once("message", async (message) => process.send?.(await outcome(file, message), () => process.disconnect()));
