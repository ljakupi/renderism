"use client";

import { Download } from "lucide-react";
import { memo, useCallback, useMemo, useState } from "react";
import { followInPlace, type Destination } from "@/lib/address";
import { fileUrl, saveFile, webOf } from "@/lib/client";
import { deliverySections, fourKName, type DeliveryRow } from "@/lib/deliver";
import { EmptyPhase, PhaseHeader, PhaseLink } from "./canvas";
import { DownloadAllBar } from "./download-all";
import { PRICE_4K } from "./renders";
import { FourKQuestion } from "./review-actions";
import { Thumbnail } from "./thumbnail";
import { Badge, cx, Spinner } from "./ui";
import { useMake4k, type Make4k } from "./use-make-4k";
import type { ViewRow } from "./views-panel";

type Props = {
  projectId: string;
  rows: DeliveryRow[];
  /** The views that have no render yet, as the views panel lists them. */
  notRendered: ViewRow[];
  /** Whether some of those views have rejected attempts, which are kept in Render. */
  rejectedKept: boolean;
  selected: string | null;
  /** The renders whose 4K file the server is making now, by path: from the project's jobs. */
  inProgress: ReadonlySet<string>;
  hrefFor: (to: Destination) => string;
};

/** Thumbnails that load at once; the rest wait until they are scrolled into the canvas. */
const EAGER = 12;

/**
 * Deliver: the chosen render of each approved view with its downloads, then under "Not approved
 * yet" the other views with a render (their 4K asks first) and the views that have no render yet.
 */
export const DeliverCanvas = memo(function DeliverCanvas({ projectId, rows, notRendered, rejectedKept, selected, inProgress, hrefFor }: Props) {
  const fourK = useMake4k(projectId, inProgress);
  const { approved, notApproved } = useMemo(() => deliverySections(rows), [rows]);
  /** The row whose "Download 4K" asks first, while the question is open. */
  const [asking, setAsking] = useState<DeliveryRow | null>(null);
  /** The views whose row the user unticked; every other row is in the zip, a new one too. */
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const tick = useCallback((viewId: string, on: boolean) => {
    setUnticked((now) => {
      const next = new Set(now);
      if (on) next.delete(viewId);
      else next.add(viewId);
      return next;
    });
  }, []);
  if (rows.length === 0) {
    return (
      <>
        <PhaseHeader title="Deliver" lead="The chosen render of each view, ready to download." />
        <EmptyPhase
          holds="The chosen render of each view will be listed here, ready to download at working size or in 4K."
          next={rejectedKept ? "No view has a render to use yet. The attempts that were rejected are kept in Render." : "Make the renders first; they are started in Look and chosen in Render."}
          action={<PhaseLink href={hrefFor({ phase: "render" })}>Go to Render</PhaseLink>}
        />
      </>
    );
  }
  const tickable = rows.filter((row) => row.view?.included);
  const ticked = tickable.filter((row) => row.view && !unticked.has(row.view.id));
  const new4k = ticked.filter((row) => !fourK.fileOf(row.group.chosen)).length;
  const table = (part: DeliveryRow[], offset: number) => (
    <DeliveryTable projectId={projectId} rows={part} offset={offset} selected={selected} hrefFor={hrefFor} fourK={fourK} onAsk={setAsking} unticked={unticked} onTick={tick} />
  );
  const waiting = notApproved.length + notRendered.length;
  const askingFile = asking ? fourK.fileOf(asking.group.chosen) : null;
  return (
    <>
      <PhaseHeader title="Deliver" lead="Approved renders, ready to download. A 4K file is made only when you ask for it." />
      {approved.length > 0 ? (
        table(approved, 0)
      ) : (
        <p className="rounded-2xl border border-line bg-surface px-5 py-4 text-[14px] text-ink">
          No view is approved yet.{" "}
          <span className="mt-1 block text-[13px] text-ink-soft">Approve a view in Render once its render is right; its renders below can be downloaded all the same.</span>
        </p>
      )}
      {/* Starting and finishing a 4K file is said aloud; a failure is said by its row. */}
      <p aria-live="polite" className="sr-only">{fourK.announcement}</p>

      {waiting > 0 && (
        <section aria-labelledby="not-approved" className="mt-8">
          <h3 id="not-approved" className="mb-2 px-1 text-[15px] font-semibold">
            Not approved yet <span className="figures font-normal text-ink-faint">{waiting}</span>
          </h3>
          {notApproved.length > 0 && table(notApproved, approved.length)}
          {notRendered.length > 0 && <NotRenderedList projectId={projectId} views={notRendered} hrefFor={hrefFor} />}
        </section>
      )}
      <DownloadAllBar
        projectId={projectId}
        views={ticked.flatMap((row) => (row.view ? [row.view.id] : []))}
        all={ticked.length === tickable.length}
        new4k={new4k}
      />
      {asking && (
        <FourKQuestion
          open
          name={asking.title}
          made={askingFile !== null}
          onConfirm={() => (askingFile ? saveFile(fileUrl(projectId, askingFile.relPath), fourKName(asking.name, askingFile.relPath)) : fourK.make(asking.group.chosen, asking.title, asking.name))}
          onClose={() => setAsking(null)}
        />
      )}
    </>
  );
});

type TableProps = {
  projectId: string;
  rows: DeliveryRow[];
  /** How many rows come before this table, for which thumbnails load at once. */
  offset: number;
  selected: string | null;
  hrefFor: (to: Destination) => string;
  fourK: Make4k;
  onAsk: (row: DeliveryRow) => void;
  unticked: ReadonlySet<string>;
  onTick: (viewId: string, on: boolean) => void;
};

/** A table of chosen renders with their downloads. */
function DeliveryTable({ projectId, rows, offset, selected, hrefFor, fourK, onAsk, unticked, onTick }: TableProps) {
  return (
    <div className="@container overflow-hidden rounded-2xl border border-line bg-surface">
      {/*
        Fixed layout: the name column takes what the others leave, and long names are cut there, never the downloads.
        On a narrow canvas there is no room for columns: each row becomes two lines, the name above its downloads.
      */}
      <table className="block w-full table-fixed text-left text-[13px] @md:table">
        <thead className="hidden text-xs text-ink-faint @md:table-header-group">
          <tr>
            <th scope="col" className="w-8 py-2 pl-3 font-normal @md:w-11 @md:pl-4"><span className="sr-only">In the zip</span></th>
            <th scope="col" className="py-2 pr-3 pl-3 font-normal">Render</th>
            <th scope="col" className="hidden w-20 px-3 py-2 font-normal @3xl:table-cell">Version</th>
            <th scope="col" className="hidden w-36 px-3 py-2 font-normal @3xl:table-cell">Working size</th>
            <th scope="col" className="hidden w-44 px-3 py-2 font-normal @xl:table-cell">4K</th>
            <th scope="col" className="w-32 py-2 pr-4 pl-3 font-normal @md:w-48 @3xl:w-72"><span className="sr-only">Downloads</span></th>
          </tr>
        </thead>
        <tbody className="block @md:table-row-group">
          {rows.map((row, index) => (
            <DeliveryRowView
              key={row.group.source}
              projectId={projectId}
              row={row}
              current={row.view !== undefined && row.view.inputId === selected}
              eager={offset + index < EAGER}
              hrefFor={hrefFor}
              fourK={fourK}
              onAsk={row.view?.review === "approved" ? null : () => onAsk(row)}
              ticked={row.view?.included ? !unticked.has(row.view.id) : null}
              onTick={onTick}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The views that have no render yet, each with a way to it in Render. */
function NotRenderedList({ projectId, views, hrefFor }: { projectId: string; views: ViewRow[]; hrefFor: (to: Destination) => string }) {
  return (
    <ul aria-label="Not rendered yet" className="mt-2 divide-y divide-line">
      {views.map((view) => (
        <li key={view.id} className="flex items-center gap-3 px-1 py-2 text-[13px]">
          <Thumbnail key={view.thumbnail} projectId={projectId} relPath={view.thumbnail} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium text-ink" title={view.name}>{view.name}</span>
            <span className="block truncate text-xs text-ink-faint">{view.state}</span>
          </span>
          <a
            href={hrefFor({ phase: "render", view: view.id, one: true, version: null })}
            onClick={followInPlace}
            className="shrink-0 rounded-lg px-2.5 py-1 font-medium text-accent hover:bg-accent-soft hover:text-accent-deep"
          >
            Open in Render
          </a>
        </li>
      ))}
    </ul>
  );
}

type RowProps = {
  projectId: string;
  row: DeliveryRow;
  current: boolean;
  eager: boolean;
  hrefFor: (to: Destination) => string;
  fourK: Make4k;
  /** Asks before "Download 4K" of a view that is not approved; null for an approved view. */
  onAsk: (() => void) | null;
  /** Whether the row goes in the zip of "Download all"; null for a view left out of the shot list. */
  ticked: boolean | null;
  onTick: (viewId: string, on: boolean) => void;
};

function DeliveryRowView({ projectId, row, current, eager, hrefFor, fourK, onAsk, ticked, onTick }: RowProps) {
  const { group, view, title, version, name } = row;
  const { chosen } = group;
  const file = fourK.fileOf(chosen);
  const making = fourK.isMaking(chosen);
  const failure = fourK.failed[chosen.relPath];
  const size = chosen.meta.width && chosen.meta.height ? `${String(chosen.meta.width)} × ${String(chosen.meta.height)} px` : "";
  const link = "inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-lg border bg-surface px-2.5 font-medium whitespace-nowrap";

  return (
    <tr className="grid grid-cols-[2rem_minmax(0,1fr)] border-t border-line align-middle first:border-t-0 @md:table-row @md:first:border-t">
      <td className={cx("row-span-2 block border-l-2 py-2.5 pl-2 @md:table-cell @md:pl-3.5", current ? "border-accent" : "border-transparent")}>
        {ticked !== null && view && (
          <input
            type="checkbox"
            checked={ticked}
            onChange={(event) => onTick(view.id, event.target.checked)}
            aria-label={`${title} in the zip`}
            title="In the zip of the downloads below"
            className="block size-4.5 cursor-pointer accent-accent"
          />
        )}
      </td>
      <th scope="row" className="block pt-2.5 pr-3 pb-1.5 pl-3 text-left font-normal @md:table-cell @md:pb-2.5">
        <span className="flex items-center gap-3">
          {/* On a very narrow canvas the name and the downloads need the room more than the picture does. */}
          <span className="hidden shrink-0 @xs:block">
            <Thumbnail key={webOf(chosen)} projectId={projectId} relPath={webOf(chosen)} eager={eager} />
          </span>
          <span className="min-w-0 flex-1">
            {view?.inputId ? (
              <a
                href={hrefFor({ view: view.inputId })}
                onClick={followInPlace}
                aria-current={current ? "true" : undefined}
                title={title}
                className={cx("block max-w-full truncate font-medium hover:text-accent", current ? "text-accent" : "text-ink")}
              >
                {title}
              </a>
            ) : (
              <span className="block truncate font-medium text-ink" title={title}>{title}</span>
            )}
            {/* On a narrow canvas the version and the size go under the name, one to a line, instead of in their columns. */}
            <span className="block text-xs text-ink-faint @3xl:hidden">
              <span className="block">Version <span className="figures">{version}</span></span>
              {size && <span className="figures block truncate" title={size}>{size}</span>}
            </span>
          </span>
        </span>
      </th>
      <td className="figures hidden px-3 py-2.5 text-ink @3xl:table-cell">{version}</td>
      <td className="figures hidden px-3 py-2.5 whitespace-nowrap text-ink @3xl:table-cell">{size}</td>
      <td className="hidden px-3 py-2.5 @xl:table-cell">
        {file ? (
          <Badge tone="good">4K ready</Badge>
        ) : making ? (
          <span className="flex items-start gap-1.5 text-ink-soft">
            <Spinner className="mt-px size-4" />
            <span>
              <span className="block whitespace-nowrap">Making 4K</span>
              <span className="block text-xs whitespace-nowrap text-ink-faint">about half a minute</span>
            </span>
          </span>
        ) : (
          <span className="whitespace-nowrap text-ink-soft">Not made yet · about <span className="figures">{PRICE_4K}</span></span>
        )}
      </td>
      <td className="block pr-4 pb-2.5 pl-3 @md:table-cell @md:pt-2.5">
        {/*
          The two downloads sit side by side under the name on a narrow canvas, one above the other in a
          narrow column, and side by side again where the table has room.
        */}
        <span className="flex flex-wrap items-center gap-1.5 @md:flex-col @md:flex-nowrap @md:items-stretch @md:justify-end @3xl:flex-row @3xl:items-center">
          <a
            href={fileUrl(projectId, webOf(chosen))}
            download={name}
            aria-label="Download at working size"
            title={`Working size${size ? `, ${size}` : ""}, as ${name}`}
            className={cx(link, "border-line-strong text-ink hover:bg-sunken")}
          >
            <Download className="size-4" aria-hidden />
            {/* On a narrow canvas the buttons keep their names and lose the word "Download". */}
            <span className="hidden @md:inline">Download</span>
          </a>
          {file ? (
            <a
              href={fileUrl(projectId, file.relPath)}
              download={fourKName(name, file.relPath)}
              onClick={(event) => {
                if (!onAsk) return;
                event.preventDefault();
                onAsk();
              }}
              aria-label="Download 4K"
              title={`${file.width} × ${file.height} px, already made: free`}
              className={cx(link, "border-accent text-accent hover:bg-accent-soft")}
            >
              <Download className="size-4" aria-hidden />
              <span><span className="hidden @md:inline">Download </span>4K</span>
            </a>
          ) : (
            <button
              type="button"
              onClick={onAsk ?? (() => fourK.make(chosen, title, name))}
              disabled={making}
              aria-label={making ? "Making 4K" : `Download 4K, about ${PRICE_4K}`}
              title={`Makes the 4K version of this render (about half a minute, about ${PRICE_4K}, charged once) and downloads it`}
              className={cx(link, "border-accent text-accent hover:bg-accent-soft disabled:cursor-default disabled:border-line-strong disabled:bg-surface disabled:text-ink-soft")}
            >
              {making ? <Spinner className="size-4" /> : <Download className="size-4" aria-hidden />}
              {making ? "Making 4K" : <span><span className="hidden @md:inline">Download </span>4K · <span className="figures">{PRICE_4K}</span></span>}
            </button>
          )}
        </span>
        {failure && <p role="alert" className="mt-1.5 text-xs text-bad">{failure}</p>}
      </td>
    </tr>
  );
}
