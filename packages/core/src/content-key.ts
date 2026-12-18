// Canonical JSON and the keys made from it. Everything the model route caches by (revisions and keys) is
// the first 16 hex characters of SHA-256 over canonical JSON, so equal content gives equal names.
//
// The geometry and camera keys of a view are here and not in @renderism/scene because the views are
// stored here, and scene depends on core. @renderism/scene re-exports them beside the other keys.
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

/** What of a scene is hidden in a view: layer names and occurrence ids. */
export type Visibility = { hiddenLayers: string[]; hiddenOccurrences: string[] };
type Vec3 = [number, number, number];
/** The section planes that cut a view; geometry on the side a normal points to is removed. */
export type SectionState = { planes: { point: Vec3; normal: Vec3 }[] };
/** Anything with a JSON form, such as a view's camera as scene.json has it. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue | undefined };

/** What is hidden is a set: in one order, each name once, so that the same content is the same value. */
export const normalVisibility = ({ hiddenLayers, hiddenOccurrences }: Visibility): Visibility =>
  ({ hiddenLayers: [...new Set(hiddenLayers)].sort(), hiddenOccurrences: [...new Set(hiddenOccurrences)].sort() });

export const geometryKey = (sceneRevision: string, visibility: Visibility, sectionState: SectionState): string =>
  contentKey({ sceneRevision, visibility: normalVisibility(visibility), sectionState });

export const cameraKey = (geometryKey: string, camera: JsonValue, aspect: [number, number]): string =>
  contentKey({ geometryKey, camera, aspect });
