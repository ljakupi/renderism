"use client";

import { Download } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useState, type Ref } from "react";
import type { Artifact, InputFile } from "@renderism/core";
import { isRejected } from "@renderism/core/chosen-render";
import { navigate } from "@/lib/address";
import { api, downloadUrl, fileUrl, isTypingOrInDialog, saveFile } from "@/lib/client";
import { fourKOf, type FourK } from "@/lib/deliver";
import { galleryVersions, rejectedOnlyCount, shownRender, type ReviewState, type ViewRenders } from "@/lib/render-states";
import { viewerFiles } from "@/lib/viewer-files";
import { ViewSwitch } from "./render-canvas";
import { PRICE_4K } from "./renders";
import { FourKQuestion, ReviewActions, useApproval } from "./review-actions";
import { Button, cx, ErrorNote, Spinner } from "./ui";
import { RejectedNote, VersionNotes } from "./version-notes";
import { VersionSun } from "./version-sun";
import { VersionsStrip } from "./versions-strip";
import { ViewFrame, type Picture, type ZoomControls } from "./view-frame";

/** A view as One view shows it: the view, its renders and where it stands. */
/** `name` is the view's name in the shot list, `listId` its id there (null until its place arrives). */
export type OneViewEntry = ViewRenders & { view: InputFile; listId: string | null; name: string; state: ReviewState };

type Props = {
  projectId: string;
  entry: OneViewEntry;
  /** The version named in the address, from 1; null for the chosen one. */
  version: number | null;
  /** The version One view moved to by itself when it was made, until the user shows another; null when it did not move. */
  followed: number | null;
  compare: boolean;
  controls: Ref<ZoomControls | null>;
  /** Show the view before (-1) or after (+1) this one in the views panel. */
  onMoveView: (step: -1 | 1) => void;
};

const numberOf = (value: unknown) => (typeof value === "number" && value > 0 ? value : null);

/** What the frame shows, with the stored size that sets its box. */
type Shown = { picture: Picture; width: number; height: number };
const keyOf = (shown: Shown) => `${shown.picture.src} ${shown.width} ${shown.height}`;

/**
 * The picture once its file is decoded. Until then the frame keeps the one before, with its box,
 * so swapping a version or a view neither flashes nor jumps. When One view opens there is none
 * before: it starts with `first`, a small file of the same picture.
 */
function useDecoded(next: Shown, first: string): Shown {
  const [shown, setShown] = useState<Shown>(() => ({ ...next, picture: { ...next.picture, src: first } }));
  const key = keyOf(next);
  const ready = keyOf(shown) === key;
  useEffect(() => {
    if (ready) return;
    let current = true;
    const image = new Image();
    image.src = next.picture.src;
    // A file that cannot be decoded is swapped in all the same, and says it cannot be shown.
    void image.decode().catch(() => {}).then(() => {
      if (current) setShown(next);
    });
    return () => {
      current = false;
    };
    // `next` is new on every render; what matters is the picture and its box, which `key` names.
  }, [key, ready]);
  return ready ? next : shown;
}

/** What the heading says under the view's name while its original is shown; `rejectedOnly` as `rejectedOnlyCount` gives it. */
function notRenderedLine(state: ReviewState, rejectedOnly: number): string {
  if (state.key === "rendering") return "Being rendered now. Until then, this is your original.";
  if (rejectedOnly > 0) return `No render to use yet${state.key === "failed" ? `: the last try failed. ${state.reason}` : ". This is your original."}`;
  if (state.key === "failed") return `Not rendered yet: the last try failed. ${state.reason}`;
  return "Not rendered yet. This is your original; its renders start in Look.";
}

/**
 * Render, one view: the view's render as large as the canvas allows, the original beside it under
 * a divider while comparing, its versions in a strip underneath, and its downloads.
 */
export const OneView = memo(function OneView({ projectId, entry, version, followed, compare, controls, onMoveView }: Props) {
  const { view, renders, chosen, state } = entry;
  const render = shownRender(entry, version);
  const number = render ? renders.indexOf(render) + 1 : 0;
  const rejected = useMemo(() => renders.filter(isRejected).length, [renders]);
  const [askedForRejected, setAskedForRejected] = useState(false);
  // A rejected attempt opened from its address or the assistant's column was asked for as well.
  const showRejected = askedForRejected || (render !== null && isRejected(render));
  const listed = useMemo(() => galleryVersions(renders, showRejected), [renders, showRejected]);
  const rejectedOnly = rejectedOnlyCount(entry);
  // With the original on screen and nothing but rejected attempts, a note leads to them in place of the small switch.
  const pointsToRejected = render === null && rejectedOnly > 0 && !askedForRejected && state.key !== "rendering";
  const hires = render ? fourKOf(render) : null;
  const files = render ? viewerFiles(projectId, render) : null;
  /** The render whose 4K file is shown, once zoomed past what its working-size file can show. */
  const [sharpFor, setSharpFor] = useState<string | null>(null);
  const sharp = render !== null && hires !== null && sharpFor === render.relPath;

  const original: Picture = { src: fileUrl(projectId, view.relPath), alt: `Original: ${entry.name}` };
  const width = (render ? numberOf(render.meta.width) : numberOf(view.width)) ?? 16;
  const height = (render ? numberOf(render.meta.height) : numberOf(view.height)) ?? 9;
  const file = sharp && hires ? hires : { width, height };
  const next: Shown = files
    ? { picture: { src: (sharp ? files.fourK : null) ?? files.working, alt: `Render: ${entry.name}, version ${number}` }, width, height }
    : { picture: original, width, height };
  const shown = useDecoded(next, files?.first ?? original.src);
  const needSharper = useCallback(() => {
    if (render && hires) setSharpFor(render.relPath);
  }, [render, hires]);

  const fourK = useMake4k(projectId);
  const approval = useApproval(entry.listId, state, chosen?.relPath ?? null);

  const showVersion = useCallback((n: number) => navigate({ phase: "render", one: true, version: n }, { replace: true }), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || isTypingOrInDialog(event.target)) return;
      // The arrow keys keep their own meaning in the assistant's column (its transcript scrolls with them).
      if (event.target instanceof Element && event.target.closest("[data-own-arrow-keys]")) return;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 }[event.key];
      if (step === undefined) return;
      event.preventDefault();
      if (event.key === "ArrowUp" || event.key === "ArrowDown") onMoveView(step === -1 ? -1 : 1);
      else {
        const place = listed.findIndex((entry) => entry.version === number);
        const next = place === -1 ? undefined : listed[place + step];
        if (next) showVersion(next.version);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [number, listed, onMoveView, showVersion]);

  function toggleRejected() {
    setAskedForRejected(!showRejected);
    // Hiding the one on screen goes back to the chosen version, or the original without one.
    if (showRejected && render && isRejected(render)) navigate({ phase: "render", one: true, version: null }, { replace: true });
  }

  // The picture and its version changed by themselves: said quietly, beside the version it names.
  const newVersion = followed !== null && followed === number ? `New version ${followed} is ready` : "";

  return (
    <div className="@container flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="display truncate text-[30px]" title={entry.name}>{entry.name}</h2>
          <p className="figures mt-1 truncate text-[13px] text-ink-soft">
            {render ? `Version ${number} of ${renders.length} · ${file.width} × ${file.height} px` : notRenderedLine(state, rejectedOnly)}
            {newVersion && <span className="text-ink"> · {newVersion}</span>}
          </p>
          <p aria-live="polite" className="sr-only">{newVersion}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ViewSwitch one onAllViews={() => navigate({ phase: "render", one: false })} />
          {render && (
            <Downloads
              projectId={projectId}
              render={render}
              hires={hires}
              making={fourK.making}
              onMake4k={() => void fourK.make(render, number)}
              // The decision is on the chosen version: any other version, or a view not approved, asks first.
              ask={approval.approved && render === chosen ? null : entry.name}
            />
          )}
          {/* The decision is on the chosen version, so it is offered while that version is shown. Beside the
              others its place stays free: where the buttons wrap, the picture would move by a line. */}
          {render && chosen && (
            <div key={render === chosen ? "offered" : "place"} className={cx("contents", render !== chosen && "invisible")}>
              <ReviewActions projectId={projectId} listId={entry.listId} state={state} approval={approval} />
            </div>
          )}
        </div>
        {render && <VersionSun render={render} versions={renders} />}
        {fourK.error && <div className="basis-full"><ErrorNote>{fourK.error}</ErrorNote></div>}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 @4xl:flex-row">
        <div className="min-h-0 min-w-0 flex-1" style={{ containerType: "size" }}>
          <ViewFrame
            width={shown.width}
            height={shown.height}
            fileWidth={file.width}
            picture={shown.picture}
            original={render ? original : null}
            compare={compare}
            controls={controls}
            sharpUpTo={width}
            onNeedSharper={hires ? needSharper : undefined}
          />
        </div>
        {render && <VersionNotes render={render} />}
        {pointsToRejected && <RejectedNote attempts={rejectedOnly} onShow={() => showVersion(renders.length)} />}
      </div>

      {renders.length > 0 && !pointsToRejected && (
        <div className="flex shrink-0 items-center gap-3">
          <VersionsStrip projectId={projectId} versions={listed} shown={render} chosen={chosen} onShow={showVersion} />
          {/* At the foot of the strip, so the switch stays in its place when "Use this version" comes above it. */}
          <div className={cx("flex shrink-0 flex-col items-end gap-1.5", rejected > 0 && "self-end pb-1")}>
            {render && render !== chosen && <ChooseVersion key={render.id} projectId={projectId} render={render} />}
            {rejected > 0 && (
              <Button size="sm" variant="ghost" onClick={toggleRejected}>
                <span>
                  {showRejected ? "Hide" : "Show"} <span className="figures">{rejected}</span> rejected {rejected === 1 ? "attempt" : "attempts"}
                </span>
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
});

/** "Use this version": the version shown becomes the chosen one (it is what Deliver offers). */
function ChooseVersion({ projectId, render }: { projectId: string; render: Artifact }) {
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState(false);
  async function choose() {
    setError("");
    setChoosing(true);
    try {
      await api(`/api/projects/${projectId}/renders`, { method: "PATCH", json: { render: render.relPath } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setChoosing(false);
    }
  }
  return (
    <div className="flex shrink-0 flex-col items-end gap-1.5">
      <Button size="sm" busy={choosing} onClick={choose}>Use this version</Button>
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}

const linkButton = "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-medium";

/** A 4K file being made: of which render, and its version number. */
type Making = { relPath: string; version: number };

/**
 * Making a 4K file, which runs on when another version or view is shown: the 4K file is made here
 * and nowhere else, when the user asks for it, and is kept, so a second download is free.
 */
function useMake4k(projectId: string) {
  const [making, setMaking] = useState<Making | null>(null);
  const [error, setError] = useState("");
  const make = useCallback(
    async (render: Artifact, version: number) => {
      setError("");
      setMaking({ relPath: render.relPath, version });
      try {
        await api(`/api/projects/${projectId}/renders`, { method: "POST", json: { render: render.relPath } });
        saveFile(downloadUrl(projectId, render.relPath, "4k"));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setMaking(null);
      }
    },
    [projectId],
  );
  return { making, error, make };
}

type DownloadsProps = {
  projectId: string;
  render: Artifact;
  hires: FourK | null;
  making: Making | null;
  onMake4k: () => void;
  /** The view's name when "Download 4K" asks first (the version shown is not an approved one); null when it does not. */
  ask: string | null;
};

/**
 * Download the version shown at working size, or in 4K: its price is said before the click. No new 4K
 * file is offered of a rejected attempt; choosing it ("Use this version") brings the offer back.
 */
function Downloads({ projectId, render, hires, making, onMake4k, ask }: DownloadsProps) {
  const [asking, setAsking] = useState(false);
  const download4k = () => (hires ? saveFile(downloadUrl(projectId, render.relPath, "4k")) : onMake4k());
  const busy = making === null ? null : making.relPath === render.relPath ? "Making 4K, about half a minute" : `Making 4K of version ${making.version}`;
  return (
    <>
      <a href={downloadUrl(projectId, render.relPath)} download title={`Working size, ${String(render.meta.width)} × ${String(render.meta.height)} px`} className={cx(linkButton, "border-line-strong bg-surface hover:bg-sunken")}>
        <Download className="size-4" aria-hidden />
        Download
      </a>
      {hires ? (
        <a
          href={downloadUrl(projectId, render.relPath, "4k")}
          download
          onClick={(event) => {
            if (ask === null) return;
            event.preventDefault();
            setAsking(true);
          }}
          title={`${hires.width} × ${hires.height} px, already made: free`} className={cx(linkButton, "border-accent bg-surface text-accent hover:bg-accent-soft")}>
          <Download className="size-4" aria-hidden />
          Download 4K
        </a>
      ) : isRejected(render) ? null : (
        <button
          type="button"
          onClick={ask === null ? onMake4k : () => setAsking(true)}
          disabled={busy !== null}
          title={`Makes the 4K version of this render (about half a minute, about ${PRICE_4K}, charged once) and downloads it`}
          className={cx(linkButton, "border-accent bg-surface text-accent hover:bg-accent-soft disabled:opacity-60")}
        >
          {busy ? <Spinner className="size-4" /> : <Download className="size-4" aria-hidden />}
          {busy ?? <>Download 4K · <span className="figures">{PRICE_4K}</span></>}
        </button>
      )}
      {ask !== null && <FourKQuestion open={asking} name={ask} made={hires !== null} onConfirm={download4k} onClose={() => setAsking(false)} />}
    </>
  );
}
