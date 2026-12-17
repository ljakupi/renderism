import sharp from "sharp";
import type { EncodedImage } from "@renderism/images";
import type { Generated, ImageSize } from "./nano-banana.ts";

/**
 * Long side of what the real model returns at each size, measured (docs/STATUS.md): 1K with a
 * 2:1 source gives 1426 x 704, the 4K upscale 5704 x 2816.
 */
const LONG_SIDE: Record<ImageSize, number> = { "1K": 1426, "2K": 2852, "4K": 5704 };

/** Width by height. A render keeps its source's proportions up to this, wide or tall. */
const WIDEST_KEPT = 21 / 9;
/** What the model accepts for a view beyond that (docs/phase0-findings.md). */
const WIDE_RATIOS = [WIDEST_KEPT, 4, 8];
const TALL_RATIOS = [1 / 4, 1 / 8];

/**
 * The proportions a render of a source comes back in. That the real model answers a very wide or
 * tall view in the nearest proportions it accepts is an assumption (the owner's decision in #67),
 * not a measurement; only a 2:1 source was measured, and it came back 2:1.
 */
function renderRatio(source: number): number {
  if (Math.max(source, 1 / source) <= WIDEST_KEPT) return source;
  // Compared as factors, so that wide and tall views are treated alike.
  const distance = (ratio: number) => Math.abs(Math.log(ratio / source));
  return (source > 1 ? WIDE_RATIOS : TALL_RATIOS).reduce((nearest, ratio) => (distance(ratio) < distance(nearest) ? ratio : nearest));
}

/**
 * The image model's stand-in for the browser test (RENDERISM_STUB_IMAGE_MODEL): a copy of the
 * image at the size asked for. A render is tinted warm, so the compare slider shows two different
 * pictures, and a very wide or tall one is stretched to proportions the model accepts; an upscale
 * is the same picture, larger. Free and offline.
 */
export async function stubImage(image: EncodedImage, opts: { size: ImageSize; task: "render" | "upscale"; signal?: AbortSignal }): Promise<Generated> {
  opts.signal?.throwIfAborted();
  const input = sharp(Buffer.from(image.data, "base64"));
  const { width, height } = await input.metadata();
  if (!width || !height) throw new Error("The image model stand-in could not read the image it was given.");
  const long = LONG_SIDE[opts.size];
  const ratio = opts.task === "render" ? renderRatio(width / height) : width / height;
  const size = ratio >= 1
    ? { width: long, height: Math.round(long / ratio) }
    : { width: Math.round(long * ratio), height: long };
  let copy = input.resize({ ...size, fit: "fill" }).removeAlpha();
  if (opts.task === "render") copy = copy.linear([1, 0.96, 0.86], [10, 2, -4]);
  const png = await copy.png().toBuffer();
  opts.signal?.throwIfAborted();
  return { png, seconds: 0, usage: null, standIn: true };
}
