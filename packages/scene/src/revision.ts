// Canonical JSON and the scene revision. Everything the model route caches by (revisions and keys) is
// the first 16 hex characters of SHA-256 over canonical JSON, so equal content gives equal names.
import { createHash } from "node:crypto";

/**
 * JSON with object keys sorted, arrays in their order, -0 written as 0 and undefined left out (written
 * as null inside an array, as JSON.stringify does). A number that is not finite is refused: it has no
 * JSON form.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "number":
      if (!Number.isFinite(value)) throw new Error(`canonicalJson: ${value} has no JSON form`);
      return Object.is(value, -0) ? "0" : JSON.stringify(value);
    case "string":
    case "boolean":
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) return `[${value.map((item) => (isOmitted(item) ? "null" : canonicalJson(item))).join(",")}]`;
      const entries = Object.entries(value).filter(([, item]) => !isOmitted(item)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
    }
    default:
      throw new Error(`canonicalJson: a ${typeof value} has no JSON form`);
  }
}

const isOmitted = (value: unknown) => value === undefined || typeof value === "function" || typeof value === "symbol";

/** The first 16 hex characters of SHA-256 over the canonical JSON of `value`. */
export const contentKey = (value: unknown): string => createHash("sha256").update(canonicalJson(value)).digest("hex").slice(0, 16);

export type RevisionInput = { fileSha256: string; adapterId: string; adapterVersion: string; settings: Record<string, unknown> };

/** One scene revision per (file bytes, reader, reader version, reader settings). */
export const sceneRevision = ({ fileSha256, adapterId, adapterVersion, settings }: RevisionInput): string =>
  contentKey({ fileSha256, adapterId, adapterVersion, settings });

export const SCENE_REVISION = /^[0-9a-f]{16}$/;
