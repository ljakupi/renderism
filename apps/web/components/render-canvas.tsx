"use client";

import { useSearchParams } from "next/navigation";
import { memo, useMemo, useRef } from "react";
import type { Artifact, InputFile, Job, View } from "@renderism/core";
import { followInPlace, type Destination } from "@/lib/address";
import { activeRenderJob, renderCoverage, renderFilters, viewRenders, withoutRenderFilter, type RenderFilter, type ReviewState } from "@/lib/render-states";
import { groupLabel, viewGroups, viewName } from "@/lib/shot-list";
import { Coverage, EmptyPhase, PhaseHeader, PhaseLink } from "./canvas";
import { RenderTile, type OpenView, type TileEntry } from "./render-tile";
import { SunBelow, SunControl } from "./sun-control";
import { useTileImageWidth } from "./tile-images";
import { cx } from "./ui";

const NOT_RENDERED: ReviewState = { key: "not-rendered", label: "Not rendered" };

/** Tiles whose images load at once: the first two rows at the widest canvas; the rest wait until scrolled to. */
const EAGER = 6;

type Props = {
  projectId: string;
  /** The views of the design, in the order of the shot list. */
  views: InputFile[];
  /** Each view's place in the shot list, by its upload: its group and whether it is left out. */
  listed: ReadonlyMap<string, View>;
  artifacts: Artifact[];
  jobs: Job[];
  /** Each view's state (`viewReviewState`), `states[i]` for `views[i]`, worked out once by the page. */
  states: readonly ReviewState[];
  /** The "7 of 12 approved" of the views included in the renders (`approvalCount`). */
  approval: { approved: number; total: number };
  onOpen: OpenView;
  /** Opens the selected view, or else the first, on its own. */
  onOneView: () => void;
  hrefFor: (to: Destination) => string;
};

/**
 * Render, all views: one tile per view, in the order of the views panel, each saying where its view
 * stands; under an Outside and an Inside heading once views are sorted.
 */
export const RenderCanvas = memo(function RenderCanvas({ projectId, views, listed, artifacts, jobs, states, approval, onOpen, onOneView, hrefFor }: Props) {
  const entries = useMemo(
    (): TileEntry[] =>
      views.map((view, index) => {
        const { renders, chosen, version } = viewRenders(view, artifacts);
        const state = states[index] ?? NOT_RENDERED;
        const job = state.key === "rendering" ? activeRenderJob(view, jobs) : null;
        const place = listed.get(view.id);
        return { view, name: viewName(view, place), chosen, version, versions: renders.length, state, job, leftOut: place?.included === false };
      }),
    [views, listed, artifacts, jobs, states],
  );
  // A view with nothing but rejected attempts was rendered, so the line that says nothing was is not for it.
  const nothingYet = entries.every(({ state, chosen, versions }) => (state.key === "not-rendered" || state.key === "failed") && (chosen !== null || versions === 0));
  const coverage = useMemo(() => renderCoverage(views, artifacts), [views, artifacts]);
  const without = withoutRenderFilter(states);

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
          ) : coverage.rendered < coverage.total ? (
            <Coverage coverage={coverage} without={without && { filter: without, href: hrefFor({ filter: without }) }} />
          ) : (
            "All your views side by side, to check they look alike. Choose one to see it on its own."
          )
        }
        aside={views.length > 0 && !nothingYet ? `${approval.approved} of ${approval.total} approved` : undefined}
        actions={views.length > 0 ? <ViewSwitch one={false} onOneView={onOneView} /> : undefined}
      />
      {views.length === 0 ? (
        <EmptyPhase
          holds="Each view of your design gets its render here, with its earlier attempts kept as versions."
          next="Add images of your design in Model first. Views of the model cannot be rendered yet."
          action={<PhaseLink href={hrefFor({ phase: "model" })}>Add views</PhaseLink>}
        />
      ) : (
        <div className="@container">
          <div className="flex flex-col">
            <SunBelow />
            <SunControl projectId={projectId} />
            <div>
              <RenderGrid projectId={projectId} entries={entries} listed={listed} onOpen={onOpen} />
            </div>
          </div>
        </div>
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

type GridProps = { projectId: string; entries: TileEntry[]; listed: ReadonlyMap<string, View>; onOpen: OpenView };

/** The filters by state, kept in the address, and the tiles they let through, by group. */
function RenderGrid({ projectId, entries, listed, onOpen }: GridProps) {
  const params = useSearchParams();
  const list = useRef<HTMLUListElement>(null);
  const imageWidth = useTileImageWidth(list);
  const filters = useMemo(() => renderFilters(entries.map((entry) => entry.state)), [entries]);
  // A filter that no view is in any more (the last render finished) falls back to all of them.
  const current = filters.find((filter) => filter.key === params.get("filter")) ?? filters[0];
  const all = !current || current.key === "all";
  const shown = all ? entries : entries.filter((entry) => entry.state.key === current.key);
  const sections = viewGroups(shown.map((entry) => ({ entry, group: listed.get(entry.view.id)?.group ?? null })));
  const headed = sections.some((section) => section.group !== null);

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
      {sections.map((section, sectionIndex) => {
        const label = groupLabel(section.group);
        const before = sections.slice(0, sectionIndex).reduce((sum, earlier) => sum + earlier.views.length, 0);
        return (
          <div key={section.group ?? "none"} className={cx(headed && sectionIndex > 0 && "mt-6")}>
            {headed && (
              <h3 className="mb-2 flex gap-1.5 text-[13px] font-semibold text-ink-soft">
                {label} <span className="figures font-normal text-ink-faint">{section.views.length}</span>
              </h3>
            )}
            <ul
              ref={sectionIndex === 0 ? list : undefined}
              aria-label={headed ? `${label} views${all ? "" : `, ${current.label.toLowerCase()}`}` : all ? "All views" : `${current.label} views`}
              className="grid grid-cols-[repeat(auto-fill,minmax(min(220px,100%),1fr))] items-start gap-3.5"
            >
              {section.views.map(({ entry }, index) => (
                <RenderTile key={entry.view.id} projectId={projectId} entry={entry} eager={before + index < EAGER} imageWidth={imageWidth} onOpen={onOpen} />
              ))}
            </ul>
          </div>
        );
      })}
    </>
  );
}
