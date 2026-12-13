"use client";

// What the tile grids (the Model contact sheet, the Render grid) share about a tile's image: the
// box it reserves from a stored size, and which thumbnail files it may load.
import { useLayoutEffect, useState, type RefObject } from "react";
import { thumbUrl } from "@/lib/client";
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
 * the canvas changes width. It tells the browser which thumbnail is sharp enough for the tile.
 * Null until the list is laid out in the browser: the tiles then load nothing yet, so the browser
 * chooses each thumbnail once, from the real width, instead of a guess and then again.
 */
export function useTileImageWidth(list: RefObject<HTMLUListElement | null>): number | null {
  const [width, setWidth] = useState<number | null>(null);
  // Measured before the first paint, so the first row starts loading at once.
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const measure = () => {
      const first = element.firstElementChild;
      if (first) setWidth(Math.round(first.getBoundingClientRect().width) - 2 * TILE_INSET);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [list]);
  return width;
}

/** The tile thumbnails, each at most twice the width of the narrowest tile image it may be used for (THUMBNAIL_SIZES). */
const TILE_FILES = [
  { size: "tile", width: 400 },
  { size: "tile-large", width: 600 },
] as const;

/**
 * The thumbnails a tile may load: only those no wider than twice its image, so the browser picks
 * the sharpest one the screen needs within that limit.
 */
export function tileSources(projectId: string, relPath: string, imageWidth: number): string {
  const allowed = TILE_FILES.filter((file) => file.width <= 2 * imageWidth);
  return (allowed.length ? allowed : TILE_FILES.slice(0, 1)).map((file) => `${thumbUrl(projectId, file.size, relPath)} ${file.width}w`).join(", ");
}
