import { INPUT_KINDS, MAX_UPLOAD_BYTES, saveInput, type InputKind } from "@renderism/core";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";

export const POST = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const form = await request.formData();
  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  if (!files.length) throw new HttpError(400, "No file in the upload");
  const kind = form.get("kind");
  if (kind !== null && !INPUT_KINDS.includes(kind as InputKind)) throw new HttpError(400, "Unknown file kind");
  const inputs = [];
  for (const file of files) {
    if (file.size > MAX_UPLOAD_BYTES) throw new HttpError(413, `${file.name} is larger than 500 MB`);
    inputs.push(saveInput(project.id, {
      filename: file.name, mime: file.type, bytes: new Uint8Array(await file.arrayBuffer()), kind: (kind as InputKind | null) ?? undefined,
    }));
  }
  return Response.json({ inputs }, { status: 201 });
});
