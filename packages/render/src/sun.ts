// The project's sun in a render (issue #115): what the request says of it, and what keeps it one sun.
import { FailureWithReason, getArtifactByPath, madeWithOtherSun, requireProject, sunInView, sunName, viewOfSource, type Project, type RenderSun, type Sun } from "@renderism/core";

/** The project's sun as a request needs it: what the render records, and what it does in the view. */
export type ViewSun = { recorded: RenderSun; inView: string };

/** The sun as it reads in the view made from `source`; undefined while the project has none. */
export function sunOfView({ id, sun, sides }: Project, source: string): ViewSun | undefined {
  if (!sun || !sides) return undefined;
  const { by: _by, ...position } = sun;
  return {
    recorded: { ...position, name: sunName(sun, sides) },
    inView: sunInView(sun, sides, { relPath: source, group: viewOfSource(id, source)?.group ?? null }),
  };
}

/** The block of the main text that sets the sun. It stands after THE LOOK, over which it goes. */
export const sunText = (inView: string): string => `THE SUN
${inView}
Light, sky and every shadow follow this sun. It goes before THE LOOK: where THE LOOK gives the sun another direction, height or sky, this sun applies instead.
The shadows and the shading drawn in IMAGE 1 come from the modelling program and are not kept: none of them may appear where this sun does not cast one.`;

/** Whether the project's files include a render made with another sun than `sun`, or a picture with none on record. */
export const anotherSun = (projectId: string, files: readonly string[], sun: Sun): boolean =>
  files.some((file) => {
    const render = getArtifactByPath(projectId, file);
    return !render || madeWithOtherSun(render, sun);
  });

/**
 * A correction keeps the light of the render it corrects, so a render made with another sun is not
 * corrected into the new one: the view is rendered from its source again.
 */
export function checkSameSun(projectId: string, corrected: string | undefined): void {
  const { sun } = requireProject(projectId);
  const render = sun && corrected !== undefined ? getArtifactByPath(projectId, corrected) : undefined;
  if (!sun || !render || !madeWithOtherSun(render, sun)) return;
  throw new FailureWithReason(
    `${corrected} was made with another sun than the project has now, so it cannot be corrected with \`fix\`: the correction would keep its light. Render the view from its source, without \`fix\`, put what was wrong into view_notes, and pass crops of the earlier render in \`samples\` for the materials.`,
    "This render was made with another sun than the one set now, so it is not corrected. The assistant has to render the view again from your original.",
  );
}
