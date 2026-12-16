"use client";

import { ArrowLeftRight, Highlighter, Images, Trash2, Upload } from "lucide-react";
import { memo, useMemo, useRef, useState } from "react";
import type { InputFile, View, ViewGroup } from "@renderism/core";
import { count, thumbUrl } from "@/lib/client";
import { placeOf } from "@/lib/focus";
import { useLive } from "@/lib/live";
import { groupLabel, viewName } from "@/lib/shot-list";
import type { Uploads } from "@/lib/uploads";
import { PendingTiles, TILE } from "./pending-tiles";
import { tileBox, tileSources, useTileImageWidth } from "./tile-images";
import { IconButton } from "./ui";

/** Tiles whose images load at once: the first row at the widest canvas; the rest wait until scrolled to. */
const EAGER = 6;

export type SheetActions = {
  open: (relPath: string) => void;
  /** Resolves to whether the view was removed. */
  remove: (view: InputFile) => Promise<boolean>;
  /** Open a view to draw on it what to add, remove or change. */
  draw: (view: InputFile) => void;
  useAsReference: (view: InputFile) => void;
  choose: () => void;
};

type Props = { projectId: string; views: InputFile[]; listed: ReadonlyMap<string, View>; uploads: Uploads; actions: SheetActions };

/** The views as a contact sheet: one tile per view, a tile per file being added, and the drop tile last. */
export const ContactSheet = memo(function ContactSheet({ projectId, views, listed, uploads, actions }: Props) {
  const list = useRef<HTMLUListElement>(null);
  const imageWidth = useTileImageWidth(list);
  const marks = useLive((state) => state.marks);
  const marksOn = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { viewId } of marks) counts.set(viewId, (counts.get(viewId) ?? 0) + 1);
    return counts;
  }, [marks]);
  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h3 id="views-heading" className="text-[15px] font-semibold">Views</h3>
        <p className="text-[13px] text-ink-soft">Screenshots or exports from your modelling program, one per view you want rendered</p>
      </div>
      <ul ref={list} aria-labelledby="views-heading" className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] items-start gap-3.5">
        {views.map((view, index) => (
          <ViewTile key={view.id} projectId={projectId} view={view} name={viewName(view, listed.get(view.id))} group={listed.get(view.id)?.group ?? null} marks={marksOn.get(listed.get(view.id)?.id ?? "") ?? 0} eager={index < EAGER} imageWidth={imageWidth} actions={actions} />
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

type TileProps = { projectId: string; view: InputFile; name: string; group: ViewGroup | null; marks: number; eager: boolean; imageWidth: number | null; actions: SheetActions };

const ViewTile = memo(function ViewTile({ projectId, view, name, group, marks, eager, imageWidth, actions }: TileProps) {
  const { ratio, contain } = tileBox(view);
  const [failed, setFailed] = useState(false);
  const item = useRef<HTMLLIElement>(null);

  async function remove() {
    const focusNext = placeOf(item.current);
    if (await actions.remove(view)) focusNext();
  }

  return (
    <li ref={item} className={`${TILE} border-line`}>
      <div className="relative">
        <button type="button" onClick={() => actions.open(view.relPath)} aria-label={`Open ${name}`} className="block w-full rounded-md">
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
        {group && <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-surface px-2 py-px text-xs text-ink-soft">{groupLabel(group)}</span>}
      </div>
      <div className="flex items-start gap-0.5 pb-0.5 pl-1.5 pt-2">
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-[13px] font-medium" title={view.filename}>{name}</p>
          <p className="figures mt-0.5 text-xs text-ink-faint">{view.width && view.height ? `${view.width} × ${view.height}` : "Size unknown"}{marks > 0 && ` · ${count(marks, "mark", "marks")}`}</p>
        </div>
        <IconButton label={`Draw on ${name}`} onClick={() => actions.draw(view)}>
          <Highlighter className="size-4" aria-hidden />
        </IconButton>
        <IconButton label={`Use ${name} as a reference photo instead`} onClick={() => actions.useAsReference(view)}>
          <ArrowLeftRight className="size-4" aria-hidden />
        </IconButton>
        <IconButton label={`Remove ${name}`} danger onClick={() => void remove()}>
          <Trash2 className="size-4" aria-hidden />
        </IconButton>
      </div>
    </li>
  );
});
