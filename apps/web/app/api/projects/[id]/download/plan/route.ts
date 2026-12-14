import { downloadAllPlan } from "@renderism/render";
import { answering, viewsOf } from "@/lib/download";
import { projectOr404, route, type IdParams } from "@/lib/server";

/**
 * What "Download all in 4K" would make and charge for the chosen views: { files, new4k, priceUsd }.
 * The page's question states these, and its yes confirms `new4k`. Makes and charges nothing.
 */
export const GET = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const views = viewsOf(request);
  return answering(async () => Response.json(downloadAllPlan(project.id, { views })));
});
