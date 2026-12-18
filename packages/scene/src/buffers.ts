// scene.bin: the geometry of a scene, written by SceneWriter and checked by readScene before anything
// uses it. All elements are little-endian; every buffer starts at an offset aligned to 4 bytes (the
// one-byte `side` buffer at any offset).
import { type FileHandle, mkdir, open, readFile, stat, writeFile } from "node:fs/promises";
import { endianness } from "node:os";
import { join } from "node:path";
import { type Finding, SceneFailure } from "./findings.ts";
import { type Box, multiply, placeBox, placementFindings, pointPlacer } from "./placement.ts";
import { type BufferRange, type Mesh, type Occurrence, type Scene, sceneSchema } from "./schema.ts";

export const SCENE_JSON = "scene.json";
export const SCENE_BIN = "scene.bin";
export const IMPORT_JSON = "import.json";
export const NO_MATERIAL = 0xffffffff;

/** What a scene may hold. Occurrences as MAX_PLACEMENTS in packages/skp/src/model/objects.ts. */
export const SCENE_LIMITS = { occurrences: 100_000, placedTriangles: 50_000_000, materials: 10_000, binBytes: 4 * 1024 ** 3 };
/** Farther from the origin than this is a unit or placement error, not a building. */
export const MAX_COORDINATE_M = 1_000_000;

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
  const placements = checkLimitsAndReferences(scene);
  const binPath = join(folder, SCENE_BIN);
  const size = await stat(binPath).then((s) => s.size, () => { throw damaged(`${SCENE_BIN} is missing`); });
  if (size > SCENE_LIMITS.binBytes) throw tooLarge("bytes of geometry", size, SCENE_LIMITS.binBytes);
  for (const mesh of scene.meshes) for (const name of BUFFER_NAMES) checkPlace(mesh, name, size);
  signal?.throwIfAborted();
  const handle = await open(binPath, "r");
  try {
    const boxes: Box[] = [];
    for (const mesh of scene.meshes) boxes.push(await checkValues({ handle, mesh, materialCount: scene.materials.length, signal }));
    const placedBoxes = await checkPlacedVertices({ handle, scene, placements, boxes, signal });
    return { scene, findings: [...scene.findings, ...placementFindings(scene.occurrences, placedBoxes)] };
  } finally {
    await handle.close();
  }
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

/** Returns where each occurrence stands in the model: its matrix with those of its parents applied. */
function checkLimitsAndReferences(scene: Scene): number[][] {
  if (scene.occurrences.length > SCENE_LIMITS.occurrences) throw tooLarge("placed parts", scene.occurrences.length, SCENE_LIMITS.occurrences);
  if (scene.materials.length > SCENE_LIMITS.materials) throw tooLarge("materials", scene.materials.length, SCENE_LIMITS.materials);
  // Views refer to occurrences by id (hiddenOccurrences), so an id must name one thing.
  for (const [what, items] of [["material", scene.materials], ["mesh", scene.meshes], ["occurrence", scene.occurrences], ["view", scene.views]] as const) {
    const seen = new Set<string>();
    for (const { id } of items) {
      if (seen.has(id)) throw unreadable(`two of the ${what}s have the id ${JSON.stringify(id)}`);
      seen.add(id);
    }
  }
  const occurrenceIds = new Set(scene.occurrences.map(({ id }) => id));
  for (const view of scene.views) {
    const unknown = view.hiddenOccurrences.find((id) => !occurrenceIds.has(id));
    if (unknown !== undefined) throw unreadable(`view ${view.id} hides ${JSON.stringify(unknown)}, and no occurrence has that id`);
  }
  let placed = 0;
  const world: number[][] = [];
  scene.occurrences.forEach((occurrence, i) => {
    if (occurrence.parent !== null && occurrence.parent >= i) throw unreadable(`occurrence ${i} has parent ${occurrence.parent}, which does not come before it`);
    // Checked where the parents put it, so a chain of parents or a scale cannot carry it beyond the limit.
    // The contract already refuses a matrix that is not finite.
    const parent = occurrence.parent === null ? undefined : world[occurrence.parent];
    const placement = parent ? multiply(parent, occurrence.matrix) : occurrence.matrix;
    world.push(placement);
    for (const t of [placement[3], placement[7], placement[11]]) {
      if (t !== undefined && !(Math.abs(t) <= MAX_COORDINATE_M)) throw damaged(`occurrence ${i} is placed ${t} m from the origin`);
    }
    if (occurrence.mesh === null) return;
    const mesh = scene.meshes[occurrence.mesh];
    if (!mesh) throw unreadable(`occurrence ${i} places mesh ${occurrence.mesh}, and there are ${scene.meshes.length}`);
    placed += mesh.triangles;
  });
  if (placed > SCENE_LIMITS.placedTriangles) throw tooLarge("placed triangles", placed, SCENE_LIMITS.placedTriangles);
  return world;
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

type BinRead = { handle: FileHandle; mesh: Mesh; signal: AbortSignal | undefined };

const bufferOf = (mesh: Mesh, name: BufferName) => `mesh ${mesh.id} (${mesh.name}): ${name}`;

/** Give `check` one buffer of a mesh, chunk by chunk. */
async function readBuffer({ handle, mesh, signal }: BinRead, name: BufferName, check: (view: DataView) => void) {
  const range = mesh.buffers[name];
  if (!range) return;
  for (let done = 0; done < range.length; done += CHUNK_BYTES) {
    signal?.throwIfAborted();
    const bytes = new Uint8Array(Math.min(CHUNK_BYTES, range.length - done));
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, range.offset + done);
    if (bytesRead !== bytes.length) throw damaged(`${bufferOf(mesh, name)} could not be read to its end`);
    check(new DataView(bytes.buffer));
  }
}

/** False for a coordinate that is not a number too. */
const isWithinLimit = (x: number, y: number, z: number) => Math.abs(x) <= MAX_COORDINATE_M && Math.abs(y) <= MAX_COORDINATE_M && Math.abs(z) <= MAX_COORDINATE_M;

/** Check every value of a mesh's buffers. Returns the box round its vertices, in the mesh's own coordinates. */
async function checkValues({ materialCount, ...read }: BinRead & { materialCount: number }): Promise<Box> {
  const { mesh } = read;
  const where = (name: BufferName) => bufferOf(mesh, name);
  const finite = (name: BufferName) => (view: DataView) => {
    for (let i = 0; i < view.byteLength; i += 4) {
      const v = view.getFloat32(i, true);
      if (!Number.isFinite(v)) throw damaged(`${where(name)} holds ${v}`);
    }
  };
  // A mesh without vertices is a point at its own origin.
  const low = mesh.vertices ? Infinity : 0, high = -low;
  const box: Box = [low, low, low, high, high, high];
  const checks: [BufferName, (view: DataView) => void][] = [
    ["positions", (view) => {
      for (let at = 0; at < view.byteLength; at += 12) {
        const x = view.getFloat32(at, true), y = view.getFloat32(at + 4, true), z = view.getFloat32(at + 8, true);
        if (!isWithinLimit(x, y, z)) throw damaged(`${where("positions")} holds ${x}, ${y}, ${z}`);
        box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.min(box[2], z);
        box[3] = Math.max(box[3], x); box[4] = Math.max(box[4], y); box[5] = Math.max(box[5], z);
      }
    }],
    ["normals", finite("normals")],
    ["uvs", finite("uvs")],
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
  for (const [name, check] of checks) await readBuffer(read, name, check);
  return box;
}

/**
 * Every vertex lies within the limit where its occurrence puts it. The box round the mesh settles that
 * for nearly all of them. Where a corner of the box is beyond the limit a vertex need not be, so the
 * vertices are read again: the work of a second scan at most for what is placed, and only then.
 * Returns the box round each occurrence's mesh in the model; undefined without a mesh.
 */
async function checkPlacedVertices({ handle, scene, placements, boxes, signal }: {
  handle: FileHandle; scene: Scene; placements: number[][]; boxes: Box[]; signal: AbortSignal | undefined;
}): Promise<(Box | undefined)[]> {
  const placedBoxes: (Box | undefined)[] = [];
  for (const [i, occurrence] of scene.occurrences.entries()) {
    const placement = placements[i];
    const mesh = occurrence.mesh === null ? undefined : scene.meshes[occurrence.mesh];
    const box = occurrence.mesh === null ? undefined : boxes[occurrence.mesh];
    const placed = placement && box ? placeBox(placement, box) : undefined;
    placedBoxes.push(placed);
    if (!placement || !mesh || !placed) continue;
    const [x0, y0, z0, x1, y1, z1] = placed;
    if (isWithinLimit(x0, y0, z0) && isWithinLimit(x1, y1, z1)) continue;
    const place = pointPlacer(placement);
    await readBuffer({ handle, mesh, signal }, "positions", (view) => {
      for (let at = 0; at < view.byteLength; at += 12) {
        const [x, y, z] = place(view.getFloat32(at, true), view.getFloat32(at + 4, true), view.getFloat32(at + 8, true));
        if (!isWithinLimit(x, y, z)) throw damaged(`occurrence ${i} places a vertex of mesh ${mesh.id} at ${x}, ${y}, ${z} m`);
      }
    });
  }
  return placedBoxes;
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
