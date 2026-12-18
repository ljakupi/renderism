"use client";

import { Images, PanelLeftClose, Upload } from "lucide-react";
import { memo, useMemo, useState } from "react";
import type { InputFile, View } from "@renderism/core";
import type { Destination } from "@/lib/address";
import { followInPlace } from "@/lib/address";
import { isImageName, webOf } from "@/lib/client";
import { modelViewState, rowsInOrder } from "@/lib/model-views";
import type { ReviewState } from "@/lib/render-states";
import { groupLabel, viewGroups, viewName } from "@/lib/shot-list";
import type { RenderGroup } from "./renders";
import { ErrorNote } from "./ui";
import { ViewRowItem, type ShotListActions, type ViewRow } from "./view-row";

export type { ViewRow, ShotListActions };

/**
 * A view's one line of state in the panel: the same state as its tile in Render; a view to review shows its chosen version,
 * and one with nothing but rejected attempts (`rejectedOnly` of them) says so.
 */
export function stateLine(state: ReviewState, rejectedOnly: number): string {
  // Short, so that it fits in the panel; the tile and One view say the rest, a failure with its reason too.
  if (rejectedOnly > 0 && state.key !== "rendering") return `${rejectedOnly} rejected`;
  return state.key === "to-review" ? `Version ${state.version} of ${state.versions}` : state.label;
}

/**
 * Every view of an uploaded image, in the order of the shot list, with its name there, the image its
 * thumbnail is made from (its chosen render once it has one) and its line of state (`lines[i]` for
 * `views[i]`). A view whose place in the list has not arrived yet has the name the list will give it.
 */
export function viewRows(views: InputFile[], groups: RenderGroup[], lines: readonly string[], list: ReadonlyMap<string, View>): ViewRow[] {
  const bySource = new Map(groups.map((group) => [group.source, group]));
  return views.map((view, index) => {
    const group = bySource.get(view.relPath);
    const listed = list.get(view.id);
    const thumbnail = group ? webOf(group.chosen) : isImageName(view.filename) ? view.relPath : null;
    return {
      id: view.id, listId: listed?.id ?? null, name: viewName(view, listed), relPath: view.relPath, thumbnail,
      state: lines[index] ?? "", route: "image", group: listed?.group ?? null, included: listed?.included ?? true,
    };
  });
}

const modelRow = (view: View): ViewRow => ({
  id: view.id, listId: view.id, name: view.name, relPath: view.relPath, thumbnail: null,
  ...modelViewState(view), route: "model", group: view.group, included: view.included,
});

/** Every row of the panel, in the order of the shot list: the views of uploaded images (`viewRows`) and those of the model. */
export const panelRows = (list: readonly View[], imageRows: readonly ViewRow[]): ViewRow[] => rowsInOrder(list, imageRows, modelRow);

/** Views whose thumbnails load at once; the rest wait until they are scrolled into the panel. */
const EAGER = 12;

type Props = {
  projectId: string;
  rows: ViewRow[];
  selected: string | null;
  open: boolean;
  onToggle: () => void;
  hrefFor: (to: Destination) => string;
  /** Where choosing a view leads: it is selected, and in Render shown on its own. */
  viewHref: (viewId: string) => string;
  actions: ShotListActions;
  /** What went wrong with the last change to the list, in one sentence. */
  error: string;
};

/** The list of views beside the tool rail: the same place and order in every phase. */
export const ViewsPanel = memo(function ViewsPanel({ projectId, rows, selected, open, onToggle, hrefFor, viewHref, actions, error }: Props) {
  const sections = useMemo(() => viewGroups(rows), [rows]);
  const [sorting, setSorting] = useState(false);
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
          <div id="views-list" className="-mx-1 min-h-0 overflow-y-auto px-1 py-0.5">
            {sections.map((section) => {
              // A heading names a group once views are sorted; a project with no sorted views shows none.
              const heading = section.group !== null || sections.length > 1;
              return (
                <div key={section.group ?? "none"} role={heading ? "group" : undefined} aria-label={heading ? groupLabel(section.group) : undefined}>
                  {heading && (
                    <h3 className="flex gap-1.5 px-1 pb-0.5 pt-2 text-xs font-semibold text-ink-soft">
                      {groupLabel(section.group)} <span className="figures font-normal text-ink-faint">{section.views.length}</span>
                    </h3>
                  )}
                  <ul className="space-y-0.5">
                    {section.views.map((row, index) => (
                      <ViewRowItem
                        key={row.id}
                        projectId={projectId}
                        row={row}
                        current={row.id === selected}
                        eager={rows.indexOf(row) < EAGER}
                        href={viewHref(row.id)}
                        canMove={{ up: index > 0, down: index < section.views.length - 1 }}
                        sorting={sorting}
                        actions={actions}
                      />
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        )}

        {error && <div className="mt-1.5"><ErrorNote>{error}</ErrorNote></div>}
        <div className="mt-1 flex flex-col items-start border-t border-trace-line pt-1.5">
          {rows.length > 0 && (
            <button
              type="button"
              aria-pressed={sorting}
              onClick={() => setSorting((on) => !on)}
              className="rounded-lg px-1.5 py-1 text-[13px] text-ink-soft hover:text-ink"
            >
              {sorting ? "Done grouping" : "Group the views"}
            </button>
          )}
          <a
            href={hrefFor({ phase: "model" })}
            onClick={followInPlace}
            className="flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-[13px] text-ink-soft hover:text-ink"
          >
            <Upload className="size-4" aria-hidden />
            Add views
          </a>
        </div>
      </div>
    </aside>
  );
});
