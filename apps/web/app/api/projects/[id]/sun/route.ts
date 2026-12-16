import { isAgentRunning } from "@renderism/agent";
import { setLight, sunLight } from "@renderism/core";
import { z } from "zod";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";

const READ_FROM_VIEWS = "Where the sun stands is read from your views and cannot be changed here. Only the light can: clear, soft or overcast.";
const body = z.strictObject({ light: sunLight }, { error: (issue) => (issue.code === "unrecognized_keys" ? READ_FROM_VIEWS : "Choose a light: clear, soft or overcast.") });

/** Store the light the user chose for the sun of the whole project. It renders nothing and costs nothing. */
export const PUT = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const sent = body.safeParse(await request.json());
  if (!sent.success) throw new HttpError(400, (sent.error.issues.find(({ code }) => code === "unrecognized_keys") ?? sent.error.issues[0])?.message ?? READ_FROM_VIEWS);
  if (!project.sun) throw new HttpError(409, "No sun is known yet, so there is no light to choose. Let the assistant read it from your views first.");
  // A run renders view after view: another light in the middle would give its views two.
  if (isAgentRunning(project.id)) throw new HttpError(409, "The assistant is working. Choose the light once it has finished, so that all its renders have the same one.");
  return Response.json({ project: setLight(project.id, sent.data.light) });
});
