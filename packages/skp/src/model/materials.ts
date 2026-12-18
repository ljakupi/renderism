// The materials of a SketchUp file for Blender: each of the file's once, whether it is on a face or not,
// and one more for each colour that faces without paint are shown in.
import { writeFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { sniffImageMime, type InstancedScene, type SkpModel } from "openskp";
import { z } from "zod";
import { shownName } from "../extract.ts";
import type { ModelMaterial, Skipped } from "./format.ts";
import { MAX_OPEN_BYTES, MAX_PIXELS, type ImageSize } from "./image-sizes.ts";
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
/** `tinted`: SketchUp gives the image the colour of its material, and `data` has it. */
export type Image = { data: Uint8Array; name: string; tinted: boolean };

/** `sizes` are those of the materials' images, by the material's name (image-sizes.ts). */
export function readMaterials(model: SkpModel, scene: InstancedScene, sizes: Map<string, ImageSize>): { materials: ModelMaterial[]; images: (Image | null)[]; paints: Paint[]; skipped: Skipped[] } {
  const meshMaterials = meshMaterialsSchema.parse(scene.gltfMaterials);
  const { images, skipped } = chooseImages(model, scene, meshMaterials, sizes);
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
    materials, images: model.materials.map(({ name }) => images.get(name) ?? null), skipped,
    paints: meshMaterials.map((material) => ({ material: numberOf(material), bothSides: material.doubleSided })),
  };
}

/** The image of each material that gets one, by the material's name: those on faces first, as far as the limits go. */
function chooseImages(model: SkpModel, scene: InstancedScene, meshMaterials: MeshMaterial[], sizes: Map<string, ImageSize>): { images: Map<string, Image>; skipped: Skipped[] } {
  const textured = new Map(meshMaterials.flatMap((material) => (material.name && material.pbrMetallicRoughness.baseColorTexture ? [[material.name, material] as const] : [])));
  const images = new Map<string, Image>();
  /** Materials can share an image, which is then handed on once. */
  const handedOn = new Set<Uint8Array>();
  let openBytes = 0;
  const count = { unreadable: 0, tooLarge: 0, untinted: 0 };
  const onFacesFirst = [...model.materials].sort((a, b) => Number(textured.has(b.name)) - Number(textured.has(a.name)));
  for (const { name, texture, colorized } of onFacesFirst) {
    if (!texture) continue;
    const size = sizes.get(name);
    if (!size || !texture.data) {
      count.unreadable++;
      continue;
    }
    const onFaces = textured.get(name);
    const prepared = onFaces?.pbrMetallicRoughness.baseColorTexture;
    // A material that is on no face was not prepared by the reader: its image is taken as the file has it.
    const data = (prepared && scene.textures[prepared.index]?.data) ?? texture.data;
    if (!handedOn.has(data)) {
      if (size.pixels > MAX_PIXELS || openBytes + size.openBytes > MAX_OPEN_BYTES) {
        count.tooLarge++;
        continue;
      }
      openBytes += size.openBytes;
      handedOn.add(data);
    }
    const untinted = onFaces ? onFaces.extras?.sketchup?.colorized : colorized;
    if (untinted) count.untinted++;
    images.set(name, { data, name: imageName(texture.filename), tinted: colorized && !untinted });
  }
  return {
    images,
    skipped: [
      { what: "Texture images", count: count.unreadable, why: "They are missing from the file, damaged, or neither JPEG nor PNG. Their materials have their average colour instead." },
      { what: "Large texture images", count: count.tooLarge, why: "They have more than 8192 x 8192 pixels, or all images together have more than can be opened here. Their materials have their average colour instead." },
      { what: "Tints of textures", count: count.untinted, why: "The image could not be given the colour it has in SketchUp, so it is shown as it is in the file." },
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
