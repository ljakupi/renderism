// What a physical render is asked for and what it answers. The JSON Schemas in contracts/worker/ are
// generated from these by `corepack pnpm contracts`; the Python worker checks every request against them again.
import { cameraSchema, SCENE_REVISION, WORKING_LONG_EDGE } from "@renderism/scene";
import { z } from "zod";

const index = z.number().int().nonnegative();
const pixels = z.number().int().min(1).max(WORKING_LONG_EDGE, {
  error: `the long edge of a render is at most ${WORKING_LONG_EDGE} px; the 4K version is made only when the user clicks "Download 4K"`,
});

/** A camera of the scene contract without its aspect: the frame is the request's width and height. */
const [perspective, parallel] = cameraSchema.options;
const camera = z.discriminatedUnion("projection", [
  perspective.omit({ aspect: true }).extend({
    fovDeg: z.number().positive().lt(180),
    /** Moves the principal point, in fractions of the frame: +x right, +y down. */
    shift: z.tuple([z.number(), z.number()]).optional(),
  }),
  parallel.omit({ aspect: true }),
]);
export type RenderCamera = z.infer<typeof camera>;

const aovSchema = z.enum(["depth", "normal", "albedo", "shape"]);

const requestFields = z.strictObject({
  sceneRevision: z.string().regex(SCENE_REVISION, "not the name of a scene revision"),
  camera,
  width: pixels,
  height: pixels,
  /** "path" is light on the materials (the beauty pass); "aov" only what each pixel sees first. Both make the passes in `aovs`. */
  integrator: z.enum(["path", "aov"]),
  /** Samples per pixel. */
  spp: z.number().int().min(1).max(4096),
  seed: z.number().int().min(0).max(0xffffffff),
  maxDepth: z.number().int().min(1).max(1024),
  aovs: z.array(aovSchema).min(1).max(aovSchema.options.length).optional(),
  environment: z.strictObject({ kind: z.literal("constant"), radiance: z.tuple([z.number().nonnegative(), z.number().nonnegative(), z.number().nonnegative()]) }),
  rfilter: z.enum(["box", "gaussian"]),
});

export const renderRequestSchema = requestFields.superRefine((request, ctx) => {
  if (request.integrator === "aov" && !request.aovs) {
    ctx.addIssue({ code: "custom", path: ["aovs"], message: "an aov render needs at least one pass" });
  }
  if (!hasDirection(request.camera)) {
    ctx.addIssue({ code: "custom", path: ["camera"], message: "the target must be away from the position, and not along the up vector" });
  }
});
export type RenderRequest = z.infer<typeof renderRequestSchema>;

/** Whether the camera looks somewhere and has a right side: its line of sight is not zero, and not along `up`. */
function hasDirection({ position: p, target: t, up: u }: RenderCamera): boolean {
  const f = [t[0] - p[0], t[1] - p[1], t[2] - p[2]] as const;
  const right = Math.hypot(f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]);
  return right > 1e-6 * Math.hypot(...f) * Math.hypot(...u); // also false when either is zero
}

/** The request with the two folders the client resolved: the worker is given no other path. */
export const renderParamsSchema = requestFields.extend({
  sceneFolder: z.string().regex(/^\//, "an absolute folder"),
  outputFolder: z.string().regex(/^\//, "an absolute folder"),
});

const noParams = z.strictObject({}).optional();
/** One line to the worker. */
export const workerLineSchema = z.discriminatedUnion("method", [
  z.strictObject({ id: index, method: z.literal("render"), params: renderParamsSchema }),
  z.strictObject({ id: index, method: z.literal("status"), params: noParams }),
  z.strictObject({ id: index, method: z.literal("shutdown"), params: noParams }),
]);
export type WorkerLine = z.infer<typeof workerLineSchema>;

export const workerStatusSchema = z.strictObject({ mitsubaVersion: z.string(), variant: z.string(), pid: z.number().int().positive() });
export type WorkerStatus = z.infer<typeof workerStatusSchema>;

/** Bytes per value of a pass file, all little-endian. */
export const PASS_BYTES = { float32: 4, uint32: 4, uint8: 1 } as const;

const passSchema = z.strictObject({
  file: z.string().regex(/^[a-z]+\.(?:f32|u32|u8)$/, "the name of a pass file"),
  dtype: z.enum(["float32", "uint32", "uint8"]),
  channels: z.number().int().positive(),
});

/** passes.json: what is in a result folder. */
export const renderRecordSchema = z.strictObject({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  variant: z.string(),
  mitsubaVersion: z.string(),
  spp: z.number().int().positive(),
  seed: index,
  /** `loadMs` is 0 when the worker still held the scene. */
  timings: z.strictObject({ loadMs: z.number().nonnegative(), renderMs: z.number().nonnegative() }),
  /** By shape index: the occurrence (its index in scene.json) and the materials of its two sides, null for none. */
  shapes: z.array(z.strictObject({ occurrence: index, frontMaterial: index.nullable(), backMaterial: index.nullable() })),
  passes: z.record(z.string(), passSchema),
});
export type RenderRecord = z.infer<typeof renderRecordSchema>;
