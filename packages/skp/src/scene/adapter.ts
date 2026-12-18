// The reader of SketchUp files for the model route: it turns a .skp into a scene revision (docs/skp-reader.md).
import { readFile } from "node:fs/promises";
import type { SceneAdapter } from "@renderism/scene";
import { openSkp } from "../model/read.ts";
import { runReader } from "../model/run.ts";
import { ADAPTER } from "./record.ts";
import { readFileSettings, skppyVersion } from "./settings.ts";

export const sketchUpAdapter: SceneAdapter = {
  ...ADAPTER,
  /** With skppy the scene says more, so a file read without it is read anew once skppy is installed. */
  get settings() {
    return { skppy: skppyVersion() };
  },
  extensions: [".skp"],
  formats: ["skp"],
  available: () => ({ ok: true }),
  async extract(file, folder, { signal, progress }) {
    const startedAt = Date.now();
    const adapterSettings = sketchUpAdapter.settings;
    // What is no SketchUp file or unpacks to too much is refused before skppy, which has no such limit, opens it.
    await openSkp(await readFile(file, { signal }));
    const fileSettings = await readFileSettings(file, signal);
    progress(0.2);
    await runReader({ output: "scene", file, outDir: folder, fileSettings, adapterSettings, startedAt }, signal);
  },
};
