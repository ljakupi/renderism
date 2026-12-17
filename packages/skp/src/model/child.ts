// The process that reads a SketchUp file's geometry: `node child.ts <file.skp> <folder> [limits as JSON]`, started by
// run.ts, which is told what was read or why it was refused, and then left.
import { readFile } from "node:fs/promises";
import { reasonOf } from "@renderism/core";
import { readLimitsSchema } from "./format.ts";
import { readModel } from "./read.ts";
import type { Outcome } from "./run.ts";

const [file, outDir, limits = "{}"] = process.argv.slice(2);
if (!file || !outDir || !process.send) throw new Error("this script is started by the app, with a file and a folder");

async function outcome(file: string, outDir: string): Promise<Outcome> {
  try {
    return { summary: await readModel(await readFile(file), outDir, readLimitsSchema.parse(JSON.parse(limits))) };
  } catch (error) {
    return { refused: { message: error instanceof Error ? error.message : String(error), reason: reasonOf(error) ?? null } };
  }
}
process.send(await outcome(file, outDir), () => process.disconnect());
