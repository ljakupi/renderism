// What the process that reads a SketchUp file is asked to do, and what it answers.
import { z } from "zod";
import { fileSettingsSchema } from "../scene/settings.ts";
import { readLimitsSchema } from "./format.ts";

export const taskSchema = z.discriminatedUnion("output", [
  /** The model for Blender (format.ts). Answered with its summary. */
  z.object({ output: z.literal("model"), file: z.string(), outDir: z.string(), limits: readLimitsSchema }),
  /** A scene of the model route (../scene/read.ts). Answered with null. */
  z.object({
    output: z.literal("scene"), file: z.string(), outDir: z.string(),
    /** What skppy read of the file; null when it could not. */
    fileSettings: fileSettingsSchema.nullable(),
    /** The settings of the reader, which are part of the scene revision. */
    adapterSettings: z.record(z.string(), z.unknown()),
    /** When the import began, in milliseconds since 1970. */
    startedAt: z.number(),
  }),
]);
export type Task = z.infer<typeof taskSchema>;
export type SceneTask = Extract<Task, { output: "scene" }>;

export const outcomeSchema = z.union([
  z.object({ done: z.unknown() }),
  z.object({ refused: z.object({ message: z.string(), reason: z.string().nullable() }) }),
]);
export type Outcome = z.infer<typeof outcomeSchema>;
