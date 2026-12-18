// The stand-in for the Mitsuba worker, RENDERISM_PHYSICAL_STUB=1, for browser tests and every test that needs
// no real light. It writes the same files as the worker, with each occurrence drawn as its bounding box
// (edges along the world's axes) in flat shades of its first material. Nothing in it is random or measured, so
// equal requests give equal bytes.
import { open, writeFile, type FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { pngFromPixels } from "@renderism/images";
import { NO_MATERIAL, readScene, SCENE_BIN, type BufferRange, type Scene } from "@renderism/scene";
import { add, cross, dot, minus, normalize, scale, type Vec3 } from "./vectors.ts";
import type { RenderCamera, RenderRecord, RenderRequest } from "./schema.ts";

/** An occurrence as it is drawn: its box in the world, its first material and that material's colour, linear. */
type Block = { occurrence: number; min: Vec3; max: Vec3; material: number | null; color: Vec3 };
type Ray = { origin: Vec3; direction: Vec3 };
/** Where a ray meets a block: `depth` along the camera's axis, and the normal there, out of the block. */
type Hit = { depth: number; normal: Vec3 };

const UNPAINTED: Vec3 = [0.58, 0.58, 0.58];
/** Nothing nearer than this is seen, as with the worker (NEAR_M in workers/mitsuba/camera.py). */
const NEAR_M = 0.01;

/** Answer `request` into the folder `out`. */
export async function renderStandIn(request: RenderRequest, sceneFolder: string, out: string, signal: AbortSignal): Promise<void> {
  const { scene } = await readScene(sceneFolder, { signal });
  const blocks = await readBlocks(scene, sceneFolder);
  const { width, height } = request;
  const count = width * height;
  const layers = {
    beauty: new Float32Array(count * 3), depth: new Float32Array(count), normal: new Float32Array(count * 3), albedo: new Float32Array(count * 3),
    shape: new Float32Array(count), occurrence: new Uint32Array(count), material: new Uint32Array(count),
  };
  for (let i = 0; i < count; i++) layers.beauty.set(request.environment.radiance, i * 3);

  const rayAt = rays(request.camera, width, height);
  const nearest = new Float64Array(count).fill(Infinity);
  const giveWay = turns(signal);
  for (const [shape, block] of blocks.entries()) {
    const { left, right, top, bottom } = frameOf(block, request);
    for (let y = top; y < bottom; y++) {
      await giveWay();
      for (let x = left; x < right; x++) {
        const at = y * width + x;
        const ray = rayAt(x + 0.5, y + 0.5);
        const hit = meet(ray, block);
        if (!hit || hit.depth >= (nearest[at] ?? 0)) continue;
        nearest[at] = hit.depth;
        // Brightest where the surface faces the viewer, so that the sides of a box can be told apart.
        const shade = 0.4 + 0.6 * Math.abs(dot(hit.normal, normalize(ray.direction)));
        layers.beauty.set(block.color.map((c, k) => c * shade * (request.environment.radiance[k] ?? 0)), at * 3);
        layers.depth[at] = hit.depth;
        layers.normal.set(hit.normal, at * 3);
        layers.albedo.set(block.color, at * 3);
        layers.shape[at] = shape + 1;
        layers.occurrence[at] = block.occurrence + 1;
        layers.material[at] = block.material === null ? 0 : block.material + 1;
      }
    }
  }

  const passes: RenderRecord["passes"] = {};
  for (const name of new Set(["beauty", ...(request.aovs ?? []), "occurrence", "material"] as const)) {
    const values = layers[name];
    const [dtype, extension] = values instanceof Uint32Array ? (["uint32", "u32"] as const) : (["float32", "f32"] as const);
    passes[name] = { file: `${name}.${extension}`, dtype, channels: values.length / count };
    await writeFile(join(out, `${name}.${extension}`), values);
  }
  await writeFile(join(out, "beauty.png"), await pngFromPixels({ data: Buffer.from(layers.beauty.map(toSrgb)), width, height }));
  const record: RenderRecord = {
    width, height, variant: "stand-in", mitsubaVersion: "none", spp: request.spp, seed: request.seed, timings: { loadMs: 0, renderMs: 0 },
    shapes: blocks.map(({ occurrence, material }) => ({ occurrence, frontMaterial: material, backMaterial: material })),
    passes,
  };
  await writeFile(join(out, "passes.json"), JSON.stringify(record));
}

/** How long the drawing may keep the process to itself. The app serves its pages from the same one. */
const TURN_MS = 20;

/** Call it often during long work: when its turn is over it lets everything else in the process run, and then sees a cancel. */
function turns(signal: AbortSignal): () => Promise<void> | undefined {
  let started = performance.now();
  return () => {
    if (performance.now() - started < TURN_MS) return undefined;
    return setImmediate().then(() => {
      signal.throwIfAborted();
      started = performance.now();
    });
  };
}

// ---------------------------------------------------------------------------------------------
// The scene as boxes

async function readBlocks(scene: Scene, folder: string): Promise<Block[]> {
  const handle = await open(join(folder, SCENE_BIN), "r");
  try {
    const meshes: { box: Box | null; material: number }[] = [];
    for (const { buffers } of scene.meshes) {
      const positions = await readValues(handle, buffers.positions);
      const material = await readValues(handle, { ...buffers.material, length: Math.min(4, buffers.material.length) });
      meshes.push({ box: boundsOf(positions), material: material.byteLength ? material.getUint32(0, true) : NO_MATERIAL });
    }
    const worlds: number[][] = [];
    return scene.occurrences.flatMap((placed, occurrence): Block[] => {
      const parent = placed.parent === null ? undefined : worlds[placed.parent];
      const world = parent ? combine(parent, placed.matrix) : placed.matrix;
      worlds.push(world);
      const mesh = placed.mesh === null ? undefined : meshes[placed.mesh];
      if (!mesh?.box) return [];
      const corners = cornersOf(mesh.box).map((corner) => place(world, corner));
      const paint = scene.materials[mesh.material]; // none for NO_MATERIAL
      return [{
        occurrence, ...extremes(corners), material: paint ? mesh.material : null,
        color: paint ? [toLinear(paint.color[0]), toLinear(paint.color[1]), toLinear(paint.color[2])] : UNPAINTED,
      }];
    });
  } finally {
    await handle.close();
  }
}

async function readValues(handle: FileHandle, { offset, length }: BufferRange): Promise<DataView> {
  const bytes = new Uint8Array(length);
  await handle.read(bytes, 0, length, offset);
  return new DataView(bytes.buffer);
}

type Box = { min: Vec3; max: Vec3 };

function boundsOf(positions: DataView): Box | null {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let at = 0; at < positions.byteLength; at += 12) {
    for (const k of [0, 1, 2] as const) {
      const v = positions.getFloat32(at + k * 4, true);
      min[k] = Math.min(min[k], v);
      max[k] = Math.max(max[k], v);
    }
  }
  return positions.byteLength ? { min, max } : null;
}

const extremes = (points: Vec3[]): Box => {
  const along = (k: 0 | 1 | 2) => points.map((p) => p[k]);
  return {
    min: [Math.min(...along(0)), Math.min(...along(1)), Math.min(...along(2))],
    max: [Math.max(...along(0)), Math.max(...along(1)), Math.max(...along(2))],
  };
};

const cornersOf = ({ min, max }: Box): Vec3[] =>
  [min[0], max[0]].flatMap((x) => [min[1], max[1]].flatMap((y) => [min[2], max[2]].map((z): Vec3 => [x, y, z])));

/** The product of two row-major 4 × 4 matrices: `a` applied after `b`. */
const combine = (a: number[], b: number[]): number[] => Array.from({ length: 16 }, (_, at) => {
  const row = Math.floor(at / 4) * 4, column = at % 4;
  return [0, 1, 2, 3].reduce((sum, k) => sum + (a[row + k] ?? 0) * (b[k * 4 + column] ?? 0), 0);
});

const place = (m: number[], [x, y, z]: Vec3): Vec3 => {
  const row = (r: number) => (m[r] ?? 0) * x + (m[r + 1] ?? 0) * y + (m[r + 2] ?? 0) * z + (m[r + 3] ?? 0);
  return [row(0), row(4), row(8)];
};

// ---------------------------------------------------------------------------------------------
// The camera

/** The camera's axes, and half the frame: metres for a parallel camera, metres at 1 m for a perspective one. */
function view(camera: RenderCamera, width: number, height: number) {
  const forward = normalize(minus(camera.target, camera.position));
  const right = normalize(cross(forward, camera.up));
  const up = cross(right, forward);
  if (camera.projection === "parallel") return { forward, right, up, half: camera.heightM / 2, shift: [0, 0] as const };
  const tangent = Math.tan((camera.fovDeg * Math.PI) / 360);
  return { forward, right, up, half: camera.fovAxis === "vertical" ? tangent : (tangent * height) / width, shift: camera.shift ?? ([0, 0] as const) };
}

/** The ray through a point of the frame. A step of 1 along `direction` is 1 m along the camera's axis. */
function rays(camera: RenderCamera, width: number, height: number): (x: number, y: number) => Ray {
  const { forward, right, up, half, shift } = view(camera, width, height);
  const perPixel = (2 * half) / height;
  return (x, y) => {
    const aside = add(scale(right, (x - width * (0.5 + shift[0])) * perPixel), scale(up, (height * (0.5 + shift[1]) - y) * perPixel));
    return camera.projection === "parallel"
      ? { origin: add(camera.position, aside), direction: forward }
      : { origin: camera.position, direction: add(forward, aside) };
  };
}

/** The pixels a block can be in: round its corners, the whole frame when part of it is beside or behind the camera, none when all of it is. */
function frameOf(block: Block, { camera, width, height }: RenderRequest) {
  const { forward, right, up, half, shift } = view(camera, width, height);
  const perPixel = (2 * half) / height;
  const corners = cornersOf(block).map((corner) => {
    const to = minus(corner, camera.position);
    return { to, depth: dot(to, forward) };
  });
  if (corners.every(({ depth }) => depth < NEAR_M)) return { left: 0, right: 0, top: 0, bottom: 0 };
  const xs: number[] = [], ys: number[] = [];
  for (const { to, depth } of corners) {
    const away = camera.projection === "parallel" ? 1 : depth;
    if (away < NEAR_M) return { left: 0, right: width, top: 0, bottom: height };
    xs.push(dot(to, right) / (away * perPixel) + width * (0.5 + shift[0]));
    ys.push(height * (0.5 + shift[1]) - dot(to, up) / (away * perPixel));
  }
  const within = (v: number, size: number) => Math.min(size, Math.max(0, v));
  return {
    left: within(Math.floor(Math.min(...xs)), width), right: within(Math.ceil(Math.max(...xs)), width),
    top: within(Math.floor(Math.min(...ys)), height), bottom: within(Math.ceil(Math.max(...ys)), height),
  };
}

/** Where the ray enters the block, or leaves it when the viewer is inside (a room); null when it passes by. */
function meet({ origin, direction }: Ray, { min, max }: Block): Hit | null {
  let enter = -Infinity, leave = Infinity, enterAxis = 0, leaveAxis = 0;
  for (const k of [0, 1, 2] as const) {
    if (direction[k] === 0) {
      if (origin[k] < min[k] || origin[k] > max[k]) return null;
      continue;
    }
    const a = (min[k] - origin[k]) / direction[k], b = (max[k] - origin[k]) / direction[k];
    if (Math.min(a, b) > enter) [enter, enterAxis] = [Math.min(a, b), k];
    if (Math.max(a, b) < leave) [leave, leaveAxis] = [Math.max(a, b), k];
  }
  if (enter > leave || leave < NEAR_M) return null;
  const fromOutside = enter >= NEAR_M;
  const [depth, axis] = fromOutside ? [enter, enterAxis] : [leave, leaveAxis];
  const normal: Vec3 = [0, 0, 0];
  normal[axis] = (direction[axis] ?? 0) > 0 === fromOutside ? -1 : 1;
  return { depth, normal };
}

// ---------------------------------------------------------------------------------------------
// Colour

/** sRGB 0–255 to linear 0–1. */
const toLinear = (channel: number): number => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
/** Linear 0–1 to sRGB 0–255. */
const toSrgb = (value: number): number => {
  const c = Math.min(1, Math.max(0, value));
  return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));
};
