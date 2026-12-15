"use client";

import type { Artifact, InputFile } from "@renderism/core";
import { chosenRender } from "@renderism/core/chosen-render";
import { fourKPrice } from "@/lib/deliver";

export type RenderGroup = { source: string; title: string; versions: Artifact[]; chosen: Artifact };

/**
 * Renders grouped by the view they were made from, each with its chosen one (`chosenRender`); a view
 * with rejected attempts only has no group, as a view without renders.
 */
export function groupRenders(artifacts: Artifact[], inputs: InputFile[]): RenderGroup[] {
  const groups = new Map<string, Artifact[]>();
  for (const artifact of [...artifacts].reverse()) { // oldest first, so views keep the order they were first rendered in
    if (artifact.kind !== "render") continue;
    const source = String(artifact.meta.source ?? artifact.relPath);
    groups.set(source, [...(groups.get(source) ?? []), artifact]);
  }
  return [...groups].flatMap(([source, versions]) => {
    const chosen = chosenRender(versions.toReversed());
    if (!chosen) return [];
    const input = inputs.find((i) => i.relPath === source);
    return [{ source, versions, chosen, title: chosen.label || versions.find((v) => v.label)?.label || input?.filename || "View" }];
  });
}

/** Below this, the outlines of a render differ enough from its source that it needs a human look. */
export const DOUBTFUL = 0.45;
export const structureOf = (artifact: Artifact) => (typeof artifact.meta.structure === "number" ? artifact.meta.structure : undefined);

/** The price "Download 4K" states before the click: the estimate the server checks the budget with (PRICE_4K_USD in @renderism/core). */
export const PRICE_4K = fourKPrice(1);
