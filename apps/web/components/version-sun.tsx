"use client";

import type { Artifact } from "@renderism/core";
import { renderSun, sameSun } from "@renderism/core/sun";
import { useLive } from "@/lib/live";
import { sentence } from "@/lib/sun";

/**
 * The sun the version shown was made with, and whether it is another than the one of now. The line is
 * there for every version once the project has a sun, so the picture keeps its place between versions.
 */
export function VersionSun({ render }: { render: Artifact }) {
  const now = useLive((state) => state.project.sun);
  const made = renderSun(render);
  if (!made && !now) return null;
  const text = !made ? "Made before the sun was known." : `${sentence(made.name)}.${now && !sameSun(made, now) ? " The sun or its light has changed since." : ""}`;
  return <p className="mt-0.5 text-[13px] leading-snug text-ink-soft">{text}</p>;
}
