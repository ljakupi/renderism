"use client";

import { memo, useLayoutEffect, useRef } from "react";
import type { Artifact } from "@renderism/core";
import { isRejected } from "@renderism/core/chosen-render";
import { thumbUrl, webOf } from "@/lib/client";
import type { Version } from "@/lib/render-states";
import { cx } from "./ui";

type Props = {
  projectId: string;
  /** The versions to list, oldest first (`galleryVersions`). */
  versions: readonly Version[];
  shown: Artifact | null;
  chosen: Artifact | null;
  onShow: (version: number) => void;
};

/**
 * The versions of a view as small pictures, oldest first: the one shown outlined, the chosen one,
 * those with a 4K file and rejected attempts saying so. It scrolls sideways, keeping the version shown in sight.
 */
export const VersionsStrip = memo(function VersionsStrip({ projectId, versions, shown, chosen, onShow }: Props) {
  const list = useRef<HTMLUListElement>(null);
  const shownIndex = versions.findIndex(({ render }) => render === shown);

  // Scroll only the strip, never the page, to bring the version shown into sight.
  useLayoutEffect(() => {
    const element = list.current;
    const item = element?.children[shownIndex];
    if (!element || !(item instanceof HTMLElement)) return;
    const left = item.offsetLeft; // the list is the items' offset parent
    const right = left + item.offsetWidth;
    if (left < element.scrollLeft) element.scrollLeft = left;
    else if (right > element.scrollLeft + element.clientWidth) element.scrollLeft = right - element.clientWidth;
  }, [shownIndex]);

  return (
    <ul ref={list} aria-label="Versions" className="relative flex min-w-0 flex-1 gap-2 overflow-x-auto pb-1 pt-0.5">
      {versions.map(({ render, version }) => {
        const current = render === shown;
        const isChosen = render === chosen;
        const fourK = Boolean(render.meta.hires);
        return (
          <li key={render.id} className="shrink-0">
            <button
              type="button"
              onClick={() => onShow(version)}
              aria-pressed={current}
              className={cx(
                "block rounded-lg border bg-surface p-1 pb-0 text-left",
                current ? "border-accent ring-1 ring-accent" : "border-line hover:border-line-strong",
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={thumbUrl(projectId, "panel", webOf(render))}
                alt=""
                width={78}
                height={54}
                loading="lazy"
                decoding="async"
                className="block h-[54px] w-[78px] rounded-md bg-sunken object-cover"
              />
              <span className={cx("figures flex items-center gap-1.5 px-0.5 pb-1 pt-1 text-xs", current ? "font-medium text-ink" : "text-ink-soft")}>
                {/* The spaces keep the words apart for screen readers; the flex row does not show them. */}
                Version {version}{" "}
                {isChosen && <><span className="text-ink-faint">Chosen</span>{" "}</>}
                {isRejected(render) && <><span className="text-ink-faint">Rejected</span>{" "}</>}
                {fourK && <span className="rounded-full border border-line bg-surface px-1.5 text-ink-soft">4K</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
});
