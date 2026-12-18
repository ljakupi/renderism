// The sun of a project and the sides of its building, stored as data (issue #115). What they mean and
// how they read is in sun.ts.
import { FailureWithReason } from "./failures.ts";
import { requireProject, storeProject } from "./projects.ts";
import { buildingSidesInput, sunInput, sunLight } from "./sun-schema.ts";
import { sameName, storedAngle, sunName, withZeroTurned, zeroTurned, type BuildingSides, type Camera, type StoredSun, type SunLight, type SunRead } from "./sun.ts";
import type { Project } from "./types.ts";
import { listImageViews } from "./views.ts";

/** A sun or a light that was refused, with the reason in a sentence. */
export class SunRefused extends Error {}

/** Sides that cannot be used: the assistant reads what is wrong with them, the user what to do. */
const refused = (message: string) => new FailureWithReason(message, "The sides of the building could not be saved. Ask the assistant to work them out again.");

/** The sides as they are handed in; `north` left out keeps what is known of it, as long as the zero it counts from is. */
type SidesInput = Omit<BuildingSides, "north"> & { north?: number | null };

function checkedSides(projectId: string, input: SidesInput): SidesInput {
  const parsed = buildingSidesInput.safeParse(input);
  if (!parsed.success) throw refused(parsed.error.issues[0]?.message ?? "Those sides are not valid.");
  const { sides, cameras } = parsed.data;
  const names = new Set(sides.map(({ name }) => name));
  if (names.size !== sides.length) throw refused("Two sides have the same name. Give every side its own.");
  const files = new Set(listImageViews(projectId).map(({ relPath }) => relPath));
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
 * the suns its renders were made with, keep their place. The camera of a view that is not handed in is
 * kept as well (`camerasToKeep`).
 */
export function setSides(projectId: string, input: SidesInput): Project {
  const { sides: before, sun } = requireProject(projectId);
  const { north, ...given } = checkedSides(projectId, input);
  const checked: BuildingSides = { ...given, north: north ?? null };
  const turned = before && zeroTurned(before, checked, sun?.direction ?? 0);
  if (before && sun && turned === null) {
    throw refused(`The sun is set against the sides there were (${before.sides.map(({ name }) => name).join(", ")}). Keep the name of at least one of them, so that the sun keeps its place: ${sunName(sun, before)}.`);
  }
  // With nothing in common the old angles mean nothing against the new sides.
  if (!before || turned === null) return storeProject(projectId, { sides: JSON.stringify(withZeroTurned(checked, 0)) });
  const sides = withZeroTurned(checked, turned);
  const kept: BuildingSides = {
    ...sides, cameras: [...camerasToKeep(projectId, before, sides), ...sides.cameras], north: north === undefined ? before.north : sides.north,
  };
  return storeProject(projectId, { sides: JSON.stringify(kept) });
}

/** The stored cameras that new sides leave out and that still hold: their view is in the project, and every side they show is among the new ones. */
function camerasToKeep(projectId: string, before: BuildingSides, now: BuildingSides): Camera[] {
  const files = new Set(listImageViews(projectId).map(({ relPath }) => relPath));
  return before.cameras.flatMap((camera) => {
    if (!files.has(camera.view) || now.cameras.some(({ view }) => view === camera.view)) return [];
    const shows = camera.shows.flatMap((name) => now.sides.find((side) => sameName(side.name, name))?.name ?? []);
    return shows.length === camera.shows.length ? [{ ...camera, shows }] : [];
  });
}

/**
 * Store the one sun of the project as the assistant read it from the views, set against the sides of the
 * building. A light the user has chosen stays. Renders nothing and costs nothing.
 */
export function setSun(projectId: string, input: SunRead): Project {
  const { sides, sun } = requireProject(projectId);
  if (!sides) throw new SunRefused("The sides of the building are not known yet, so there is nothing to set the sun against. Save them first.");
  const parsed = sunInput.safeParse(input);
  if (!parsed.success) throw new SunRefused(parsed.error.issues[0]?.message ?? "That sun is not valid, so it was not saved.");
  const usersLight = sun?.lightBy === "user" ? sun.light : undefined;
  const { direction, height, light, why } = parsed.data;
  const stored: StoredSun = { direction: storedAngle(direction), height: storedAngle(height), why, light: usersLight ?? light, lightBy: usersLight ? "user" : "assistant" };
  return storeProject(projectId, { sun: JSON.stringify(stored) });
}

/** Store the light the user chose for the whole project; where the sun stands stays. Renders nothing and costs nothing. */
export function setLight(projectId: string, light: SunLight): Project {
  const { sun } = requireProject(projectId);
  if (!sun) throw new SunRefused("No sun is known yet, so there is no light to choose. Let the assistant read it from the views first.");
  const parsed = sunLight.safeParse(light);
  if (!parsed.success) throw new SunRefused(parsed.error.issues[0]?.message ?? "That light is not valid, so it was not saved.");
  const stored: StoredSun = { ...sun, light: parsed.data, lightBy: "user" };
  return storeProject(projectId, { sun: JSON.stringify(stored) });
}
