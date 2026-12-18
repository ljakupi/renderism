// Which image a render may be made from, and which view of the shot list it belongs to. The check
// goes by the stored paths themselves, character for character: another spelling of the same file
// ("inputs/./a.jpg", a different case on a disk that ignores case) would otherwise get round a
// view the user left out.
import { FailureWithReason, getArtifactByPath, listArtifactsOfKind, listInputs, listViews, routeOf, type Artifact } from "@renderism/core";

/** The renders of the project by their file; the browser copy of a render stands for the render. */
function rendersByFile(projectId: string): Map<string, Artifact> {
  const renders = new Map<string, Artifact>();
  for (const render of listArtifactsOfKind(projectId, "render")) {
    renders.set(render.relPath, render);
    if (typeof render.meta.web === "string") renders.set(render.meta.web, render);
  }
  return renders;
}

/**
 * The file a render goes back to, through every render in between: the view it was made from, or the
 * last file on record. A file that is no render is its own origin. Undefined for a record that leads
 * back on itself: a render's source existed before it, so only a damaged one does.
 */
export function originOf(projectId: string, file: string): string | undefined {
  const renders = rendersByFile(projectId);
  const visited = new Set<string>();
  let path = file;
  for (;;) {
    const render = renders.get(path);
    if (!render || typeof render.meta.source !== "string") return path;
    if (visited.has(render.relPath)) return undefined;
    visited.add(render.relPath);
    path = render.meta.source;
  }
}

/** A view of the 3D model promises the building exactly as modelled: the image model never redraws it. */
const modelViewRefused = () =>
  new FailureWithReason(
    "This is a view of the 3D model. It is rendered from the model, not redrawn from a picture. The image route cannot render it.",
    "This view comes from the 3D model, so it is rendered from the model.",
  );

/**
 * Refuse a view of the 3D model, named by its key or its id, and a render that goes back to one through
 * any number of renders. Every step of the image route (render, check, choose) asks this first.
 */
export function refuseModelView(projectId: string, file: string): void {
  const origin = originOf(projectId, file);
  if (listViews(projectId).some((view) => routeOf(view) === "model" && (view.relPath === origin || view.id === origin))) throw modelViewRefused();
}

/**
 * Refuse a view of the 3D model (by its key or its id) and a render made from one, a source that is
 * not exactly a file of the project (an upload, or something the app generated), and a source that
 * is a view the user left out of the renders, or a render of one at any depth of a chain of renders
 * made from renders.
 */
export function checkRenderSource(projectId: string, source: string): void {
  refuseModelView(projectId, source);

  const inputs = new Set(listInputs(projectId).map((input) => input.relPath));
  if (!inputs.has(source) && !rendersByFile(projectId).has(source) && !getArtifactByPath(projectId, source)) {
    throw new FailureWithReason(
      `${source} is not a file of this project as it is listed. Give the file exactly as the shot list in <project_state> lists it, or as a tool returned it.`,
      "The picture to render is not one of the project's views. Ask the assistant to render a view from the list of views.",
    );
  }

  const origin = originOf(projectId, source);
  if (origin === undefined) {
    throw new FailureWithReason(
      `${source} could not be traced back to the view it was made from. Render from the view itself, as the shot list in <project_state> lists it.`,
      "This render could not be traced back to its view. Ask the assistant to render the view itself.",
    );
  }
  // An upload that is not a view, another generated file, or a render whose origin is gone: no view to check.
  const view = listViews(projectId).find(({ relPath }) => relPath === origin);
  if (view && !view.included) {
    throw new FailureWithReason(
      `"${view.name}" was left out of the renders by the user, so it is not rendered. Carry on with the other views; the user can include it again in the list of views.`,
      "This view is left out of the renders. Include it again in the list of views to render it.",
    );
  }
}
