import { rmSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import { asc, eq } from "drizzle-orm";
import { db, schema } from "./db/client.ts";
import { emitEvent } from "./events.ts";
import { newId, now } from "./ids.ts";
import { ensureProjectDirs, removeThumbnails, resolveInProject } from "./paths.ts";
import { requireProject, touchProject } from "./projects.ts";
import type { InputFile } from "./types.ts";

export const INPUT_KINDS = ["floor_plan", "model_3d", "cad", "snapshot", "reference", "other"] as const;
export type InputKind = (typeof INPUT_KINDS)[number];
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

const BY_EXT: Record<string, InputKind> = {
  ".ifc": "model_3d", ".glb": "model_3d", ".gltf": "model_3d", ".obj": "model_3d", ".fbx": "model_3d", ".dae": "model_3d", ".blend": "model_3d",
  ".skp": "model_3d", ".pln": "model_3d", ".rvt": "model_3d", ".3ds": "model_3d", ".stl": "model_3d", ".usdz": "model_3d", ".3dm": "model_3d",
  ".dxf": "cad", ".dwg": "cad",
  ".pdf": "floor_plan",
  ".png": "snapshot", ".jpg": "snapshot", ".jpeg": "snapshot", ".webp": "snapshot", ".heic": "snapshot", ".avif": "snapshot",
};

/** A first guess from the file extension; the user can change it. */
export const guessInputKind = (filename: string): InputKind => BY_EXT[extname(filename).toLowerCase()] ?? "other";

const safeName = (filename: string) =>
  filename.normalize("NFKD").replace(/[^\w.\-]+/g, "_").replace(/^\.+/, "").slice(-120) || "file";

export function saveInput(projectId: string, file: { filename: string; mime: string; bytes: Uint8Array; kind?: InputKind }): InputFile {
  requireProject(projectId);
  if (file.bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error("file is larger than 500 MB");
  ensureProjectDirs(projectId);
  const id = newId();
  const relPath = `inputs/${id.slice(0, 8)}-${safeName(file.filename)}`;
  writeFileSync(resolveInProject(projectId, relPath), file.bytes);
  const input: InputFile = {
    id, projectId, kind: file.kind ?? guessInputKind(file.filename), filename: file.filename,
    relPath, mime: file.mime, sizeBytes: file.bytes.byteLength, createdAt: now(),
  };
  db().insert(schema.inputs).values(input).run();
  touchProject(projectId);
  emitEvent(projectId, { type: "input.created", input });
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
  return input;
}

export function deleteInput(inputId: string) {
  const input = db().select().from(schema.inputs).where(eq(schema.inputs.id, inputId)).get();
  if (!input) return;
  rmSync(resolveInProject(input.projectId, input.relPath), { force: true });
  removeThumbnails(input.projectId, input.relPath);
  db().delete(schema.inputs).where(eq(schema.inputs.id, inputId)).run();
  emitEvent(input.projectId, { type: "input.deleted", inputId });
}
