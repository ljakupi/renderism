// The assistant's side of the project's one sun (issue #115): what it saves of the sun and of the sides
// of the building, and what it is told of them. The turns that the sun control starts are in sun-turn.ts.
import {
  listArtifactsOfKind, listViews, requireProject, setSides, setSun, sunName, turn, viewsWithOtherSun,
  type BuildingSides, type Project, type Sun,
} from "@renderism/core";
import { asText } from "./block-text.ts";

type SidesInput = Omit<BuildingSides, "north"> & { north?: number | null };

const degrees = (angle: number) => `${Math.round(angle * 10) / 10}`;
const facing = ({ sides, north }: BuildingSides) =>
  `${sides.map(({ name, faces }) => `${asText(name)} ${degrees(faces)}`).join(", ")}${north === null ? "" : `; north ${degrees(north)}`}`;
const numbers = ({ direction, height, light }: Sun) => `direction ${degrees(direction)}, height ${degrees(height)}, ${light}`;

/**
 * Save the sides of the building and the assistant's choice of the sun, both as it gave them: its angles
 * count from its own zero, the stored ones from the one there was. A sun the user has set stays. Returns
 * what the assistant is told beside "Brief saved".
 */
export function saveSun(projectId: string, { sides, sun }: { sides?: SidesInput; sun?: Sun }): string {
  const told: string[] = [];
  let project: Project = requireProject(projectId);
  let turned = 0;
  if (sides) {
    project = setSides(projectId, sides);
    const [sent, stored] = [sides.sides[0], project.sides?.sides[0]];
    turned = sent && stored ? turn(sent.faces - stored.faces) : 0;
    if (project.sides) told.push(`The sides and ${project.sides.cameras.length} cameras are saved.${turned ? ` They are stored against the same zero as before, so use these angles from now on: ${facing(project.sides)}.` : ""}`);
  }
  if (sun && project.sun?.by === "user") {
    told.push(`The sun was not changed: the user has set it themselves, and it is theirs (${numbers(project.sun)}). If they ask you for another sun, tell them to move it at the sun control in Render.`);
  } else if (sun) {
    const stored = setSun(projectId, { ...sun, direction: turn(sun.direction - turned) }, "assistant");
    if (stored.sun && stored.sides) told.push(`The sun is saved: ${sunName(stored.sun, stored.sides)}.`);
  }
  return told.join(" ");
}

/** What <project_state> says about the sides of the building, the sun set against them, and the renders made with another. */
export function sunLines(projectId: string): string {
  const { sides, sun } = requireProject(projectId);
  if (!sides) return "sides of the building: not saved yet; save them with set_brief when you map the views, and your choice of the light with them";
  const views = listViews(projectId);
  const cameras = new Map(sides.cameras.map((camera) => [camera.view, camera]));
  const lines = [
    `sides of the building and where each faces, in degrees clockwise as seen from above: ${facing(sides)}`,
    ...views.map(({ name, relPath }) => {
      const camera = cameras.get(relPath);
      return `  - camera of ${asText(name)}: ${camera ? `looks ${degrees(camera.looks)}, shows ${camera.shows.map(asText).join(", ") || "none of the sides"}` : "not saved yet; add it with set_brief before you render this view"}`;
    }),
  ];
  if (!sun) return [...lines, "sun: not chosen yet; choose it with set_brief"].join("\n");
  const others = viewsWithOtherSun(views, listArtifactsOfKind(projectId, "render"), sun);
  return [
    ...lines,
    `sun, ${sun.by === "user" ? "set by the user, so you cannot change it" : "chosen by the assistant, which may change it with set_brief"}: ${asText(sunName(sun, sides))} (${numbers(sun)})`,
    others.length ? `views whose render was made with another sun than this one, or before there was one: ${others.map((view) => asText(view.name)).join(", ")}` : "",
  ].filter(Boolean).join("\n");
}
