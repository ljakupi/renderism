import { listInputs, resolveInProject, setInputSize } from "@renderism/core";
import { imageSize } from "@renderism/images";

/**
 * Views that could not be measured, by id. Kept for the life of the process only: the file of a
 * view never changes under its path, so one try per process is enough, and a restart tries again.
 */
const unreadable = new Set<string>();

/**
 * Measure the views of a project that were saved without a size (before sizes were stored) and
 * store it. Does nothing when every view has a size. Returns how many views it measured.
 */
export async function measureViewSizes(projectId: string): Promise<number> {
  const unmeasured = listInputs(projectId).filter((input) => input.kind === "snapshot" && (input.width === null || input.height === null) && !unreadable.has(input.id));
  let measured = 0;
  for (const view of unmeasured) {
    let size: { width: number; height: number };
    try {
      size = await imageSize(resolveInProject(projectId, view.relPath));
    } catch {
      unreadable.add(view.id);
      continue;
    }
    // A view removed while it was being measured is simply skipped.
    if (setInputSize(view.id, size)) measured++;
  }
  return measured;
}
