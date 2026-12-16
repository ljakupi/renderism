"use client";

import { CircleAlert, Images } from "lucide-react";
import { memo, useEffect, useId, useState } from "react";
import type { Artifact, InputFile, Job } from "@renderism/core";
import { renderNotes } from "@renderism/core/chosen-render";
import { isImageName, thumbUrl, webOf } from "@/lib/client";
import { useLive } from "@/lib/live";
import { cameraNote, rejectedAttempts, secondsLeft, statedSeconds, timeLeft, type ReviewState } from "@/lib/render-states";
import { TILE } from "./pending-tiles";
import { DOUBTFUL, structureOf } from "./renders";
import { tileBox, tileSources } from "./tile-images";
import { Badge, cx } from "./ui";

/** What one tile of the Render grid shows: the view, its chosen render and how many it has, its state, and the render of it under way. */
export type TileEntry = {
  view: InputFile;
  /** The view's name in the shot list. */
  name: string;
  chosen: Artifact | null;
  /** The chosen render's place among the view's renders, oldest first, from 1; 0 without renders. */
  version: number;
  versions: number;
  state: ReviewState;
  /** The render of the view that runs or waits, while its state is "Rendering". How far it has come may be out of date (`Progress`). */
  job: Job | null;
  /** Whether the user left the view out of the renders (the shot list). */
  leftOut: boolean;
};

export type OpenView = (view: InputFile, render: Artifact | null) => void;

const numberOf = (value: unknown) => (typeof value === "number" && value > 0 ? value : null);

/** The small note on a render's corner: the agent's notes first, then a framing that changed, then a doubtful automatic check. */
function noteOf(render: Artifact): string | null {
  if (renderNotes(render).length) return "See notes";
  if (cameraNote(render)) return "Check framing";
  const structure = structureOf(render);
  return structure !== undefined && structure < DOUBTFUL ? "Check geometry" : null;
}

/**
 * The lowest an image box gets, whatever the image's proportions: enough for the longest failure
 * reason the code writes (about 190 characters at 12 px) in the narrowest tile. A flatter image is
 * shown whole inside it. Every tile reserves it, failed or not, so nothing moves when a render fails.
 */
const LOWEST_BOX = 108;

const STATE_TONE = { "not-rendered": "neutral", rendering: "accent", "to-review": "neutral", approved: "good", "needs-changes": "warn", failed: "bad" } as const;

/** Tiles compare their entries field by field: a progress event replaces only the entry of the view it is about. */
/** What a state says beside its key: the version and how many, the user's note, the reason a render failed. */
const detailsOf = (state: ReviewState) => [
  "version" in state ? state.version : 0,
  "versions" in state ? state.versions : 0,
  state.key === "needs-changes" ? state.note : "",
  state.key === "failed" ? state.reason : "",
];
const sameState = (a: ReviewState, b: ReviewState) => {
  if (a === b) return true;
  if (a.key !== b.key) return false;
  const [before, after] = [detailsOf(a), detailsOf(b)];
  return before.every((value, index) => value === after[index]);
};
export const sameEntry = (a: TileEntry, b: TileEntry) =>
  a.view === b.view && a.name === b.name && a.chosen === b.chosen && a.version === b.version && a.versions === b.versions && a.job === b.job && a.leftOut === b.leftOut && sameState(a.state, b.state);

type Picture = { relPath: string; alt: string; dim: boolean };

/** The picture a tile shows: the original, greyed, while rendering; else the chosen render; else none. */
function pictureOf({ view, name, chosen, state }: TileEntry): Picture | null {
  if (state.key === "rendering") return isImageName(view.filename) ? { relPath: view.relPath, alt: "", dim: true } : null;
  return chosen ? { relPath: webOf(chosen), alt: `Render: ${name}`, dim: false } : null;
}

/**
 * The entry a tile shows. An entry with another picture (a new version, or the original when a
 * render starts) is shown only once its file is loaded and decoded, so until then the tile keeps
 * the previous picture with its own caption and progress, and never shows an empty box.
 */
function useShownEntry(projectId: string, entry: TileEntry, imageWidth: number | null): TileEntry {
  const [shown, setShown] = useState(entry);
  const next = pictureOf(entry);
  const current = pictureOf(shown);
  const waiting = imageWidth !== null && next !== null && current !== null && next.relPath !== current.relPath;
  // Nothing to wait for: show the entry at once (an update during render, before anything is drawn).
  if (!waiting && shown !== entry) setShown(entry);

  const waitFor = waiting ? next.relPath : null;
  useEffect(() => {
    if (waitFor === null || imageWidth === null) return;
    let current = true;
    const loading = new Image();
    loading.sizes = `${imageWidth}px`;
    loading.srcset = tileSources(projectId, waitFor, imageWidth);
    loading.src = thumbUrl(projectId, "tile", waitFor);
    // A file that cannot be decoded is swapped in all the same, and shows as one that cannot be shown.
    void loading.decode().catch(() => {}).then(() => {
      if (current) setShown(entry);
    });
    return () => {
      current = false;
    };
  }, [projectId, waitFor, imageWidth, entry]);

  return waiting ? shown : entry;
}

type Props = { projectId: string; entry: TileEntry; eager: boolean; imageWidth: number | null; onOpen: OpenView };

/** One view in the Render grid: its picture, its name, which version is shown and where it stands. */
export const RenderTile = memo(
  function RenderTile({ projectId, entry: latest, eager, imageWidth, onOpen }: Props) {
    const entry = useShownEntry(projectId, latest, imageWidth);
    const { view, chosen, version, versions, state, job } = entry;
    const rendering = state.key === "rendering";
    // The box comes from the stored size of what fills it: the render's own, or the view's before it has one.
    const renderSize = chosen && { width: numberOf(chosen.meta.width), height: numberOf(chosen.meta.height) };
    const box = tileBox(renderSize?.width && renderSize.height ? renderSize : view);
    const ratio = box.ratio;
    // Where the box is held at its lowest, the image no longer has the box's proportions.
    const contain = box.contain || (imageWidth !== null && imageWidth / ratio < LOWEST_BOX);
    const picture = pictureOf(entry);
    const note = !rendering && chosen ? noteOf(chosen) : null;
    const failed = state.key === "failed" ? state.reason : null;
    const onlyRejected = !rendering && !failed && chosen === null && versions > 0;
    const reasonId = useId();
    const detail = rendering
      ? `Version ${versions + 1}`
      : version > 0 ? `Version ${version} of ${versions}` : versions > 0 ? rejectedAttempts(versions) : "No version yet";

    return (
      <li className={`${TILE} border-line`}>
        <div className="relative">
          <button
            type="button"
            onClick={() => onOpen(view, chosen)}
            aria-label={`Open ${entry.name}`}
            aria-describedby={failed || onlyRejected ? reasonId : undefined}
            className="block w-full rounded-md"
          >
            {picture ? (
              <TileImage projectId={projectId} picture={picture} ratio={ratio} contain={contain} eager={eager} imageWidth={imageWidth} />
            ) : (
              <span className="block w-full rounded-md bg-sunken" style={{ aspectRatio: ratio, minHeight: LOWEST_BOX }} />
            )}
          </button>
          {failed && <Reason id={reasonId} reason={failed} overRender={picture !== null} />}
          {onlyRejected && (
            <p id={reasonId} className="pointer-events-none absolute inset-0 flex items-center justify-center px-2.5 text-center text-xs leading-snug text-ink">
              {versions === 1 ? "The only attempt was rejected because its framing changed." : "Every attempt was rejected because its framing changed."}
            </p>
          )}
          {note && (
            <span className="pointer-events-none absolute left-2 top-2 rounded-full border border-trace-line bg-trace-soft px-2 py-px text-xs text-ink">{note}</span>
          )}
          {rendering && job && <Progress job={job} name={entry.name} />}
        </div>
        {/* The spaces between the parts keep the tile's text readable as words; neither the block nor the flex row shows them. */}
        <div className="flex items-center gap-2 pb-1 pl-1.5 pr-1 pt-2">
          <div className="min-w-0 flex-1 leading-tight">
            <p className="truncate text-[13px] font-medium" title={entry.name}>{entry.name}</p>{" "}
            <p className="figures mt-0.5 truncate text-xs text-ink-faint">{entry.leftOut ? `Left out · ${detail}` : detail}</p>
          </div>{" "}
          {!rendering && Boolean(chosen?.meta.hires) && <><Badge tone="good">4K ready</Badge>{" "}</>}
          <Badge tone={STATE_TONE[state.key]}>{state.label}</Badge>
        </div>
      </li>
    );
  },
  (a, b) => a.projectId === b.projectId && a.eager === b.eager && a.imageWidth === b.imageWidth && a.onOpen === b.onOpen && sameEntry(a.entry, b.entry),
);

/**
 * Why a render failed, whole, inside the image box so the tile keeps its size: on the empty box of
 * a view without a render, or as a note on paper over the bottom of the earlier version it shows.
 */
function Reason({ id, reason, overRender }: { id: string; reason: string; overRender: boolean }) {
  return (
    <p
      id={id}
      className={cx(
        "pointer-events-none absolute px-2.5 py-1.5 text-xs leading-snug text-ink",
        overRender ? "inset-x-0 bottom-0 max-h-full rounded-b-md border-t border-line bg-surface" : "inset-0 flex items-center justify-center text-center",
      )}
    >
      <span>
        <CircleAlert className="mr-1 inline size-3.5 align-[-2px] text-bad" aria-hidden />
        {reason}
      </span>
    </p>
  );
}

/**
 * The time left of a running render: what its own status line says the current step takes,
 * counted down from when that line arrived; else worked out from its pace once that is known.
 */
function useTimeLeft(job: Job): string | null {
  const [now, setNow] = useState(() => Date.now());
  const [step, setStep] = useState({ message: job.message, since: now });
  if (step.message !== job.message) setStep({ message: job.message, since: Date.now() });
  const running = job.status === "running";
  // Ticks only this line, once a second, while the render runs.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  if (!running) return null;
  const stated = statedSeconds(job.message);
  return stated === null ? timeLeft(job, now) : secondsLeft(Math.max(0, stated - (now - step.since) / 1000));
}

/** Over the greyed original: how far the render is, and the time left once it can be told. */
function Progress({ job: known, name }: { job: Job; name: string }) {
  // Read here, so that a step of the render re-renders these lines and not the tile or the grid.
  const job = useLive((state) => state.jobs.find((candidate) => candidate.id === known.id)) ?? known;
  const percent = Math.round(Math.min(1, Math.max(0, job.progress)) * 100);
  const left = useTimeLeft(job);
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

type ImageProps = { projectId: string; picture: Picture; ratio: number; contain: boolean; eager: boolean; imageWidth: number | null };

/** A tile's thumbnail, or a sentence in its box when the file cannot be shown. */
function TileImage({ projectId, picture, ratio, contain, eager, imageWidth }: ImageProps) {
  /** The file that could not be read; a new picture gets its own try. */
  const [unreadable, setUnreadable] = useState<string | null>(null);
  if (unreadable === picture.relPath) {
    return (
      <span className="flex w-full flex-col items-center justify-center gap-1.5 rounded-md bg-sunken text-[13px] text-ink-faint" style={{ aspectRatio: ratio, minHeight: LOWEST_BOX }}>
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
      srcSet={imageWidth === null ? undefined : tileSources(projectId, picture.relPath, imageWidth)}
      src={imageWidth === null ? undefined : thumbUrl(projectId, "tile", picture.relPath)}
      alt={picture.alt}
      onError={() => setUnreadable(picture.relPath)}
      // The greyed original is a small file, so the filter is cheap; never on a render.
      className={cx("block h-auto w-full rounded-md bg-sunken", picture.dim && "opacity-45 grayscale")}
      style={{ aspectRatio: ratio, minHeight: LOWEST_BOX, objectFit: contain ? "contain" : "cover" }}
    />
  );
}
