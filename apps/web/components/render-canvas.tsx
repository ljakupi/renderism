"use client";

import { useSearchParams } from "next/navigation";
import { memo, useMemo, useRef } from "react";
import type { Artifact, InputFile, Job } from "@renderism/core";
import { followInPlace, type Destination } from "@/lib/address";
import { activeRenderJob, renderFilters, viewRenderState, viewRenders, type RenderFilter, type RenderState } from "@/lib/render-states";
import { EmptyPhase, PhaseHeader, PhaseLink } from "./canvas";
import { RenderTile, type OpenView, type TileEntry } from "./render-tile";
import { useTileImageWidth } from "./tile-images";
import { cx } from "./ui";

/** Tiles whose images load at once: the first two rows at the widest canvas; the rest wait until scrolled to. */
const EAGER = 6;

type Props = {
  projectId: string;
  views: InputFile[];
  artifacts: Artifact[];
  jobs: Job[];
  /** Each view's state (`viewRenderState`), `states[i]` for `views[i]`, worked out once by the page. */
  states: readonly RenderState[];
  onOpen: OpenView;
  /** Opens the selected view, or else the first, on its own. */
  onOneView: () => void;
  hrefFor: (to: Destination) => string;
};

/** Render, all views: one tile per view, in the order of the views panel, each saying where its view stands. */
export const RenderCanvas = memo(function RenderCanvas({ projectId, views, artifacts, jobs, states, onOpen, onOneView, hrefFor }: Props) {
  const entries = useMemo(
    (): TileEntry[] =>
      views.map((view, index) => {
        const { renders, chosen, version } = viewRenders(view, artifacts);
        const state = states[index] ?? viewRenderState(view, artifacts, jobs);
        return { view, chosen, version, versions: renders.length, state, job: state.key === "rendering" ? activeRenderJob(view, jobs) : null };
      }),
    [views, artifacts, jobs, states],
  );
  const nothingYet = entries.every(({ state }) => state.key === "not-rendered" || state.key === "failed");

  return (
    <>
      {/* While nothing is rendered the line under the title, of about the same length, leads to Look, so nothing below it moves when the renders come. */}
      <PhaseHeader
        title="Render"
        lead={
          views.length > 0 && nothingYet ? (
            <>
              Nothing is rendered yet. The renders of every view start in Look, in one look.{" "}
              <PhaseLink href={hrefFor({ phase: "look" })}>Go to Look</PhaseLink>
            </>
          ) : (
            "All your views side by side, to check they look alike. Choose one to see it on its own."
          )
        }
        actions={views.length > 0 ? <ViewSwitch one={false} onOneView={onOneView} /> : undefined}
      />
      {views.length === 0 ? (
        <EmptyPhase
          holds="Each view of your design gets its render here, with its earlier attempts kept as versions."
          next="Add the views of your design in Model first."
          action={<PhaseLink href={hrefFor({ phase: "model" })}>Add views</PhaseLink>}
        />
      ) : (
        <RenderGrid projectId={projectId} entries={entries} onOpen={onOpen} />
      )}
    </>
  );
});

/** All views or one view, in the heading of Render. The option not shown goes to the other. */
export function ViewSwitch({ one, onAllViews, onOneView }: { one: boolean; onAllViews?: () => void; onOneView?: () => void }) {
  const option = "rounded-md px-3 py-1 text-[13px]";
  const chosen = cx(option, "bg-surface font-medium text-ink ring-1 ring-line");
  const other = cx(option, "text-ink-soft hover:text-ink");
  return (
    <div role="group" aria-label="How many views to show" className="inline-flex shrink-0 rounded-lg bg-sunken p-0.5">
      <button type="button" aria-pressed={!one} onClick={one ? onAllViews : undefined} className={one ? other : chosen}>
        All views
      </button>
      <button type="button" aria-pressed={one} onClick={one ? undefined : onOneView} className={one ? chosen : other}>
        One view
      </button>
    </div>
  );
}

/** The filters by state, kept in the address, and the tiles they let through. */
function RenderGrid({ projectId, entries, onOpen }: { projectId: string; entries: TileEntry[]; onOpen: OpenView }) {
  const params = useSearchParams();
  const list = useRef<HTMLUListElement>(null);
  const imageWidth = useTileImageWidth(list);
  const filters = useMemo(() => renderFilters(entries.map((entry) => entry.state)), [entries]);
  // A filter that no view is in any more (the last render finished) falls back to all of them.
  const current = filters.find((filter) => filter.key === params.get("filter")) ?? filters[0];
  const shown = !current || current.key === "all" ? entries : entries.filter((entry) => entry.state.key === current.key);

  const hrefOf = (filter: RenderFilter) => {
    const search = new URLSearchParams(params.toString());
    if (filter.key === "all") search.delete("filter");
    else search.set("filter", filter.key);
    return `?${search.toString()}`;
  };

  return (
    <>
      <nav aria-label="Show views by state" className="mb-4 flex flex-wrap gap-1.5">
        {filters.map((filter) => {
          const on = filter === current;
          return (
            <a
              key={filter.key}
              href={hrefOf(filter)}
              onClick={followInPlace}
              aria-current={on ? "true" : undefined}
              className={cx(
                "inline-flex h-[30px] items-center gap-1.5 rounded-lg border px-2.5 text-[13px]",
                on ? "border-accent bg-accent-soft font-medium text-accent" : "border-line-strong bg-surface text-ink-soft hover:text-ink",
              )}
            >
              {filter.label} <span className="figures">{filter.count}</span>
            </a>
          );
        })}
      </nav>
      <ul
        ref={list}
        aria-label={!current || current.key === "all" ? "All views" : `${current.label} views`}
        className="grid grid-cols-[repeat(auto-fill,minmax(min(220px,100%),1fr))] items-start gap-3.5"
      >
        {shown.map((entry, index) => (
          <RenderTile key={entry.view.id} projectId={projectId} entry={entry} eager={index < EAGER} imageWidth={imageWidth} onOpen={onOpen} />
        ))}
      </ul>
    </>
  );
}
