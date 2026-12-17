// What was read of a SketchUp file's surfaces: what extractSkp gives, and what the job keeps as the
// project's "materials" list, where every file is named by its path inside the project.
import { z } from "zod";

const colorSchema = z.object({ r: z.number(), g: z.number(), b: z.number() });
export type Color = z.infer<typeof colorSchema>;

const pbrSchema = z.object({ metalness: z.number().optional(), roughness: z.number().optional(), normalScale: z.number().optional(), occlusionStrength: z.number().optional() });
/** The physically based values the file switches on; one it leaves off is not there. */
export type PbrValues = z.infer<typeof pbrSchema>;

const materialSchema = z.object({
  /** As SketchUp shows it. */
  name: z.string(),
  color: colorSchema,
  /** 0 to 1; 1 is opaque. */
  opacity: z.number(),
  /** The image and the real size of one repeat of it, in metres. */
  texture: z.object({ file: z.string(), widthM: z.number(), heightM: z.number() }).nullable(),
  pbr: pbrSchema.nullable(),
});
export type SkpMaterial = z.infer<typeof materialSchema>;

export const skpContentsSchema = z.object({
  /** The version that saved the file, such as "26.2.0". */
  version: z.string(),
  thumbnail: z.string().nullable(),
  materials: z.array(materialSchema),
  /** The colour of each tag; the file keeps them among the materials, though no surface is made of them. */
  tags: z.array(z.object({ name: z.string(), color: colorSchema })),
});
export type SkpContents = z.infer<typeof skpContentsSchema>;
