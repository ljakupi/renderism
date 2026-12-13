"use client";

import { CircleAlert, X } from "lucide-react";
import { memo, useMemo, useSyncExternalStore } from "react";
import type { FileSection } from "@/lib/model-files";
import type { PendingFile, Uploads } from "@/lib/uploads";
import { IconButton } from "./ui";

/** The box of a file being added, and of a view without a stored size. */
export const UNKNOWN_RATIO = 3 / 2;
/** The box of a file that could not be added: a strip, since there is no image to show. */
const REFUSED_RATIO = 4;
export const TILE = "min-w-0 rounded-2xl border bg-surface p-1.5";

/**
 * The tiles of the files being added to one section, as list items. This is the only part of the
 * canvas that follows upload progress, so a percent changes these tiles and nothing else.
 * `ratio` is the box of a file on its way, the same as the section's other tiles.
 */
export function PendingTiles({ uploads, section, ratio = UNKNOWN_RATIO }: { uploads: Uploads; section: FileSection; ratio?: number }) {
  const pending = useSyncExternalStore(uploads.subscribe, uploads.snapshot, uploads.snapshot);
  const here = useMemo(() => pending.filter((file) => file.becomes === section), [pending, section]);
  return here.map((file) => <PendingTile key={file.key} file={file} ratio={ratio} onDismiss={uploads.dismiss} />);
}

/** A file on its way, with how much of it has been sent; or one that could not be added, with why and what to do. */
const PendingTile = memo(function PendingTile({ file, ratio, onDismiss }: { file: PendingFile; ratio: number; onDismiss: (key: string) => void }) {
  if (file.error) {
    return (
      <li className={`${TILE} border-bad`}>
        <span className="flex w-full items-center justify-center rounded-md bg-bad-soft text-bad" style={{ aspectRatio: REFUSED_RATIO }}>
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
    <li className={`${TILE} border-line`}>
      <span className="flex w-full items-center justify-center rounded-md bg-sunken" style={{ aspectRatio: ratio }}>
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
});
