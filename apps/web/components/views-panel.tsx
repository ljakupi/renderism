"use client";

import { Images, PanelLeftClose, Upload } from "lucide-react";
import { memo } from "react";
import type { InputFile } from "@renderism/core";
import type { Destination } from "@/lib/address";
import { followInPlace } from "@/lib/address";
import { isImageName } from "@/lib/client";
import type { RenderState } from "@/lib/render-states";
import { webOf, type RenderGroup } from "./renders";
import { Thumbnail } from "./thumbnail";
import { cx } from "./ui";

/** One row of the views panel. */
export type ViewRow = { id: string; name: string; relPath: string; thumbnail: string | null; state: string };

/** A view's one line of state in the panel: the same state as its tile in Render. */
export function stateLine(state: RenderState): string {
  return state.key === "rendered" ? `Version ${state.version} of ${state.versions}` : state.label;
}

/**
 * Every view of the project, in the order it was added, with the image its thumbnail is made from
 * (its chosen render once it has one) and its line of state (`lines[i]` for `views[i]`).
 */
export function viewRows(views: InputFile[], groups: RenderGroup[], lines: readonly string[]): ViewRow[] {
  const bySource = new Map(groups.map((group) => [group.source, group]));
  return views.map((view, index) => {
    const group = bySource.get(view.relPath);
    const thumbnail = group ? webOf(group.chosen) : isImageName(view.filename) ? view.relPath : null;
    return { id: view.id, name: view.filename, relPath: view.relPath, thumbnail, state: lines[index] ?? "" };
  });
}

/** Views whose thumbnails load at once; the rest wait until they are scrolled into the panel. */
const EAGER = 12;

type Props = {
  projectId: string;
  rows: ViewRow[];
  selected: string | null;
  open: boolean;
  onToggle: () => void;
  hrefFor: (to: Destination) => string;
  /** Called with the view chosen in the panel, after it is selected; the Render phase opens it. */
  onChoose?: (viewId: string) => void;
};

/** The list of views beside the tool rail: the same place and order in every phase. */
export const ViewsPanel = memo(function ViewsPanel({ projectId, rows, selected, open, onToggle, hrefFor, onChoose }: Props) {
  if (!open) {
    return (
      <aside aria-label="Views" className="shrink-0 py-3 pl-3">
        <button
          onClick={onToggle}
          aria-label="List of views"
          aria-expanded={false}
          title="Show the list of views"
          className="flex w-[50px] flex-col items-center gap-1 rounded-2xl border border-trace-line bg-trace-soft py-2.5 text-ink shadow-float hover:bg-surface"
        >
          <Images className="size-[18px]" aria-hidden />
          <span className="figures text-xs">{rows.length}</span>
        </button>
      </aside>
    );
  }

  return (
    <aside aria-label="Views" className="flex min-h-0 w-[228px] shrink-0 flex-col py-3 pl-3">
      <div className="flex min-h-0 flex-col rounded-2xl border border-trace-line bg-trace-soft p-3 shadow-float">
        <div className="flex items-center justify-between gap-2 pb-1 pl-1">
          <h2 className="text-[15px] font-semibold">
            Views <span className="figures font-normal text-ink-faint">{rows.length}</span>
          </h2>
          <button
            onClick={onToggle}
            aria-label="List of views"
            aria-expanded
            aria-controls={rows.length > 0 ? "views-list" : undefined}
            title="Hide the list of views"
            className="rounded-lg p-1 text-ink-soft hover:bg-surface hover:text-ink"
          >
            <PanelLeftClose className="size-4" aria-hidden />
          </button>
        </div>

        {rows.length === 0 ? (
          <p className="px-1 pb-2 text-[13px] text-ink-soft">The views you add appear here, and stay in this order through every phase.</p>
        ) : (
          <ul id="views-list" className="-mx-1 min-h-0 space-y-0.5 overflow-y-auto px-1 py-0.5">
            {rows.map((row, index) => {
              const current = row.id === selected;
              return (
                <li key={row.id}>
                  <a
                    href={hrefFor({ view: row.id })}
                    onClick={(event) => {
                      followInPlace(event);
                      if (event.defaultPrevented) onChoose?.(row.id);
                    }}
                    aria-current={current ? "true" : undefined}
                    className={cx(
                      "flex items-center gap-2.5 rounded-xl border p-1.5",
                      current ? "border-accent bg-surface" : "border-transparent hover:bg-surface",
                    )}
                  >
                    <Thumbnail key={row.thumbnail} projectId={projectId} relPath={row.thumbnail} eager={index < EAGER} />
                    <span className="flex min-w-0 flex-1 flex-col leading-tight">
                      <span className="truncate text-[13px] font-medium" title={row.name}>{row.name}</span>
                      <span className="figures truncate text-xs text-ink-faint">{row.state}</span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        )}

        <a
          href={hrefFor({ phase: "model" })}
          onClick={followInPlace}
          className="mt-1 flex items-center gap-1.5 rounded-lg border-t border-trace-line px-1.5 pb-0.5 pt-2 text-[13px] text-ink-soft hover:text-ink"
        >
          <Upload className="size-4" aria-hidden />
          Add views
        </a>
      </div>
    </aside>
  );
});
