import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, relative, sep } from "node:path";
import { projectDir, resolveInProject, thumbnailRelPath } from "@renderism/core";
import { thumbnailJpeg } from "@renderism/images";

/**
 * The thumbnail sizes, the only ones made: each is its box in the interface at twice its size, for
 * sharp screens. A screen that needs a new size adds it here.
 */
export const THUMBNAIL_SIZES = {
  /** The views panel's 52 x 36 px box. */
  panel: { width: 104, height: 72 },
  /**
   * A tile of the Model phase's contact sheet: the image at its own proportions, at most twice as
   * tall as it is wide. Tile images are 206 px wide and more, so this one is never more than twice
   * its box; on sharp screens `tile-large` serves tiles 300 px wide and more.
   */
  tile: { width: 400, height: 800, fit: "inside" },
  "tile-large": { width: 600, height: 1200, fit: "inside" },
  /**
   * A reference photo's card in Look: a 4:3 box, the photo cropped to fill it. Card images are 106
   * px wide and more, so `reference` is never more than twice its box; on sharp screens
   * `reference-large` serves cards 150 px wide and more.
   */
  reference: { width: 200, height: 150 },
  "reference-large": { width: 300, height: 225 },
  /** A material's 40 x 40 px swatch in Model: its texture. */
  swatch: { width: 80, height: 80 },
} as const satisfies Record<string, { width: number; height: number; fit?: "inside" }>;
export type ThumbnailSize = keyof typeof THUMBNAIL_SIZES;

export const isThumbnailSize = (size: string): size is ThumbnailSize => Object.hasOwn(THUMBNAIL_SIZES, size);

/** Only uploaded views, renders and the textures of a SketchUp file have thumbnails, and only image files among them. */
const THUMBNAIL_SOURCE = /^(inputs|renders|materials)\/.+\.(png|jpe?g|webp|avif|gif|tiff?)$/i;

/** Why a thumbnail cannot be had: the size, the path or the file. Anything else is a fault. */
export class ThumbnailRefused extends Error {}

/**
 * The path of an image's thumbnail, made on the first request and kept under the project's
 * `thumbs/` folder. Views added without the upload route (the seed script, older projects) get
 * theirs the same way. Throws `ThumbnailRefused` for a size not in `THUMBNAIL_SIZES`, a path that
 * leaves the project or is not an image under `inputs/`, `renders/` or `materials/`, and a file that cannot be read.
 */
export async function ensureThumbnail(projectId: string, relPath: string, size: string): Promise<string> {
  if (!isThumbnailSize(size)) throw new ThumbnailRefused(`"${size}" is not a thumbnail size; the sizes are ${Object.keys(THUMBNAIL_SIZES).join(", ")}.`);
  let source: string;
  try {
    source = resolveInProject(projectId, relPath);
  } catch {
    throw new ThumbnailRefused("The path leaves the project's folder.");
  }
  const inProject = relative(projectDir(projectId), source).split(sep).join("/");
  if (!THUMBNAIL_SOURCE.test(inProject)) throw new ThumbnailRefused("Only images under inputs/, renders/ or materials/ have thumbnails.");

  const out = resolveInProject(projectId, thumbnailRelPath(size, inProject));
  if (existsSync(out)) return out;

  const box = THUMBNAIL_SIZES[size];
  let bytes: Buffer;
  try {
    bytes = await thumbnailJpeg(source, box.width, box.height, "fit" in box ? box.fit : "cover");
  } catch (error) {
    throw new ThumbnailRefused(`${inProject} has no thumbnail: ${error instanceof Error ? error.message : String(error)}.`);
  }
  // Two requests for the same missing thumbnail can arrive at once: each writes its own file and
  // renames it into place, so the thumbnail is never seen half-written.
  mkdirSync(dirname(out), { recursive: true });
  const partial = `${out}.${randomUUID()}.partial`;
  try {
    writeFileSync(partial, bytes);
    renameSync(partial, out);
  } finally {
    rmSync(partial, { force: true });
  }
  return out;
}
