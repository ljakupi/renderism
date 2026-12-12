import { resolveApproval } from "@renderism/core";
import { z } from "zod";
import { route, type IdParams } from "@/lib/server";

export const POST = route<IdParams>(async (request, { params }) => {
  const { decision, note } = z.object({ decision: z.enum(["approved", "rejected"]), note: z.string().max(2000).default("") }).parse(await request.json());
  return Response.json({ approval: resolveApproval((await params).id, decision, note) });
});
