import { isAgentRunning } from "@renderism/agent";
import { setSun, SunRefused } from "@renderism/core";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";

/** Store the sun the user set for the whole project. It renders nothing and costs nothing. */
export const PUT = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const sun = await request.json();
  if (!project.sides) throw new HttpError(409, "The sides of the building are not known yet, so the sun cannot be set. Let the assistant work them out first.");
  // A run renders view after view: moving the sun in the middle would give its views two suns.
  if (isAgentRunning(project.id)) throw new HttpError(409, "The assistant is working. Set the sun once it has finished, so that all its renders have the same one.");
  try {
    return Response.json({ project: setSun(project.id, sun) });
  } catch (error) {
    if (error instanceof SunRefused) throw new HttpError(400, error.message);
    throw error;
  }
});
