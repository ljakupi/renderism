// Opening pictures, and pictures as plain pixels for work on parts of them.
import sharp from "sharp";

/** A picture's pixels row by row, three bytes each (red, green, blue). */
export type Pixels = { data: Buffer; width: number; height: number };

/**
 * Open an image, a file or its bytes, the one way every package does, so crops and outline
 * maps agree on what is up: tolerant of small damage, with the camera's orientation tag applied.
 */
export const openImage = (image: string | Buffer): sharp.Sharp => sharp(image, { failOn: "none" }).rotate();

/** Decode a picture, from a file or its bytes, the way up it is shown; with `maxEdge`, no larger than that on its long side. */
export async function readPixels(image: string | Buffer, maxEdge?: number): Promise<Pixels> {
  let upright = openImage(image);
  if (maxEdge) upright = upright.resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true });
  const { data, info } = await upright.flatten({ background: "#ffffff" }).toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** Pixels as a picture to go on working with. */
export const fromPixels = ({ data, width, height }: Pixels) => sharp(data, { raw: { width, height, channels: 3 } });

/** Pixels as a PNG file. */
export const pngFromPixels = (pixels: Pixels): Promise<Buffer> => fromPixels(pixels).png().toBuffer();
