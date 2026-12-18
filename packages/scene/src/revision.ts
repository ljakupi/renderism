// The scene revision: the name of one reading of a model file. Like every key of the model route it is
// the first 16 hex characters of SHA-256 over canonical JSON, so equal content gives equal names.
import { contentKey } from "@renderism/core";

export { canonicalJson, contentKey } from "@renderism/core";

export type RevisionInput = { fileSha256: string; adapterId: string; adapterVersion: string; settings: Record<string, unknown> };

/** One scene revision per (file bytes, reader, reader version, reader settings). */
export const sceneRevision = ({ fileSha256, adapterId, adapterVersion, settings }: RevisionInput): string =>
  contentKey({ fileSha256, adapterId, adapterVersion, settings });

export const SCENE_REVISION = /^[0-9a-f]{16}$/;
