"use client";

import { Download } from "lucide-react";
import { memo, useCallback, useState } from "react";
import type { Artifact } from "@renderism/core";
import { followInPlace, type Destination } from "@/lib/address";
import { api, fileUrl, saveFile } from "@/lib/client";
import { fourKName, fourKOf, type DeliveryRow, type FourK } from "@/lib/deliver";
import { failureReason, UNREADABLE_IMAGE } from "@/lib/phases";
import { EmptyPhase, PhaseHeader, PhaseLink } from "./canvas";
import { PRICE_4K, webOf } from "./renders";
import { Thumbnail } from "./thumbnail";
import { Badge, cx, Spinner } from "./ui";
import type { ViewRow } from "./views-panel";

type Props = {
  projectId: string;
  rows: DeliveryRow[];
  /** The views that have no render yet, as the views panel lists them. */
  notRendered: ViewRow[];
  selected: string | null;
  hrefFor: (to: Destination) => string;
};

/** Thumbnails that load at once; the rest wait until they are scrolled into the canvas. */
const EAGER = 12;
const MAKING = "Making 4K, about half a minute";
/** A 4K file is made from the render, not from the view, so an unreadable file means the render's. */
const UNREADABLE_RENDER = "The render's file could not be read. Make a new version of the view in Render, then try again.";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Deliver: each view's chosen render with its downloads, then the views that have no render yet. */
export const DeliverCanvas = memo(function DeliverCanvas({ projectId, rows, notRendered, selected, hrefFor }: Props) {
  const fourK = useMake4k(projectId);
  if (rows.length === 0) {
    return (
      <>
        <PhaseHeader title="Deliver" lead="The chosen render of each view, ready to download." />
        <EmptyPhase
          holds="The chosen render of each view will be listed here, ready to download at working size or in 4K."
          next="Make the renders first; they are started in Look and chosen in Render."
          action={<PhaseLink href={hrefFor({ phase: "render" })}>Go to Render</PhaseLink>}
        />
      </>
    );
  }
  const withFourK = rows.filter((row) => fourK.fileOf(row.group.chosen)).length;
  return (
    <>
      <PhaseHeader title="Deliver" lead="The chosen render of each view, ready to download. A 4K file is made only when you ask for it." />
      <div className="@container overflow-hidden rounded-2xl border border-line bg-surface">
        {/* Fixed layout: the name column takes what the others leave, and long names are cut there, never the downloads. */}
        <table className="w-full table-fixed text-left text-[13px]">
          <thead className="text-xs text-ink-faint">
            <tr>
              <th scope="col" className="py-2 pr-3 pl-4 font-normal">Render</th>
              <th scope="col" className="hidden w-20 px-3 py-2 font-normal @3xl:table-cell">Version</th>
              <th scope="col" className="hidden w-36 px-3 py-2 font-normal @3xl:table-cell">Working size</th>
              <th scope="col" className="hidden w-44 px-3 py-2 font-normal @xl:table-cell">4K</th>
              <th scope="col" className="w-32 py-2 pr-4 pl-3 font-normal @md:w-48 @3xl:w-72"><span className="sr-only">Downloads</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <DeliveryRowView
                key={row.group.source}
                projectId={projectId}
                row={row}
                current={row.view !== undefined && row.view.id === selected}
                eager={index < EAGER}
                hrefFor={hrefFor}
                fourK={fourK}
              />
            ))}
          </tbody>
        </table>
      </div>
      <p className="figures mt-3 px-1 text-[13px] text-ink-soft">
        {count(rows.length, "render", "renders")} · {withFourK} with a 4K file
      </p>

      {notRendered.length > 0 && (
        <section aria-labelledby="not-rendered" className="mt-8">
          <h3 id="not-rendered" className="px-1 text-[15px] font-semibold">
            Not rendered yet <span className="figures font-normal text-ink-faint">{notRendered.length}</span>
          </h3>
          <ul className="mt-2 divide-y divide-line">
            {notRendered.map((view) => (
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
        </section>
      )}
    </>
  );
});

type Make4k = ReturnType<typeof useMake4k>;

type RowProps = { projectId: string; row: DeliveryRow; current: boolean; eager: boolean; hrefFor: (to: Destination) => string; fourK: Make4k };

function DeliveryRowView({ projectId, row, current, eager, hrefFor, fourK }: RowProps) {
  const { group, view, version, name } = row;
  const { chosen } = group;
  const file = fourK.fileOf(chosen);
  const making = fourK.making[chosen.relPath] === true;
  const failure = fourK.failed[chosen.relPath];
  const size = chosen.meta.width && chosen.meta.height ? `${String(chosen.meta.width)} × ${String(chosen.meta.height)} px` : "";
  const link = "inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-lg border bg-surface px-2.5 font-medium whitespace-nowrap";

  return (
    <tr className="border-t border-line align-middle">
      <th scope="row" className={cx("border-l-2 py-2.5 pr-3 pl-3.5 text-left font-normal", current ? "border-accent" : "border-transparent")}>
        <span className="flex items-center gap-3">
          <Thumbnail key={webOf(chosen)} projectId={projectId} relPath={webOf(chosen)} eager={eager} />
          <span className="min-w-0 flex-1">
            {view ? (
              <a
                href={hrefFor({ view: view.id })}
                onClick={followInPlace}
                aria-current={current ? "true" : undefined}
                title={group.title}
                className={cx("block max-w-full truncate font-medium hover:text-accent", current ? "text-accent" : "text-ink")}
              >
                {group.title}
              </a>
            ) : (
              <span className="block truncate font-medium text-ink" title={group.title}>{group.title}</span>
            )}
            {/* On a narrow canvas the version and the size go under the name instead of in their columns. */}
            <span className="figures block text-xs text-ink-faint @3xl:hidden">
              <span className="whitespace-nowrap">Version {version}</span>
              {size && <> · <span className="whitespace-nowrap">{size}</span></>}
            </span>
            {failure && <span role="alert" className="mt-1 block text-xs text-bad">{failure}</span>}
          </span>
        </span>
      </th>
      <td className="figures hidden px-3 py-2.5 text-ink @3xl:table-cell">{version}</td>
      <td className="figures hidden px-3 py-2.5 whitespace-nowrap text-ink @3xl:table-cell">{size}</td>
      <td className="hidden px-3 py-2.5 @xl:table-cell">
        {file ? (
          <Badge tone="good">4K ready</Badge>
        ) : making ? (
          <span className="inline-flex items-center gap-1.5 text-ink-soft"><Spinner className="size-4" />{MAKING}</span>
        ) : (
          <span className="figures whitespace-nowrap text-ink-soft">Not made yet · about {PRICE_4K}</span>
        )}
      </td>
      <td className="py-2.5 pr-4 pl-3">
        {/* The two downloads sit side by side where there is room, one above the other where there is not. */}
        <span className="flex flex-col items-stretch justify-end gap-1.5 @3xl:flex-row @3xl:items-center">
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
              onClick={() => fourK.make(chosen, name)}
              disabled={making}
              aria-label={making ? "Making 4K" : `Download 4K, about ${PRICE_4K}`}
              title={`Makes the 4K version of this render (about half a minute, about ${PRICE_4K}, charged once) and downloads it`}
              className={cx(link, "border-accent text-accent hover:bg-accent-soft disabled:opacity-60")}
            >
              {making ? <Spinner className="size-4" /> : <Download className="size-4" aria-hidden />}
              {making ? "Making 4K" : <span><span className="hidden @md:inline">Download </span>4K · <span className="figures">{PRICE_4K}</span></span>}
            </button>
          )}
        </span>
      </td>
    </tr>
  );
}

/**
 * Making 4K files, several at a time: each is made when the user asks for it and nowhere else, and
 * saved under its row's name. A file made here counts as made until the project's state says so.
 */
function useMake4k(projectId: string) {
  const [making, setMaking] = useState<Partial<Record<string, true>>>({});
  const [failed, setFailed] = useState<Partial<Record<string, string>>>({});
  const [made, setMade] = useState<Partial<Record<string, FourK>>>({});

  const make = useCallback(
    (render: Artifact, name: string) => {
      const key = render.relPath;
      setFailed(({ [key]: _gone, ...rest }) => rest);
      setMaking((now) => ({ ...now, [key]: true }));
      api<{ hires: FourK }>(`/api/projects/${projectId}/renders`, { method: "POST", json: { render: key } })
        .then(({ hires }) => {
          setMade((now) => ({ ...now, [key]: hires }));
          saveFile(fileUrl(projectId, hires.relPath), fourKName(name, hires.relPath));
        })
        .catch((error: unknown) => {
          const said = failureReason(error instanceof Error ? error.message : String(error));
          const reason = said === UNREADABLE_IMAGE ? UNREADABLE_RENDER : said;
          setFailed((now) => ({ ...now, [key]: `The 4K file could not be made. ${reason}` }));
        })
        .finally(() => setMaking(({ [key]: _done, ...rest }) => rest));
    },
    [projectId],
  );
  const fileOf = useCallback((render: Artifact) => fourKOf(render) ?? made[render.relPath] ?? null, [made]);
  return { making, failed, make, fileOf };
}
