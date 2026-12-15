// Which files One view asks for, and in which order (test/viewer-files.test.ts).
import type { Artifact } from "@renderism/core";
import { fileUrl, thumbUrl, webOf } from "./client";
import { fourKOf } from "./deliver";

/** Addresses of a render's files in the order One view needs them. */
export type ViewerFiles = {
  /** Shown at once: the small file the render's tile has usually loaded already, at the render's own proportions. */
  first: string;
  /** The browser copy, which takes its place once it is decoded. */
  working: string;
  /** The 4K file, for when the user zooms in; null when none has been made. */
  fourK: string | null;
};

export function viewerFiles(projectId: string, render: Artifact): ViewerFiles {
  const fourK = fourKOf(render);
  return {
    first: thumbUrl(projectId, "tile", webOf(render)),
    working: fileUrl(projectId, webOf(render)),
    fourK: fourK && fileUrl(projectId, fourK.relPath),
  };
}
