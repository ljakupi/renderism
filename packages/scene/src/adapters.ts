// The readers of model files, and which one takes a file. The extension is the first guess; the
// file's first bytes decide. A file whose name and content disagree, a format the model route does not
// read, or a reader that cannot run here is refused in plain words before any reader starts.
import { fileExtension, guessInputKind } from "@renderism/core";
import type { FindingCode } from "./findings.ts";

export const SNIFFED_FORMATS = ["skp", "fbx-binary", "fbx-ascii", "collada", "ifc", "gltf", "image", "unknown"] as const;
export type SniffedFormat = (typeof SNIFFED_FORMATS)[number];

export type ExtractContext = { signal: AbortSignal; progress(value: number, message?: string): void };

export type SceneAdapter = {
  id: string;
  version: string;
  /** Part of the scene revision: other settings, another scene. */
  settings: Record<string, unknown>;
  /** The first guess at upload: lower case, with the dot. */
  extensions: string[];
  /** What sniffFormat must return for this reader to take the file. */
  formats: SniffedFormat[];
  /** Whether the reader can run on this machine (the FBX worker may not be built). */
  available(): { ok: true } | { ok: false; reason: string };
  /** Write scene.json, scene.bin, textures/ and import.json into `folder`. */
  extract(file: string, folder: string, ctx: ExtractContext): Promise<void>;
};

/** Why a file is not given to a reader: `message` for the architect, `detail` for the assistant and the log. */
export type Refusal = { code: FindingCode; message: string; detail: string };

/** At most this much of the start of a file is looked at. */
export const SNIFF_BYTES = 4096;

const startsWith = (head: Uint8Array, bytes: readonly number[], at = 0) => bytes.every((b, i) => head[at + i] === b);
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

/** The SketchUp container starts with "SketchUp Model" as a UTF-16 string after FF FE FF and its length. */
function isSketchUp(head: Uint8Array): boolean {
  const magic = "SketchUp Model";
  if (!startsWith(head, [0xff, 0xfe, 0xff, magic.length])) return false;
  return [...magic].every((c, i) => head[4 + i * 2] === c.charCodeAt(0) && head[5 + i * 2] === 0);
}

/** Which format a file is, from its first 4096 bytes. */
export function sniffFormat(head: Uint8Array): SniffedFormat {
  const bytes = head.subarray(0, SNIFF_BYTES);
  if (isSketchUp(bytes)) return "skp";
  if (startsWith(bytes, ascii("Kaydara FBX Binary  \0"))) return "fbx-binary";
  if (startsWith(bytes, ascii("glTF"))) return "gltf";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) || startsWith(bytes, [0xff, 0xd8, 0xff])
    || (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8))) return "image";
  if (startsWith(bytes, ascii("ISO-10303-21"))) return "ifc";

  const text = new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== "");
  if (firstLine?.trimStart().startsWith("; FBX")) return "fbx-ascii";
  const start = text.trimStart();
  if (start.startsWith("<") && /<COLLADA[\s>/]/.test(text)) return "collada";
  if (start.startsWith("{") && /"asset"\s*:/.test(text)) return "gltf";
  return "unknown";
}

/** What a format is, in the words of an architect: "This file is …". */
const FORMAT_NAMES: Record<SniffedFormat, string> = {
  skp: "a SketchUp model",
  "fbx-binary": "an FBX export",
  "fbx-ascii": "an FBX export",
  collada: "a COLLADA export",
  ifc: "an IFC export",
  gltf: "a glTF model",
  image: "an image",
  unknown: "not a model file the app can recognise",
};

/** Formats the model route does not read, and what to export instead. */
const UNSUPPORTED: Record<string, string> = {
  ".pln": "Archicad project files cannot be read directly. In Archicad choose File › Save As › FBX, then add the .fbx file.",
  ".pla": "Archicad archive files cannot be read directly. Open the archive in Archicad, choose File › Save As › FBX, then add the .fbx file.",
  ".rvt": "Revit files cannot be read. Export the model from Revit as FBX, then add the .fbx file.",
  ".dae": "COLLADA files are not read. Save the model as a SketchUp file (.skp), or export it as FBX, and add that file.",
  ".ifc": "IFC files are not read. Save the model as a SketchUp file (.skp), or from Archicad choose File › Save As › FBX, and add that file.",
  ".3dm": "Rhino files cannot be read. Export the model from Rhino as FBX, then add the .fbx file.",
};

// Readers are registered once per process by the package that owns them; kept across dev reloads.
const adapters: Map<string, SceneAdapter> = ((globalThis as { __renderismSceneAdapters?: Map<string, SceneAdapter> }).__renderismSceneAdapters ??= new Map());

/** Register a reader. One with the same id takes the place of the one before. */
export function registerSceneAdapter(adapter: SceneAdapter) {
  adapters.set(adapter.id, adapter);
}

/** Whether a registered reader takes files with this name's extension (the first guess at upload). */
export const hasAdapterForName = (filename: string): boolean => {
  const extension = fileExtension(filename);
  return [...adapters.values()].some((adapter) => adapter.extensions.includes(extension));
};

export const isRefusal = (result: SceneAdapter | Refusal): result is Refusal => !("extract" in result);

/** The reader for a file, by its name and its first bytes; or why there is none. */
export function adapterFor(filename: string, head: Uint8Array): SceneAdapter | Refusal {
  const extension = fileExtension(filename);
  const unsupported = UNSUPPORTED[extension];
  if (unsupported) return { code: "format-unsupported", message: unsupported, detail: `${extension} files are not read on the model route` };
  const byName = [...adapters.values()].filter((adapter) => adapter.extensions.includes(extension));
  if (!byName.length) {
    return {
      code: "format-unsupported", detail: `no reader is registered for ${extension || "files without an extension"}`,
      message: extension === ".fbx"
        ? "FBX files cannot be read yet. Add the model as a SketchUp file (.skp), or add exported images of the views."
        : "This kind of file cannot be read as a 3D model. Save the model as a SketchUp file (.skp), or export it as FBX, and add that file.",
    };
  }
  const format = sniffFormat(head);
  const adapter = byName.find((candidate) => candidate.formats.includes(format));
  if (!adapter) return mismatch(extension, format);
  const available = adapter.available();
  return available.ok ? adapter : unavailable(format, `${adapter.id} cannot run here: ${available.reason}`);
}

/**
 * Why a file added to a project cannot be used as a model: it is a model file, and no registered reader takes
 * its format. Null for every other file. What is inside is only looked at once the file is imported.
 */
export function unreadableModelFile(filename: string): Refusal | null {
  const isModel = fileExtension(filename) in UNSUPPORTED || guessInputKind(filename) === "model_3d";
  if (!isModel || hasAdapterForName(filename)) return null;
  const result = adapterFor(filename, new Uint8Array());
  return isRefusal(result) ? result : null;
}

function unavailable(format: SniffedFormat, detail: string): Refusal {
  return {
    code: "reader-unavailable", detail,
    message: `${productName(format)} files cannot be read on this computer yet, because the part of the app that reads them is not installed. Save the model in another format the app reads, or have the app set up again, then add the file again.`,
  };
}

function mismatch(extension: string, format: SniffedFormat): Refusal {
  const detail = `the file is named ${extension} and its content is ${format}`;
  const readers = [...adapters.values()].filter((adapter) => adapter.formats.includes(format) && adapter.extensions[0]);
  const real = readers.find((adapter) => adapter.available().ok);
  // Renaming would only lead to the next refusal when no reader of the real format can run here.
  if (!real && readers.length) return unavailable(format, `${detail}, and no reader of ${format} can run here (${readers.map((adapter) => adapter.id).join(", ")})`);
  const then = real
    ? `Rename it to ${real.extensions[0]} and add it again.`
    : format === "image"
      ? "Add it as a view of the building instead, or add the model itself as a SketchUp (.skp) or FBX (.fbx) file."
      : "Save the model as a SketchUp file (.skp), or export it as FBX, and add that file.";
  const what = format === "unknown"
    ? `This file is named ${extension} but is not a model file the app can recognise; it may be damaged.`
    : `This file is ${FORMAT_NAMES[format]} saved with the name ${extension}.`;
  return { code: "format-mismatch", message: `${what} ${then}`, detail };
}

const productName = (format: SniffedFormat) => (format === "skp" ? "SketchUp" : format.startsWith("fbx") ? "FBX" : "These");
