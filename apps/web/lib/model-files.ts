// What each file the user chooses or drops on the Model canvas becomes, decided before any upload
// starts, so that a file that cannot be used is never sent and says at once what to do.
import { fileExtension, guessInputKind, MAX_UPLOAD_BYTES } from "@renderism/core/files";

export type FilePlan<F> = { file: F; becomes: "view" } | { file: F; becomes: "model-file" } | { file: F; becomes: "refused"; reason: string };

/** Images the app renders from. Other image types are refused with a way to convert them. */
const VIEW_TYPES = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const OTHER_IMAGE_TYPES = new Set([".heic", ".heif", ".avif", ".gif", ".tif", ".tiff", ".bmp"]);

const LIMIT = `${MAX_UPLOAD_BYTES / (1024 * 1024)} MB`;
const TOO_LARGE = `This file is larger than ${LIMIT}, the most that can be added. Save a smaller copy and add it again.`;
const IMAGE_TYPE = "This file type can't be opened. Export the view as JPEG or PNG and add it again.";
const UNKNOWN_TYPE = "This file can't be used here. Add images of your design as JPEG or PNG, or a SketchUp file.";

/** What one file becomes: a view, the model file, or refused with one sentence on what to do. */
function planFile<F extends { name: string; size: number }>(file: F): FilePlan<F> {
  if (file.size > MAX_UPLOAD_BYTES) return { file, becomes: "refused", reason: TOO_LARGE };
  const extension = fileExtension(file.name);
  if (VIEW_TYPES.has(extension)) return { file, becomes: "view" };
  if (OTHER_IMAGE_TYPES.has(extension)) return { file, becomes: "refused", reason: IMAGE_TYPE };
  const kind = guessInputKind(file.name);
  if (kind === "model_3d" || kind === "cad") return { file, becomes: "model-file" };
  return { file, becomes: "refused", reason: UNKNOWN_TYPE };
}

/** One entry per file, in the order given. One file that cannot be used does not stop the others. */
export function planFiles<F extends { name: string; size: number; type?: string }>(files: readonly F[]): FilePlan<F>[] {
  return files.map(planFile);
}

/** What the file choosers offer: images of the design, and model files. */
export const VIEW_ACCEPT = [...VIEW_TYPES].join(",");
export const MODEL_FILE_ACCEPT = ".skp,.ifc,.fbx,.obj,.glb,.gltf,.3dm,.dae,.dwg,.dxf";
