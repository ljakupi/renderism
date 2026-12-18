// What the tests of issue #152 (SketchUp files into the scene contract) share: reading a published scene
// folder back (scene.json, scene.bin, import.json) and placing its meshes in the world. The packages are
// only imported when a helper is called, so RENDERISM_DATA_DIR is set first and a missing export fails a test.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const NO_MATERIAL = 0xffffffff;
/**
 * The limit of a test that imports files. It only ends a test that hangs: each import starts a process, which
 * takes a second on a quiet machine and has taken half a minute on one with other work (a load of 200 on 8 cores).
 */
export const PATIENT = { timeout: 1_800_000 };
export const SENTENCE = /^[A-Z].{14,}[.!]$/s;

/** A data folder of its own, set before @renderism/core is imported. */
export function temporaryData(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), `renderism-${prefix}-`));
  process.env.RENDERISM_DATA_DIR = join(dir, "data");
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

const REPO = resolve(import.meta.dirname, "../../../..");
export const SKPPY_PYTHON = process.env.RENDERISM_SKPPY_PYTHON ?? join(REPO, "workers/skp-metadata/.venv/bin/python");
/** Options of a test that needs skppy: skipped, with the reason, where its environment is not installed. */
export const WITH_SKPPY = {
  ...PATIENT,
  skip: !existsSync(SKPPY_PYTHON) && `the skppy environment is not installed at ${SKPPY_PYTHON}: run \`uv sync --frozen\` in workers/skp-metadata`,
};

/** Add the file to a new project, import it with the job scene.import, and read the published folder back. */
export async function imported(bytes: Uint8Array): Promise<Folder> {
  const core = await import("@renderism/core");
  const skp = await import("../../src/index.ts");
  const scene = await import("../../../scene/src/index.ts");
  skp.registerSkpJobs();
  scene.registerSceneJobs();
  const { id } = core.createProject({ title: "Small file" });
  const job = scene.startSceneImport(core.saveInput(id, { filename: "model.skp", mime: "", bytes }));
  assert.ok(job, "adding the .skp starts scene.import: a reader for .skp is registered");
  const done = await core.waitForJob(job.id);
  assert.equal(done.status, "succeeded", `${done.error} / ${done.reason}`);
  return readFolder(core.resolveInProject(id, `scenes/${String(core.listArtifactsOfKind(id, "scene_revision")[0]?.meta.sceneRevision)}`));
}

type Range = { offset: number; length: number };
export type SceneMesh = {
  id: string; name: string; vertices: number; triangles: number;
  buffers: { positions: Range; normals?: Range; uvs: Range; indices: Range; material: Range; side: Range; sourceFace: Range };
};
export type SceneOccurrence = { id: string; sourcePath: string; name: string; parent: number | null; matrix: number[]; mesh: number | null; layer: string | null; hidden: boolean };
export type SceneFinding = { code: string; severity: "hold" | "warn" | "info"; message: string; views: string[] | "all"; resolve: string };
export type SceneView = {
  id: string; name: string;
  camera: { position: number[]; target: number[]; up: number[]; projection: string; fovDeg?: number; fovAxis?: string; aspect: number[] | null };
  hiddenLayers: string[]; hiddenOccurrences: string[]; sectionPlanes: unknown[];
};
export type SceneMaterial = {
  id: string; name: string; sourceId: string; color: number[]; opacity: number;
  texture: { file: string; repeatM: [number, number] | null; tint: number[] | null } | null;
  pbr: { roughness?: number; metallic?: number; normalMap?: string } | null;
};
export type SceneJsonOf152 = {
  source: { product: string; format: string; fileSha256: string; filename: string };
  units: { sourceUnit: string };
  materials: SceneMaterial[];
  meshes: SceneMesh[];
  occurrences: SceneOccurrence[];
  layers: { name: string; hidden: boolean }[];
  views: SceneView[];
  sun: unknown;
  site: unknown;
  capabilities: Record<string, string>;
  findings: SceneFinding[];
};
export type ImportJson = {
  sceneRevision: string;
  adapter: { id: string; version: string };
  counts: Record<string, number>;
  boundsM: [number[], number[]];
  skipped: { what: string; count: number; why: string }[];
  timings: unknown;
  peakMemoryMb: unknown;
  findings: SceneFinding[];
  [more: string]: unknown;
};

/** A scene folder as it was written: the parsed JSON files and the bytes of scene.bin. */
export function readFolder(folder: string) {
  const json = JSON.parse(readFileSync(join(folder, "scene.json"), "utf8")) as SceneJsonOf152;
  const record = JSON.parse(readFileSync(join(folder, "import.json"), "utf8")) as ImportJson;
  const bin = readFileSync(join(folder, "scene.bin"));
  return { folder, json, record, bin, findings: [...json.findings, ...record.findings] };
}
export type Folder = ReturnType<typeof readFolder>;

/** One mesh's elements, read from scene.bin. */
export function meshData(bin: Buffer, mesh: SceneMesh) {
  const bytes = (range: Range) => {
    const copy = new Uint8Array(range.length);
    copy.set(bin.subarray(range.offset, range.offset + range.length));
    return copy.buffer;
  };
  const { buffers } = mesh;
  return {
    positions: new Float32Array(bytes(buffers.positions)),
    normals: buffers.normals ? new Float32Array(bytes(buffers.normals)) : null,
    uvs: new Float32Array(bytes(buffers.uvs)),
    indices: new Uint32Array(bytes(buffers.indices)),
    material: new Uint32Array(bytes(buffers.material)),
    side: new Uint8Array(bytes(buffers.side)),
    sourceFace: new Uint32Array(bytes(buffers.sourceFace)),
  };
}

/** The product of two row-major 4 × 4 matrices: `b` first, then `a`. */
function multiply(a: number[], b: number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) out[r * 4 + c]! += a[r * 4 + k]! * b[k * 4 + c]!;
  return out;
}

/** Each occurrence's matrix in the world (a parent comes before its children). */
export function worldMatrices(occurrences: SceneOccurrence[]): number[][] {
  const world: number[][] = [];
  for (const occurrence of occurrences) world.push(occurrence.parent === null ? occurrence.matrix : multiply(world[occurrence.parent]!, occurrence.matrix));
  return world;
}

export const apply = (m: number[], [x, y, z]: number[]) =>
  [0, 1, 2].map((row) => m[row * 4]! * x! + m[row * 4 + 1]! * y! + m[row * 4 + 2]! * z! + m[row * 4 + 3]!);

/** The box around everything placed under occurrence `top` (itself included), or under all of them. */
export function worldBox(folder: Folder, top?: number): [number[], number[]] {
  const { json, bin } = folder;
  const world = worldMatrices(json.occurrences);
  const under = (i: number) => {
    if (top === undefined) return true;
    for (let at: number | null = i; at !== null; at = json.occurrences[at]!.parent) if (at === top) return true;
    return false;
  };
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  json.occurrences.forEach((occurrence, i) => {
    if (occurrence.mesh === null || !under(i)) return;
    const { positions } = meshData(bin, json.meshes[occurrence.mesh]!);
    for (let v = 0; v < positions.length; v += 3) {
      const point = apply(world[i]!, [positions[v]!, positions[v + 1]!, positions[v + 2]!]);
      for (let axis = 0; axis < 3; axis++) {
        min[axis] = Math.min(min[axis]!, point[axis]!);
        max[axis] = Math.max(max[axis]!, point[axis]!);
      }
    }
  });
  return [min, max];
}

/**
 * Whether a view shows anything between `x` and `x` + 1 m, for who reads scene.json: in an occurrence that is
 * not hidden, in the model or in the view, by itself, by its layer or by what it is in.
 */
export function showsAt({ json, bin }: Folder, viewName: string, x: number): boolean {
  const view = json.views.find(({ name }) => name === viewName);
  assert.ok(view, `the view "${viewName}"`);
  const world = worldMatrices(json.occurrences);
  const shown: boolean[] = [];
  for (const { id, parent, hidden, layer } of json.occurrences) {
    shown.push((parent === null || shown[parent]!) && !hidden && !view.hiddenOccurrences.includes(id) && !view.hiddenLayers.includes(layer ?? ""));
  }
  return json.occurrences.some(({ mesh }, i) => {
    if (mesh === null || !shown[i]) return false;
    const { positions, indices } = meshData(bin, json.meshes[mesh]!);
    return indices.some((vertex) => {
      const [at] = apply(world[i]!, [...positions.subarray(vertex * 3, vertex * 3 + 3)]);
      return at! > x - 0.01 && at! < x + 1.01;
    });
  });
}

export const near = (actual: number, expected: number, tolerance: number, what: string) =>
  { if (!(Math.abs(actual - expected) <= tolerance)) throw new Error(`${what}: ${actual}, expected ${expected} ± ${tolerance}`); };
export const allNear = (actual: readonly number[], expected: readonly number[], tolerance: number, what: string) => {
  if (actual.length !== expected.length) throw new Error(`${what}: ${actual.length} values, expected ${expected.length}`);
  actual.forEach((value, i) => near(value, expected[i]!, tolerance, `${what} [${i}]`));
};

/** A small random number generator with a fixed seed (mulberry32), so a failure can be repeated. */
export function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
