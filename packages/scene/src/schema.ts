// The scene contract: what every reader of a model file writes (scene.json, version 1) and the record
// of the import beside it (import.json). World: right-handed, Z up, metres. The JSON Schemas in
// contracts/scene/ are generated from these by `corepack pnpm contracts`.
import { z } from "zod";
import { findingSchema } from "./findings.ts";

const vec2 = z.tuple([z.number(), z.number()]);
const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const positivePair = z.tuple([z.number().positive(), z.number().positive()]);
/** sRGB, 0–255 per channel. */
const color = z.tuple([z.number().int().min(0).max(255), z.number().int().min(0).max(255), z.number().int().min(0).max(255)]);
const index = z.number().int().nonnegative();
/** A file inside the scene folder, such as `textures/brick.png`: relative, and never above the folder. */
const folderFile = z.string().regex(/^(?![/\\])(?!.*(?:^|[/\\])\.\.(?:[/\\]|$))(?![A-Za-z]:)[^\0]+$/, "a path inside the scene folder");

/** Where a value comes from. Nothing absent is filled with a default that looks like data. */
export const provenanceSchema = z.enum(["source", "derived", "manual", "absent"]);
export type Provenance = z.infer<typeof provenanceSchema>;

export const capabilitySchema = z.enum(["read", "not-in-source", "unsupported-by-reader"]);
const capabilities = z.strictObject({
  layers: capabilitySchema, savedViews: capabilitySchema, sun: capabilitySchema, site: capabilitySchema, sides: capabilitySchema,
  smoothing: capabilitySchema, sectionPlanes: capabilitySchema, lights: capabilitySchema, textures: capabilitySchema,
});

export const materialSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  sourceId: z.string(),
  color,
  opacity: z.number().min(0).max(1),
  texture: z.strictObject({ file: folderFile, repeatM: positivePair.nullable(), tint: color.nullable() }).nullable(),
  pbr: z.strictObject({ roughness: z.number().min(0).max(1).optional(), metallic: z.number().min(0).max(1).optional(), normalMap: folderFile.optional() }).nullable(),
  provenance: provenanceSchema,
});

/** A range of bytes in scene.bin. */
export const bufferRangeSchema = z.strictObject({ offset: index, length: index });
export type BufferRange = z.infer<typeof bufferRangeSchema>;

export const meshSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  vertices: index,
  triangles: index,
  buffers: z.strictObject({
    positions: bufferRangeSchema,
    normals: bufferRangeSchema.optional(),
    uvs: bufferRangeSchema,
    indices: bufferRangeSchema,
    material: bufferRangeSchema,
    side: bufferRangeSchema,
    sourceFace: bufferRangeSchema,
  }),
});
export type Mesh = z.infer<typeof meshSchema>;

export const occurrenceSchema = z.strictObject({
  id: z.string(),
  /** The chain of source identifiers from the root, so that two placements of one component differ. */
  sourcePath: z.string(),
  name: z.string(),
  /** An earlier occurrence: a parent comes before its children. */
  parent: index.nullable(),
  /** 4 × 4, row-major, local to the parent. */
  matrix: z.array(z.number()).length(16),
  mesh: index.nullable(),
  layer: z.string().nullable(),
  hidden: z.boolean(),
});
export type Occurrence = z.infer<typeof occurrenceSchema>;

const aspect = positivePair.nullable();
export const cameraSchema = z.discriminatedUnion("projection", [
  z.strictObject({
    position: vec3, target: vec3, up: vec3, projection: z.literal("perspective"),
    fovDeg: z.number().positive().max(180), fovAxis: z.enum(["horizontal", "vertical"]), shift: vec2.nullable(), aspect,
  }),
  z.strictObject({ position: vec3, target: vec3, up: vec3, projection: z.literal("parallel"), heightM: z.number().positive(), aspect }),
]);
export type Camera = z.infer<typeof cameraSchema>;

/** Geometry on the side the normal points to is removed. */
export const sectionPlaneSchema = z.strictObject({ point: vec3, normal: vec3 });
export type SectionPlane = z.infer<typeof sectionPlaneSchema>;

export const viewSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  camera: cameraSchema,
  hiddenLayers: z.array(z.string()),
  hiddenOccurrences: z.array(z.string()),
  sectionPlanes: z.array(sectionPlaneSchema),
});

export const sceneSchema = z.strictObject({
  version: z.literal(1),
  source: z.strictObject({
    product: z.enum(["sketchup", "archicad"]),
    format: z.enum(["skp", "fbx"]),
    fileSha256: z.string().regex(/^[0-9a-f]{64}$/),
    filename: z.string(),
    formatVersion: z.string().nullable(),
    exporter: z.string().nullable(),
  }),
  /** The stored geometry is in metres and Z up; the source's own unit and up axis are recorded. */
  units: z.strictObject({ metresPerUnit: z.literal(1), upAxis: z.literal("z"), sourceUnit: z.string(), sourceUpAxis: z.enum(["x", "y", "z"]) }),
  materials: z.array(materialSchema),
  meshes: z.array(meshSchema),
  occurrences: z.array(occurrenceSchema),
  layers: z.array(z.strictObject({ name: z.string(), hidden: z.boolean() })),
  views: z.array(viewSchema),
  /** `direction` is a unit vector towards the sun. */
  sun: z.strictObject({ direction: vec3, provenance: provenanceSchema }).nullable(),
  /** Private: never sent to an outside service. */
  site: z.strictObject({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), northDeg: z.number(), provenance: provenanceSchema }).nullable(),
  lights: z.array(z.strictObject({
    kind: z.string(), position: vec3, direction: vec3.optional(), intensity: z.number().nonnegative().optional(), color: color.optional(), provenance: provenanceSchema,
  })),
  capabilities,
  findings: z.array(findingSchema),
});
export type Scene = z.infer<typeof sceneSchema>;

const count = z.number().int().nonnegative();
/**
 * import.json. Timings and memory live here, never in scene.json, so identical scenes stay identical bytes.
 * These are the fields every reader writes. A reader may add its own, which its package checks
 * (`skpImportRecordSchema` in packages/skp).
 */
export const importRecordSchema = z.looseObject({
  sceneRevision: z.string().regex(/^[0-9a-f]{16}$/),
  adapter: z.strictObject({ id: z.string(), version: z.string(), settings: z.record(z.string(), z.unknown()) }),
  counts: z.strictObject({
    occurrences: count, meshes: count, triangles: count, placedTriangles: count,
    materials: count, texturedMaterials: count, layers: count, views: count,
  }),
  boundsM: z.tuple([vec3, vec3]),
  skipped: z.array(z.strictObject({ what: z.string(), count, why: z.string() })),
  timings: z.strictObject({ readMs: z.number().nonnegative(), totalMs: z.number().nonnegative() }),
  peakMemoryMb: z.number().nonnegative().nullable(),
  findings: z.array(findingSchema),
});
export type ImportRecord = z.infer<typeof importRecordSchema>;
