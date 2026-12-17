// Structure check: does a render still show the building of its source image?
import sharp from "sharp";
import { imageSize } from "@renderism/images";

const open = (path: string) => sharp(path, { failOn: "none" }).rotate(); // rotate(): apply the camera's orientation tag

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
