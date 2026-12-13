"use client";

import { useSearchParams } from "next/navigation";
import { memo, useMemo, useRef } from "react";
import type { Artifact, InputFile, Job } from "@renderism/core";
import { followInPlace, type Destination } from "@/lib/address";
import { activeRenderJob, renderFilters, viewRenderState, type RenderFilter } from "@/lib/render-states";
import { EmptyPhase, PhaseHeader, PhaseLink } from "./canvas";
import { RenderTile, type OpenView, type TileEntry } from "./render-tile";
import type { RenderGroup } from "./renders";
import { useTileImageWidth } from "./tile-images";
import { cx } from "./ui";

/** Tiles whose images load at once: the first two rows at the widest canvas; the rest wait until scrolled to. */
const EAGER = 6;

type Props = {
  projectId: string;
  views: InputFile[];
  artifacts: Artifact[];
  jobs: Job[];
  groups: RenderGroup[];
  onOpen: OpenView;
  /** Opens the selected view, or else the first, on its own. */
  onOneView: () => void;
  hrefFor: (to: Destination) => string;
};

/** Render, all views: one tile per view, in the order of the views panel, each saying where its view stands. */
export const RenderCanvas = memo(function RenderCanvas({ projectId, views, artifacts, jobs, groups, onOpen, onOneView, hrefFor }: Props) {
  const entries = useMemo((): TileEntry[] => {
    const bySource = new Map(groups.map((group) => [group.source, group]));
    return views.map((view) => {
      const group = bySource.get(view.relPath);
      const state = viewRenderState(view, artifacts, jobs);
      return {
        view,
        chosen: group?.chosen ?? null,
        version: group ? group.versions.indexOf(group.chosen) + 1 : 0,
        versions: group?.versions.length ?? 0,
        state,
        job: state.key === "rendering" ? activeRenderJob(view, jobs) : null,
      };
    });
  }, [views, groups, artifacts, jobs]);
  const nothingYet = entries.every(({ state }) => state.key === "not-rendered" || state.key === "failed");

  return (
    <>
      <PhaseHeader
        title="Render"
        lead="All your views side by side, to check they look alike. Choose one to see it on its own."
        actions={views.length > 0 ? <ViewSwitch onOneView={onOneView} /> : undefined}
      />
      {views.length === 0 ? (
        <EmptyPhase
          holds="Each view of your design gets its render here, with its earlier attempts kept as versions."
          next="Add the views of your design in Model first."
          action={<PhaseLink href={hrefFor({ phase: "model" })}>Add views</PhaseLink>}
        />
      ) : (
        <>
          {nothingYet && (
            <p className="mb-4 text-[13px] text-ink-soft">
              Nothing is rendered yet. The renders start from Look, once the look is settled.{" "}
              <PhaseLink href={hrefFor({ phase: "look" })}>Go to Look</PhaseLink>
            </p>
          )}
          <RenderGrid projectId={projectId} entries={entries} onOpen={onOpen} />
        </>
      )}
    </>
  );
});

/** All views or one view. All views is where this canvas is; One view opens a view on its own. */
function ViewSwitch({ onOneView }: { onOneView: () => void }) {
  const option = "rounded-md px-3 py-1 text-[13px]";
  return (
    <div role="group" aria-label="How many views to show" className="inline-flex rounded-lg bg-sunken p-0.5">
      <button type="button" aria-pressed className={cx(option, "bg-surface font-medium text-ink ring-1 ring-line")}>
        All views
      </button>
      <button type="button" aria-pressed={false} onClick={onOneView} className={cx(option, "text-ink-soft hover:text-ink")}>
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
        className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] items-start gap-3.5"
      >
        {shown.map((entry, index) => (
          <RenderTile key={entry.view.id} projectId={projectId} entry={entry} eager={index < EAGER} imageWidth={imageWidth} onOpen={onOpen} />
        ))}
      </ul>
    </>
  );
}
