import { reorderViews, ShotListError } from "@renderism/core";
import { z } from "zod";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";

const body = z.object({ order: z.array(z.string().max(64)).max(1000) });

/** Put the project's views in a new order: every view of the project once, by id. */
export const PATCH = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const { order } = body.parse(await request.json());
  try {
    return Response.json({ views: reorderViews(project.id, order) });
  } catch (error) {
    // The list changed under the page (a view added or removed elsewhere), or the order is wrong.
    if (error instanceof ShotListError) throw new HttpError(409, `${error.message} Reload the page and try again.`);
    throw error;
  }
});
