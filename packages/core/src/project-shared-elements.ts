// Storing the list of what the views of a project share (issue #24).
import { FailureWithReason } from "./failures.ts";
import { storeProject } from "./projects.ts";
import { sharedElementsInput } from "./shared-elements.ts";
import type { Project } from "./types.ts";

/** Store the list in place of the one there was. */
export function setSharedElements(projectId: string, input: readonly string[]): Project {
  const parsed = sharedElementsInput.safeParse(input);
  if (!parsed.success) {
    throw new FailureWithReason(parsed.error.issues[0]?.message ?? "That list is not valid.", "The list of what the views share could not be saved. Ask the assistant to try again.");
  }
  return storeProject(projectId, { sharedElements: JSON.stringify(parsed.data) });
}
