import sharp from "sharp";
import type { EncodedImage } from "./images.ts";
import type { Generated, ImageSize } from "./nano-banana.ts";

/**
 * Long side of what the real model returns at each size, measured (docs/STATUS.md): 1K with a
 * 2:1 source gives 1426 x 704, the 4K upscale 5704 x 2816.
 */
const LONG_SIDE: Record<ImageSize, number> = { "1K": 1426, "2K": 2852, "4K": 5704 };

/**
 * The image model's stand-in for the browser test (RENDERISM_STUB_IMAGE_MODEL): a copy of the
 * image at the size asked for, with its proportions. A render is tinted warm, so the compare
 * slider shows two different pictures; an upscale is the same picture, larger. Free and offline.
 */
export async function stubImage(image: EncodedImage, opts: { size: ImageSize; tint: boolean; signal?: AbortSignal }): Promise<Generated> {
  opts.signal?.throwIfAborted();
  const input = sharp(Buffer.from(image.data, "base64"));
  const { width, height } = await input.metadata();
  if (!width || !height) throw new Error("The image model stand-in could not read the image it was given.");
  const long = LONG_SIDE[opts.size];
  const size = width >= height
    ? { width: long, height: Math.round((long * height) / width) }
    : { width: Math.round((long * width) / height), height: long };
  let copy = input.resize({ ...size, fit: "fill" }).removeAlpha();
  if (opts.tint) copy = copy.linear([1, 0.96, 0.86], [10, 2, -4]);
  const png = await copy.png().toBuffer();
  opts.signal?.throwIfAborted();
  return { png, seconds: 0, usage: { stub: true } };
}
