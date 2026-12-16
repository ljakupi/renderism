// The comparison of shared elements between renders (issue #24), as the assistant asks for it and reads it.
// What counts as a mismatch is decided by compareElement in @renderism/render.
import { FailureWithReason, reasonOf, renderSun, requireProject, sameName, sameSun, type BuildingSides, type RenderSun } from "@renderism/core";
import { compareElement, imagePath, type Box, type ElementDifference } from "@renderism/render";
import { asText } from "./block-text.ts";
import { renderOf } from "./check-render.ts";

/** An element of the view map, and where each render shows it; `side` only for an outer wall. */
export type SharedElement = { element: string; seen: { render: string; box: Box; side?: string }[] };

const REFUSED = "The assistant could not compare the renders the way it asked. Ask it to try again.";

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

/** Compare every element given and say in one line each whether its renders match, and which depart. Free: nothing is asked of a model. */
export async function compareElements(projectId: string, elements: readonly SharedElement[], signal: AbortSignal): Promise<string> {
  const project = requireProject(projectId);
  for (const element of elements) checkElement(projectId, element, project.sides);
  const lines: string[] = [];
  let open = false, apart = false;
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
    apart ||= lights.length > 1;
    lines.push(elementLine(shared, differences, lights));
  }
  if (open) lines.push("Put each departing part next to the same part of another render made in the same light with look_at. Then correct the render that departs with render_view and compare again. What cannot be corrected goes into the `caveats` of set_final_render for that render, in plain words.");
  if (apart) lines.push("Renders made in different light (another sun or sky, or none on record) are not judged against each other, and their difference in colour or light is no reason to render one again. If they are the chosen ones, tell the user that these views were made in different light; they decide whether to have them rendered in the same one.");
  if (!open) lines.push(`There is nothing to correct in colour or light${apart ? " among the renders that could be compared" : ""}. Form, joints, number of parts and pattern are not measured here: judge those with look_at.`);
  return lines.join("\n");
}

const MISMATCHES: Record<ElementDifference["kind"], string> = {
  colour: "another colour, which light and shade do not explain",
  lightness: "far lighter or darker than sun and shade explain",
  sunlight: "the same side of the building is sunlit in one render and in shade in another, and the sun cannot do both; the light is wrong",
};

function elementLine({ element, seen }: SharedElement, differences: readonly ElementDifference[], lights: readonly SameLight[]): string {
  const told = differences.map(({ kind, mismatch, departs }) => (mismatch ? `mismatch, ${MISMATCHES[kind]}, in ${departs.join(", ")}` : "lighter in one render than in another, as in sun and shade"));
  const open = differences.some(({ mismatch }) => mismatch);
  if (lights.length > 1) {
    if (!open) told.unshift(lights.some((light) => light.seen.length > 1) ? "the same colour in the renders that could be compared" : "not compared");
    told.push("its renders were not all made in the same light, and those made in different light are not judged against each other");
  } else if (!open) told.unshift(told.length ? "matches in colour" : "matches");
  const unnamed = differences.some(({ kind, mismatch }) => kind === "lightness" && !mismatch) && seen.some(({ side }) => side === undefined);
  return `- ${asText(element)}: ${told.join("; ")}${unnamed ? ". If this is one outer wall, compare it again with its `side`: one side cannot be in the sun and in shade" : ""}`;
}
