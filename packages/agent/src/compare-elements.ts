// The comparison of shared elements between renders (issue #24), as the assistant asks for it and reads it.
// What counts as a mismatch is decided by compareElement in @renderism/verification.
import { FailureWithReason, reasonOf, renderSun, requireProject, sameName, sameSun, type BuildingSides, type RenderSun } from "@renderism/core";
import type { Box } from "@renderism/images";
import { imagePath } from "@renderism/render";
import { compareElement, type ElementDifference } from "@renderism/verification";
import { asText } from "./block-text.ts";
import { notCompared, recordComparisons } from "./compared-elements.ts";
import { renderOf } from "./check-render.ts";

/** An element that views share, and where each render shows it; `part`: the material or piece of it that is compared. `side` only for an outer wall. */
export type SharedElement = { element: string; part?: string; seen: { render: string; box: Box; side?: string }[] };

const REFUSED = "The assistant could not compare the renders the way it asked. Ask it to try again.";

/** The elements under the names the project's list gives them; any name while there is no list. */
function listed(elements: readonly SharedElement[], shared: readonly string[] | null, briefStays: boolean): SharedElement[] {
  if (!shared) return [...elements];
  return elements.map((given) => {
    const element = shared.find((name) => sameName(name, given.element));
    if (element !== undefined) return { ...given, element };
    throw new FailureWithReason(
      `"${given.element}" is not one of the shared elements saved with set_brief (\`shared\`): ${shared.join("; ") || "the list is empty"}. Nothing was compared. Use one of these names and say in \`part\` which material or piece of it you compare${briefStays ? "" : "; if the list lacks an element, save the whole list anew with set_brief first"}.`,
      REFUSED,
    );
  });
}

/** What keeps an element from being compared, checked for all of them before any picture is read. */
function checkElement(projectId: string, { element, seen }: SharedElement, known: BuildingSides | null): void {
  for (const { render, side } of seen) {
    renderOf(projectId, render);
    // While no sides are saved, two parts of one side can still be given the same name.
    if (side !== undefined && known && !known.sides.some(({ name }) => sameName(name, side))) {
      throw new FailureWithReason(
        `${element}: "${side}" is not one of the saved sides of the building (${known.sides.map(({ name }) => name).join(", ")}). Use one of these names, or leave \`side\` out for anything that is not an outer wall.`,
        REFUSED,
      );
    }
  }
  if (new Set(seen.map(({ render }) => render)).size < Math.max(2, seen.length)) {
    throw new FailureWithReason(`${element}: give it in at least two renders, and each render once, with one part that shows it.`, REFUSED);
  }
}

type Seen = SharedElement["seen"][number];
/** Renders made with the same sun and sky. `sun`: null for those without one on record. */
type SameLight = { sun: RenderSun | null; seen: Seen[] };

/** The renders of an element by the light they were made in: another sun or sky changes colour and brightness, so only those of one group can be compared. */
function byLight(projectId: string, seen: readonly Seen[]): SameLight[] {
  const groups: SameLight[] = [];
  for (const one of seen) {
    const made = renderSun(renderOf(projectId, one.render));
    const group = groups.find(({ sun }) => (sun && made ? sameSun(sun, made) : sun === made));
    if (group) group.seen.push(one);
    else groups.push({ sun: made, seen: [one] });
  }
  return groups;
}

/**
 * Compare every element given and say in one line each whether its renders match, and which depart. Free: nothing is
 * asked of a model. `briefStays`: in this turn the brief cannot be saved, so it is not asked for.
 */
export async function compareElements(projectId: string, given: readonly SharedElement[], signal: AbortSignal, briefStays = false): Promise<string> {
  const project = requireProject(projectId);
  const elements = listed(given, project.sharedElements, briefStays);
  for (const element of elements) checkElement(projectId, element, project.sides);
  const lines: string[] = [];
  let open = false, otherLight = false, hint = false, apart = false;
  for (const shared of elements) {
    const lights = byLight(projectId, shared.seen);
    const differences: ElementDifference[] = [];
    for (const { sun, seen } of lights.filter((light) => light.seen.length > 1)) {
      signal.throwIfAborted();
      const regions = seen.map(({ render, box, side }) => ({ view: render, image: imagePath(projectId, render), box, side }));
      // Judged by the sun they were made with, also when the project's has changed since.
      const comparison = await compareElement(regions, { sun: sun ?? project.sun, sides: project.sides }).catch((error: unknown) => {
        throw new FailureWithReason(`${shared.element}: ${error instanceof Error ? error.message : String(error)}`, reasonOf(error) ?? REFUSED, { cause: error });
      });
      differences.push(...comparison.differences);
    }
    open ||= differences.some(({ mismatch }) => mismatch);
    otherLight ||= differsInBoth(differences);
    hint ||= differences.some(isHint);
    apart ||= lights.length > 1;
    lines.push(elementLine(shared, differences, lights));
  }
  // Only now, so that a call that fails on one element counts for none.
  recordComparisons(projectId, elements.map(({ element, seen }) => ({ element, renders: seen.map(({ render }) => render) })));
  if (otherLight) lines.push("Where an element has no parts in the same light, because it is wholly in the sun in one render and wholly in shade in the other, judge it by looking with look_at: where shade explains the colour, leave it as it is and render nothing again; a doubt that remains is told to the user and noted in the `caveats` of set_final_render.");
  if (open) lines.push("For a mismatch, put the departing part next to the same part of another render made in the same light with look_at. What is still another colour in the same light, or is plainly one that shade does not explain, is corrected with render_view and compared again. What cannot be corrected goes into the `caveats` of set_final_render for that render, in plain words.");
  if (hint) lines.push("A difference in light is something to look at, not yet a fault. Look at the parts and at the whole of both renders with look_at: a roof overhang, a balcony or a tree may rightly cast its shadow there; only when the whole side is lit the wrong way is the light wrong. Where a part is far lighter or darker than sun and shade explain, see whether it is another material; if so, that is a fault of material, not of light, and is treated as one. No view is rendered again because of light alone. Tell the user only of a fault you have confirmed by looking, and note it in the `caveats` of set_final_render.");
  if (apart) lines.push("Renders made in different light (another sun or sky, or none on record) are not judged against each other, and their difference in colour or light is no reason to render one again. If they are the chosen ones, tell the user that these views were made in different light; they decide whether to have them rendered in the same one.");
  if (!open) lines.push(`There is nothing to correct in colour${apart ? " among the renders that could be judged" : ""}. Form, joints, number of parts and pattern are not measured here: judge those with look_at.`);
  lines.push(...leftOut(projectId, project.sharedElements, briefStays));
  return lines.join("\n");
}

/** The line about the shared elements that were left out; none when there is nothing to say. */
function leftOut(projectId: string, shared: readonly string[] | null, briefStays: boolean): string[] {
  if (!shared) return [`This project has no list of its shared elements yet, so the app cannot tell which of them were left out.${briefStays ? "" : " Save every one of them with set_brief, in `shared`, by its name in the view map."}`];
  const missing = notCompared(projectId, shared);
  return missing.length ? [`Not compared yet: ${missing.map((name) => `"${asText(name)}"`).join(", ")}. Compare these as well before you finish, as far as two chosen renders show them.`] : [];
}

/** Another colour and another brightness, so that the light may have a part in the colour. */
const differsInBoth = (differences: readonly ElementDifference[]) =>
  differences.some(({ mismatch }) => mismatch) && differences.some(({ mismatch }) => !mismatch);
/** A difference in light that is more than sun on one side of the building and shade on another: something to look at. */
const isHint = ({ kind, departs }: ElementDifference) => kind === "sunlight" || (kind === "lightness" && departs.length > 0);

function differenceText({ kind, departs }: ElementDifference): string {
  const files = departs.join(", ");
  switch (kind) {
    case "colour": return `mismatch, another colour in ${files}`;
    case "sunlight": return `a difference in light to look at: the same side is in the sun in one render and in shade in another${files ? `, and the sun does not explain it in ${files}` : ""}`;
    case "lightness": return files
      ? `a difference in light to look at: far lighter or darker in ${files} than sun and shade explain; is it another material there?`
      : "lighter in one render than in another, as in sun and shade";
  }
}

function elementLine({ element, part }: SharedElement, differences: readonly ElementDifference[], lights: readonly SameLight[]): string {
  const told = differences.map(differenceText);
  const open = differences.some(({ mismatch }) => mismatch);
  if (differsInBoth(differences)) {
    told.push("compare it again with both parts in the same light, both in the sun or both in shade, before anything is corrected, because skylight makes shade bluer");
  }
  if (lights.length > 1) {
    if (!open) told.unshift(lights.some((light) => light.seen.length > 1) ? "the same colour in the renders that could be judged" : "not judged");
    told.push("its renders were not all made in the same light, and those made in different light are not judged against each other");
  } else if (!open) told.unshift(told.length ? "matches in colour" : "matches");
  return `- ${asText(element)}${part ? ` (${asText(part)})` : ""}: ${told.join("; ")}`;
}
