import { needsChangesBlock, resetAgentSession, startAgentTurn, stopAgentTurn, sunTurnBlock, viewContextBlock, type OnScreen, type SunTurn } from "@renderism/agent";
import { getArtifactByPath, getView, listArtifactsOfKind, listImageViews, MAX_REVIEW_NOTE, requestHistory, routeOf, setViewReview, viewOfSource, type Project, type View } from "@renderism/core";
import { findSidesLimit } from "@renderism/core/estimates";
import { z } from "zod";
import { viewRenders } from "@/lib/render-states";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";

const message = z.object({
  text: z.string().trim().min(1, "The message is empty. Write what you want, then send it.").max(20_000),
  /** The chip in the composer of One view: the render of the view and version on screen. */
  about: z.object({ render: z.string().min(1).max(200) }).nullish(),
  /** "Needs changes" on a view: the message is the note, and the turn renders that view only. */
  needsChanges: z.object({ view: z.string().min(1).max(64) }).nullish(),
  /** The start button of the sun control: these views are rendered with the sun and its light as they are set, and no others. */
  newSun: z.object({ views: z.array(z.string().min(1).max(64)).min(1, "Choose at least one view to render.").max(200) }).nullish(),
  /** The sun card of a project whose sides or sun are not known: the assistant works them out and renders nothing. */
  findSides: z.literal(true).nullish(),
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

/** A view of this project that can be rendered; refused when it is not in it, or left out. */
function viewToRender(projectId: string, viewId: string): View {
  const view = getView(viewId);
  if (!view || view.projectId !== projectId) throw new HttpError(404, "That view is not in this project any more. Reload the page to see the current list.");
  if (routeOf(view) === "model") throw new HttpError(409, `"${view.name}" comes from the 3D model, so it is rendered from the model, not from an image.`);
  if (!view.included) throw new HttpError(409, `"${view.name}" is left out of the renders, so it is not rendered again. Include it in the list of views first.`);
  return view;
}

/** The views to render with the sun as it is set; refused while there is none. */
function viewsForSun(project: Project, viewIds: readonly string[]): SunTurn {
  if (!project.sun) throw new HttpError(409, "No sun is known yet. Let the assistant read it from your views first, then start the renders.");
  return { task: "render", views: [...new Set(viewIds)].map((id) => viewToRender(project.id, id)).map(({ relPath, name }) => ({ source: relPath, name })) };
}

/** Working out the sides of the building, for what the button stated at most; refused while there is no view to work them out for. */
function sidesForSun(projectId: string): SunTurn {
  const views = listImageViews(projectId).filter((view) => view.included).length;
  if (!views) throw new HttpError(409, "Every view is left out of the renders. Include a view in the list of views first.");
  return { task: "sides", limitUsd: findSidesLimit(requestHistory(), views) };
}

/** The view of this project that the user says needs changes, with the render they judged; refused when there is nothing to change yet. */
function viewToChange(projectId: string, viewId: string): { view: View; render: string; version: number } {
  const view = viewToRender(projectId, viewId);
  const { chosen, version } = viewRenders(view, listArtifactsOfKind(projectId, "render"));
  if (!chosen) throw new HttpError(409, `"${view.name}" has no render yet, so there is nothing to change. Render it first.`);
  return { view, render: chosen.relPath, version };
}

/** Start a chat turn. The reply arrives over the project's event stream. */
export const POST = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const { text, about, needsChanges, newSun, findSides } = message.parse(await request.json());
  if (needsChanges) {
    if (text.length > MAX_REVIEW_NOTE) throw new HttpError(400, `A note on what needs changing can be at most ${MAX_REVIEW_NOTE.toLocaleString("en")} characters long.`);
    const { view, render, version } = viewToChange(project.id, needsChanges.view);
    const context = needsChangesBlock({ view: view.name, version, render });
    startAgentTurn(project.id, text, context, { source: view.relPath, name: view.name });
    // Stored once the turn has started (it cannot render before this returns), so a refused turn leaves the view as it was.
    setViewReview(view.id, { review: "needs-changes", note: text });
    return Response.json({ ok: true }, { status: 202 });
  }
  const sunTurn: SunTurn | undefined = newSun ? viewsForSun(project, newSun.views) : findSides ? sidesForSun(project.id) : undefined;
  if (sunTurn) {
    startAgentTurn(project.id, text, sunTurnBlock(sunTurn, project), sunTurn);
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
