// What the tests of issue #32 share. Importing this file does not import the package under test.
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The record of an import, as its JSON file has it (the contract is in skp-import.test.ts). */
export type ImportRecord = {
  source: string;
  counts: { objects: number; materials: number; cameras: number };
  cameras: { name: string; object: string; projection: string; fovDeg?: number; heightM?: number; hiddenTags: string[] }[];
  skipped: { what: string; count: number; why: string }[];
};

export const HOUSE = fileURLToPath(new URL("../../../../evals/fixtures/modern-house/modern-house-furnished.skp", import.meta.url));
/** Small files made by fixtures/make-small-models.mjs, which says what is in them. */
export const smallModel = (name: "garden-room" | "one-box") => readFileSync(new URL(`../fixtures/${name}.skp`, import.meta.url));

// sharp is a dependency of @renderism/render; this package does not depend on it.
export const sharp: any = createRequire(new URL("../../../render/package.json", import.meta.url))("sharp");

/** A data folder of its own, set before @renderism/core is imported. The name is short for the worker's socket (see worker.test.ts). */
export function temporaryData(): { dir: string; remove(): void } {
  const dir = mkdtempSync(join(tmpdir(), "rfi-"));
  process.env.RENDERISM_DATA_DIR = join(dir, "data");
  process.env.TMPDIR = dir;
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) };
}

/**
 * Stop Blender and wait until its process is gone, so that the next request starts a new one. Asked at
 * once, the worker now and then reaches the one that is just ending, and loses the connection.
 */
export async function stopBlender(worker: { request(method: string): Promise<{ pid: number }>; stop(): Promise<void> }) {
  const { pid } = await worker.request("ping");
  await worker.stop();
  const runs = () => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  while (runs()) await new Promise((done) => setTimeout(done, 20));
}

/**
 * What the scripts below have at hand. `corners(o)` are the vertices of a mesh object in the model's
 * own space, in metres; `below(o)` is the object with everything that hangs under it.
 */
export const PROBE = `
import json
bpy.context.view_layer.update()
def corners(o):
    return [o.matrix_world @ v.co for v in o.data.vertices] if o.type == "MESH" else []
def below(o):
    return [o, *o.children_recursive]
def box(objects):
    points = [p for o in objects for p in corners(o)]
    return [[f(p[i] for p in points) for i in range(3)] for f in (min, max)] if points else None
def base(name):
    head, dot, tail = name.rpartition(".")
    return head if dot and tail.isdigit() else name
`;

/** How alike the outlines of two pictures are, from -1 to 1, at \`size\` pixels; \`shift\` moves the second one sideways and down first. */
export async function outlineMatch(a: Buffer, b: Buffer, size = 256, shift: [number, number] = [0, 0]): Promise<number> {
  const outline = async (image: Buffer) => {
    const grey = await sharp(image).removeAlpha().resize(size, size, { fit: "fill" }).greyscale().blur(1).raw().toBuffer();
    return (x: number, y: number) => {
      const at = (dx: number, dy: number) => grey[(y + dy) * size + x + dx]!;
      return Math.hypot(at(1, 0) - at(-1, 0), at(0, 1) - at(0, -1));
    };
  };
  const [first, second] = [await outline(a), await outline(b)];
  const pairs: [number, number][] = [];
  for (let y = 8; y < size - 8; y++) for (let x = 8; x < size - 8; x++) pairs.push([first(x, y), second(x - shift[0], y - shift[1])]);
  const mean = (i: 0 | 1) => pairs.reduce((sum, pair) => sum + pair[i], 0) / pairs.length;
  const [m, n] = [mean(0), mean(1)];
  let [both, one, other] = [0, 0, 0];
  for (const [p, q] of pairs) {
    both += (p - m) * (q - n);
    one += (p - m) ** 2;
    other += (q - n) ** 2;
  }
  return both / Math.sqrt(one * other);
}
