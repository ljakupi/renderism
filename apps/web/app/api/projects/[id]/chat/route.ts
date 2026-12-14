import { needsChangesBlock, resetAgentSession, startAgentTurn, stopAgentTurn, viewContextBlock, type OnScreen } from "@renderism/agent";
import { getArtifactByPath, getView, listArtifactsOfKind, MAX_REVIEW_NOTE, setViewReview, viewOfSource, type View } from "@renderism/core";
import { z } from "zod";
import { viewRenders } from "@/lib/render-states";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";

const message = z.object({
  text: z.string().trim().min(1, "The message is empty. Write what you want, then send it.").max(20_000),
  /** The chip in the composer of One view: the render of the view and version on screen. */
  about: z.object({ render: z.string().min(1).max(200) }).nullish(),
  /** "Needs changes" on a view: the message is the note, and the turn renders that view only. */
  needsChanges: z.object({ view: z.string().min(1).max(64) }).nullish(),
});

/**
 * The view and version a render is, read from the project: the view it was made from and its
 * place among that view's renders, oldest first. The path is only ever looked up, never opened.
 */
function onScreen(projectId: string, relPath: string): OnScreen {
  const render = getArtifactByPath(projectId, relPath);
  if (!render || render.kind !== "render") throw new HttpError(404, "That render is not in this project any more. Open the view again and send the message once more.");
  const view = typeof render.meta.source === "string" ? viewOfSource(projectId, render.meta.source) : undefined;
  if (!view) throw new HttpError(404, "The view of that render is not in this project any more. Choose another view and send the message once more.");
  // Numbered as the page numbers them: among all of the view's renders, oldest first.
  const { renders } = viewRenders(view, listArtifactsOfKind(projectId, "render"));
  return { view: view.name, version: renders.findIndex((version) => version.id === render.id) + 1, render: render.relPath };
}

/** The view of this project that the user says needs changes, with the render they judged; refused when there is nothing to change yet. */
function viewToChange(projectId: string, viewId: string): { view: View; render: string; version: number } {
  const view = getView(viewId);
  if (!view || view.projectId !== projectId) throw new HttpError(404, "That view is not in this project any more. Reload the page to see the current list.");
  if (!view.included) throw new HttpError(409, `"${view.name}" is left out of the renders, so it is not rendered again. Include it in the list of views first.`);
  const { chosen, version } = viewRenders(view, listArtifactsOfKind(projectId, "render"));
  if (!chosen) throw new HttpError(409, `"${view.name}" has no render yet, so there is nothing to change. Render it first.`);
  return { view, render: chosen.relPath, version };
}

/** Start a chat turn. The reply arrives over the project's event stream. */
export const POST = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const { text, about, needsChanges } = message.parse(await request.json());
  if (needsChanges) {
    if (text.length > MAX_REVIEW_NOTE) throw new HttpError(400, `A note on what needs changing can be at most ${MAX_REVIEW_NOTE.toLocaleString("en")} characters long.`);
    const { view, render, version } = viewToChange(project.id, needsChanges.view);
    const context = needsChangesBlock({ view: view.name, version, render });
    startAgentTurn(project.id, text, context, { source: view.relPath, name: view.name });
    // Stored once the turn has started (it cannot render before this returns), so a refused turn leaves the view as it was.
    setViewReview(view.id, { review: "needs-changes", note: text });
    return Response.json({ ok: true }, { status: 202 });
  }
  const context = about ? viewContextBlock(onScreen(project.id, about.render)) : "";
  startAgentTurn(project.id, text, context);
  return Response.json({ ok: true }, { status: 202 });
});

/** Stop the running turn, or with ?reset=1 start a new conversation. */
export const DELETE = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  if (new URL(request.url).searchParams.get("reset")) resetAgentSession(project.id);
  else stopAgentTurn(project.id);
  return Response.json({ ok: true });
});
