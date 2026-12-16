// The names of what more than one view of a project shows (issue #24): the view map as a list, so that the app can
// tell which of it has been compared between the renders. Storing it is in project-shared-elements.ts.
import { z } from "zod";
import { sameName } from "./sun.ts";

const MAX_NAME = 200;
const MAX_SHARED = 100;
const NAME = "Every shared element needs a name, as the view map gives it.";
const elementName = z.string({ error: NAME }).trim().min(1, NAME).max(MAX_NAME, `The name of a shared element can be at most ${MAX_NAME} characters long.`)
  .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u, "The name of a shared element is one line of plain text.");
const names = z.array(elementName).max(MAX_SHARED, `At most ${MAX_SHARED} shared elements can be listed; name groups of small things once.`);

/** The shared elements as the assistant hands them in: each name once. */
export const sharedElementsInput = names.superRefine((given, context) => {
  const twice = given.find((name, i) => given.findIndex((other) => sameName(other, name)) !== i);
  if (twice !== undefined) context.addIssue({ code: "custom", message: `"${twice}" is in the list twice. Give every shared element its own name, once.` });
});

const reported = new Set<string>();
/**
 * The list as a project's row holds it, as JSON; null while none was saved. A damaged one reads as none, because the
 * list is only an aid and its project has to open; that is logged once for each project.
 */
export function sharedElementsFromRow(value: string | null, projectId: string): string[] | null {
  if (value === null) return null;
  try {
    return names.parse(JSON.parse(value));
  } catch (error) {
    if (!reported.has(projectId)) console.error(`The list of shared elements of project ${projectId} cannot be read, so the project counts as having none. Saving the list again repairs it.`, error);
    reported.add(projectId);
    return null;
  }
}
