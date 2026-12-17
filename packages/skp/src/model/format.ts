// A SketchUp model as it is handed from the reader to Blender: two files in one folder, `model.json`
// (this type) and `model.bin` (the numbers of the meshes), and the texture images beside them. All
// lengths are in metres, all axes SketchUp's own, which are Blender's too: z is up.
import { z } from "zod";

/** A 4x4 matrix, row by row. */
export type Matrix = number[];

export type ModelMaterial = {
  name: string;
  /** Red, green and blue as on the screen, 0 to 255. Of a texture: its average colour. */
  color: [number, number, number];
  /** 0 to 1; 1 is opaque. */
  opacity: number;
  /** `file` is in the folder; `name` is what the image was called in SketchUp, without its folders. */
  image: { file: string; name: string } | null;
};

/**
 * One mesh, shared by every placement of it. Its numbers lie in `model.bin` from byte `offset` on, all of
 * 4 bytes, little-endian: x, y, z per vertex (float); u, v per vertex (float); three vertices per triangle
 * (unsigned integer); the place in `materials` per triangle (unsigned integer).
 */
export type ModelMesh = { name: string; offset: number; vertices: number; triangles: number; materials: number[] };

/** A placement of a group or component, or the faces on one tag that are drawn outside any group. */
export type ModelObject = { name: string; parent: number | null; tag: string; matrix: Matrix; mesh: number | null };

export type ModelCamera = {
  name: string;
  matrix: Matrix;
  /** How far the camera has to see to have all of the model in sight. */
  reachM: number;
  hiddenTags: string[];
} & ({ projection: "perspective"; fovDeg: number } | { projection: "parallel"; heightM: number });

export type ModelFile = {
  materials: ModelMaterial[];
  /** `hidden`: switched off when the file was saved. */
  tags: { name: string; hidden: boolean }[];
  meshes: ModelMesh[];
  /** A parent comes before what hangs under it. */
  objects: ModelObject[];
  cameras: ModelCamera[];
};

export const readLimitsSchema = z.object({
  /** How many placed triangles may be looked at to tell the site. Beyond it the site is not known; the file is read all the same. */
  siteTriangles: z.number().int().positive().optional(),
});
export type ReadLimits = z.infer<typeof readLimitsSchema>;

const skippedSchema = z.object({ what: z.string(), count: z.number().int().positive(), why: z.string() });
/** Something of the file that is not in the model, in plain words. */
export type Skipped = z.infer<typeof skippedSchema>;

/** What stands round the building: `ground` it is on, reaching well beyond it, and `neighbours`, other buildings. */
export const siteSchema = z.object({ ground: z.boolean(), neighbours: z.boolean() });
export type SiteContext = z.infer<typeof siteSchema>;

const cameraBase = z.object({ name: z.string(), hiddenTags: z.array(z.string()) });
export const summarySchema = z.object({
  /** What the file has: placements, materials, saved scenes with a view. */
  counts: z.object({ objects: z.number().int(), materials: z.number().int(), cameras: z.number().int() }),
  cameras: z.array(z.discriminatedUnion("projection", [
    cameraBase.extend({ projection: z.literal("perspective"), fovDeg: z.number() }),
    cameraBase.extend({ projection: z.literal("parallel"), heightM: z.number() }),
  ])),
  skipped: z.array(skippedSchema),
  /** Null when it could not be told: the check is limited, and informs only. */
  site: siteSchema.nullable(),
});
/** What was read, for the record of an import. */
export type ModelSummary = z.infer<typeof summarySchema>;
