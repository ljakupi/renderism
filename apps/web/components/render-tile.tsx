"use client";

import { CircleAlert, Images } from "lucide-react";
import { memo, useEffect, useState } from "react";
import type { Artifact, InputFile, Job } from "@renderism/core";
import { isImageName, thumbUrl } from "@/lib/client";
import { timeLeft, type RenderState } from "@/lib/render-states";
import { TILE } from "./pending-tiles";
import { DOUBTFUL, structureOf, webOf } from "./renders";
import { tileBox, tileSources } from "./tile-images";
import { Badge, cx } from "./ui";

/** What one tile of the Render grid shows: the view, its chosen render and how many it has, its state, and the render of it under way. */
export type TileEntry = {
  view: InputFile;
  chosen: Artifact | null;
  /** The chosen render's place among the view's renders, oldest first, from 1; 0 without renders. */
  version: number;
  versions: number;
  state: RenderState;
  /** The render of the view that runs or waits, while its state is "Rendering". */
  job: Job | null;
};

export type OpenView = (view: InputFile, render: Artifact | null) => void;

const numberOf = (value: unknown) => (typeof value === "number" && value > 0 ? value : null);

/** The small note on a render's corner: the agent's notes first, then a doubtful automatic check. */
function noteOf(render: Artifact): string | null {
  if (render.meta.caveats) return "See notes";
  const structure = structureOf(render);
  return structure !== undefined && structure < DOUBTFUL ? "Check geometry" : null;
}

const STATE_TONE = { "not-rendered": "neutral", rendering: "accent", rendered: "neutral", failed: "bad" } as const;

/** Tiles compare their entries field by field: a progress event replaces only the entry of the view it is about. */
const sameState = (a: RenderState, b: RenderState) =>
  a.key === b.key && (a.key !== "rendered" || (b.key === "rendered" && a.version === b.version && a.versions === b.versions)) && (a.key !== "failed" || (b.key === "failed" && a.reason === b.reason));
export const sameEntry = (a: TileEntry, b: TileEntry) =>
  a.view === b.view && a.chosen === b.chosen && a.version === b.version && a.versions === b.versions && a.job === b.job && sameState(a.state, b.state);

type Props = { projectId: string; entry: TileEntry; eager: boolean; imageWidth: number | null; onOpen: OpenView };

/** One view in the Render grid: its picture, its name, which version is shown and where it stands. */
export const RenderTile = memo(
  function RenderTile({ projectId, entry, eager, imageWidth, onOpen }: Props) {
    const { view, chosen, version, versions, state, job } = entry;
    const rendering = state.key === "rendering";
    // The box comes from the stored size of what fills it: the render's own, or the view's before it has one.
    const { ratio, contain } = tileBox(chosen ? { width: numberOf(chosen.meta.width), height: numberOf(chosen.meta.height) } : view);
    const picture: Picture | null = rendering
      ? isImageName(view.filename) ? { relPath: view.relPath, alt: "", dim: true } : null
      : chosen ? { relPath: webOf(chosen), alt: `Render: ${view.filename}`, dim: false } : null;
    const note = !rendering && chosen ? noteOf(chosen) : null;
    const detail = rendering ? `Version ${versions + 1}` : version > 0 ? `Version ${version} of ${versions}` : "No version yet";

    return (
      <li className={`${TILE} border-line`}>
        <div className="relative">
          <button type="button" onClick={() => onOpen(view, chosen)} aria-label={`Open ${view.filename}`} className="block w-full rounded-md">
            {picture ? (
              <TileImage projectId={projectId} picture={picture} ratio={ratio} contain={contain} eager={eager} imageWidth={imageWidth} />
            ) : (
              <span className="flex w-full items-center justify-center rounded-md bg-sunken" style={{ aspectRatio: ratio }}>
                {state.key === "failed" ? <CircleAlert className="size-4 text-bad" aria-hidden /> : <Images className="size-4 text-ink-faint" aria-hidden />}
              </span>
            )}
          </button>
          {note && (
            <span className="pointer-events-none absolute left-2 top-2 rounded-full border border-trace-line bg-trace-soft px-2 py-px text-xs text-ink">{note}</span>
          )}
          {rendering && job && <Progress job={job} name={view.filename} />}
        </div>
        {/* The spaces between the parts keep the tile's text readable as words; neither the block nor the flex row shows them. */}
        <div className="flex items-center gap-2 pb-1 pl-1.5 pr-1 pt-2">
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[13px] font-medium" title={view.filename}>{view.filename}</p>{" "}
            <p className="figures mt-0.5 truncate text-xs text-ink-faint">{detail}</p>
          </div>{" "}
          {!rendering && Boolean(chosen?.meta.hires) && <><Badge tone="good">4K ready</Badge>{" "}</>}
          <Badge tone={STATE_TONE[state.key]}>{state.label}</Badge>
        </div>{" "}
        {state.key === "failed" && <p className="px-1.5 pb-1.5 text-xs leading-snug text-bad">{state.reason}</p>}
      </li>
    );
  },
  (a, b) => a.projectId === b.projectId && a.eager === b.eager && a.imageWidth === b.imageWidth && a.onOpen === b.onOpen && sameEntry(a.entry, b.entry),
);

/** Over the greyed original: how far the render is, and the time left once it can be told. */
function Progress({ job, name }: { job: Job; name: string }) {
  const percent = Math.round(Math.min(1, Math.max(0, job.progress)) * 100);
  // Worked out when the progress arrives; a tile re-renders only when its own render moves on.
  const left = timeLeft(job, Date.now());
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-ink">
      <span className="text-[13px] font-medium">{job.status === "queued" ? "Waiting to start" : "Rendering"}</span>
      <span
        role="progressbar"
        aria-label={`Rendering ${name}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1 w-2/5 overflow-hidden rounded-full bg-line-strong"
      >
        <span className="block h-full origin-left bg-accent transition-transform" style={{ transform: `scaleX(${percent / 100})` }} />
      </span>
      {left && <span className="figures text-xs">{left}</span>}
    </div>
  );
}

type Picture = { relPath: string; alt: string; dim: boolean };
const samePicture = (a: Picture, b: Picture) => a.relPath === b.relPath && a.alt === b.alt && a.dim === b.dim;

type ImageProps = { projectId: string; picture: Picture; ratio: number; contain: boolean; eager: boolean; imageWidth: number | null };

/**
 * A tile's thumbnail. A new picture (a new version, or the original while rendering) replaces the
 * one shown only once its file is loaded and decoded, so the tile never shows an empty box.
 */
function TileImage({ projectId, picture, ratio, contain, eager, imageWidth }: ImageProps) {
  const [shown, setShown] = useState(picture);
  const [failed, setFailed] = useState(false);
  const { relPath, alt, dim } = picture;

  useEffect(() => {
    const next = { relPath, alt, dim };
    if (samePicture(next, shown)) return;
    if (imageWidth === null) {
      setFailed(false);
      setShown(next);
      return;
    }
    let current = true;
    const loading = new Image();
    loading.sizes = `${imageWidth}px`;
    loading.srcset = tileSources(projectId, relPath, imageWidth);
    loading.src = thumbUrl(projectId, "tile", relPath);
    // A file that cannot be decoded is swapped in all the same, and shows as one that cannot be shown.
    void loading.decode().catch(() => {}).then(() => {
      if (!current) return;
      setFailed(false);
      setShown(next);
    });
    return () => {
      current = false;
    };
  }, [projectId, relPath, alt, dim, shown, imageWidth]);

  if (failed) {
    return (
      <span className="flex w-full flex-col items-center justify-center gap-1.5 rounded-md bg-sunken text-[13px] text-ink-faint" style={{ aspectRatio: ratio }}>
        <Images className="size-4" aria-hidden />
        This image can&apos;t be shown
      </span>
    );
  }
  return (
    // `loading`, `sizes` and `srcSet` come before `src`, so the browser has them when it chooses the file.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      sizes={imageWidth === null ? undefined : `${imageWidth}px`}
      srcSet={imageWidth === null ? undefined : tileSources(projectId, shown.relPath, imageWidth)}
      src={imageWidth === null ? undefined : thumbUrl(projectId, "tile", shown.relPath)}
      alt={shown.alt}
      onError={() => setFailed(true)}
      // The greyed original is a small file, so the filter is cheap; never on a render.
      className={cx("block h-auto w-full rounded-md bg-sunken", shown.dim && "opacity-45 grayscale")}
      style={{ aspectRatio: ratio, objectFit: contain ? "contain" : "cover" }}
    />
  );
}
