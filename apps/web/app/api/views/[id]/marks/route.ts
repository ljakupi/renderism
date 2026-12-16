import { getView, marksRevision, MarksError, parseMarks, setViewMarks } from "@renderism/core";
import { z } from "zod";
import { HttpError, route, type IdParams } from "@/lib/server";

const body = z.object({ marks: z.unknown() });

/** Replace the marks of a view with the list given, all or nothing. */
export const PUT = route<IdParams>(async (request, { params }) => {
  const id = (await params).id;
  const { marks } = body.parse(await request.json());
  if (!getView(id)) throw new HttpError(404, "That view is not in the project any more. Reload the page to see the current list.");
  try {
    const saved = setViewMarks(id, parseMarks(marks));
    // Read before anything else can be stored, so it is the number of exactly this save.
    return Response.json({ marks: saved, revision: marksRevision() });
  } catch (error) {
    if (error instanceof MarksError) throw new HttpError(400, error.message);
    throw error;
  }
});
