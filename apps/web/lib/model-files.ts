// What each file the user chooses or drops on the Model canvas becomes, decided before any upload
// starts, so that a file that cannot be used is never sent and says at once what to do.
import { fileExtension, MAX_UPLOAD_BYTES, MODEL_FILE_EXTENSIONS } from "@renderism/core/files";

/** Where a file is shown on the canvas: among the views, or with the model file. */
export type FileSection = "view" | "model-file";

export type FilePlan<F> =
  | { file: F; becomes: "view" }
  | { file: F; becomes: "model-file" }
  | { file: F; becomes: "refused"; reason: string; section: FileSection };

/** Images the app renders from. Other image types are refused with a way to convert them. */
const VIEW_TYPES = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const OTHER_IMAGE_TYPES = new Set([".heic", ".heif", ".avif", ".gif", ".tif", ".tiff", ".bmp"]);
const MODEL_FILE_TYPES = new Set(MODEL_FILE_EXTENSIONS);

const LIMIT = `${MAX_UPLOAD_BYTES / (1024 * 1024)} MB`;
const TOO_LARGE = `This file is larger than ${LIMIT}, the most that can be added. Save a smaller copy and add it again.`;
const IMAGE_TYPE = "This file type can't be opened. Export the view as JPEG or PNG and add it again.";
const UNKNOWN_TYPE = "This file can't be used here. Add images of your design as JPEG or PNG, or a SketchUp file.";

/** What one file becomes: a view, the model file, or refused with one sentence on what to do. */
function planFile<F extends { name: string; size: number }>(file: F): FilePlan<F> {
  const extension = fileExtension(file.name);
  const section: FileSection = MODEL_FILE_TYPES.has(extension) ? "model-file" : "view";
  if (file.size > MAX_UPLOAD_BYTES) return { file, becomes: "refused", reason: TOO_LARGE, section };
  if (VIEW_TYPES.has(extension)) return { file, becomes: "view" };
  if (section === "model-file") return { file, becomes: "model-file" };
  return { file, becomes: "refused", reason: OTHER_IMAGE_TYPES.has(extension) ? IMAGE_TYPE : UNKNOWN_TYPE, section };
}

/** One entry per file, in the order given. One file that cannot be used does not stop the others. */
export function planFiles<F extends { name: string; size: number }>(files: readonly F[]): FilePlan<F>[] {
  return files.map(planFile);
}

/** What the file choosers offer: images of the design, and model files. */
export const VIEW_ACCEPT = [...VIEW_TYPES].join(",");
export const MODEL_FILE_ACCEPT = MODEL_FILE_EXTENSIONS.join(",");
