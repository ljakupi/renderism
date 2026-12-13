"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useMemo, type MouseEvent } from "react";
import { isPhase, type PhaseKey } from "./phases";

export type Destination = { phase?: PhaseKey; view?: string | null };

/**
 * The phase and the selected view, kept in the address (?phase=look&view=<id>) so that a reload
 * and a shared link open the same place. Moving between them writes the browser's history
 * directly: the page is not fetched again and the project's event stream stays open.
 */
export function useAddress(fallbackPhase: PhaseKey) {
  const params = useSearchParams();
  const requested = params.get("phase");
  const phase = isPhase(requested) ? requested : fallbackPhase;
  const viewId = params.get("view");

  const hrefFor = useCallback(
    (to: Destination) => {
      const search = new URLSearchParams(params.toString());
      search.set("phase", to.phase ?? phase);
      const view = to.view === undefined ? viewId : to.view;
      if (view) search.set("view", view);
      else search.delete("view");
      return `?${search.toString()}`;
    },
    [params, phase, viewId],
  );
  const go = useCallback((to: Destination) => window.history.pushState(null, "", hrefFor(to)), [hrefFor]);

  return useMemo(() => ({ phase, viewId, hrefFor, go }), [phase, viewId, hrefFor, go]);
}

/**
 * Select a view in the address, keeping the rest of it: one step in the history, none when the
 * view is already selected (a link to it was just followed). It reads the address when called, so
 * a handler that uses it stays the same function while the address changes.
 */
export function selectView(viewId: string) {
  const search = new URLSearchParams(window.location.search);
  if (search.get("view") === viewId) return;
  search.set("view", viewId);
  window.history.pushState(null, "", `?${search.toString()}`);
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
