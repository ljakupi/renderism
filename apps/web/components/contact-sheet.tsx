"use client";

import { ArrowLeftRight, Images, Trash2, Upload } from "lucide-react";
import { memo, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { InputFile } from "@renderism/core";
import { thumbUrl } from "@/lib/client";
import type { Uploads } from "@/lib/uploads";
import { PendingTiles, TILE, UNKNOWN_RATIO } from "./pending-tiles";
import { IconButton } from "./ui";

/** Tiles whose images load at once: the first row at the widest canvas; the rest wait until scrolled to. */
const EAGER = 6;
/** The proportions of a tile's image box: the view's own, kept between these so a strip or a tower stays a usable tile. */
const NARROWEST = 1 / 2;
const WIDEST = 4;
/** The tile's border and padding on each side, around its image. */
const TILE_INSET = 7;

/** The image box of a view, from its stored size, and whether the image is shown whole inside a box of other proportions. */
export function tileBox(view: Pick<InputFile, "width" | "height">): { ratio: number; contain: boolean } {
  if (!view.width || !view.height) return { ratio: UNKNOWN_RATIO, contain: false };
  const own = view.width / view.height;
  const ratio = Math.min(WIDEST, Math.max(NARROWEST, own));
  return { ratio, contain: ratio !== own };
}

export type SheetActions = {
  open: (relPath: string) => void;
  /** Resolves to whether the view was removed. */
  remove: (view: InputFile) => Promise<boolean>;
  useAsReference: (view: InputFile) => void;
  choose: () => void;
};

type Props = { projectId: string; views: InputFile[]; uploads: Uploads; actions: SheetActions };

/** The views as a contact sheet: one tile per view, a tile per file being added, and the drop tile last. */
export const ContactSheet = memo(function ContactSheet({ projectId, views, uploads, actions }: Props) {
  const list = useRef<HTMLUListElement>(null);
  const imageWidth = useTileImageWidth(list);
  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h3 id="views-heading" className="text-[15px] font-semibold">Views</h3>
        <p className="text-[13px] text-ink-soft">Screenshots or exports from your modelling program, one per view you want rendered</p>
      </div>
      <ul ref={list} aria-labelledby="views-heading" className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] items-start gap-3.5">
        {views.map((view, index) => (
          <ViewTile key={view.id} projectId={projectId} view={view} eager={index < EAGER} imageWidth={imageWidth} actions={actions} />
        ))}
        <PendingTiles uploads={uploads} section="view" />
        <li className="self-stretch">
          <button
            type="button"
            onClick={actions.choose}
            className="flex size-full min-h-[150px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-concrete px-4 text-center text-[13px] text-ink-soft transition-colors hover:border-ink-faint hover:text-ink"
          >
            <Upload className="size-4" aria-hidden />
            Drop images here, or choose files
          </button>
        </li>
      </ul>
    </div>
  );
});

/**
 * The width in CSS pixels of a tile's image, measured from the sheet's first tile and updated when
 * the canvas changes width. It tells the browser which thumbnail is sharp enough for the tile.
 * Null until the sheet is laid out in the browser: the tiles then load nothing yet, so the browser
 * chooses each thumbnail once, from the real width, instead of a guess and then again.
 */
function useTileImageWidth(list: RefObject<HTMLUListElement | null>): number | null {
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

/**
 * Where the focus goes once a tile is removed: to what takes its place, the next tile or the drop
 * tile; or, when the last view went and the canvas shows how to start, to its first control.
 * Taken before the removal, since the page may drop the tile before the removal answers.
 */
export function placeOf(item: HTMLLIElement | null): () => void {
  const list = item?.parentElement;
  const canvas = item?.closest("main");
  if (!item || !list || !canvas) return () => {};
  const index = [...list.children].indexOf(item);
  return () =>
    requestAnimationFrame(() => {
      const next = list.isConnected ? (list.children[index] ?? list.lastElementChild) : canvas;
      next?.querySelector<HTMLElement>("button")?.focus();
    });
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
function tileSources(projectId: string, relPath: string, imageWidth: number): string {
  const allowed = TILE_FILES.filter((file) => file.width <= 2 * imageWidth);
  return (allowed.length ? allowed : TILE_FILES.slice(0, 1)).map((file) => `${thumbUrl(projectId, file.size, relPath)} ${file.width}w`).join(", ");
}

type TileProps = { projectId: string; view: InputFile; eager: boolean; imageWidth: number | null; actions: SheetActions };

const ViewTile = memo(function ViewTile({ projectId, view, eager, imageWidth, actions }: TileProps) {
  const { ratio, contain } = tileBox(view);
  const [failed, setFailed] = useState(false);
  const item = useRef<HTMLLIElement>(null);

  async function remove() {
    const focusNext = placeOf(item.current);
    if (await actions.remove(view)) focusNext();
  }

  return (
    <li ref={item} className={`${TILE} border-line`}>
      <button type="button" onClick={() => actions.open(view.relPath)} aria-label={`Open ${view.filename}`} className="block w-full rounded-md">
        {failed ? (
          <span className="flex w-full flex-col items-center justify-center gap-1.5 rounded-md bg-sunken text-[13px] text-ink-faint" style={{ aspectRatio: ratio }}>
            <Images className="size-4" aria-hidden />
            This image can&apos;t be shown
          </span>
        ) : (
          // The box comes from the stored size, so it stands before there is anything to load into it.
          // `loading`, `sizes` and `srcSet` come before `src`, so the browser has them when it chooses the file.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            sizes={imageWidth === null ? undefined : `${imageWidth}px`}
            srcSet={imageWidth === null ? undefined : tileSources(projectId, view.relPath, imageWidth)}
            src={imageWidth === null ? undefined : thumbUrl(projectId, "tile", view.relPath)}
            alt=""
            width={view.width ?? undefined}
            height={view.height ?? undefined}
            onError={() => setFailed(true)}
            className="block h-auto w-full rounded-md bg-sunken"
            style={{ aspectRatio: ratio, objectFit: contain ? "contain" : "cover" }}
          />
        )}
      </button>
      <div className="flex items-start gap-0.5 pb-0.5 pl-1.5 pt-2">
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-[13px] font-medium" title={view.filename}>{view.filename}</p>
          <p className="figures mt-0.5 text-xs text-ink-faint">{view.width && view.height ? `${view.width} × ${view.height}` : "Size unknown"}</p>
        </div>
        <IconButton label={`Use ${view.filename} as a reference photo instead`} onClick={() => actions.useAsReference(view)}>
          <ArrowLeftRight className="size-4" aria-hidden />
        </IconButton>
        <IconButton label={`Remove ${view.filename}`} danger onClick={() => void remove()}>
          <Trash2 className="size-4" aria-hidden />
        </IconButton>
      </div>
    </li>
  );
});
