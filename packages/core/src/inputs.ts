import { rmSync, writeFileSync } from "node:fs";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "./db/client.ts";
import { emitEvent } from "./events.ts";
import { guessInputKind, MAX_UPLOAD_BYTES, type InputKind } from "./files.ts";
import { newId, now } from "./ids.ts";
import { ensureProjectDirs, removeThumbnails, resolveInProject } from "./paths.ts";
import { requireProject, touchProject } from "./projects.ts";
import type { InputFile } from "./types.ts";
import { refreshViews } from "./views.ts";

const safeName = (filename: string) =>
  filename.normalize("NFKD").replace(/[^\w.\-]+/g, "_").replace(/^\.+/, "").slice(-120) || "file";

/** A view's width and height in pixels, as it is displayed. */
export type ImageSize = { width: number; height: number };

/**
 * Store a file the user added. `size` is the image's size, measured by the caller (this package
 * cannot read images); a file that is not a readable image is saved without one.
 */
export function saveInput(projectId: string, file: { filename: string; mime: string; bytes: Uint8Array; kind?: InputKind; size?: ImageSize | null }): InputFile {
  requireProject(projectId);
  if (file.bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error("file is larger than 500 MB");
  ensureProjectDirs(projectId);
  const id = newId();
  const relPath = `inputs/${id.slice(0, 8)}-${safeName(file.filename)}`;
  writeFileSync(resolveInProject(projectId, relPath), file.bytes);
  const input: InputFile = {
    id, projectId, kind: file.kind ?? guessInputKind(file.filename), filename: file.filename,
    relPath, mime: file.mime, sizeBytes: file.bytes.byteLength, width: file.size?.width ?? null, height: file.size?.height ?? null, createdAt: now(),
  };
  db().insert(schema.inputs).values(input).run();
  touchProject(projectId);
  emitEvent(projectId, { type: "input.created", input });
  refreshViews(projectId);
  return input;
}

export const isImageInput = (input: Pick<InputFile, "filename">) => /\.(png|jpe?g|webp|avif|heic)$/i.test(input.filename);

export const listInputs = (projectId: string): InputFile[] =>
  db().select().from(schema.inputs).where(eq(schema.inputs.projectId, projectId)).orderBy(asc(schema.inputs.createdAt)).all();

export function setInputKind(inputId: string, kind: InputKind): InputFile {
  db().update(schema.inputs).set({ kind }).where(eq(schema.inputs.id, inputId)).run();
  const input = db().select().from(schema.inputs).where(eq(schema.inputs.id, inputId)).get();
  if (!input) throw new Error("input not found");
  emitEvent(input.projectId, { type: "input.created", input });
  refreshViews(input.projectId);
  return input;
}

/**
 * Store the size of a file measured after it was saved, and tell open pages. Returns null, and
 * changes nothing, when the file was removed in the meantime.
 */
export function setInputSize(inputId: string, size: ImageSize): InputFile | null {
  db().update(schema.inputs).set(size).where(eq(schema.inputs.id, inputId)).run();
  const input = db().select().from(schema.inputs).where(eq(schema.inputs.id, inputId)).get();
  if (!input) return null;
  emitEvent(input.projectId, { type: "input.created", input });
  return input;
}

export function deleteInput(inputId: string) {
  const input = db().select().from(schema.inputs).where(eq(schema.inputs.id, inputId)).get();
  if (!input) return;
  rmSync(resolveInProject(input.projectId, input.relPath), { force: true });
  removeThumbnails(input.projectId, input.relPath);
  db().delete(schema.inputs).where(eq(schema.inputs.id, inputId)).run();
  emitEvent(input.projectId, { type: "input.deleted", inputId });
  refreshViews(input.projectId, inputId);
}
