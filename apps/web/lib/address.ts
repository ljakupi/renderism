"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useMemo, type MouseEvent } from "react";
import { isPhase, type PhaseKey } from "./phases";
import type { RenderStateKey } from "./render-states";

/**
 * Where to go. `view` selects a view (null: none). `one` opens Render's One view (true) or goes
 * back to All views (false); `version` is the version shown there, counted from 1 (null: the
 * chosen one). `draw` opens the view for drawing on it in Model (true) or goes back to all of them. `filter` is the filter by state of Render's views (null: all of them). Left out,
 * each keeps what the address holds, except that another view forgets the version of the view before it.
 */
export type Destination = { phase?: PhaseKey; view?: string | null; one?: boolean; draw?: boolean; version?: number | null; filter?: RenderStateKey | null };

/** The address (its query, "?...") that `to` leads to from `search`, the query of the address now. */
export function addressFrom(search: string, phase: PhaseKey, to: Destination): string {
  const params = new URLSearchParams(search);
  const viewNow = params.get("view");
  params.set("phase", to.phase ?? phase);
  const view = to.view === undefined ? viewNow : to.view;
  if (view) params.set("view", view);
  else params.delete("view");
  if (to.one === true) params.set("show", "one");
  if (to.draw) params.set("show", "draw");
  // Drawing is a place in Model only; in Render the same view would otherwise open on its own.
  if (to.one === false || to.draw === false || (params.get("show") === "draw" && params.get("phase") !== "model")) params.delete("show");
  if (typeof to.version === "number" && to.version > 0 && to.one !== false) params.set("version", String(to.version));
  else if (to.version === null || to.one === false || view !== viewNow) params.delete("version");
  if (to.filter) params.set("filter", to.filter);
  else if (to.filter === null) params.delete("filter");
  return `?${params.toString()}`;
}

/**
 * The phase, the selected view and, in Render, whether one view is shown and which version, and in
 * Model whether it is drawn on, kept in the address (?phase=render&view=<id>&show=one&version=2) so that a reload and a shared link
 * open the same place. Moving between them writes the browser's history directly: the page is
 * not fetched again and the project's event stream stays open.
 */
export function useAddress(fallbackPhase: PhaseKey) {
  const params = useSearchParams();
  const requested = params.get("phase");
  const phase = isPhase(requested) ? requested : fallbackPhase;
  const viewId = params.get("view");
  const oneView = params.get("show") === "one";
  const drawing = params.get("show") === "draw";
  const version = Number(params.get("version")) || null;

  const hrefFor = useCallback((to: Destination) => addressFrom(params.toString(), phase, to), [params, phase]);

  return useMemo(() => ({ phase, viewId, oneView, drawing, version, hrefFor }), [phase, viewId, oneView, drawing, version, hrefFor]);
}

/**
 * Go to `to` from the address as it is when called (so a handler that uses it stays the same
 * function while the address changes): one step in the history, or with `replace` none. Nothing
 * happens when the address would not change.
 */
export function navigate(to: Destination, { replace = false }: { replace?: boolean } = {}) {
  const requested = new URLSearchParams(window.location.search).get("phase");
  const next = addressFrom(window.location.search, isPhase(requested) ? requested : (to.phase ?? "render"), to);
  if (next === window.location.search) return;
  if (replace) window.history.replaceState(null, "", next);
  else window.history.pushState(null, "", next);
}

/**
 * Click handler for a link inside the project screen: follow it in place, unless the user asked
 * for a new tab or window.
 */
export function followInPlace(event: MouseEvent<HTMLAnchorElement>) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  window.history.pushState(null, "", event.currentTarget.getAttribute("href"));
}
