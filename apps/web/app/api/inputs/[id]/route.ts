import { deleteInput, INPUT_KINDS, setInputKind } from "@renderism/core";
import { z } from "zod";
import { route, type IdParams } from "@/lib/server";

export const PATCH = route<IdParams>(async (request, { params }) => {
  const { kind } = z.object({ kind: z.enum(INPUT_KINDS) }).parse(await request.json());
  return Response.json({ input: setInputKind((await params).id, kind) });
});

export const DELETE = route<IdParams>(async (_request, { params }) => {
  deleteInput((await params).id);
  return Response.json({ ok: true });
});
