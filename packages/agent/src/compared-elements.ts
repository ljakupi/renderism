// Which of the shared elements have been compared between the renders that stand for their views (issue #24). Each
// render keeps the names it was compared by, so the record holds over calls and turns and goes with the render.
import { chosenRender, getArtifactByPath, listArtifactsOfKind, listViews, sameName, updateArtifactMeta, type Artifact } from "@renderism/core";
import { z } from "zod";

const recorded = z.array(z.string()).catch([]);
const comparedBy = ({ meta }: Artifact): string[] => recorded.parse(meta.compared);

/** Keep on each render that it was compared by this element. Two versions of one view say nothing about another view, so they do not count. */
export function recordComparison(projectId: string, element: string, files: readonly string[]): void {
  const renders = files.flatMap((file) => getArtifactByPath(projectId, file) ?? []);
  if (new Set(renders.map(({ meta }) => meta.source)).size < 2) return;
  for (const render of renders) {
    const names = comparedBy(render);
    if (!names.some((name) => sameName(name, element))) updateArtifactMeta(render.id, { compared: [...names, element] });
  }
}

/** The shared elements that were never compared, or whose comparison was made with a render that no longer stands for its view. */
export function notCompared(projectId: string, shared: readonly string[]): string[] {
  const leftOut = new Set<unknown>(listViews(projectId).filter(({ included }) => !included).map(({ relPath }) => relPath));
  const byView = new Map<unknown, Artifact[]>();
  for (const render of listArtifactsOfKind(projectId, "render")) {
    const { source } = render.meta;
    if (!leftOut.has(source)) byView.set(source, [...(byView.get(source) ?? []), render]);
  }
  return shared.filter((element) => {
    const has = (render: Artifact | undefined) => render !== undefined && comparedBy(render).some((name) => sameName(name, element));
    const seenIn = [...byView.values()].filter((renders) => renders.some(has));
    return !seenIn.length || !seenIn.every((renders) => has(chosenRender(renders)));
  });
}
