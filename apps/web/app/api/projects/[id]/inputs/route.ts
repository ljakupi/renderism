import { INPUT_KINDS, MAX_UPLOAD_BYTES, saveInput, type InputKind } from "@renderism/core";
import { measureImage } from "@renderism/images";
import { startSkpMaterials } from "@renderism/skp";
import { startSceneImport, unreadableModelFile } from "@renderism/scene";
import { HttpError, projectOr404, route, type IdParams } from "@/lib/server";

export const POST = route<IdParams>(async (request, { params }) => {
  const project = projectOr404((await params).id);
  const form = await request.formData();
  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  if (!files.length) throw new HttpError(400, "No file in the upload");
  const kind = form.get("kind");
  if (kind !== null && !INPUT_KINDS.includes(kind as InputKind)) throw new HttpError(400, "Unknown file kind");
  const tooLarge = files.find((file) => file.size > MAX_UPLOAD_BYTES);
  if (tooLarge) throw new HttpError(413, `${tooLarge.name} is larger than 500 MB`);
  // Before anything is stored, so that files added together are all added or none.
  const refused = files.map((file) => unreadableModelFile(file.name)).find((refusal) => refusal !== null);
  if (refused) throw new HttpError(415, refused.message);
  const inputs = [];
  for (const file of files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Measured before saving, so the event that announces the view already carries its size.
    const size = await measureImage(bytes);
    const input = saveInput(project.id, { filename: file.name, mime: file.type, bytes, kind: (kind as InputKind | null) ?? undefined, size });
    // They run on their own; the answer does not wait for them.
    startSkpMaterials(input);
    startSceneImport(input);
    inputs.push(input);
  }
  return Response.json({ inputs }, { status: 201 });
});
