"use client";

import type { Artifact, InputFile } from "@renderism/core";
import { displayPath } from "@/lib/client";

export type RenderGroup = { source: string; title: string; versions: Artifact[]; chosen: Artifact };

/** Renders grouped by the view they were made from; `chosen` is the final version, or else the newest. */
export function groupRenders(artifacts: Artifact[], inputs: InputFile[]): RenderGroup[] {
  const groups = new Map<string, Artifact[]>();
  for (const artifact of [...artifacts].reverse()) { // oldest first, so views keep the order they were first rendered in
    if (artifact.kind !== "render") continue;
    const source = String(artifact.meta.source ?? artifact.relPath);
    groups.set(source, [...(groups.get(source) ?? []), artifact]);
  }
  return [...groups].map(([source, versions]) => {
    const chosen = versions.find((v) => v.meta.final) ?? versions[versions.length - 1]!;
    const input = inputs.find((i) => i.relPath === source);
    return { source, versions, chosen, title: chosen.label || versions.find((v) => v.label)?.label || input?.filename || "View" };
  });
}

/** Below this, the outlines of a render differ enough from its source that it needs a human look. */
export const DOUBTFUL = 0.45;
export const structureOf = (artifact: Artifact) => (typeof artifact.meta.structure === "number" ? artifact.meta.structure : undefined);
/** The browser copy of a render, which its thumbnails are made from too. */
export const webOf = (artifact: Artifact) => String(artifact.meta.web ?? displayPath(artifact.relPath));

/**
 * The price "Download 4K" states before the click; the server charges the project from the same
 * estimate (ESTIMATED_PRICE_USD in packages/render).
 */
export const PRICE_4K_USD = 0.11;
export const PRICE_4K = `$${PRICE_4K_USD.toFixed(2)}`;
