// The project's sun in a render (issue #115): what the request says of it, and what keeps it one sun.
import { realpathSync } from "node:fs";
import { posix, relative } from "node:path";
import { FailureWithReason, getArtifactByPath, madeWithOtherSun, projectDir, requireProject, resolveInProject, sunInView, sunName, viewOfSource, type Project, type RenderSun, type Sun } from "@renderism/core";
import { originOf } from "./render-source.ts";

/** The project's sun as a request needs it: what the render records, and what it does in the view. */
type ViewSun = { recorded: RenderSun; inView: string };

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

/** A file of the project by the name the disk has for it: a Mac opens renders/a.png as "Renders/A.PNG" too. One that is not there keeps the name given, in its normal form. */
function nameOnDisk(projectId: string, file: string): string {
  const path = resolveInProject(projectId, file);
  try {
    return relative(realpathSync.native(projectDir(projectId)), realpathSync.native(path));
  } catch {
    return posix.normalize(file);
  }
}
const isRenderFile = (projectId: string, file: string) => /^renders\//i.test(nameOnDisk(projectId, file));

/** Whether a file shows a render made with another sun than this one, or with none on record: the render itself, its browser copy or its 4K version. */
function showsOtherSun(projectId: string, file: string, sun: Sun): boolean {
  if (!isRenderFile(projectId, file)) return false;
  const render = getArtifactByPath(projectId, nameOnDisk(projectId, file).replace(/\.(web\.jpg|4k\.png)$/, ".png"));
  return !render || madeWithOtherSun(render, sun);
}

/** Whether the files include a picture that is no render, such as an upload: its light is not the sun's. */
export const includesOtherPicture = (projectId: string, files: readonly string[]): boolean => files.some((file) => !isRenderFile(projectId, file));

type Pictures = { source: string; samples?: readonly { from: string }[]; styleReferences?: readonly string[]; fix?: { render: string } };

/**
 * The image model brings back the light of any photograph that is sent along, so a source, a crop, a style
 * reference or a correction that is a render made with another sun or light, or with none on record, is
 * refused. A project without a sun, and pictures that are no renders, are not affected.
 */
export function checkSameLight(projectId: string, { source, samples = [], styleReferences = [], fix }: Pictures): void {
  const { sun } = requireProject(projectId);
  if (!sun) return;
  if (showsOtherSun(projectId, source, sun)) {
    const origin = originOf(projectId, source);
    const view = origin === undefined || isRenderFile(projectId, origin) ? "the view's own file, as the shot list in <project_state> gives it" : `${origin}, the file it was made from`;
    throw new FailureWithReason(
      `${source}: made with another sun or light than the project has now, or with none on record, so it cannot be the \`source\`: its old light would stay. Give ${view}, as \`source\` instead.`,
      "The assistant wanted to render from a picture made in another light than the one set now, which would have kept the old light. It has to render the view from your original instead.",
    );
  }
  const files = [...samples.map(({ from }) => from), ...styleReferences, ...(fix ? [fix.render] : [])];
  const refused = [...new Set(files)].filter((file) => showsOtherSun(projectId, file, sun));
  if (!refused.length) return;
  throw new FailureWithReason(
    `${refused.join(", ")}: made with another sun or light than the project has now, or with none on record, so it cannot be sent along in \`samples\`, \`style_references\` or \`fix\`: its old light would come back. ` +
      "Render one view from its source without such crops and without `fix` first, with the materials written out in view_notes. Then take the crops for the other views from that render.",
    "A picture the assistant wanted to send along was made in another light than the one set now, which would have brought the old light back. The assistant has to render the view from your original first.",
  );
}
