"use client";

// What the tile grids (the Model contact sheet, the Render grid) share about a tile's image: the
// box it reserves from a stored size, and which thumbnail files it may load.
import type { RefObject } from "react";
import { thumbnailSources, useItemImageWidth, type ThumbnailFile } from "@/lib/image-width";
import { UNKNOWN_RATIO } from "./pending-tiles";

/** The proportions of a tile's image box: the image's own, kept between these so a strip or a tower stays a usable tile. */
const NARROWEST = 1 / 2;
const WIDEST = 4;
/** The tile's border and padding on each side, around its image. */
const TILE_INSET = 7;

/** The image box of a stored size, and whether the image is shown whole inside a box of other proportions. */
export function tileBox(size: { width?: number | null; height?: number | null }): { ratio: number; contain: boolean } {
  if (!size.width || !size.height) return { ratio: UNKNOWN_RATIO, contain: false };
  const own = size.width / size.height;
  const ratio = Math.min(WIDEST, Math.max(NARROWEST, own));
  return { ratio, contain: ratio !== own };
}

/**
 * The width in CSS pixels of a tile's image, measured from the list's first tile and updated when
 * the canvas changes width (useItemImageWidth). Null until the list is laid out in the browser.
 */
export function useTileImageWidth(list: RefObject<HTMLUListElement | null>): number | null {
  return useItemImageWidth(list, TILE_INSET);
}

/** The tile thumbnails, each at most twice the width of the narrowest tile image it may be used for (THUMBNAIL_SIZES). */
const TILE_FILES: readonly ThumbnailFile[] = [
  { size: "tile", width: 400 },
  { size: "tile-large", width: 600 },
];

/** The thumbnails a tile may load, as a `srcset` (thumbnailSources). */
export function tileSources(projectId: string, relPath: string, imageWidth: number): string {
  return thumbnailSources(projectId, relPath, TILE_FILES, imageWidth);
}
