// One render downloaded on its own (issue #87): One view's "Download" and "Download 4K", and the
// rail's Download. It is saved under the same words as its file in the zip of "Download all": the
// view's name in the shot list and the render's version, without the zip's place in the list.
import { basename } from "node:path";
import { listArtifactsOfKind, listViews, type Artifact } from "@renderism/core";
import { DownloadRefused } from "./download-all.ts";
import { downloadName, extensionOf } from "./file-names.ts";
import { storedDeliveryVersion } from "./jobs.ts";

export type SingleDownload = { relPath: string; name: string };

/**
 * The file to serve for one render and the name it is saved under. The view's name is read now,
 * so a renamed view downloads under its new name. In 4K, the 4K version must have been made
 * already: this makes and charges nothing, and refuses with DownloadRefused when it is missing.
 */
export function singleDownload(projectId: string, render: Artifact, size: "working" | "4k"): SingleDownload {
  let relPath = render.relPath;
  if (size === "4k") {
    const hires = storedDeliveryVersion(projectId, render);
    if (!hires) throw new DownloadRefused('The 4K version of this render is not made yet. Use "Download 4K" to make it first.');
    relPath = hires.relPath;
  }
  const source = typeof render.meta.source === "string" ? render.meta.source : null;
  const view = source === null ? undefined : listViews(projectId).find((candidate) => candidate.relPath === source);
  // A render whose view has left the list is named after its original's file.
  const viewName = view?.name ?? (source ? basename(source).replace(/\.[^.]*$/, "") : "");
  return { relPath, name: downloadName(viewName, versionOf(projectId, render), size === "4k", extensionOf(relPath)) };
}

/** A render's place among its view's versions, the oldest being 1, as One view and the zip count them. */
function versionOf(projectId: string, render: Artifact): number {
  // Newest first, as listArtifactsOfKind gives them.
  const versions = listArtifactsOfKind(projectId, "render").filter((version) => version.meta.source === render.meta.source);
  const index = versions.findIndex((version) => version.id === render.id);
  return index === -1 ? 1 : versions.length - index;
}
