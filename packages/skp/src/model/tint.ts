// Textures that SketchUp tints. The reader does the tinting, but has no JPEG decoder, and asks for one
// that answers at once. sharp does not, so the images are decoded before the reader starts and the
// tinted ones encoded after it has ended.
import { createHash } from "node:crypto";
import { sniffImageMime, type ImageCodec, type Material, type RawRgbaImage } from "openskp";
import sharp from "sharp";
import { tooLarge } from "../refusals.ts";
import { MAX_PIXELS, MAX_TINTED_BYTES, type ImageSize } from "./image-sizes.ts";

const hash = (data: Uint8Array) => createHash("sha1").update(data).digest("hex");

export type Tinting = {
  codec: ImageCodec;
  /** The image as a file: a tinted one becomes a PNG, any other stays as it is. */
  toFile(data: Uint8Array): Promise<Uint8Array>;
};

/** `sizes` are those of the materials' images, by the material's name (image-sizes.ts). */
export async function prepareTinting(materials: Material[], sizes: Map<string, ImageSize>): Promise<Tinting> {
  /** The images to tint, each once, with what its tinted copies take together: one for each material that tints it. */
  const images = new Map<string, { data: Uint8Array; isPng: boolean; pixels: number; bytes: number }>();
  for (const { name, colorized, texture } of materials) {
    const pixels = sizes.get(name)?.pixels;
    if (!colorized || !texture?.data || !pixels) continue;
    const key = hash(texture.data);
    const image = images.get(key) ?? { data: texture.data, isPng: sniffImageMime(texture.data) === "image/png", pixels, bytes: 0 };
    image.bytes += pixels * 4;
    images.set(key, image);
  }
  // The reader opens PNG images itself and cannot be told to leave one out, so too many of them refuse the file.
  let left = MAX_TINTED_BYTES;
  for (const { isPng, bytes } of images.values()) if (isPng) left -= bytes;
  if (left < 0) throw tooLarge(`its tinted PNG images take ${MAX_TINTED_BYTES - left} bytes when open, at most ${MAX_TINTED_BYTES} are opened`);

  const decoded = new Map<string, RawRgbaImage>();
  for (const [key, { data: file, isPng, pixels, bytes }] of images) {
    // One that is not decoded stays untinted in the reader, which the summary of the model says.
    if (isPng || pixels > MAX_PIXELS || bytes > left) continue;
    left -= bytes;
    try {
      const { data, info } = await sharp(file, { limitInputPixels: MAX_PIXELS }).toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      decoded.set(key, { width: info.width, height: info.height, data });
    } catch {
      // Damaged: not tinted either.
    }
  }
  // The reader wraps the bytes it is given in a view of its own, so they are known by what is under the view.
  const tinted = new Map<ArrayBufferLike, { width: number; height: number }>();
  return {
    codec: {
      // The reader asks once for each image and keeps it as long as it needs it.
      decode(data) {
        const key = hash(data);
        const image = decoded.get(key) ?? null;
        decoded.delete(key);
        return image;
      },
      encode({ width, height, data }) {
        const pixels = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
        tinted.set(pixels.buffer, { width, height });
        return pixels;
      },
    },
    async toFile(data) {
      const size = tinted.get(data.buffer);
      return size ? sharp(data, { raw: { ...size, channels: 4 } }).png().toBuffer() : data;
    },
  };
}
