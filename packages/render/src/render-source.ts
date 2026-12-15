// Which image a render may be made from, and which view of the shot list it belongs to. The check
// goes by the stored paths themselves, character for character: another spelling of the same file
// ("inputs/./a.jpg", a different case on a disk that ignores case) would otherwise get round a
// view the user left out.
import { FailureWithReason, getArtifactByPath, listArtifactsOfKind, listInputs, listViews, type Artifact } from "@renderism/core";

/**
 * Refuse a source that is not exactly a file of the project (an upload, or something the app
 * generated), and a source that is a view the user left out of the renders, or a render of one at
 * any depth of a chain of renders made from renders.
 */
export function checkRenderSource(projectId: string, source: string): void {
  const views = new Map(listViews(projectId).map((view) => [view.relPath, view]));
  const inputs = new Set(listInputs(projectId).map((input) => input.relPath));
  const renders = new Map<string, Artifact>();
  for (const render of listArtifactsOfKind(projectId, "render")) {
    renders.set(render.relPath, render);
    // The browser copy of a render stands for the render.
    if (typeof render.meta.web === "string") renders.set(render.meta.web, render);
  }

  if (!views.has(source) && !inputs.has(source) && !renders.has(source) && !getArtifactByPath(projectId, source)) {
    throw new FailureWithReason(
      `${source} is not a file of this project as it is listed. Give the file exactly as the shot list in <project_state> lists it, or as a tool returned it.`,
      "The picture to render is not one of the project's views. Ask the assistant to render a view from the list of views.",
    );
  }

  // Follow the render back to the view it was made from. A render's source existed before it, so a
  // chain cannot come back on itself; the visited set only guards against a damaged record.
  const visited = new Set<string>();
  let path = source;
  for (;;) {
    const view = views.get(path);
    if (view) {
      if (!view.included) {
        throw new FailureWithReason(
          `"${view.name}" was left out of the renders by the user, so it is not rendered. Carry on with the other views; the user can include it again in the list of views.`,
          "This view is left out of the renders. Include it again in the list of views to render it.",
        );
      }
      return;
    }
    const render = renders.get(path);
    // An upload that is not a view, another generated file, or a render whose origin is gone: no view to check.
    if (!render || typeof render.meta.source !== "string") return;
    if (visited.has(render.relPath)) {
      throw new FailureWithReason(
        `${source} could not be traced back to the view it was made from. Render from the view itself, as the shot list in <project_state> lists it.`,
        "This render could not be traced back to its view. Ask the assistant to render the view itself.",
      );
    }
    visited.add(render.relPath);
    path = render.meta.source;
  }
}
