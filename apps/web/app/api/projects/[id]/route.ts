import { isAgentRunning } from "@renderism/agent";
import { deleteProject, updateProject } from "@renderism/core";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";

export const GET = route<IdParams>(async (_request, { params }) => Response.json({ project: projectOr404((await params).id) }));

export const PATCH = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  return Response.json({ project: updateProject(project.id, await request.json()) });
});

export const DELETE = route<IdParams>(async (_request, { params }) => {
  const project = projectOr404((await params).id);
  if (isAgentRunning(project.id)) throw new HttpError(409, "The agent is working on this project. Stop it first.");
  deleteProject(project.id);
  return Response.json({ ok: true });
});
