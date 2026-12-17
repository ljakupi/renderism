// How large the texture images of a model are, known from their first bytes, and how large they may be. A
// file of a few megabytes can hold images that take many gigabytes once they are opened.
import { sniffImageMime, type Material } from "openskp";
import sharp from "sharp";

/** The largest image that is opened, in pixels: far above what SketchUp itself draws (4096 x 4096). */
export const MAX_PIXELS = 8192 * 8192;
/** What the images handed to Blender may take together when all are open: 128 of 2048 x 2048. */
export const MAX_OPEN_BYTES = 2 * 1024 ** 3;
/** The same for the images that are tinted, which the reader has open at once: 64 of 2048 x 2048. */
export const MAX_TINTED_BYTES = 1024 ** 3;

export type ImageSize = {
  pixels: number;
  /** What it takes in memory when it is open: four channels, each of a byte, or of four when the file has finer steps. */
  openBytes: number;
};

/** The size of each material's image, by the material's name. Not there: it has none that can be shown. */
export async function measureImages(materials: Material[]): Promise<Map<string, ImageSize>> {
  const sizes = new Map<string, ImageSize>();
  for (const { name, texture } of materials) {
    if (!texture?.data || !sniffImageMime(texture.data)) continue;
    try {
      // Reads the head of the file only, so any size may be asked.
      const { width, height, depth } = await sharp(texture.data, { limitInputPixels: false }).metadata();
      sizes.set(name, { pixels: width * height, openBytes: width * height * (depth === "uchar" ? 4 : 16) });
    } catch {
      // Damaged: the summary of the model counts it.
    }
  }
  return sizes;
}
