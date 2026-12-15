// The same areas of a source view and of its render, enlarged and side by side (issue #112), for
// whoever compares the two. The app chooses the areas, so that no part of the frame is skipped.
import sharp from "sharp";
import type { Framing } from "./framing.ts";
import { imageSize, type Box, type EncodedImage } from "./images.ts";

/** An area, as fractions of the source's frame, and what the source and the render show there. */
export type CheckPair = { area: Box; source: EncodedImage; render: EncodedImage };

/**
 * How many areas a view is divided into. With six, an area of a render at working size is about 550 px
 * wide and is shown at about twice its size; each further area adds two pictures to what a check costs.
 */
const AREAS = { least: 4, most: 6 };
/** Neighbouring areas share this much of an area's width or height, so that what one cuts through the other shows whole. */
const OVERLAP = 0.2;
/** The long side of every crop in pixels. A source and a render of different sizes are shown equally large. */
const CROP_EDGE = 1024;
/** A picture is read at no more than this many pixels on its long side: enough for CROP_EDGE, and a huge export does not fill the memory. */
const READ_EDGE = 3000;
/** Fills a render's crop where the render does not reach: a colour no building, sky or planting has. */
const OUTSIDE = { r: 0, g: 255, b: 255 };
/** That colour's name, for the text that goes with the crops. */
export const OUTSIDE_COLOUR = "cyan";

type Grid = { cols: number; rows: number };
const upTo = (most: number) => Array.from({ length: most }, (_, i) => i + 1);
const GRIDS: Grid[] = upTo(AREAS.most).flatMap((cols) => upTo(AREAS.most).map((rows) => ({ cols, rows })))
  .filter(({ cols, rows }) => cols * rows >= AREAS.least && cols * rows <= AREAS.most);

/** One side of the frame in `count` overlapping stretches. */
function stretches(count: number): [from: number, to: number][] {
  const inFrame = (value: number) => Number(Math.min(1, Math.max(0, value)).toFixed(4));
  const margin = OVERLAP / 2;
  return Array.from({ length: count }, (_, i) => [inFrame((i - margin) / count), inFrame((i + 1 + margin) / count)]);
}

/**
 * The areas of a view of this size, row by row from the top left: overlapping tiles that cover the
 * frame, in the grid whose tiles are nearest to square.
 */
export function checkAreas({ width, height }: { width: number; height: number }): Box[] {
  const fromSquare = ({ cols, rows }: Grid) => Math.abs(Math.log((width / cols) / (height / rows)));
  const { cols, rows } = GRIDS.reduce((best, grid) => (fromSquare(grid) < fromSquare(best) ? grid : best));
  return stretches(rows).flatMap(([top, bottom]) => stretches(cols).map(([left, right]): Box => [left, top, right, bottom]));
}

/** Where an area of the source is in the render, as fractions of the render's frame; it can reach beyond it. */
function areaInRender([left, top, right, bottom]: Box, { scale, shiftX, shiftY }: Framing, aspect: number): Box {
  const x = (at: number) => 0.5 + scale * (at - 0.5) + shiftX;
  const y = (at: number) => 0.5 + scale * (at - 0.5) + shiftY * aspect; // both shifts are fractions of the frame's width
  return [x(left), y(top), x(right), y(bottom)];
}

type Pixels = { data: Buffer; width: number; height: number };

async function readPixels(path: string): Promise<Pixels> {
  const { data, info } = await sharp(path, { failOn: "none" }).rotate()
    .resize({ width: READ_EDGE, height: READ_EDGE, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" }).toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** One direction of a crop: which pixels of the picture it takes, and where they go among the crop's `out` pixels. */
function span(from: number, to: number, pixels: number, out: number) {
  const within = (value: number, most: number) => Math.min(most, Math.max(0, Math.round(value)));
  const start = within(from * pixels, pixels);
  const end = within(to * pixels, pixels);
  const place = (pixel: number) => within(((pixel / pixels - from) / (to - from)) * out, out);
  return { start, taken: end - start, at: place(start), size: place(end) - place(start) };
}

/** The part `box` of a picture at the given size; what lies outside the picture is filled with OUTSIDE. */
async function crop(picture: Pixels, box: Box, size: { width: number; height: number }): Promise<EncodedImage> {
  const across = span(box[0], box[2], picture.width, size.width);
  const down = span(box[1], box[3], picture.height, size.height);
  let image = sharp({ create: { ...size, channels: 3, background: OUTSIDE } });
  if (across.taken > 0 && down.taken > 0 && across.size > 0 && down.size > 0) {
    const part = await sharp(picture.data, { raw: { width: picture.width, height: picture.height, channels: 3 } })
      .extract({ left: across.start, top: down.start, width: across.taken, height: down.taken })
      .resize(across.size, down.size, { fit: "fill" }).raw().toBuffer();
    image = image.composite([{ input: part, raw: { width: across.size, height: down.size, channels: 3 }, left: across.at, top: down.at }]);
  }
  const data = await image.jpeg({ quality: 88 }).toBuffer();
  return { data: data.toString("base64"), mimeType: "image/jpeg", ...size };
}

/**
 * Every area of a source view with what the source and its render show there. `framing` says where
 * the render has the source's content (`checkCamera`), so a reframed render is lined up first. Like
 * `checkCamera`, it looks at the render in the source's proportions.
 */
export async function checkPairs(sourcePath: string, renderPath: string, framing: Framing): Promise<CheckPair[]> {
  const size = await imageSize(sourcePath);
  const [source, render] = await Promise.all([readPixels(sourcePath), readPixels(renderPath)]);
  return Promise.all(checkAreas(size).map(async (area) => {
    const width = (area[2] - area[0]) * size.width, height = (area[3] - area[1]) * size.height;
    const enlarge = CROP_EDGE / Math.max(width, height);
    const out = { width: Math.max(1, Math.round(width * enlarge)), height: Math.max(1, Math.round(height * enlarge)) };
    const [inSource, inRender] = await Promise.all([crop(source, area, out), crop(render, areaInRender(area, framing, size.width / size.height), out)]);
    return { area, source: inSource, render: inRender };
  }));
}
