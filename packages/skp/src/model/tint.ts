// Textures that SketchUp tints. The reader does the tinting, but has no JPEG decoder, and asks for one
// that answers at once. sharp does not, so the images are decoded before the reader starts and the
// tinted ones encoded after it has ended.
import { createHash } from "node:crypto";
import { sniffImageMime, type ImageCodec, type Material, type RawRgbaImage } from "openskp";
import sharp from "sharp";

/** The largest texture that is decoded, in pixels: far above what SketchUp itself draws (4096 x 4096). */
const MAX_PIXELS = 8192 * 8192;
const hash = (data: Uint8Array) => createHash("sha1").update(data).digest("hex");

export type Tinting = {
  codec: ImageCodec;
  /** The image as a file: a tinted one becomes a PNG, any other stays as it is. */
  toFile(data: Uint8Array): Promise<Uint8Array>;
};

export async function prepareTinting(materials: Material[]): Promise<Tinting> {
  const decoded = new Map<string, RawRgbaImage>();
  for (const { colorized, texture } of materials) {
    if (!colorized || !texture?.data || sniffImageMime(texture.data) !== "image/jpeg") continue;
    try {
      const { data, info } = await sharp(texture.data, { limitInputPixels: MAX_PIXELS }).toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      decoded.set(hash(texture.data), { width: info.width, height: info.height, data });
    } catch {
      // Not decoded: the reader keeps the image untinted, which the summary of the model says.
    }
  }
  // The reader wraps the bytes it is given in a view of its own, so they are known by what is under the view.
  const tinted = new Map<ArrayBufferLike, { width: number; height: number }>();
  return {
    codec: {
      decode: (data) => decoded.get(hash(data)) ?? null,
      encode({ width, height, data }) {
        const pixels = Uint8Array.from(data);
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
