// Fixtures for the Mitsuba worker and its client (#155): small scene revisions built in code and
// published into a project, the cameras of the analytic cases, requests, and readers of the pass files.
// Nothing here imports the package under test, and @renderism/core and @renderism/scene are loaded
// only when a function runs, so a test file can point RENDERISM_DATA_DIR at its own folder first.
import cp from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
export const WORKER_DIR = join(ROOT, "workers/mitsuba");
export const WORKER_PYTHON = join(WORKER_DIR, ".venv/bin/python");

/**
 * A temporary data folder with a short name: the worker's socket may live in the temporary folder
 * too, and a socket path is limited to about 100 characters.
 */
export function temporaryData(prefix = "rph-") {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  process.env.RENDERISM_DATA_DIR = dir;
  return dir;
}

/**
 * Tests that start the real worker skip themselves on a machine without its environment. The worker
 * not being written at all is not a reason to skip: that is the feature missing, and they fail.
 */
export function mitsubaSkip(): string | false {
  if (!existsSync(join(WORKER_DIR, "server.py"))) return false;
  if (!existsSync(WORKER_PYTHON)) return "the Mitsuba environment is not installed here: run `cd workers/mitsuba && uv sync --frozen`";
  return false;
}

// ---------------------------------------------------------------------------------------------
// Child processes

export type ChildCall = { method: string; args: unknown[] };

/**
 * Record every child process this process starts (spawn, exec, execFile, fork and their sync forms),
 * passing each call through. Named imports of node:child_process see the recorder too.
 */
export function recordChildProcesses() {
  const calls: ChildCall[] = [];
  const methods = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"] as const;
  const mocks = methods.map((method) => {
    const original = (cp as any)[method] as (...args: unknown[]) => unknown;
    return mock.method(cp as any, method, function (this: unknown, ...args: unknown[]) {
      calls.push({ method, args });
      return original.apply(this, args);
    });
  });
  syncBuiltinESMExports();
  return {
    calls,
    restore() {
      for (const m of mocks) m.mock.restore();
      syncBuiltinESMExports();
    },
  };
}

/** The call that started the worker's server: one whose arguments name server.py. */
export const serverStart = (calls: ChildCall[]) =>
  calls.find((call) => JSON.stringify(call.args.slice(0, 2)).includes("server.py"));

/** The environment a recorded call gave its process, or undefined when it inherited this one's. */
export function envOf(call: ChildCall): Record<string, string> | undefined {
  const options = call.args.find((arg, i) => i > 0 && arg !== null && typeof arg === "object" && !Array.isArray(arg)) as { env?: Record<string, string> } | undefined;
  return options?.env;
}

// ---------------------------------------------------------------------------------------------
// Scenes

export type Vec3 = [number, number, number];
export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
export const translate = ([x, y, z]: Vec3) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z, 0, 0, 0, 1];
/** Mirrors x: a placement with a negative determinant. */
export const MIRROR_X = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export type MeshSpec = {
  name: string;
  positions: number[];
  /** xyz per vertex; none when left out. */
  normals?: number[];
  uvs?: number[];
  indices: number[];
  /** One per triangle: an index into the scene's materials. */
  material: number[];
  /** One per triangle: 0 front, 1 back. */
  side: number[];
  /** One per triangle; the triangle's own index when left out. */
  sourceFace?: number[];
};
export type MaterialSpec = { name: string; color: Vec3; texture?: string };
export type OccurrenceSpec = { name: string; parent?: number | null; matrix?: number[]; mesh: number | null };
export type SceneSpec = {
  materials: MaterialSpec[];
  meshes: MeshSpec[];
  occurrences: OccurrenceSpec[];
  /** Files written into the scene folder, by their path inside it (`textures/stripes.png`). */
  files?: Record<string, Buffer>;
};

/**
 * Write a scene revision into the project as scene.import publishes one (scenes/<revision>/ with
 * scene.json and scene.bin, and a scene_revision artifact) and return the revision. `tag` names it:
 * the same tag gives the same revision.
 */
export async function publishScene(projectId: string, tag: string, spec: SceneSpec): Promise<string> {
  const core = await import("@renderism/core");
  const scene = await import("@renderism/scene");
  const revision = scene.contentKey({ test: "physical", tag });
  const writer = new scene.SceneWriter({
    source: { product: "sketchup", format: "skp", fileSha256: "0".repeat(64), filename: `${tag}.skp`, formatVersion: null, exporter: null },
    units: { metresPerUnit: 1, upAxis: "z", sourceUnit: "m", sourceUpAxis: "z" },
    layers: [],
    sun: null,
    site: null,
    lights: [],
    capabilities: {
      layers: "not-in-source", savedViews: "not-in-source", sun: "not-in-source", site: "not-in-source", sides: "read",
      smoothing: "not-in-source", sectionPlanes: "not-in-source", lights: "not-in-source", textures: "read",
    },
    findings: [],
  });
  spec.materials.forEach((m, i) => writer.addMaterial({
    id: `material-${i}`, name: m.name, sourceId: `${i}`, color: m.color, opacity: 1,
    texture: m.texture ? { file: m.texture, repeatM: null, tint: null } : null, pbr: null, provenance: "source",
  }));
  spec.meshes.forEach((m, i) => {
    const vertices = m.positions.length / 3;
    const triangles = m.indices.length / 3;
    writer.addMesh({
      id: `mesh-${i}`, name: m.name,
      positions: Float32Array.from(m.positions),
      ...(m.normals ? { normals: Float32Array.from(m.normals) } : {}),
      uvs: Float32Array.from(m.uvs ?? new Array(vertices * 2).fill(0)),
      indices: Uint32Array.from(m.indices),
      material: Uint32Array.from(m.material),
      side: Uint8Array.from(m.side),
      sourceFace: Uint32Array.from(m.sourceFace ?? Array.from({ length: triangles }, (_, t) => t)),
    });
  });
  spec.occurrences.forEach((o, i) => writer.addOccurrence({
    id: `occurrence-${i}`, sourcePath: `/${o.name}`, name: o.name, parent: o.parent ?? null, matrix: o.matrix ?? IDENTITY,
    mesh: o.mesh, layer: null, hidden: false,
  }));
  core.ensureProjectDirs(projectId);
  const folder = core.resolveInProject(projectId, `scenes/${revision}`);
  await writer.write(folder);
  for (const [file, bytes] of Object.entries(spec.files ?? {})) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    writeFileSync(join(folder, file), bytes);
  }
  await scene.readScene(folder); // the fixture itself is a valid scene
  const relPath = `scenes/${revision}/scene.json`;
  if (!core.getArtifactByPath(projectId, relPath)) {
    core.addArtifact({ projectId, kind: "scene_revision", relPath, label: `${tag}.skp`, meta: { sceneRevision: revision, source: `inputs/${tag}.skp`, adapter: "test", adapterVersion: "1" } });
  }
  return revision;
}

/** A UV sphere of radius `r` around the origin, its triangles facing out, all of material 0. */
export function sphereMesh(r: number, segments = 32, rings = 16): MeshSpec {
  const positions: number[] = [];
  for (let ring = 0; ring <= rings; ring++) {
    const theta = (Math.PI * ring) / rings; // from +z down to -z
    for (let s = 0; s < segments; s++) {
      const phi = (2 * Math.PI * s) / segments;
      positions.push(r * Math.sin(theta) * Math.cos(phi), r * Math.sin(theta) * Math.sin(phi), r * Math.cos(theta));
    }
  }
  const at = (ring: number, s: number) => ring * segments + (s % segments);
  const indices: number[] = [];
  for (let ring = 0; ring < rings; ring++) {
    for (let s = 0; s < segments; s++) {
      const a = at(ring, s), b = at(ring + 1, s), c = at(ring + 1, s + 1), d = at(ring, s + 1);
      if (ring > 0) indices.push(a, b, d);
      if (ring < rings - 1) indices.push(d, b, c);
    }
  }
  const triangles = indices.length / 3;
  return { name: "Sphere", positions, indices, material: new Array(triangles).fill(0), side: new Array(triangles).fill(0) };
}

/**
 * A 1 × 1 m panel in the plane y = 0, centred on the origin. Its side-0 triangles (material 0) face
 * -y; its side-1 triangles (material 1) are the same corners in reversed order. All four triangles
 * come from source face 0, as SketchUp stores a two-sided face.
 */
export function twoSidedPanel(): MeshSpec {
  return {
    name: "Panel",
    positions: [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5],
    indices: [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2],
    material: [0, 0, 1, 1],
    side: [0, 0, 1, 1],
    sourceFace: [0, 0, 0, 0],
  };
}

/**
 * The wall of a round column of radius 1 m and height 2 m around the z axis, as a modeller stores it: 12 flat sides
 * with smooth normals at their corners. Painted material 0 outside (side 0) and material 1 inside (side 1), each
 * side one source face. Turned by 0.3 of a side, so that one side is seen at a low angle from along y.
 */
export function smoothColumn(): MeshSpec {
  const sides = 12;
  const positions: number[] = [], normals: number[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = ((i + 0.3) * 2 * Math.PI) / sides;
    for (const z of [-1, 1]) {
      positions.push(Math.cos(angle), Math.sin(angle), z);
      normals.push(Math.cos(angle), Math.sin(angle), 0);
    }
  }
  const indices: number[] = [], material: number[] = [], side: number[] = [], sourceFace: number[] = [];
  for (let i = 0; i < sides; i++) {
    const a = 2 * i, b = 2 * ((i + 1) % sides); // the lower corners; the upper ones follow them
    indices.push(a, b, b + 1, a, b + 1, a + 1, a, b + 1, b, a, a + 1, b + 1);
    material.push(0, 0, 1, 1);
    side.push(0, 0, 1, 1);
    sourceFace.push(i, i, i, i);
  }
  return { name: "Column", positions, normals, indices, material, side, sourceFace };
}

/** A `width` × `height` m quad in the plane y = 0 facing -y, u from 0 to `uMax` along +x, v from 0 to 1 along +z. */
export function quadMesh(width: number, height: number, uMax: number): MeshSpec {
  const x = width / 2, z = height / 2;
  return {
    name: "Quad",
    positions: [-x, 0, -z, x, 0, -z, x, 0, z, -x, 0, z],
    uvs: [0, 0, uMax, 0, uMax, 1, 0, 1],
    indices: [0, 1, 2, 0, 2, 3],
    material: [0, 0],
    side: [0, 0],
    sourceFace: [0, 0],
  };
}

/** An axis-aligned box from `min` to `max`, its twelve triangles facing out, all of material `material`. */
export function boxMesh(min: Vec3, max: Vec3, material = 0): MeshSpec {
  const [x0, y0, z0] = min, [x1, y1, z1] = max;
  const positions = [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1];
  const indices = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  return { name: "Box", positions, indices, material: new Array(12).fill(material), side: new Array(12).fill(0) };
}

// ---------------------------------------------------------------------------------------------
// Cameras and requests: the camera of a request is the scene's camera without `aspect` (the frame
// is the request's width and height); `shift` is left out when there is none.

export type PerspectiveCamera = { projection: "perspective"; position: Vec3; target: Vec3; up: Vec3; fovDeg: number; fovAxis: "horizontal" | "vertical"; shift?: [number, number] };
export type ParallelCamera = { projection: "parallel"; position: Vec3; target: Vec3; up: Vec3; heightM: number };
export type RequestCamera = PerspectiveCamera | ParallelCamera;

export type RenderRequest = {
  sceneRevision: string;
  camera: RequestCamera;
  width: number;
  height: number;
  integrator: "path" | "aov";
  spp: number;
  seed: number;
  maxDepth: number;
  aovs?: ("depth" | "normal" | "albedo" | "shape")[];
  environment: { kind: "constant"; radiance: Vec3 };
  rfilter: "box" | "gaussian";
};

export function renderRequest(sceneRevision: string, camera: RequestCamera, over: Partial<RenderRequest> = {}): RenderRequest {
  return {
    sceneRevision, camera, width: 400, height: 400, integrator: "aov", spp: 16, seed: 7, maxDepth: 4,
    aovs: ["depth", "shape"], environment: { kind: "constant", radiance: [1, 1, 1] }, rfilter: "box", ...over,
  };
}

/**
 * A render line as the client sends it over the socket (see contracts.test.ts): the request plus the
 * two folders the client resolved. `over` replaces fields of the params.
 */
export const renderLine = (over: Record<string, unknown> = {}, folders = {
  sceneFolder: "/tmp/renderism/projects/p/scenes/0123456789abcdef",
  outputFolder: "/tmp/renderism/projects/p/physical/.attempt-1",
}) => ({
  id: 1,
  method: "render",
  params: {
    ...renderRequest("0123456789abcdef", parallelAlongY(-10, 4), { width: 64, height: 64, spp: 1, aovs: ["depth"] }),
    ...folders,
    ...over,
  },
});

/** Looking along +y from `y`, z up, `heightM` of the world in the frame's height. */
export const parallelAlongY = (y: number, heightM: number, z = 0): ParallelCamera =>
  ({ projection: "parallel", position: [0, y, z], target: [0, 0, z], up: [0, 0, 1], heightM });

// ---------------------------------------------------------------------------------------------
// Results

export type PassInfo = { file: string; dtype: string; channels: number };
export type PassesRecord = {
  width: number; height: number; variant: string; mitsubaVersion: string; spp: number; seed: number;
  timings: { loadMs: number; renderMs: number };
  shapes: unknown[];
  passes: Record<string, PassInfo>;
};
export type RenderResult = { folder: string; record: PassesRecord };

/** Bytes per value of a pass's dtype. */
const BYTES: Record<string, number> = { f32: 4, float32: 4, u32: 4, uint32: 4, u8: 1, uint8: 1 };

/** A pass as numbers, checked against the frame's size first. */
export function readPass(result: RenderResult, name: string): { values: Float32Array | Uint32Array | Uint8Array; channels: number } {
  const info = result.record.passes[name];
  if (!info) throw new Error(`the result has no ${name} pass; it has ${Object.keys(result.record.passes).join(", ")}`);
  const bytes = BYTES[info.dtype];
  if (!bytes) throw new Error(`the ${name} pass has the unknown dtype ${info.dtype}`);
  const data = readFileSync(join(result.folder, info.file));
  const expected = result.record.width * result.record.height * info.channels * bytes;
  if (data.length !== expected) throw new Error(`${info.file} has ${data.length} bytes, ${expected} expected`);
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.length);
  const values = bytes === 1 ? new Uint8Array(buffer) : /^f/.test(info.dtype) ? new Float32Array(buffer) : new Uint32Array(buffer);
  return { values, channels: info.channels };
}

/** Every file under a folder, by its path inside it; empty when the folder does not exist. */
export function filesUnder(folder: string): string[] {
  if (!existsSync(folder)) return [];
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(`${relative(folder, path)}/`);
        walk(path);
      } else out.push(relative(folder, path));
    }
  };
  walk(folder);
  return out.sort();
}

export const isFolder = (path: string) => existsSync(path) && statSync(path).isDirectory();

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A failure reason in plain words for an architect: no process, socket, signal or file name in it. */
export const TECHNICAL = /python|server\.py|socket|SIGKILL|SIGTERM|ECONN|EPIPE|\.attempt|undefined|Error:|stack|errno/i;
