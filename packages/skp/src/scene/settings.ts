// The settings of a SketchUp file that OpenSKP does not read, through skppy (docs/skp-reader.md). It runs in a
// Python environment of its own (workers/skp-metadata, installed with `uv sync --frozen`), which need not be
// there: an import without it goes on and says what it could not read.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { findRoot } from "@renderism/core";
import { z } from "zod";

/** The version in workers/skp-metadata/uv.lock. */
const SKPPY_VERSION = "0.10.0";
/** The sample house takes a second. */
const MAX_MS = 60_000;
const MAX_OUTPUT_BYTES = 64 * 1024;

const vec3 = z.tuple([z.number(), z.number(), z.number()]);
/** The sun settings, every field named as skppy names it; one it does not give is not there. */
export const sunSettingsSchema = z.object({
  /** Seconds since 1970, of the time on the clock at the place. */
  time: z.number().int().optional(),
  daylight_savings: z.boolean().optional(),
  /** The hours the place is ahead of UTC. */
  timezone_offset: z.number().optional(),
  /** Towards north, in the model's axes. */
  north_direction: vec3.optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

const savedSceneSchema = z.object({
  name: z.string().optional(),
  fov_is_height: z.boolean().nullish(),
  /** The active cuts through the whole model: a, b, c, d of ax + by + cz + d = 0, in inches. */
  section_planes: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).optional(),
  /** How many more cuts are active: inside a group, where they cut that group only, or not found in the file. */
  other_section_planes: z.number().int().nonnegative().optional(),
});
export type SavedSceneSettings = z.infer<typeof savedSceneSchema>;

export const fileSettingsSchema = z.object({
  shadow_info: sunSettingsSchema.nullish(),
  /** In the order of the file. */
  scenes: z.array(savedSceneSchema).optional(),
});
export type FileSettings = z.infer<typeof fileSettingsSchema>;

const python = () => process.env.RENDERISM_SKPPY_PYTHON ?? resolve(findRoot(), "workers/skp-metadata/.venv/bin/python");

/** The version of skppy that reads the settings here; null when its environment is not installed. */
export const skppyVersion = (): string | null => (existsSync(python()) ? SKPPY_VERSION : null);

/** Read the settings of the .skp at `file`; null when skppy is not installed, or cannot read them. */
export async function readFileSettings(file: string, signal: AbortSignal): Promise<FileSettings | null> {
  if (!skppyVersion()) return null;
  try {
    const { stdout } = await promisify(execFile)(python(), ["-I", "-B", resolve(findRoot(), "workers/skp-metadata/read_settings.py"), file], {
      env: { NODE_ENV: process.env.NODE_ENV }, // no keys: it reads a file from outside
      timeout: MAX_MS, maxBuffer: MAX_OUTPUT_BYTES, killSignal: "SIGKILL", signal,
    });
    return fileSettingsSchema.parse(JSON.parse(stdout));
  } catch (error) {
    signal.throwIfAborted();
    console.error("The sun settings of a SketchUp file could not be read:", error instanceof Error ? error.message : error);
    return null;
  }
}
