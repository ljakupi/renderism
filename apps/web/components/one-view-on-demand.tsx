"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type ComponentProps } from "react";
import type { OneView as OneViewComponent } from "./one-view";

type OneViewType = typeof OneViewComponent;

/** One view's code, once it has been fetched ahead in this browser. */
let fetched: OneViewType | null = null;

const load = () => import("./one-view").then((module) => module.OneView);

const LazyOneView = dynamic(load, {
  // Quiet boxes where the title and the picture will be, so the canvas is not blank while it loads.
  loading: () => (
    <div className="flex min-h-0 flex-1 flex-col gap-3" aria-hidden>
      <div className="h-[38px] w-64 max-w-full rounded-md bg-sunken" />
      <div className="min-h-0 flex-1 bg-sunken" />
    </div>
  ),
});

/** Fetches One view's code while the page is at rest and `wanted`, so that the first view opened does not wait for it. */
export function useOneViewAhead(wanted: boolean) {
  useEffect(() => {
    if (!wanted || fetched) return;
    const idle = requestIdleCallback(() => {
      load().then(
        (component) => {
          fetched = component;
        },
        () => {}, // not reachable now: it is loaded when a view is opened, which says so if it fails
      );
    });
    return () => cancelIdleCallback(idle);
  }, [wanted]);
}

/**
 * One view, whose code is not part of the page every visit loads. Code fetched ahead is drawn at
 * once: loaded the lazy way, React would show the quiet boxes for 300 ms even when it is there.
 */
export function OneViewOnDemand(props: ComponentProps<OneViewType>) {
  // Chosen when One view opens and kept while it is open, so code that arrives later does not start it anew.
  const [OneView] = useState(() => fetched ?? LazyOneView);
  return <OneView {...props} />;
}
