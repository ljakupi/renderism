// Which of the shared elements have been compared between the renders that stand for their views (issue #24). Each
// render keeps the names it was compared by, so the record holds over calls and turns and goes with the render.
import { chosenRender, getArtifactByPath, isRejected, listArtifactsOfKind, listViews, sameName, updateArtifactMeta, type Artifact } from "@renderism/core";
import { z } from "zod";

const recorded = z.array(z.string()).catch(() => []);
const comparedBy = ({ meta }: Artifact): readonly string[] => recorded.parse(meta.compared);

/**
 * Keep on each render the names it was compared by, in one write. Two versions of one view say nothing about another
 * view, so they do not count.
 */
export function recordComparisons(projectId: string, compared: readonly { element: string; renders: readonly string[] }[]): void {
  const files = new Map<string, { render: Artifact; names: string[] }>();
  for (const relPath of new Set(compared.flatMap(({ renders }) => renders))) {
    const render = getArtifactByPath(projectId, relPath);
    if (render) files.set(relPath, { render, names: [...comparedBy(render)] });
  }
  for (const { element, renders } of compared) {
    const seenIn = renders.flatMap((relPath) => files.get(relPath) ?? []);
    if (new Set(seenIn.map(({ render }) => render.meta.source)).size < 2) continue;
    for (const { names } of seenIn) if (!names.some((name) => sameName(name, element))) names.push(element);
  }
  for (const { render, names } of files.values()) {
    if (names.length > comparedBy(render).length) updateArtifactMeta(render.id, { compared: names });
  }
}

/** The project's renders by what they were made from, newest first. Those of an uploaded view that was deleted or left out of the shot list have no say. */
function rendersByView(projectId: string): Artifact[][] {
  const included = new Set<unknown>(listViews(projectId).filter((view) => view.included).map(({ relPath }) => relPath));
  const byView = new Map<unknown, Artifact[]>();
  for (const render of listArtifactsOfKind(projectId, "render")) {
    const { source } = render.meta;
    if (typeof source === "string" && source.startsWith("inputs/") && !included.has(source)) continue;
    byView.set(source, [...(byView.get(source) ?? []), render]);
  }
  return [...byView.values()];
}

/** The render that stands for its view: the chosen one, or a newer one that has been compared, because views are compared before they are chosen. */
function standsForView(newestFirst: readonly Artifact[]): Artifact | undefined {
  const chosen = chosenRender(newestFirst);
  const newer = newestFirst.slice(0, chosen ? newestFirst.indexOf(chosen) : undefined);
  return newer.find((render) => !isRejected(render) && comparedBy(render).length > 0) ?? chosen;
}

/** The shared elements that were never compared, or not with the render that now stands for a view they were seen in. */
export function notCompared(projectId: string, shared: readonly string[]): string[] {
  const views = rendersByView(projectId).map((renders) => ({ renders, standing: standsForView(renders) }));
  return shared.filter((element) => {
    const has = (render: Artifact | undefined) => render !== undefined && comparedBy(render).some((name) => sameName(name, element));
    const seenIn = views.filter(({ renders }) => renders.some(has));
    return !seenIn.length || !seenIn.every(({ standing }) => has(standing));
  });
}
