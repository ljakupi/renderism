import sharp from "sharp";
import { fromPixels, readPixels, type Pixels } from "./pixels.ts";

/** A rectangle inside an image as fractions of its width and height: [left, top, right, bottom], each 0 to 1. */
export type Box = [number, number, number, number];

export type EncodedImage = { data: string; mimeType: string; width: number; height: number };

/**
 * A box that marks no usable part of a picture. It carries a plain `reason` the way core's FailureWithReason
 * does (core's reasonOf reads any error with one), so the architect sees the same sentence; this package
 * imports nothing of ours, so it cannot use core's class.
 */
class BoxRefused extends Error {
  readonly reason: string;
  constructor(message: string, reason: string) {
    super(message);
    this.name = "BoxRefused";
    this.reason = reason;
  }
}

/**
 * Open an image file the one way every package does, so crops and outline maps agree on what is up:
 * tolerant of small damage, with the camera's orientation tag applied.
 */
export const openImage = (path: string): sharp.Sharp => sharp(path, { failOn: "none" }).rotate();

/** The size an image is displayed at, from its header: a photo stored on its side has width and height swapped. */
function displayedSize(meta: sharp.Metadata): { width: number; height: number } | null {
  const swap = (meta.orientation ?? 1) >= 5; // tags 5 to 8 are the sideways ones
  const width = (swap ? meta.height : meta.width) ?? 0;
  const height = (swap ? meta.width : meta.height) ?? 0;
  return width && height ? { width, height } : null;
}

export async function imageSize(path: string): Promise<{ width: number; height: number }> {
  const size = displayedSize(await sharp(path).metadata());
  if (!size) throw new Error("not a readable image");
  return size;
}

/**
 * The size an uploaded file is displayed at, in pixels, or null when it is not a readable image.
 * Only the header is read, never the pixels, so a very large file is measured as fast as a small one.
 */
export async function measureImage(bytes: Uint8Array): Promise<{ width: number; height: number } | null> {
  if (bytes.byteLength === 0) return null;
  try {
    return displayedSize(await sharp(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)).metadata());
  } catch {
    return null;
  }
}

function boxToPixels(box: Box, width: number, height: number) {
  const [x0, y0, x1, y1] = box;
  if (![x0, y0, x1, y1].every((v) => v >= 0 && v <= 1) || x1 - x0 < 0.01 || y1 - y0 < 0.01) {
    // The assistant's mistake, not the file's: the architect is told to let it try again, not to export the view again.
    throw new BoxRefused(
      "box must be [left, top, right, bottom] as fractions between 0 and 1, with right > left and bottom > top",
      "The assistant marked a part of a picture in a way the app could not use. Ask the assistant to try again.",
    );
  }
  const left = Math.round(x0 * width);
  const top = Math.round(y0 * height);
  return { left, top, width: Math.max(8, Math.round((x1 - x0) * width)), height: Math.max(8, Math.round((y1 - y0) * height)) };
}

/**
 * Re-encode an image (or a part of it) as a JPEG no larger than `maxEdge` on its long side.
 * Used for everything sent to a model: Claude's eyes (small) and the image model's inputs (large).
 */
export async function encodeImage(path: string, opts: { maxEdge: number; quality?: number; box?: Box; minEdge?: number }): Promise<EncodedImage> {
  let image = openImage(path);
  let enlarge = false;
  if (opts.box) {
    const size = await imageSize(path);
    const region = boxToPixels(opts.box, size.width, size.height);
    region.width = Math.min(region.width, size.width - region.left);
    region.height = Math.min(region.height, size.height - region.top);
    image = sharp(await image.toBuffer()).extract(region);
    // A crop of a small render can be a few dozen pixels: enlarge it so a model can read it.
    enlarge = Boolean(opts.minEdge && Math.max(region.width, region.height) < opts.minEdge);
  }
  const edge = enlarge ? opts.minEdge! : opts.maxEdge;
  const { data, info } = await image
    .resize({ width: edge, height: edge, fit: "inside", withoutEnlargement: !enlarge })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: opts.quality ?? 85 })
    .toBuffer({ resolveWithObject: true });
  return { data: data.toString("base64"), mimeType: "image/jpeg", width: info.width, height: info.height };
}

/** The pixels of a boxed part of an image, at the image's own size. */
export async function readPart(path: string, box: Box): Promise<Pixels> {
  const size = await imageSize(path);
  const region = boxToPixels(box, size.width, size.height); // first, so that a wrong box is refused before the image is decoded
  const left = Math.min(region.left, size.width - 1), top = Math.min(region.top, size.height - 1);
  const { data, info } = await fromPixels(await readPixels(path))
    .extract({ left, top, width: Math.min(region.width, size.width - left), height: Math.min(region.height, size.height - top) })
    .raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** Size in pixels of a boxed part of an image. */
export async function boxSize(path: string, box: Box): Promise<{ width: number; height: number }> {
  const size = await imageSize(path);
  const { width, height } = boxToPixels(box, size.width, size.height);
  return { width, height };
}

/** Write a smaller JPEG copy for the browser next to a full-size render. */
export async function writeWebCopy(path: string, outPath: string, maxEdge = 2048) {
  await openImage(path).resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toFile(outPath);
}

/** The largest source, in pixels, a thumbnail is made from (50 megapixels). */
export const THUMBNAIL_MAX_PIXELS = 50_000_000;

/**
 * A small JPEG of an image, cropped to the shape of a `width` x `height` box and filling it, or with
 * `fit: "inside"` kept at its own proportions inside the box. A source smaller than the box is not
 * enlarged: the result is then as large as the source allows.
 * Throws when the file is not a readable image, or is larger than THUMBNAIL_MAX_PIXELS.
 */
export async function thumbnailJpeg(path: string, width: number, height: number, fit: "cover" | "inside" = "cover"): Promise<Buffer> {
  const source = await imageSize(path);
  // The views panel asks for a dozen thumbnails at once; a source this large would hold that much
  // memory for each. Views and renders are a few megapixels; larger is refused before decoding.
  if (source.width * source.height > THUMBNAIL_MAX_PIXELS) {
    throw new Error(`${source.width} x ${source.height} px is larger than the ${THUMBNAIL_MAX_PIXELS / 1e6} megapixels a thumbnail is made from`);
  }
  // sharp's own withoutEnlargement leaves a source that is smaller than the box in one direction
  // only at its full size, wider or taller than the box; scaling here keeps the result inside it.
  const fill = fit === "cover" ? Math.max(width / source.width, height / source.height) : Math.min(width / source.width, height / source.height);
  const scale = Math.min(1, fill);
  const out = {
    width: Math.max(1, Math.min(width, Math.round(source.width * scale))),
    height: Math.max(1, Math.min(height, Math.round(source.height * scale))),
  };
  return openImage(path).resize({ ...out, fit }).flatten({ background: "#ffffff" }).jpeg({ quality: 80 }).toBuffer();
}
