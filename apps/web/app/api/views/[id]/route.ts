import { getView, ShotListError, updateView, viewPatch } from "@renderism/core";
import { HttpError, route, type IdParams } from "@/lib/server";

/** Rename a view, sort it as outside or inside, or leave it out of the renders or include it again. */
export const PATCH = route<IdParams>(async (request, { params }) => {
  const id = (await params).id;
  const patch = viewPatch.parse(await request.json());
  if (!getView(id)) throw new HttpError(404, "That view is not in the project any more. Reload the page to see the current list.");
  try {
    return Response.json({ view: updateView(id, patch) });
  } catch (error) {
    // Removed between the check above and the change.
    if (error instanceof ShotListError) throw new HttpError(404, "That view is not in the project any more. Reload the page to see the current list.");
    throw error;
  }
});
