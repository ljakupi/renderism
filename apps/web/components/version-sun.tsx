"use client";

import type { Artifact } from "@renderism/core";
import { renderSun, sameSun } from "@renderism/core/sun";
import { useLive } from "@/lib/live";
import { sentence } from "@/lib/sun";
import { Badge } from "./ui";

const madeIn = (render: Artifact) => {
  const made = renderSun(render);
  return made ? `${sentence(made.name)}.` : "Made before the sun was known.";
};

/** Says of a version that the sun or its light is another one now. */
const Changed = () => <Badge>Sun or light changed since</Badge>;

/**
 * The sun the version shown was made with, and whether it is another than the one of now. The lines of
 * all `versions` lie invisibly behind it, so it is as high as the highest of them for every version and
 * the picture below keeps its place and size when the user steps between them. Nothing is cut.
 */
export function VersionSun({ render, versions }: { render: Artifact; versions: readonly Artifact[] }) {
  const now = useLive((state) => state.project.sun);
  const made = renderSun(render);
  if (!now && !versions.some(renderSun)) return null;
  return (
    <div className="grid basis-full text-[13px] leading-5 text-ink-soft *:col-start-1 *:row-start-1 [&_span]:align-top">
      {[...new Set(versions.map(madeIn))].map((text) => (
        // As generated content, so the words are on the page once.
        <p key={text} aria-hidden data-text={text} className="invisible before:content-[attr(data-text)]"> <Changed /></p>
      ))}
      <p>{madeIn(render)} {now && made && !sameSun(made, now) && <Changed />}</p>
    </div>
  );
}
