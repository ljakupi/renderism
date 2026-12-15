import { downloadAll, fileWords, makeMissing4k } from "@renderism/render";
import { z } from "zod";
import { answering, viewIds, viewsOf, zipResponse } from "@/lib/download";
import { projectOr404, route, type IdParams } from "@/lib/server";

const size = z.enum(["working", "4k"], { error: "The size is either working or 4k." });
const body = z.object({
  size: z.literal("4k", { error: "Only the 4K versions are made this way." }),
  confirmedNew4k: z.number().int().min(0).optional(),
  views: viewIds.optional(),
});

/**
 * "Download all": one zip of the chosen render of every included view with a render, or of the
 * views in `?views=<id>,<id>`. At working size, or with `?size=4k` their 4K versions, which must
 * have been made already (POST below). A GET makes and charges nothing; the browser saves it
 * straight to disk.
 *
 * With `?check`, the same request is only checked: 204 when the zip would be given, or its refusal
 * (409 with the sentence). The page checks first, so a refused zip is said on the page rather than
 * saved by the browser as a file.
 */
export const GET = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const query = new URL(request.url).searchParams;
  const fourK = size.parse(query.get("size") ?? "working") === "4k";
  const views = viewsOf(request);
  return answering(async () => {
    // Every refusal is raised before the zip is read, and nothing is read until it is streamed.
    const zip = await downloadAll(project.id, { size: fourK ? "4k-made" : "working", views });
    if (query.has("check")) return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    return zipResponse(zip, `${fileWords(project.title)}-renders${fourK ? "-4k" : ""}.zip`);
  });
});

/**
 * Make the missing 4K versions of the chosen views, after the user said yes to `confirmedNew4k`
 * of them at the price the page stated (from the plan). Each is charged once. Answers how many
 * were made; the page then saves the zip with the GET above.
 */
export const POST = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const { confirmedNew4k, views } = body.parse(await request.json());
  return answering(async () => Response.json(await makeMissing4k(project.id, { confirmedNew4k, views })));
});
