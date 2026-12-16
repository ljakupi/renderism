// The sun of a project and the sides of its building, stored as data (issue #115). What they mean and
// how they read is in sun.ts.
import { FailureWithReason } from "./failures.ts";
import { requireProject, storeProject } from "./projects.ts";
import { buildingSidesInput, sunInput } from "./sun-schema.ts";
import { sunName, withZeroTurned, zeroTurned, type BuildingSides, type StoredSun, type Sun } from "./sun.ts";
import type { Project } from "./types.ts";
import { listViews } from "./views.ts";

/** A sun that was refused, with the reason in a sentence. */
export class SunRefused extends Error {}

/** Sides that cannot be used: the assistant reads what is wrong with them, the user what to do. */
const refused = (message: string) => new FailureWithReason(message, "The sides of the building could not be saved. Ask the assistant to work them out again.");

/** The sides as they are handed in; `north` left out keeps what is known of it. */
type SidesInput = Omit<BuildingSides, "north"> & { north?: number | null };

function checkedSides(projectId: string, input: SidesInput): SidesInput {
  const parsed = buildingSidesInput.safeParse(input);
  if (!parsed.success) throw refused(parsed.error.issues[0]?.message ?? "Those sides are not valid.");
  const { sides, cameras } = parsed.data;
  const names = new Set(sides.map(({ name }) => name));
  if (names.size !== sides.length) throw refused("Two sides have the same name. Give every side its own.");
  const files = new Set(listViews(projectId).map(({ relPath }) => relPath));
  const seen = new Set<string>();
  for (const { view, shows } of cameras) {
    if (!files.has(view)) throw refused(`${view} is not a view of this project. Give the view's file exactly as the shot list in <project_state> gives it.`);
    if (seen.has(view)) throw refused(`${view} has two cameras. Give every view one.`);
    seen.add(view);
    const unknown = shows.find((name) => !names.has(name));
    if (unknown !== undefined) throw refused(`The camera of ${view} shows "${unknown}", which is not one of the sides: ${[...names].join(", ")}.`);
  }
  return parsed.data;
}

/**
 * Store the sides of the building and the cameras. The angles may be given from any zero: when there
 * are sides already, the new ones are turned to the zero of those, so that the sun of the project, and
 * the suns its renders were made with, keep their place.
 */
export function setSides(projectId: string, input: SidesInput): Project {
  const { sides: before, sun } = requireProject(projectId);
  const { north, ...given } = checkedSides(projectId, input);
  const checked = { ...given, north: north ?? null };
  const turned = before && zeroTurned(before, checked, sun?.direction ?? 0);
  if (before && sun && turned === null) {
    throw refused(`The sun is set against the sides there were (${before.sides.map(({ name }) => name).join(", ")}). Keep the name of at least one of them, so that the sun keeps its place: ${sunName(sun, before)}.`);
  }
  const sides = turned ? withZeroTurned(checked, turned) : checked;
  return storeProject(projectId, { sides: JSON.stringify(north === undefined && before ? { ...sides, north: before.north } : sides) });
}

/** Store the one sun of the project, set against the sides of its building. Renders nothing and costs nothing. */
export function setSun(projectId: string, input: Sun, by: StoredSun["by"] = "user"): Project {
  if (!requireProject(projectId).sides) {
    throw new SunRefused("The sides of the building are not known yet, so there is nothing to set the sun against. Ask the assistant to work them out first.");
  }
  const parsed = sunInput.safeParse(input);
  if (!parsed.success) throw new SunRefused(parsed.error.issues[0]?.message ?? "That sun is not valid, so it was not saved.");
  return storeProject(projectId, { sun: JSON.stringify({ ...parsed.data, by }) });
}
