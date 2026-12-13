// Which image a render may be made from, and which view of the shot list it belongs to. The check
// goes by the stored paths themselves, character for character: another spelling of the same file
// ("inputs/./a.jpg", a different case on a disk that ignores case) would otherwise get round a
// view the user left out.
import { getArtifactByPath, listArtifactsOfKind, listInputs, viewOfSource } from "@renderism/core";

/** How many renders-of-renders are followed back to the original view. */
const MAX_HOPS = 10;

/**
 * Refuse a source that is not exactly a file of the project (an upload, or something the app
 * generated), and a source that is a view the user left out of the renders, or a render of one.
 */
export function checkRenderSource(projectId: string, source: string): void {
  let path = source;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const view = viewOfSource(projectId, path);
    if (view) {
      if (!view.included) {
        throw new Error(`"${view.name}" was left out of the renders by the user, so it is not rendered. Carry on with the other views; the user can include it again in the list of views.`);
      }
      return;
    }
    if (listInputs(projectId).some((input) => input.relPath === path)) return;
    const generated = getArtifactByPath(projectId, path) ?? listArtifactsOfKind(projectId, "render").find((render) => render.meta.web === path);
    if (!generated) {
      throw new Error(`${source} is not a file of this project as it is listed. Give the file exactly as the shot list in <project_state> lists it, or as a tool returned it.`);
    }
    // A render (or its browser copy) belongs to the view it was made from.
    if (generated.kind !== "render" || typeof generated.meta.source !== "string") return;
    path = generated.meta.source;
  }
}
