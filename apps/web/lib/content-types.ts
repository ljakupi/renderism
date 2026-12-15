import { extname } from "node:path";

const TYPES: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".mp4": "video/mp4", ".pdf": "application/pdf", ".glb": "model/gltf-binary", ".json": "application/json",
};

/** The Content-Type a project file is served with, from its extension; unknown kinds are plain bytes. */
export const contentTypeOf = (path: string): string => TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
