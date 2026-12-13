"use client";

import { ArrowLeftRight, CircleAlert, Images, Trash2, Upload, X } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import type { InputFile } from "@renderism/core";
import { thumbUrl } from "@/lib/client";
import type { PendingFile } from "@/lib/uploads";
import { IconButton } from "./ui";

/** Tiles whose images load at once: the first row at the widest canvas; the rest wait until scrolled to. */
const EAGER = 6;
/** The proportions of a tile's image box: the view's own, kept between these so a strip or a tower stays a usable tile. */
const NARROWEST = 1 / 2;
const WIDEST = 4;
/** The box of a view without a stored size. */
const UNKNOWN = 3 / 2;

/** The image box of a view, from its stored size, and whether the image is shown whole inside a box of other proportions. */
export function tileBox(view: Pick<InputFile, "width" | "height">): { ratio: number; contain: boolean } {
  if (!view.width || !view.height) return { ratio: UNKNOWN, contain: false };
  const own = view.width / view.height;
  const ratio = Math.min(WIDEST, Math.max(NARROWEST, own));
  return { ratio, contain: ratio !== own };
}

export type SheetActions = {
  open: (relPath: string) => void;
  remove: (view: InputFile) => void;
  useAsReference: (view: InputFile) => void;
  dismiss: (key: string) => void;
  choose: () => void;
};

type Props = { projectId: string; views: InputFile[]; pending: readonly PendingFile[]; actions: SheetActions };

/** The views as a contact sheet: one tile per view, a tile per file being added, and the drop tile last. */
export const ContactSheet = memo(function ContactSheet({ projectId, views, pending, actions }: Props) {
  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h3 id="views-heading" className="text-[15px] font-semibold">Views</h3>
        <p className="text-[13px] text-ink-soft">Screenshots or exports from your modelling program, one per view you want rendered</p>
      </div>
      <ul aria-labelledby="views-heading" className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] items-start gap-3.5">
        {views.map((view, index) => (
          <ViewTile key={view.id} projectId={projectId} view={view} eager={index < EAGER} actions={actions} />
        ))}
        {pending.map((file) => (
          <PendingTile key={file.key} file={file} onDismiss={actions.dismiss} />
        ))}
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

const tile = "min-w-0 rounded-2xl border bg-surface p-1.5";

function ViewTile({ projectId, view, eager, actions }: { projectId: string; view: InputFile; eager: boolean; actions: SheetActions }) {
  const { ratio, contain } = tileBox(view);
  const [failed, setFailed] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  // An error that came before the page was hydrated never reached onError.
  useEffect(() => {
    const img = image.current;
    if (img?.complete && img.naturalWidth === 0) setFailed(true);
  }, []);

  return (
    <li className={`${tile} border-line`}>
      <button type="button" onClick={() => actions.open(view.relPath)} aria-label={`Open ${view.filename}`} className="block w-full rounded-md">
        {failed ? (
          <span className="flex w-full flex-col items-center justify-center gap-1.5 rounded-md bg-sunken text-[13px] text-ink-faint" style={{ aspectRatio: ratio }}>
            <Images className="size-4" aria-hidden />
            This image can&apos;t be shown
          </span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            ref={image}
            src={thumbUrl(projectId, "tile", view.relPath)}
            alt=""
            width={view.width ?? undefined}
            height={view.height ?? undefined}
            loading={eager ? "eager" : "lazy"}
            decoding="async"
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
        <IconButton label={`Remove ${view.filename}`} danger onClick={() => actions.remove(view)}>
          <Trash2 className="size-4" aria-hidden />
        </IconButton>
      </div>
    </li>
  );
}

/** A file on its way, with how much of it has been sent; or one that could not be added, with why and what to do. */
export function PendingTile({ file, onDismiss }: { file: PendingFile; onDismiss: (key: string) => void }) {
  if (file.error) {
    return (
      <li className={`${tile} border-bad`}>
        <span className="flex w-full items-center justify-center rounded-md bg-bad-soft text-bad" style={{ aspectRatio: WIDEST }}>
          <CircleAlert className="size-4" aria-hidden />
        </span>
        <div className="flex items-start gap-0.5 pb-1 pl-1.5 pt-2">
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[13px] font-medium" title={file.name}>{file.name}</p>
            <p role="alert" className="mt-1 text-xs leading-snug text-bad">{file.error}</p>
          </div>
          <IconButton label={`Dismiss ${file.name}`} onClick={() => onDismiss(file.key)}>
            <X className="size-4" aria-hidden />
          </IconButton>
        </div>
      </li>
    );
  }
  const saving = file.percent >= 100;
  return (
    <li className={`${tile} border-line`}>
      <span className="flex w-full items-center justify-center rounded-md bg-sunken" style={{ aspectRatio: UNKNOWN }}>
        <span
          role="progressbar"
          aria-label={`Adding ${file.name}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={file.percent}
          className="h-1 w-3/5 overflow-hidden rounded-full bg-line-strong"
        >
          <span className="block h-full origin-left bg-accent transition-transform" style={{ transform: `scaleX(${file.percent / 100})` }} />
        </span>
      </span>
      <div className="pb-0.5 pl-1.5 pt-2 leading-tight">
        <p className="truncate text-[13px] font-medium" title={file.name}>{file.name}</p>
        <p className="figures mt-0.5 text-xs text-ink-faint">{saving ? "Saving" : `Uploading ${file.percent}%`}</p>
      </div>
    </li>
  );
}
