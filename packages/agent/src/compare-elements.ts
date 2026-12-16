// The comparison of shared elements between renders (issue #24), as the assistant asks for it and reads it.
// What counts as a mismatch is decided by compareElement in @renderism/render.
import { FailureWithReason, reasonOf, requireProject, sameName, type BuildingSides } from "@renderism/core";
import { compareElement, imagePath, type Box, type ElementComparison, type ElementDifference } from "@renderism/render";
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

/** Compare every element given and say in one line each whether its renders match, and which depart. Free: nothing is asked of a model. */
export async function compareElements(projectId: string, elements: readonly SharedElement[], signal: AbortSignal): Promise<string> {
  const { sun, sides } = requireProject(projectId);
  for (const element of elements) checkElement(projectId, element, sides);
  const lines: string[] = [];
  let open = false;
  for (const shared of elements) {
    signal.throwIfAborted();
    const regions = shared.seen.map(({ render, box, side }) => ({ view: render, image: imagePath(projectId, render), box, side }));
    const comparison = await compareElement(regions, { sun, sides }).catch((error: unknown) => {
      throw new FailureWithReason(`${shared.element}: ${error instanceof Error ? error.message : String(error)}`, reasonOf(error) ?? REFUSED, { cause: error });
    });
    open ||= !comparison.matches;
    lines.push(elementLine(shared, comparison));
  }
  return [...lines, open
    ? "Put each departing part next to the same part of another render with look_at. Then correct the render that departs with render_view and compare again. What cannot be corrected goes into the `caveats` of set_final_render for that render, in plain words."
    : "There is nothing to correct in colour or light. Form, joints, number of parts and pattern are not measured here: judge those with look_at."].join("\n");
}

const MISMATCHES: Record<ElementDifference["kind"], string> = {
  colour: "another colour, which light and shade do not explain",
  lightness: "far lighter or darker than sun and shade explain",
  sunlight: "the same side of the building is sunlit in one render and in shade in another, and the sun cannot do both; the light is wrong",
};

function elementLine({ element, seen }: SharedElement, { differences }: ElementComparison): string {
  const told = differences.map(({ kind, mismatch, departs }) => (mismatch ? `mismatch, ${MISMATCHES[kind]}, in ${departs.join(", ")}` : "lighter in one render than in another, as in sun and shade"));
  if (!told.length) return `- ${asText(element)}: matches`;
  const unnamed = differences.some(({ kind, mismatch }) => kind === "lightness" && !mismatch) && seen.some(({ side }) => side === undefined);
  return `- ${asText(element)}: ${differences.some(({ mismatch }) => mismatch) ? "" : "matches in colour; "}${told.join("; ")}${unnamed ? ". If this is one outer wall, compare it again with its `side`: one side cannot be in the sun and in shade" : ""}`;
}
