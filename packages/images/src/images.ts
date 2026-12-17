import sharp from "sharp";
import { FailureWithReason } from "@renderism/core";
import { fromPixels, readPixels, type Pixels } from "./pixels.ts";

/** A rectangle inside an image as fractions of its width and height: [left, top, right, bottom], each 0 to 1. */
export type Box = [number, number, number, number];

export type EncodedImage = { data: string; mimeType: string; width: number; height: number };

const open = (path: string) => sharp(path, { failOn: "none" }).rotate(); // rotate(): apply the camera's orientation tag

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
    throw new FailureWithReason(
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
  let image = open(path);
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
  await open(path).resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toFile(outPath);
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
  return open(path).resize({ ...out, fit }).flatten({ background: "#ffffff" }).jpeg({ quality: 80 }).toBuffer();
}

// ---------------------------------------------------------------------------------------------
// Structure check: does a render still show the building of its source image?
// ---------------------------------------------------------------------------------------------

/** The width outlines are compared at, in pixels: fine enough for a window, coarse enough to be quick. */
const W = 384;
const GRID = { cols: 4, rows: 3 };
const ROW_NAMES = ["top", "middle", "bottom"];
const COL_NAMES = ["far left", "centre left", "centre right", "far right"];

export type RegionNote = { where: string; structure: number; note: string };
export type StructureReport = {
  /** 0 to 1. Similarity of the two images' edge maps; higher means outlines sit in the same places. */
  score: number;
  /** The parts of the frame that differ most from the source, worst first. Hints for a closer look, not verdicts. */
  regions: RegionNote[];
};

async function pixels(path: string, width: number, height: number, channels: 1 | 3) {
  const image = open(path).resize(width, height, { fit: "fill" }).flatten({ background: "#ffffff" });
  return (channels === 1 ? image.greyscale() : image.toColourspace("srgb")).raw().toBuffer();
}

/** Binary edge map (strongest 12 % of gradients), softened, so a crisp line drawing and a soft photo compare fairly. */
function edgeMap(grey: Buffer, w: number, h: number): Float32Array {
  const mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = grey[i - w + 1]! + 2 * grey[i + 1]! + grey[i + w + 1]! - grey[i - w - 1]! - 2 * grey[i - 1]! - grey[i + w - 1]!;
      const gy = grey[i + w - 1]! + 2 * grey[i + w]! + grey[i + w + 1]! - grey[i - w - 1]! - 2 * grey[i - w]! - grey[i - w + 1]!;
      mag[i] = Math.hypot(gx, gy);
    }
  }
  const sorted = Float32Array.from(mag).sort();
  const threshold = Math.max(1, sorted[Math.floor(sorted.length * 0.88)]!);
  const binary = new Float32Array(w * h);
  for (let i = 0; i < mag.length; i++) binary[i] = mag[i]! >= threshold ? 1 : 0;
  // box blur, radius 2, two passes: tolerates outlines that moved by a pixel or two
  let src = binary;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        let n = 0;
        for (let dy = -2; dy <= 2; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            sum += src[yy * w + xx]!;
            n++;
          }
        }
        out[y * w + x] = sum / n;
      }
    }
    src = out;
  }
  return src;
}

function ssimWindow(a: Float32Array, b: Float32Array, w: number, x0: number, y0: number, size: number): number {
  let ma = 0, mb = 0;
  const n = size * size;
  for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) { ma += a[y * w + x]!; mb += b[y * w + x]!; }
  ma /= n; mb /= n;
  let va = 0, vb = 0, cov = 0;
  for (let y = y0; y < y0 + size; y++) {
    for (let x = x0; x < x0 + size; x++) {
      const da = a[y * w + x]! - ma, db = b[y * w + x]! - mb;
      va += da * da; vb += db * db; cov += da * db;
    }
  }
  va /= n; vb /= n; cov /= n;
  const c1 = 0.0001, c2 = 0.0009; // (0.01)^2 and (0.03)^2 for values in 0..1
  return ((2 * ma * mb + c1) * (2 * cov + c2)) / ((ma * ma + mb * mb + c1) * (va + vb + c2));
}

const FAMILIES = ["neutral", "warm (red, brick, wood, beige)", "green", "blue", "purple"] as const;
/** Colour family of one pixel: 0 neutral, 1 warm, 2 green, 3 blue, 4 purple. */
function family(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max === 0 || (max - min) / max < 0.18) return 0;
  const d = max - min;
  const hue = 60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  return hue < 58 || hue >= 330 ? 1 : hue < 170 ? 2 : hue < 260 ? 3 : 4; // lawns in modelling apps are yellow-green, about 65 to 75 degrees
}

/** What the render is not expected to show line for line at a pixel of the source (`OutlineMaps.unlike`). */
export const BLANK = 1;
export const PLANTING = 2;

export type OutlineMaps = {
  width: number;
  height: number;
  /** Softened edge maps of the two images, one value from 0 to 1 per pixel. */
  source: Float32Array;
  render: Float32Array;
  sourceColour: Buffer;
  renderColour: Buffer;
  /**
   * The pixels of the source whose outlines say nothing about the render, the others 0:
   * - BLANK: blank background (the empty light backdrop around a model), where the image model is
   *   meant to invent sky and surroundings;
   * - PLANTING: placeholder foliage, whose texture never matches real foliage line for line.
   */
  unlike: Uint8Array;
};

/** The outlines of a render and of the image it was made from, at one small size, so they can be laid over each other. */
export async function outlineMaps(sourcePath: string, renderPath: string): Promise<OutlineMaps> {
  const size = await imageSize(sourcePath);
  const h = Math.max(48, Math.round((W * size.height) / size.width / 8) * 8);
  const [sg, rg, sourceColour, renderColour] = await Promise.all([
    pixels(sourcePath, W, h, 1), pixels(renderPath, W, h, 1), pixels(sourcePath, W, h, 3), pixels(renderPath, W, h, 3),
  ]);
  const unlike = new Uint8Array(W * h);
  for (let i = 0; i < W * h; i++) {
    const r = sourceColour[i * 3]!, g = sourceColour[i * 3 + 1]!, b = sourceColour[i * 3 + 2]!;
    const min = Math.min(r, g, b), max = Math.max(r, g, b);
    unlike[i] = family(r, g, b) === 2 ? PLANTING : min > 215 && (max - min) / max < 0.08 ? BLANK : 0;
  }
  return { width: W, height: h, source: edgeMap(sg, W, h), render: edgeMap(rg, W, h), sourceColour, renderColour, unlike };
}

/**
 * Compare a render with the image it was made from. Edge maps are compared, not colours,
 * so new materials and light do not count against the render, but moved, missing or
 * invented outlines do. Colour is only used for one coarse check: a part of the frame where
 * a clearly coloured area of the source (lawn, brick) mostly lost that colour.
 */
export async function compareStructure(sourcePath: string, renderPath: string): Promise<StructureReport> {
  const { height: h, source: a, render: b, sourceColour: sc, renderColour: rc, unlike } = await outlineMaps(sourcePath, renderPath);

  const cellW = W / GRID.cols, cellH = h / GRID.rows;
  const cells = Array.from({ length: GRID.cols * GRID.rows }, () => ({ sum: 0, n: 0 }));
  /** A window mostly on blank background or planting is left out; the colour check below covers lawns and trees. */
  const skipped = (x0: number, y0: number) => {
    let n = 0;
    for (let y = y0; y < y0 + 8; y++) for (let x = x0; x < x0 + 8; x++) n += unlike[y * W + x] ? 1 : 0;
    return n > 38; // more than 60 % of the window
  };

  let total = 0, count = 0;
  for (let y = 0; y + 8 <= h; y += 4) {
    for (let x = 0; x + 8 <= W; x += 4) {
      if (skipped(x, y)) continue;
      const v = ssimWindow(a, b, W, x, y, 8);
      total += v; count++;
      const cell = cells[Math.min(GRID.rows - 1, Math.floor((y + 4) / cellH)) * GRID.cols + Math.min(GRID.cols - 1, Math.floor((x + 4) / cellW))]!;
      cell.sum += v; cell.n++;
    }
  }
  const score = count ? total / count : 1;

  /** Share of each colour family in one grid cell. */
  const shares = (buffer: Buffer, col: number, row: number) => {
    const out = [0, 0, 0, 0, 0];
    let n = 0;
    for (let y = Math.floor(row * cellH); y < Math.floor((row + 1) * cellH); y++) {
      for (let x = Math.floor(col * cellW); x < Math.floor((col + 1) * cellW); x++) {
        const i = (y * W + x) * 3;
        out[family(buffer[i]!, buffer[i + 1]!, buffer[i + 2]!)]!++;
        n++;
      }
    }
    return out.map((v) => v / n);
  };

  const regions: RegionNote[] = [];
  for (let row = 0; row < GRID.rows; row++) {
    for (let col = 0; col < GRID.cols; col++) {
      const cell = cells[row * GRID.cols + col]!;
      const structure = cell.n ? cell.sum / cell.n : 1;
      const from = shares(sc, col, row), to = shares(rc, col, row);
      const notes: string[] = [];
      // A clearly coloured area of the source (lawn, brick, water) that mostly lost its colour was probably replaced.
      for (let f = 1; f < FAMILIES.length; f++) {
        if (from[f]! >= 0.15 && to[f]! < from[f]! * 0.4) {
          notes.push(`${FAMILIES[f]} covered ${Math.round(from[f]! * 100)} % of this part in the source and ${Math.round(to[f]! * 100)} % in the render`);
        }
      }
      if (cell.n >= 20 && structure < score - 0.12) notes.push("outlines differ more here than elsewhere");
      if (notes.length) regions.push({ where: `${ROW_NAMES[row]} ${COL_NAMES[col]}`, structure: Number(structure.toFixed(2)), note: notes.join("; ") });
    }
  }
  regions.sort((x, y) => x.structure - y.structure);
  return { score: Number(score.toFixed(3)), regions: regions.slice(0, 5) };
}
