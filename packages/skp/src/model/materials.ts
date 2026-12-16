// The materials of a SketchUp file for Blender: each of the file's once, whether it is on a face or not,
// and one more for each colour that faces without paint are shown in.
import { writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { sniffImageMime, type InstancedScene, type SkpModel } from "openskp";
import { z } from "zod";
import { shownName } from "../extract.ts";
import type { ModelMaterial, Skipped } from "./format.ts";
import type { Tinting } from "./tint.ts";

/** What is used of the materials the reader made for its meshes: one per material, side and tint. Those without a name are no paint. */
const meshMaterialsSchema = z.array(z.object({
  name: z.string().optional(),
  doubleSided: z.boolean().default(false),
  pbrMetallicRoughness: z.object({
    baseColorFactor: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    baseColorTexture: z.object({ index: z.number().int() }).optional(),
  }),
  /** Still there when the image should have been tinted and was not. */
  extras: z.object({ sketchup: z.object({ colorized: z.boolean().optional() }).optional() }).optional(),
}));
type MeshMaterial = z.infer<typeof meshMaterialsSchema>[number];

/** The material of a set of triangles: its number in the model, and whether it is on both sides of its faces. */
export type Paint = { material: number; bothSides: boolean };
type Image = { data: Uint8Array; name: string };

export function readMaterials(model: SkpModel, scene: InstancedScene): { materials: ModelMaterial[]; images: (Image | null)[]; paints: Paint[]; skipped: Skipped[] } {
  const meshMaterials = meshMaterialsSchema.parse(scene.gltfMaterials);
  const textured = new Map(meshMaterials.flatMap((material) => (material.name && material.pbrMetallicRoughness.baseColorTexture ? [[material.name, material] as const] : [])));
  let untinted = 0;
  let unreadable = 0;

  const images = model.materials.map(({ name, texture, colorized }): Image | null => {
    if (!texture) return null;
    if (!texture.data || !sniffImageMime(texture.data)) {
      unreadable++;
      return null;
    }
    const onFaces = textured.get(name);
    const prepared = onFaces?.pbrMetallicRoughness.baseColorTexture;
    // A material that is on no face was not prepared by the reader: its image is taken as the file has it.
    const data = (prepared && scene.textures[prepared.index]?.data) ?? texture.data;
    if (onFaces ? onFaces.extras?.sketchup?.colorized : colorized) untinted++;
    return { data, name: imageName(texture.filename) };
  });
  const materials = model.materials.map(({ name, color, transparency }): ModelMaterial => ({
    name: shownName(name), color: [color.r, color.g, color.b], opacity: (color.a / 255) * transparency, image: null,
  }));

  const numbers = new Map(model.materials.map(({ name }, i) => [name, i]));
  const unpainted = new Map<string, number>();
  const numberOf = ({ name, pbrMetallicRoughness: { baseColorFactor: [r, g, b, opacity] } }: MeshMaterial): number => {
    const known = name === undefined ? undefined : numbers.get(name);
    if (known !== undefined) return known;
    const color: ModelMaterial["color"] = [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
    const key = color.join();
    let number = unpainted.get(key);
    if (number === undefined) {
      const back = model.faceBackColor?.join() === key && model.faceFrontColor?.join() !== key;
      number = materials.push({ name: back ? "No paint (back)" : "No paint", color, opacity, image: null }) - 1;
      unpainted.set(key, number);
    }
    return number;
  };
  return {
    materials, images,
    paints: meshMaterials.map((material) => ({ material: numberOf(material), bothSides: material.doubleSided })),
    skipped: [
      { what: "Texture images", count: unreadable, why: "They are missing from the file or neither JPEG nor PNG. Their materials have their average colour instead." },
      { what: "Tints of textures", count: untinted, why: "The image could not be given the colour it has in SketchUp, so it is shown as it is in the file." },
    ],
  };
}

/** Write each image once, and name it in the materials that show it. `images` are in the order of the first `materials`. */
export async function writeImages(materials: ModelMaterial[], images: (Image | null)[], tinting: Tinting, outDir: string) {
  const files = new Map<Uint8Array, string>();
  for (const [i, image] of images.entries()) {
    const material = materials[i];
    if (!image || !material) continue;
    let file = files.get(image.data);
    if (!file) {
      const data = await tinting.toFile(image.data);
      file = `${files.size + 1}.${sniffImageMime(data) === "image/jpeg" ? "jpg" : "png"}`;
      await writeFile(join(outDir, file), data);
      files.set(image.data, file);
    }
    material.image = { file, name: image.name };
  }
}

/** The name of an image without the folders of the author's computer, which SketchUp keeps with it. */
const imageName = (path: string) => posix.basename(path.replace(/\\/g, "/")) || "texture";
