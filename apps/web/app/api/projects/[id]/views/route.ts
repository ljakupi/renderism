import { addModelView, listViews, modelViewInput, reorderViews, routeOf, ShotListError, type View } from "@renderism/core";
import { z } from "zod";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";

export const dynamic = "force-dynamic";

const body = z.object({ order: z.array(z.string().max(64)).max(1000) });

/** A view as the page and other callers read it: with its route, decided in one place (`routeOf`). */
const withRoute = (view: View) => ({ ...view, route: routeOf(view) });

/** Every view of the project in the list's order, each with its route; a view of the 3D model with its source and revision. */
export const GET = route<IdParams>(async (_request, { params }) => {
  const project = projectOr404((await params).id);
  return Response.json({ views: listViews(project.id).map(withRoute) });
});

/** Add a view of the 3D model, from a saved view of a model file or placed by hand, at the end of the list. */
export const POST = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const input = modelViewInput.parse(await request.json());
  try {
    return Response.json({ view: withRoute(addModelView(project.id, input)) }, { status: 201 });
  } catch (error) {
    if (error instanceof ShotListError) {
      // A scene that cannot be read: the user gets the sentence, the log what was wrong.
      if (error.cause) console.error(error);
      throw new HttpError(422, error.message);
    }
    throw error;
  }
});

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
