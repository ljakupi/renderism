// The project's sun in a render (issue #115): what the request says of it, and what keeps it one sun.
import { posix } from "node:path";
import { FailureWithReason, getArtifactByPath, madeWithOtherSun, requireProject, sunInView, sunName, viewOfSource, type Project, type RenderSun } from "@renderism/core";

/** The project's sun as a request needs it: what the render records, and what it does in the view. */
export type ViewSun = { recorded: RenderSun; inView: string };

/** The sun as it reads in the view made from `source`; undefined while the project has none. */
export function sunOfView({ id, sun, sides }: Project, source: string): ViewSun | undefined {
  if (!sun || !sides) return undefined;
  const { direction, height, light } = sun;
  return {
    recorded: { direction, height, light, name: sunName(sun, sides) },
    inView: sunInView(sun, sides, { relPath: source, group: viewOfSource(id, source)?.group ?? null }),
  };
}

/** The block of the main text that sets the sun. It stands after THE LOOK, over which it goes. */
export const sunText = (inView: string): string => `THE SUN
${inView}
Light, sky and every shadow follow this sun. It goes before THE LOOK: where THE LOOK gives the sun another direction, height or sky, this sun applies instead.
The shadows and the shading drawn in IMAGE 1 come from the modelling program and are not kept: none of them may appear where this sun does not cast one.`;

/** The render a file of the project shows: itself, its browser copy or its 4K version. A path that leaves its folder and comes back is followed. */
const renderFileOf = (file: string) => posix.normalize(file).replace(/\.(web\.jpg|4k\.png)$/, ".png");
const isRenderFile = (file: string) => posix.normalize(file).startsWith("renders/");

/** Whether the files include a picture that is no render, such as an upload: its light is not the sun's. */
export const includesOtherPicture = (files: readonly string[]): boolean => files.some((file) => !isRenderFile(file));

/**
 * The image model brings back the light of any photograph that is sent along, so a crop, a style
 * reference or a correction that is a render made with another sun or light, or with none on record, is refused. A project without a
 * sun, and crops from pictures that are no renders, are not affected.
 */
export function checkSameLight(projectId: string, { samples = [], styleReferences = [], fix }: { samples?: readonly { from: string }[]; styleReferences?: readonly string[]; fix?: { render: string } }): void {
  const { sun } = requireProject(projectId);
  if (!sun) return;
  const files = [...samples.map(({ from }) => from), ...styleReferences, ...(fix ? [fix.render] : [])].filter(isRenderFile);
  const refused = [...new Set(files)].filter((file) => {
    const render = getArtifactByPath(projectId, renderFileOf(file));
    return !render || madeWithOtherSun(render, sun);
  });
  if (!refused.length) return;
  throw new FailureWithReason(
    `${refused.join(", ")}: made with another sun or light than the project has now, or with none on record, so it cannot be sent along in \`samples\`, \`style_references\` or \`fix\`: its old light would come back. ` +
      "Render one view from its source without such crops and without `fix` first, with the materials written out in view_notes. Then take the crops for the other views from that render.",
    "A picture the assistant wanted to send along was made in another light than the one set now, which would have brought the old light back. The assistant has to render the view from your original first.",
  );
}
