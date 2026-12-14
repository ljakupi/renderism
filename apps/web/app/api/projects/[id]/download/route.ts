import { downloadAll, DownloadRefused, fileWords, type DownloadAllOptions } from "@renderism/render";
import { z } from "zod";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";
import { zipResponse } from "@/lib/zip-response";

/** The most views one zip may be asked for by id; a shot list is far shorter. */
const MAX_VIEWS = 1000;
const viewIds = z.array(z.string().min(1).max(64)).max(MAX_VIEWS, `At most ${MAX_VIEWS} views can be downloaded at once.`);
const body = z.object({
  size: z.literal("4k", { error: "Only the 4K download is asked for this way." }),
  confirmedNew4k: z.number().int().min(0).optional(),
  views: viewIds.optional(),
});

/** The zip, or the refusal in a sentence: nothing has been made or charged when it is refused. */
async function zipOf(projectId: string, title: string, options: DownloadAllOptions): Promise<Response> {
  try {
    const name = `${fileWords(title)}-renders${options.size === "4k" ? "-4k" : ""}.zip`;
    return zipResponse(await downloadAll(projectId, options), name);
  } catch (error) {
    if (error instanceof DownloadRefused) throw new HttpError(409, error.message);
    throw error;
  }
}

/**
 * "Download all" at working size: the chosen render of every included view with a render, or of
 * the views in `?views=<id>,<id>`, in one zip. Makes and charges nothing.
 */
export const GET = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const listed = new URL(request.url).searchParams.get("views");
  const views = listed === null ? undefined : viewIds.parse(listed.split(",").filter(Boolean));
  return zipOf(project.id, project.title, { size: "working", views });
});

/**
 * "Download all in 4K", after the user said yes to `confirmedNew4k` new 4K versions at the price
 * the page stated. Makes those that are missing (each charged once), then serves the zip.
 */
export const POST = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const { confirmedNew4k, views } = body.parse(await request.json());
  return zipOf(project.id, project.title, { size: "4k", confirmedNew4k, views });
});
