import { publishedScenes } from "@renderism/core";
import { projectOr404, route, type IdParams } from "@/lib/server";

export const dynamic = "force-dynamic";

/** What views can be made from: the version of each model file that was read last, and its saved views. */
export type ModelScene = { inputId: string; sceneRevision: string; savedViews: { id: string; name: string }[] };

export const GET = route<IdParams>(async (_request, { params }) => {
  const scenes = publishedScenes(projectOr404((await params).id).id).map(
    ({ inputId, sceneRevision, savedViews }): ModelScene => ({ inputId, sceneRevision, savedViews: savedViews.map(({ id, name }) => ({ id, name })) }),
  );
  return Response.json({ scenes });
});
