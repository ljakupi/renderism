import { cancelJob } from "@renderify/core";
import { route, type IdParams } from "@/lib/server";

export const DELETE = route<IdParams>(async (_request, { params }) => {
  cancelJob((await params).id);
  return Response.json({ ok: true });
});
