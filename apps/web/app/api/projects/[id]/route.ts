import { isAgentRunning } from "@renderism/agent";
import { deleteProject, StartRefused, updateProject } from "@renderism/core";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";

export const GET = route<IdParams>(async (_request, { params }) => Response.json({ project: projectOr404((await params).id) }));

export const PATCH = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const patch = await request.json();
  try {
    return Response.json({ project: updateProject(project.id, patch) });
  } catch (error) {
    if (error instanceof StartRefused) throw new HttpError(409, error.message);
    throw error;
  }
});

export const DELETE = route<IdParams>(async (_request, { params }) => {
  const project = projectOr404((await params).id);
  if (isAgentRunning(project.id)) throw new HttpError(409, "The assistant is working on this project. Stop it first.");
  deleteProject(project.id);
  return Response.json({ ok: true });
});
