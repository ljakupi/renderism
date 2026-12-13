/** What a project's files are and how large they may be. Kept free of Node imports so the browser can use it. */

export const INPUT_KINDS = ["floor_plan", "model_3d", "cad", "snapshot", "reference", "other"] as const;
export type InputKind = (typeof INPUT_KINDS)[number];

/** The largest file that can be added to a project. */
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

const BY_EXT: Record<string, InputKind> = {
  ".ifc": "model_3d", ".glb": "model_3d", ".gltf": "model_3d", ".obj": "model_3d", ".fbx": "model_3d", ".dae": "model_3d", ".blend": "model_3d",
  ".skp": "model_3d", ".pln": "model_3d", ".rvt": "model_3d", ".3ds": "model_3d", ".stl": "model_3d", ".usdz": "model_3d", ".3dm": "model_3d",
  ".dxf": "cad", ".dwg": "cad",
  ".pdf": "floor_plan",
  ".png": "snapshot", ".jpg": "snapshot", ".jpeg": "snapshot", ".webp": "snapshot", ".heic": "snapshot", ".avif": "snapshot",
};

/** The extension of a file name, lower case with its dot (".skp"), or "" when it has none. */
export function fileExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 && dot < filename.length - 1 ? filename.slice(dot).toLowerCase() : "";
}

/** The extensions of model files: 3D models and CAD drawings. */
export const MODEL_FILE_EXTENSIONS = Object.keys(BY_EXT).filter((extension) => BY_EXT[extension] === "model_3d" || BY_EXT[extension] === "cad");

/** A first guess from the file extension; the user can change it. */
export const guessInputKind = (filename: string): InputKind => BY_EXT[fileExtension(filename)] ?? "other";
