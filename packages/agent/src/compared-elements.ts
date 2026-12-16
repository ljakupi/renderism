// Which of the shared elements have been compared between the renders that stand for their views (issue #24). Each
// render keeps the names it was compared by, so the record holds over calls and turns and goes with the render.
import { chosenRender, getArtifactByPath, isRejected, listArtifactsOfKind, listViews, now, sameName, updateArtifactMeta, type Artifact } from "@renderism/core";
import { z } from "zod";

const recorded = z.array(z.string()).catch(() => []);
const time = z.number().catch(0);
/** When a render was last compared with another view or chosen, whichever came later; 0 for neither. */
const standsSince = ({ meta }: Artifact): number => time.parse(meta.standsSince);
const comparedBy = ({ meta }: Artifact): readonly string[] => recorded.parse(meta.compared);

/**
 * Keep on each render the names it was compared by and when, in one write. Two versions of one view say nothing about another
 * view, so they do not count.
 */
export function recordComparisons(projectId: string, compared: readonly { element: string; renders: readonly string[] }[]): void {
  const files = new Map<string, { render: Artifact; names: string[] }>();
  const comparedRenders = new Set<string>();
  for (const relPath of new Set(compared.flatMap(({ renders }) => renders))) {
    const render = getArtifactByPath(projectId, relPath);
    if (render) files.set(relPath, { render, names: [...comparedBy(render)] });
  }
  for (const { element, renders } of compared) {
    const seenIn = renders.flatMap((relPath) => files.get(relPath) ?? []);
    if (new Set(seenIn.map(({ render }) => render.meta.source)).size < 2) continue;
    for (const { render, names } of seenIn) {
      comparedRenders.add(render.id);
      if (!names.some((name) => sameName(name, element))) names.push(element);
    }
  }
  const at = now(); // one time for the whole call
  for (const { render, names } of files.values()) {
    if (comparedRenders.has(render.id)) updateArtifactMeta(render.id, { compared: names, standsSince: at });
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

/**
 * The render that stands for its view: of the chosen one and the newer ones that have been compared, the one last
 * compared or chosen, because views are compared before they are chosen. Of two compared in one call, the newer.
 */
function standsForView(newestFirst: readonly Artifact[]): Artifact | undefined {
  const chosen = chosenRender(newestFirst);
  const newer = newestFirst.slice(0, chosen ? newestFirst.indexOf(chosen) : undefined).filter((render) => !isRejected(render) && comparedBy(render).length > 0);
  return [...newer, ...(chosen ? [chosen] : [])].sort((one, two) => standsSince(two) - standsSince(one))[0];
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
