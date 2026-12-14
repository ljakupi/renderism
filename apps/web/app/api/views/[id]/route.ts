import { getView, listArtifactsOfKind, setViewReview, ShotListError, updateView, viewPatch, type View } from "@renderism/core";
import { z } from "zod";
import { viewRenders } from "@/lib/render-states";
import { HttpError, route, type IdParams } from "@/lib/server";

const GONE = "That view is not in the project any more. Reload the page to see the current list.";

/**
 * "Approve" on a view, naming the render the user saw: the decision is about that render, so it
 * is refused when another one has been chosen since. Needing changes goes through the chat route.
 */
const approval = z.object({
  review: z.literal("approved", { error: 'A view can only be approved here. To ask for changes, use "Needs changes" and say what to change.' }),
  render: z.string({ error: "Say which render is approved: the version shown when Approve was pressed." }).min(1).max(200),
});

/**
 * Either the view's approval (a body with `review`) or a change to it in the list, nothing else.
 * Chosen by that key rather than by a union, whose refusal would name unknown keys instead of
 * saying what was wrong.
 */
function parseChange(body: unknown) {
  const isApproval = typeof body === "object" && body !== null && "review" in body;
  return isApproval ? approval.parse(body) : viewPatch.strict().parse(body);
}

function approve(view: View, render: string): View {
  const { chosen } = viewRenders(view, listArtifactsOfKind(view.projectId, "render"));
  if (!chosen) throw new HttpError(409, `"${view.name}" has no render yet, so there is nothing to approve. Render it first.`);
  if (chosen.relPath !== render) {
    throw new HttpError(409, `That render is not the chosen version of "${view.name}" any more. Reload the page, look at the version chosen now, then approve it.`);
  }
  return setViewReview(view.id, { review: "approved" });
}

/** Rename a view, sort it as outside or inside, leave it out of the renders or include it again, or approve its chosen render. */
export const PATCH = route<IdParams>(async (request, { params }) => {
  const id = (await params).id;
  const parsed = parseChange(await request.json());
  const view = getView(id);
  if (!view) throw new HttpError(404, GONE);
  try {
    return Response.json({ view: "review" in parsed ? approve(view, parsed.render) : updateView(id, parsed) });
  } catch (error) {
    // Removed between the check above and the change.
    if (error instanceof ShotListError) throw new HttpError(404, GONE);
    throw error;
  }
});
