import { deliveryVersion, setFinalRender } from "@renderify/render";
import { z } from "zod";
import { projectOr404, route, type IdParams } from "@/lib/server";

const body = z.object({ render: z.string().min(1).max(200) });

/** Choose which version of a view is the final one. */
export const PATCH = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const { render } = body.parse(await request.json());
  return Response.json({ artifact: setFinalRender(project.id, render) });
});

/**
 * The 4K version of one render, for download. This is the only place a render larger than
 * working size is made, and only because the user pressed the button. Answers when the file
 * exists (about half a minute the first time, at once after that).
 */
export const POST = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const { render } = body.parse(await request.json());
  return Response.json({ hires: await deliveryVersion(project.id, render) });
});
