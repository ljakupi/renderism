// scene.bin: the geometry of a scene, written by SceneWriter and checked by readScene before anything
// uses it. All elements are little-endian; every buffer starts at an offset aligned to 4 bytes (the
// one-byte `side` buffer at any offset).
import { mkdir, open, readFile, stat, writeFile } from "node:fs/promises";
import { endianness } from "node:os";
import { join } from "node:path";
import { type Finding, hold, SceneFailure } from "./findings.ts";
import { type BufferRange, type Mesh, type Occurrence, type Scene, sceneSchema } from "./schema.ts";

export const SCENE_JSON = "scene.json";
export const SCENE_BIN = "scene.bin";
export const IMPORT_JSON = "import.json";
export const NO_MATERIAL = 0xffffffff;

/** What a scene may hold. Occurrences as MAX_PLACEMENTS in packages/skp/src/model/objects.ts. */
export const SCENE_LIMITS = { occurrences: 100_000, placedTriangles: 50_000_000, materials: 10_000, binBytes: 4 * 1024 ** 3 };
/** Farther from the origin than this is a unit or placement error, not a building. */
export const MAX_COORDINATE_M = 1_000_000;
/** Below this a placement squashes its part flat. */
const SINGULAR_DETERMINANT = 1e-12;

type BufferName = keyof Mesh["buffers"];
/** Bytes per vertex or per triangle, and the alignment of each buffer. */
const LAYOUT: Record<BufferName, { per: "vertices" | "triangles"; bytes: number; align: number }> = {
  positions: { per: "vertices", bytes: 12, align: 4 },
  normals: { per: "vertices", bytes: 12, align: 4 },
  uvs: { per: "vertices", bytes: 8, align: 4 },
  indices: { per: "triangles", bytes: 12, align: 4 },
  material: { per: "triangles", bytes: 4, align: 4 },
  side: { per: "triangles", bytes: 1, align: 1 },
  sourceFace: { per: "triangles", bytes: 4, align: 4 },
};
const BUFFER_NAMES = Object.keys(LAYOUT) as BufferName[];

const DAMAGED = "Part of the 3D model came out damaged when the file was read, so it was not used. Add the file again; if this keeps happening, save it again from SketchUp or Archicad first.";
const damaged = (detail: string) => new SceneFailure("buffer-invalid", detail, DAMAGED);
const unreadable = (detail: string) => new SceneFailure("scene-invalid", detail, DAMAGED);
const tooLarge = (what: string, has: number, limit: number) => new SceneFailure(
  "scene-too-large", `${has} ${what}, at most ${limit}`,
  `This model is too large to render here: it has ${has.toLocaleString("en")} ${what}, and at most ${limit.toLocaleString("en")} can be used. Remove or hide what the views do not need (furniture, trees, far surroundings), save, and add the file again.`,
);

export type ReadSceneOptions = {
  /** Checked before scene.bin is opened and before each chunk of it; an abort rejects with its reason (an AbortError). */
  signal?: AbortSignal;
};

export type ReadScene = {
  scene: Scene;
  /** The scene's own findings, then what the check found (a hold for every part squashed flat). */
  findings: Finding[];
};

/**
 * Read a scene folder and check all of it: scene.json against the contract, the limits, every
 * reference, and every buffer of scene.bin (place, size and values). Throws a SceneFailure with the
 * finding code; nothing in the folder is used before this returns. Scanning scene.bin can take a
 * minute for a large model, so `signal` is checked before each chunk of it.
 */
export async function readScene(folder: string, { signal }: ReadSceneOptions = {}): Promise<ReadScene> {
  signal?.throwIfAborted();
  const scene = await readSceneJson(folder);
  checkLimitsAndReferences(scene);
  const binPath = join(folder, SCENE_BIN);
  const size = await stat(binPath).then((s) => s.size, () => { throw damaged(`${SCENE_BIN} is missing`); });
  if (size > SCENE_LIMITS.binBytes) throw tooLarge("bytes of geometry", size, SCENE_LIMITS.binBytes);
  for (const mesh of scene.meshes) for (const name of BUFFER_NAMES) checkPlace(mesh, name, size);
  signal?.throwIfAborted();
  const handle = await open(binPath, "r");
  try {
    for (const mesh of scene.meshes) await checkValues(handle, mesh, scene.materials.length, signal);
  } finally {
    await handle.close();
  }
  return { scene, findings: [...scene.findings, ...placementFindings(scene.occurrences)] };
}

async function readSceneJson(folder: string): Promise<Scene> {
  let text: string;
  try {
    text = await readFile(join(folder, SCENE_JSON), "utf8");
  } catch (error) {
    throw unreadable(`${SCENE_JSON} could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw unreadable(`${SCENE_JSON} is not JSON`);
  }
  const parsed = sceneSchema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw unreadable(`${SCENE_JSON} does not match the contract: ${issue ? `${issue.path.join(".")}: ${issue.message}` : "invalid"}`);
  }
  return parsed.data;
}

function checkLimitsAndReferences(scene: Scene) {
  if (scene.occurrences.length > SCENE_LIMITS.occurrences) throw tooLarge("placed parts", scene.occurrences.length, SCENE_LIMITS.occurrences);
  if (scene.materials.length > SCENE_LIMITS.materials) throw tooLarge("materials", scene.materials.length, SCENE_LIMITS.materials);
  let placed = 0;
  scene.occurrences.forEach((occurrence, i) => {
    if (occurrence.parent !== null && occurrence.parent >= i) throw unreadable(`occurrence ${i} has parent ${occurrence.parent}, which does not come before it`);
    // The contract already refuses a matrix that is not finite.
    for (const t of [occurrence.matrix[3], occurrence.matrix[7], occurrence.matrix[11]]) {
      if (t !== undefined && Math.abs(t) > MAX_COORDINATE_M) throw damaged(`occurrence ${i} is placed ${t} m from the origin`);
    }
    if (occurrence.mesh === null) return;
    const mesh = scene.meshes[occurrence.mesh];
    if (!mesh) throw unreadable(`occurrence ${i} places mesh ${occurrence.mesh}, and there are ${scene.meshes.length}`);
    placed += mesh.triangles;
  });
  if (placed > SCENE_LIMITS.placedTriangles) throw tooLarge("placed triangles", placed, SCENE_LIMITS.placedTriangles);
}

/** The buffer lies inside the file, at an aligned offset, with the length its count needs. */
function checkPlace(mesh: Mesh, name: BufferName, fileSize: number) {
  const range: BufferRange | undefined = mesh.buffers[name];
  if (!range) {
    if (name === "normals") return;
    throw damaged(`mesh ${mesh.id} has no ${name} buffer`);
  }
  const { per, bytes, align } = LAYOUT[name];
  const expected = mesh[per] * bytes;
  if (!Number.isSafeInteger(expected)) throw damaged(`mesh ${mesh.id}: ${name} would need ${expected} bytes`);
  if (range.length !== expected) throw damaged(`mesh ${mesh.id}: ${name} has ${range.length} bytes, ${mesh[per]} ${per} need ${expected}`);
  if (range.offset % align !== 0) throw damaged(`mesh ${mesh.id}: ${name} starts at ${range.offset}, not aligned to ${align}`);
  // Compared without adding, so an offset near the largest safe integer cannot overflow.
  if (range.length > fileSize || range.offset > fileSize - range.length) {
    throw damaged(`mesh ${mesh.id}: ${name} (${range.offset} + ${range.length}) ends past the ${fileSize} bytes of ${SCENE_BIN}`);
  }
}

/** A multiple of every element size (12, 8, 4, 1), so that no element is split between two reads. */
const CHUNK_BYTES = 12 * 1024 * 1024;

async function checkValues(handle: Awaited<ReturnType<typeof open>>, mesh: Mesh, materialCount: number, signal: AbortSignal | undefined) {
  const where = (name: string) => `mesh ${mesh.id} (${mesh.name}): ${name}`;
  const finite = (name: string, limit: number) => (view: DataView) => {
    for (let i = 0; i < view.byteLength; i += 4) {
      const v = view.getFloat32(i, true);
      if (!Number.isFinite(v) || Math.abs(v) > limit) throw damaged(`${where(name)} holds ${v}`);
    }
  };
  const checks: [BufferName, (view: DataView) => void][] = [
    ["positions", finite("positions", MAX_COORDINATE_M)],
    ["normals", finite("normals", Infinity)],
    ["uvs", finite("uvs", Infinity)],
    ["indices", (view) => {
      for (let i = 0; i < view.byteLength; i += 4) {
        const v = view.getUint32(i, true);
        if (v >= mesh.vertices) throw damaged(`${where("indices")} holds ${v}, and there are ${mesh.vertices} vertices`);
      }
    }],
    ["material", (view) => {
      for (let i = 0; i < view.byteLength; i += 4) {
        const v = view.getUint32(i, true);
        if (v >= materialCount && v !== NO_MATERIAL) throw damaged(`${where("material")} holds ${v}, and there are ${materialCount} materials`);
      }
    }],
    ["side", (view) => {
      for (let i = 0; i < view.byteLength; i++) {
        const v = view.getUint8(i);
        if (v > 1) throw damaged(`${where("side")} holds ${v}; a side is 0 or 1`);
      }
    }],
  ];
  for (const [name, check] of checks) {
    const range = mesh.buffers[name];
    if (!range) continue;
    for (let done = 0; done < range.length; done += CHUNK_BYTES) {
      signal?.throwIfAborted();
      const bytes = new Uint8Array(Math.min(CHUNK_BYTES, range.length - done));
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, range.offset + done);
      if (bytesRead !== bytes.length) throw damaged(`${where(name)} could not be read to its end`);
      check(new DataView(bytes.buffer));
    }
  }
}

/** A hold for every occurrence whose matrix squashes it flat; the other occurrences are not touched. */
function placementFindings(occurrences: Occurrence[]): Finding[] {
  return occurrences.filter((o) => Math.abs(determinant(o.matrix)) < SINGULAR_DETERMINANT).map((o) => hold(
    "singular-transform",
    `“${o.name}” is scaled to nothing in the model, so it cannot be drawn.`,
    `In the model, give “${o.name}” its size back (or delete it if it is not needed), save, and add the file again.`,
  ));
}

/** The determinant of a row-major 4 × 4 matrix, by its 2 × 2 minors. */
export function determinant(m: number[]): number {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0, j = 0, k = 0, l = 0, mm = 0, n = 0, o = 0, p = 0] = m;
  const s0 = a * f - e * b, s1 = a * g - e * c, s2 = a * h - e * d, s3 = b * g - f * c, s4 = b * h - f * d, s5 = c * h - g * d;
  const c5 = k * p - o * l, c4 = j * p - n * l, c3 = j * o - n * k, c2 = i * p - mm * l, c1 = i * o - mm * k, c0 = i * n - mm * j;
  return s0 * c5 - s1 * c4 + s2 * c3 + s3 * c2 - s4 * c1 + s5 * c0;
}

// ---------------------------------------------------------------------------------------------
// Writing

/** One mesh's elements, in metres and Z up. */
export type MeshData = {
  id: string;
  name: string;
  /** xyz per vertex. */
  positions: Float32Array;
  normals?: Float32Array;
  /** uv per vertex. */
  uvs: Float32Array;
  /** Three per triangle. */
  indices: Uint32Array;
  /** Per triangle: an index into the materials, or NO_MATERIAL. */
  material: Uint32Array;
  /** Per triangle: 0 front, 1 back. */
  side: Uint8Array;
  /** Per triangle: the index of the face in the source it came from. */
  sourceFace: Uint32Array;
};

type SceneHeader = Omit<Scene, "version" | "materials" | "meshes" | "occurrences" | "views">;

/**
 * Builds a scene in memory and writes scene.json and scene.bin. A reader adds what it read; `add*`
 * returns the index the next items refer to it by.
 */
export class SceneWriter {
  readonly #header: SceneHeader;
  readonly #materials: Scene["materials"] = [];
  readonly #meshes: Mesh[] = [];
  readonly #occurrences: Occurrence[] = [];
  readonly #views: Scene["views"] = [];
  readonly #chunks: Uint8Array[] = [];
  #size = 0;

  constructor(header: SceneHeader) {
    this.#header = header;
  }

  addMaterial(material: Scene["materials"][number]): number {
    return this.#materials.push(material) - 1;
  }

  addMesh(data: MeshData): number {
    const vertices = data.positions.length / 3;
    const triangles = data.indices.length / 3;
    const fits = Number.isInteger(vertices) && Number.isInteger(triangles) && data.uvs.length === vertices * 2
      && (!data.normals || data.normals.length === vertices * 3)
      && data.material.length === triangles && data.side.length === triangles && data.sourceFace.length === triangles;
    if (!fits) throw new Error(`mesh ${data.id}: its buffers do not agree on ${vertices} vertices and ${triangles} triangles`);
    const buffers: Mesh["buffers"] = {
      positions: this.#place(data.positions),
      ...(data.normals ? { normals: this.#place(data.normals) } : {}),
      uvs: this.#place(data.uvs),
      indices: this.#place(data.indices),
      material: this.#place(data.material),
      sourceFace: this.#place(data.sourceFace),
      side: this.#place(data.side),
    };
    return this.#meshes.push({ id: data.id, name: data.name, vertices, triangles, buffers }) - 1;
  }

  /** `parent` must be an occurrence added before. */
  addOccurrence(occurrence: Occurrence): number {
    return this.#occurrences.push(occurrence) - 1;
  }

  addView(view: Scene["views"][number]): number {
    return this.#views.push(view) - 1;
  }

  /** The scene as scene.json will hold it, checked against the contract. */
  scene(): Scene {
    return sceneSchema.parse({
      version: 1, ...this.#header, materials: this.#materials, meshes: this.#meshes, occurrences: this.#occurrences, views: this.#views,
    });
  }

  /** Write scene.json and scene.bin into `folder`, with an empty textures/ beside them. */
  async write(folder: string): Promise<Scene> {
    // Typed arrays are written as they are in memory; the contract is little-endian.
    if (endianness() !== "LE") throw new Error("scene.bin can only be written on a little-endian machine");
    const scene = this.scene();
    await mkdir(join(folder, "textures"), { recursive: true });
    const handle = await open(join(folder, SCENE_BIN), "w");
    try {
      for (const chunk of this.#chunks) await handle.write(chunk);
    } finally {
      await handle.close();
    }
    await writeFile(join(folder, SCENE_JSON), JSON.stringify(scene));
    return scene;
  }

  #place(values: Float32Array | Uint32Array | Uint8Array): BufferRange {
    const offset = values.BYTES_PER_ELEMENT === 1 ? this.#size : Math.ceil(this.#size / 4) * 4;
    if (offset > this.#size) this.#chunks.push(new Uint8Array(offset - this.#size));
    this.#chunks.push(new Uint8Array(values.buffer, values.byteOffset, values.byteLength));
    this.#size = offset + values.byteLength;
    return { offset, length: values.byteLength };
  }
}
