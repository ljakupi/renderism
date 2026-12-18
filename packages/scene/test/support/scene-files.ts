// Fixtures for the scene contract (#150): scene folders written byte by byte, so that a test can break
// exactly one thing in them, and mock adapters that a test registers in place of the SketchUp and FBX
// readers. Nothing here imports the package under test: what a mock needs from it is passed in.
import { createHash } from "node:crypto";
import { closeSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Scene, SniffedFormat } from "../../src/index.ts";

/** scene.json as a reader writes it. */
export type SceneJson = Scene;
export type SceneFiles = { json: SceneJson; bin: Buffer };

export const NO_MATERIAL = 0xffffffff;
export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A temporary data folder, set before @renderism/core is imported. */
export function temporaryData() {
  const dir = mkdtempSync(join(tmpdir(), "renderism-scene-"));
  process.env.RENDERISM_DATA_DIR = dir;
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

export const temporaryFolder = () => mkdtempSync(join(tmpdir(), "renderism-scene-folder-"));

// ---------------------------------------------------------------------------------------------
// Scene folders

export type MeshSpec = {
  name: string;
  positions: number[]; // xyz per vertex, metres, Z up
  indices: number[]; // three per triangle
  material: number[]; // one per triangle
  side: number[]; // one per triangle
};
export type OccurrenceSpec = { name: string; parent: number | null; matrix: number[]; mesh: number | null };
export type SceneSpec = {
  meshes: MeshSpec[];
  occurrences: OccurrenceSpec[];
  materialCount?: number;
  units?: { sourceUnit: string; sourceUpAxis: "x" | "y" | "z" };
  source?: { product: "sketchup" | "archicad"; format: "skp" | "fbx"; fileSha256: string; filename: string };
};

/** The unit cube [0,1]³ in metres, Z up: 8 corners, 12 triangles, both sides used, one triangle without a material. */
export function cubeMesh(): MeshSpec {
  const positions = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1];
  const indices = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  const material = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, NO_MATERIAL];
  const side = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1];
  return { name: "Cube", positions, indices, material, side };
}

const pad4 = (n: number) => (n + 3) & ~3;

/**
 * scene.json and scene.bin for `spec`, every field of version 1 filled. Buffers are laid out one after
 * the other, each at an offset aligned to 4 bytes; the `side` buffer of the last mesh ends the file.
 */
export function buildScene(spec: SceneSpec): SceneFiles {
  const parts: Buffer[] = [];
  let size = 0;
  const place = (bytes: Buffer) => {
    const offset = pad4(size);
    if (offset > size) parts.push(Buffer.alloc(offset - size));
    parts.push(bytes);
    size = offset + bytes.length;
    return { offset, length: bytes.length };
  };
  const f32 = (values: number[]) => Buffer.from(new Float32Array(values).buffer);
  const u32 = (values: number[]) => Buffer.from(new Uint32Array(values).buffer);
  const meshes = spec.meshes.map((mesh, i) => {
    const vertices = mesh.positions.length / 3;
    const triangles = mesh.indices.length / 3;
    return {
      id: `mesh-${i}`, name: mesh.name, vertices, triangles,
      buffers: {
        positions: place(f32(mesh.positions)),
        uvs: place(f32(new Array(vertices * 2).fill(0))),
        indices: place(u32(mesh.indices)),
        material: place(u32(mesh.material)),
        sourceFace: place(u32(Array.from({ length: triangles }, (_, t) => t))),
        side: place(Buffer.from(Uint8Array.from(mesh.side))),
      },
    };
  });
  const materialCount = spec.materialCount ?? 1;
  const json: SceneJson = {
    version: 1,
    source: { formatVersion: "26.2.0", exporter: null, ...(spec.source ?? { product: "sketchup", format: "skp", fileSha256: "0".repeat(64), filename: "cube.skp" }) },
    units: { metresPerUnit: 1, upAxis: "z", ...(spec.units ?? { sourceUnit: "m", sourceUpAxis: "z" }) },
    materials: Array.from({ length: materialCount }, (_, i) => ({
      id: `material-${i}`, name: `Brick ${i}`, sourceId: `${i}`, color: [180, 90, 60], opacity: 1, texture: null, pbr: null, provenance: "source",
    })),
    meshes,
    occurrences: spec.occurrences.map((o, i) => ({ id: `occurrence-${i}`, sourcePath: `/${o.name}`, name: o.name, parent: o.parent, matrix: o.matrix, mesh: o.mesh, layer: null, hidden: false })),
    layers: [{ name: "Untagged", hidden: false }],
    views: [{
      id: "view-0", name: "Street",
      camera: { position: [5, -8, 1.6], target: [0.5, 0.5, 0.5], up: [0, 0, 1], projection: "perspective", fovDeg: 50, fovAxis: "horizontal", shift: null, aspect: [16, 9] },
      hiddenLayers: [], hiddenOccurrences: [], sectionPlanes: [],
    }],
    sun: null,
    site: null,
    lights: [],
    capabilities: {
      layers: "read", savedViews: "read", sun: "not-in-source", site: "not-in-source", sides: "read",
      smoothing: "unsupported-by-reader", sectionPlanes: "read", lights: "not-in-source", textures: "read",
    },
    findings: [],
  };
  return { json, bin: Buffer.concat(parts) };
}

/** The import record that goes with a scene. */
export function importRecord(json: SceneJson, adapter: { id: string; version: string; settings: Record<string, unknown> }, sceneRevision: string) {
  return {
    sceneRevision,
    adapter: { id: adapter.id, version: adapter.version, settings: adapter.settings },
    counts: {
      occurrences: json.occurrences.length, meshes: json.meshes.length,
      triangles: json.meshes.reduce((n, m) => n + m.triangles, 0),
      placedTriangles: json.occurrences.reduce((n, o) => n + (o.mesh === null ? 0 : json.meshes[o.mesh]?.triangles ?? 0), 0),
      materials: json.materials.length, texturedMaterials: 0, layers: json.layers.length, views: json.views.length,
    },
    boundsM: [[0, 0, 0], [1, 1, 1]],
    skipped: [],
    timings: { readMs: 1, totalMs: 2 },
    peakMemoryMb: null,
    findings: [],
  };
}

/** Write a scene folder: scene.json, scene.bin and textures/ (import.json too when a record is given). */
export function writeSceneFolder(folder: string, scene: SceneFiles, record?: unknown) {
  mkdirSync(join(folder, "textures"), { recursive: true });
  writeFileSync(join(folder, "scene.json"), JSON.stringify(scene.json, null, 2));
  writeFileSync(join(folder, "scene.bin"), scene.bin);
  if (record !== undefined) writeFileSync(join(folder, "import.json"), JSON.stringify(record, null, 2));
}

/** A valid scene: the cube, placed once. */
export const cubeScene = () => buildScene({ meshes: [cubeMesh()], occurrences: [{ name: "Cube", parent: null, matrix: IDENTITY, mesh: 0 }] });

/**
 * The six ways a scene's buffers can be broken that #150 names, each applied to a valid cube scene.
 * `readScene` refuses each with the code `buffer-invalid`.
 */
export const BROKEN: Record<string, () => SceneFiles> = {
  "a scene.bin cut short by 1 byte": () => {
    const scene = cubeScene();
    return { json: scene.json, bin: scene.bin.subarray(0, scene.bin.length - 1) };
  },
  "an index equal to vertices": () => {
    const mesh = cubeMesh();
    mesh.indices[mesh.indices.length - 1] = mesh.positions.length / 3;
    return buildScene({ meshes: [mesh], occurrences: [{ name: "Cube", parent: null, matrix: IDENTITY, mesh: 0 }] });
  },
  "a NaN coordinate": () => {
    const mesh = cubeMesh();
    mesh.positions[4] = Number.NaN;
    return buildScene({ meshes: [mesh], occurrences: [{ name: "Cube", parent: null, matrix: IDENTITY, mesh: 0 }] });
  },
  "a buffer whose offset + length overflows the file": () => {
    const scene = cubeScene();
    scene.json.meshes[0]!.buffers.positions.offset = scene.bin.length - 4; // aligned, its length unchanged
    return scene;
  },
  "a material index equal to materials.length": () => {
    const mesh = cubeMesh();
    mesh.material[0] = 1; // one material
    return buildScene({ meshes: [mesh], occurrences: [{ name: "Cube", parent: null, matrix: IDENTITY, mesh: 0 }] });
  },
  "a side value of 2": () => {
    const mesh = cubeMesh();
    mesh.side[3] = 2;
    return buildScene({ meshes: [mesh], occurrences: [{ name: "Cube", parent: null, matrix: IDENTITY, mesh: 0 }] });
  },
};

/**
 * A valid scene whose scene.bin is a sparse file of about 2.45 GiB (#173): one mesh of 100,000,000
 * vertices and 30,000,000 triangles placed once, every value zero (which readScene accepts). Checking
 * all of it takes a minute or more; nothing but scene.json is written to disk.
 * This relies on a filesystem with sparse files (APFS, ext4) under TMPDIR; on another, all 2.45 GiB are written.
 */
export const LARGE_SPARSE = { vertices: 100_000_000, triangles: 30_000_000 } as const;
export function largeSparseScene(spec: Pick<SceneSpec, "units" | "source"> = {}): { json: SceneJson; binBytes: number } {
  const { vertices: v, triangles: t } = LARGE_SPARSE;
  const { json } = buildScene({ meshes: [cubeMesh()], occurrences: [{ name: "Block", parent: null, matrix: IDENTITY, mesh: 0 }], ...spec });
  let size = 0;
  const place = (length: number) => {
    const range = { offset: size, length };
    size += length;
    return range;
  };
  json.meshes = [{
    id: "mesh-0", name: "Block", vertices: v, triangles: t,
    buffers: { positions: place(12 * v), uvs: place(8 * v), indices: place(12 * t), material: place(4 * t), sourceFace: place(4 * t), side: place(t) },
  }];
  return { json, binBytes: size };
}

/** Write a large sparse scene folder: scene.json, a scene.bin of zeros written as a hole, textures/ (and import.json when given). */
export function writeLargeSparseSceneFolder(folder: string, scene: { json: SceneJson; binBytes: number }, record?: unknown) {
  mkdirSync(join(folder, "textures"), { recursive: true });
  writeFileSync(join(folder, "scene.json"), JSON.stringify(scene.json));
  const handle = openSync(join(folder, "scene.bin"), "w");
  try {
    ftruncateSync(handle, scene.binBytes);
  } finally {
    closeSync(handle);
  }
  if (record !== undefined) writeFileSync(join(folder, "import.json"), JSON.stringify(record, null, 2));
}

/** The bounds of every vertex in a scene folder whose occurrences are all placed with the identity matrix. */
export function positionBounds(folder: string): [number[], number[]] {
  const json = JSON.parse(readFileSync(join(folder, "scene.json"), "utf8")) as SceneJson;
  const bin = readFileSync(join(folder, "scene.bin"));
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of json.meshes) {
    const { offset, length } = mesh.buffers.positions;
    const values = new Float32Array(bin.buffer.slice(bin.byteOffset + offset, bin.byteOffset + offset + length));
    for (let i = 0; i < values.length; i++) {
      min[i % 3] = Math.min(min[i % 3]!, values[i]!);
      max[i % 3] = Math.max(max[i % 3]!, values[i]!);
    }
  }
  return [min, max];
}

// ---------------------------------------------------------------------------------------------
// Model files: a real header, then what the mock reader is to do with it

/** The header of a SketchUp file: "SketchUp Model" and the version, each a UTF-16 string after FF FE FF and its length. */
export function skpHeader(version = "26.2.0"): Buffer {
  const string = (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe, 0xff, text.length]), Buffer.from(text, "utf16le")]);
  return Buffer.concat([string("SketchUp Model"), string(`{${version}}`)]);
}
export const fbxBinaryHeader = () => Buffer.concat([Buffer.from("Kaydara FBX Binary  \0", "latin1"), Buffer.from([0x1a, 0x00, 0xe8, 0x1c, 0x00, 0x00])]);
export const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

/** What a mock reader does with a file: the instructions follow the marker after the header. */
export type Instructions =
  | { do: "cube"; tag?: string }
  | { do: "broken"; how: string }
  | { do: "singular" }
  | { do: "throw-halfway" }
  | { do: "wait-for-cancel"; gate: string }
  | { do: "wait-for-release"; gate: string }
  /** Write a valid large sparse scene (see largeSparseScene), say so at the gate, and return at once. */
  | { do: "large-sparse"; gate: string };

const MARKER = Buffer.from("\nRENDERISM-TEST:", "latin1");
export const modelFile = (header: Buffer, instructions: Instructions) => Buffer.concat([header, MARKER, Buffer.from(JSON.stringify(instructions))]);
export const skpFile = (instructions: Instructions = { do: "cube" }) => modelFile(skpHeader(), instructions);
export const fbxFile = (instructions: Instructions = { do: "cube" }) => modelFile(fbxBinaryHeader(), instructions);

function instructionsOf(file: string): Instructions {
  const bytes = readFileSync(file);
  const at = bytes.indexOf(MARKER);
  return at < 0 ? { do: "cube" } : JSON.parse(bytes.subarray(at + MARKER.length).toString("utf8")) as Instructions;
}

/** A point a test and a mock reader meet at: the reader says it got there with its folder, the test lets it go on. */
export type Gate = { reached: Promise<string>; release(): void };
const gates = new Map<string, { reach(folder: string): void; released: Promise<void>; release(): void }>();
export function gate(name: string): Gate {
  let reach!: (folder: string) => void;
  let release!: () => void;
  const reached = new Promise<string>((resolve) => (reach = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  gates.set(name, { reach, released, release });
  return { reached, release };
}

export type MockAdapter = {
  id: string; version: string; settings: Record<string, unknown>; extensions: string[]; formats: SniffedFormat[];
  available(): { ok: true } | { ok: false; reason: string };
  extract(file: string, folder: string, ctx: { signal: AbortSignal; progress(v: number, m?: string): void }): Promise<void>;
  /** Every call of `extract`: the file and the folder it was given. */
  calls: { file: string; folder: string }[];
};

type RevisionOf = (input: { fileSha256: string; adapterId: string; adapterVersion: string; settings: Record<string, unknown> }) => string;

/**
 * A reader of SketchUp files that is already in metres and Z up ("sketchup"), or a reader of FBX files
 * whose source is in centimetres and Y up and that converts it itself ("archicad").
 */
export function mockAdapter(options: {
  kind: "sketchup" | "archicad"; sceneRevision: RevisionOf; id?: string; version?: string; settings?: Record<string, unknown>;
  available?: () => { ok: true } | { ok: false; reason: string };
}): MockAdapter {
  const sketchup = options.kind === "sketchup";
  const adapter: MockAdapter = {
    id: options.id ?? (sketchup ? "mock-skp" : "mock-fbx"),
    version: options.version ?? "1.0.0",
    settings: options.settings ?? { smoothing: true },
    extensions: sketchup ? [".skp"] : [".fbx"],
    formats: sketchup ? ["skp"] : ["fbx-binary", "fbx-ascii"],
    available: options.available ?? (() => ({ ok: true })),
    calls: [],
    async extract(file, folder, { signal, progress }) {
      adapter.calls.push({ file, folder });
      const instructions = instructionsOf(file);
      const fileSha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
      const revision = options.sceneRevision({ fileSha256, adapterId: adapter.id, adapterVersion: adapter.version, settings: adapter.settings });
      const source = sketchup
        ? { product: "sketchup" as const, format: "skp" as const, fileSha256, filename: "model.skp" }
        : { product: "archicad" as const, format: "fbx" as const, fileSha256, filename: "model.fbx" };
      const units = sketchup ? { sourceUnit: "m", sourceUpAxis: "z" as const } : { sourceUnit: "cm", sourceUpAxis: "y" as const };
      const write = (scene: SceneFiles) => writeSceneFolder(folder, scene, importRecord(scene.json, adapter, revision));
      const placed = (mesh: MeshSpec, occurrences: OccurrenceSpec[] = [{ name: "Cube", parent: null, matrix: IDENTITY, mesh: 0 }]) =>
        buildScene({ meshes: [mesh], occurrences, units, source });
      progress(0.2, "Reading");

      switch (instructions.do) {
        case "cube": {
          const mesh = cubeMesh();
          if (!sketchup) {
            // The source has the cube in centimetres with Y up: (x, y, z) in metres, Z up, is (100x, 100z, -100y) there.
            const source: number[] = [];
            for (let i = 0; i < mesh.positions.length; i += 3) source.push(mesh.positions[i]! * 100, mesh.positions[i + 2]! * 100, -mesh.positions[i + 1]! * 100);
            const converted: number[] = [];
            for (let i = 0; i < source.length; i += 3) converted.push(source[i]! / 100, -source[i + 2]! / 100, source[i + 1]! / 100);
            mesh.positions = converted;
          }
          write(placed(mesh));
          return;
        }
        case "broken": {
          const scene = BROKEN[instructions.how]!();
          scene.json.units = { metresPerUnit: 1, upAxis: "z", ...units };
          scene.json.source = { ...scene.json.source, ...source };
          write(scene);
          return;
        }
        case "singular":
          write(placed(cubeMesh(), [
            { name: "Garden wall", parent: null, matrix: IDENTITY, mesh: 0 },
            { name: "Broken stair", parent: null, matrix: new Array(16).fill(0), mesh: 0 },
            { name: "Chimney", parent: null, matrix: [1, 0, 0, 2, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], mesh: 0 },
          ]));
          return;
        case "throw-halfway": {
          mkdirSync(join(folder, "textures"), { recursive: true });
          writeFileSync(join(folder, "textures", "brick.png"), PNG_MAGIC);
          writeFileSync(join(folder, "scene.bin"), cubeScene().bin);
          throw new Error("the reader stopped halfway through the file");
        }
        case "wait-for-cancel": {
          mkdirSync(join(folder, "textures"), { recursive: true });
          writeFileSync(join(folder, "scene.bin"), cubeScene().bin);
          gates.get(instructions.gate)!.reach(folder);
          await new Promise<void>((resolve) => (signal.aborted ? resolve() : signal.addEventListener("abort", () => resolve(), { once: true })));
          throw signal.reason ?? new Error("aborted");
        }
        case "large-sparse": {
          const scene = largeSparseScene({ units, source });
          writeLargeSparseSceneFolder(folder, scene, importRecord(scene.json, adapter, revision));
          gates.get(instructions.gate)!.reach(folder);
          return;
        }
        case "wait-for-release": {
          write(placed(cubeMesh()));
          const waiting = gates.get(instructions.gate)!;
          waiting.reach(folder);
          await waiting.released;
          return;
        }
      }
    },
  };
  return adapter;
}

/** A reason in plain words for an architect: a sentence, and no code, path or internal name in it. */
export const INTERNAL_WORDS = /format-mismatch|format-unsupported|reader-unavailable|buffer-invalid|adapter|extract|ENOENT|scenes\/|inputs\/|\.attempt|scene\.(json|bin)|Error:|undefined|fbx-binary|fbx-ascii/;
