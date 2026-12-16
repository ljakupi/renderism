import { isRejected, listArtifacts, type Artifact } from "@renderism/core";

const PICTURE = /\.(png|jpe?g|webp)$/i;

/**
 * The picture that stands for a project in the list of projects: its newest one that was not rejected,
 * or null when it has none. Artifacts that are not pictures (a material list) are passed over, however
 * many are newer, so all are looked at.
 */
export function projectCover(projectId: string): Artifact | null {
  return listArtifacts(projectId, Number.MAX_SAFE_INTEGER).find((artifact) => PICTURE.test(artifact.relPath) && !isRejected(artifact)) ?? null;
}
