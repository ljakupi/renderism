// Which render a file of the project shows. One render has several files (the render itself, its browser
// copy, its 4K version), and a file can be written in more than one way.
import { realpathSync } from "node:fs";
import { posix, relative } from "node:path";
import { getArtifactByPath, projectDir, resolveInProject, type Artifact } from "@renderism/core";

/** A file of the project by the name the disk has for it: a Mac opens renders/a.png as "Renders/A.PNG" too. One that is not there keeps the name given, in its normal form. */
function nameOnDisk(projectId: string, file: string): string {
  const path = resolveInProject(projectId, file);
  try {
    return relative(realpathSync.native(projectDir(projectId)), realpathSync.native(path));
  } catch {
    return posix.normalize(file);
  }
}

/** Whether a file lies where the renders are kept, also when no render is on record for it. */
export const isRenderFile = (projectId: string, file: string): boolean => /^renders\//i.test(nameOnDisk(projectId, file));

/** The render a file shows: the render itself, its browser copy or its 4K version. Undefined for any other file. */
export function renderShownIn(projectId: string, file: string): Artifact | undefined {
  const artifact = getArtifactByPath(projectId, nameOnDisk(projectId, file).replace(/\.(web\.jpg|4k\.png)$/, ".png"));
  return artifact?.kind === "render" ? artifact : undefined;
}
