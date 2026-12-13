import { resetAgentSession, startAgentTurn, stopAgentTurn, viewContextBlock, type OnScreen } from "@renderism/agent";
import { getArtifactByPath, listArtifacts, listInputs } from "@renderism/core";
import { z } from "zod";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";

const message = z.object({
  text: z.string().trim().min(1).max(20_000),
  /** The chip in the composer of One view: the render of the view and version on screen. */
  about: z.object({ render: z.string().min(1).max(200) }).nullish(),
});

/**
 * The view and version a render is, read from the project: the view it was made from and its
 * place among that view's renders, oldest first. The path is only ever looked up, never opened.
 */
function onScreen(projectId: string, relPath: string): OnScreen {
  const render = getArtifactByPath(projectId, relPath);
  if (!render || render.kind !== "render") throw new HttpError(404, "That render is not in this project any more. Open the view again and send the message once more.");
  const source = render.meta.source;
  const versions = listArtifacts(projectId, 1000)
    .filter((artifact) => artifact.kind === "render" && artifact.meta.source === source)
    .sort((a, b) => a.createdAt - b.createdAt);
  const view = listInputs(projectId).find((input) => input.relPath === source);
  return { view: view?.filename ?? render.label, version: versions.findIndex((version) => version.id === render.id) + 1, render: render.relPath };
}

/** Start a chat turn. The reply arrives over the project's event stream. */
export const POST = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const { text, about } = message.parse(await request.json());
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
