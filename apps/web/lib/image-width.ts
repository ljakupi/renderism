// Which file a grid of images loads: the width of an item's image measured in the browser, and
// the thumbnails offered for that width.
import { useLayoutEffect, useState, type RefObject } from "react";
import { thumbUrl, type ThumbnailSize } from "./client";

/**
 * The width in CSS pixels of the image in a list's items, measured from the first item less its
 * border and padding (`inset`, each side), and again when the list changes width. It tells the
 * browser which file is sharp enough. Null until the list is laid out in the browser: the images
 * then load nothing yet, so the browser chooses each file once, from the real width, instead of a
 * guess and then again.
 */
export function useItemImageWidth(list: RefObject<HTMLElement | null>, inset: number): number | null {
  const [width, setWidth] = useState<number | null>(null);
  // Measured before the first paint, so the first images start loading at once.
  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    const measure = () => {
      const first = element.firstElementChild;
      if (first) setWidth(Math.round(first.getBoundingClientRect().width) - 2 * inset);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [list, inset]);
  return width;
}

export type ThumbnailFile = { size: ThumbnailSize; width: number };

/**
 * The thumbnails an image may load, as a `srcset`: only those no wider than twice the image, so the
 * browser picks the sharpest one the screen needs within that limit; the smallest when none is.
 */
export function thumbnailSources(projectId: string, relPath: string, files: readonly ThumbnailFile[], imageWidth: number): string {
  const allowed = files.filter((file) => file.width <= 2 * imageWidth);
  return (allowed.length ? allowed : files.slice(0, 1)).map((file) => `${thumbUrl(projectId, file.size, relPath)} ${file.width}w`).join(", ");
}
