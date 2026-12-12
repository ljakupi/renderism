import { resetAgentSession, startAgentTurn, stopAgentTurn } from "@renderism/agent";
import { z } from "zod";
import { projectOr404, route, type IdParams } from "@/lib/server";

/** Start a chat turn. The reply arrives over the project's event stream. */
export const POST = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const { text } = z.object({ text: z.string().trim().min(1).max(20_000) }).parse(await request.json());
  startAgentTurn(project.id, text);
  return Response.json({ ok: true }, { status: 202 });
});

/** Stop the running turn, or with ?reset=1 start a new conversation. */
export const DELETE = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  if (new URL(request.url).searchParams.get("reset")) resetAgentSession(project.id);
  else stopAgentTurn(project.id);
  return Response.json({ ok: true });
});
