// The one sun of a project (issue #115): where it stands against the sides of the building, how that
// reads in each view, and which renders were made with another one. Nothing is calculated from
// geometry: the sides and the cameras are the assistant's reading of the views. Kept free of Node
// imports so the browser can use it. Storing it is in project-sun.ts.
import { chosenRender } from "./chosen-render.ts";
import type { Artifact } from "./types.ts";

export const SUN_LIGHTS = ["clear", "soft", "overcast"] as const;
export type SunLight = (typeof SUN_LIGHTS)[number];

/**
 * Where the sun stands: `direction` in degrees from 0 up to (not including) 360, clockwise as seen
 * from above, from the same zero as the sides of the building; `height` in degrees above the horizon.
 */
export type Sun = { direction: number; height: number; light: SunLight };
/** The sun as the assistant read it from the views; `why`: what it saw there, in a sentence or two for the user. */
export type SunRead = Sun & { why: string };
/** `lightBy`: who chose the light, the assistant until the user does. */
export type StoredSun = SunRead & { lightBy: "user" | "assistant" };
/** The sun a render was made with, and its name at that time (`meta.sun`). */
export type RenderSun = Sun & { name: string };

/** A side of the building (for one apartment, of that apartment), and where it faces. */
export type Side = { name: string; faces: number };
/** Where the camera of a view looks, and the sides in its picture; inside, the sides whose windows are in it. */
export type Camera = { view: string; looks: number; shows: string[] };
/** The view map as data. `north`: where north is, null unless the user has said so. */
export type BuildingSides = { sides: Side[]; cameras: Camera[]; north: number | null };

/** An angle brought into 0 to 360. */
export const turn = (angle: number): number => ((angle % 360) + 360) % 360;
/**
 * An angle as it is stored: to a tenth of a degree, as finely as the assistant is shown it. A sun and sides
 * that are saved again with the angles shown are then the same ones.
 */
export const storedAngle = (angle: number): number => (Math.round(turn(angle) * 10) % 3600) / 10;
/** How far apart two directions are, 0 to 180. */
export const apart = (a: number, b: number): number => Math.min(turn(a - b), turn(b - a));

// Words for a height, set by what they mean for shadows: below 25 degrees a wall's shadow is more
// than twice its height, above 55 it is shorter than about two thirds of it.
const heightWord = (height: number) => (height < 25 ? "low" : height < 55 ? "mid-height" : "high");

/** A side's name with its article, whether or not the name brings one. */
const the = (name: string) => (/^the\s/i.test(name) ? name : `the ${name}`);
const list = (parts: readonly string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? ""));

/** An eighth of a turn is the finest step these words tell apart; half of it to either side belongs to a step. */
const EIGHTH = 45;
const HALF_STEP = EIGHTH / 2;

/**
 * Where the sun stands against the sides: before one of them, midway between two, opposite one, or so far
 * round from the nearest. None of these names covers more than an eighth of a turn, however few sides
 * are known, so suns further apart never share one.
 */
function place({ direction }: Sun, sides: readonly Side[]): string {
  const after = [...sides].sort((a, b) => turn(a.faces - direction) - turn(b.faces - direction))[0];
  const before = [...sides].sort((a, b) => turn(direction - a.faces) - turn(direction - b.faces))[0];
  if (!after || !before) return "";
  const [toAfter, toBefore] = [turn(after.faces - direction), turn(direction - before.faces)];
  // With one side known it is both, and the sun is on whichever way round is shorter.
  const [nearest, distance, way] = toAfter <= toBefore ? [after, toAfter, "anticlockwise"] : [before, toBefore, "clockwise"];
  const gap = toAfter + toBefore;
  if (distance <= Math.min(gap / 4, HALF_STEP)) return the(nearest.name);
  if (gap < 180 && gap / 2 - distance <= HALF_STEP) return `between ${the(before.name)} and ${the(after.name)}`;
  if (distance >= 180 - HALF_STEP) return `opposite ${the(nearest.name)}`;
  return `about ${Math.round(distance / 5) * 5}° ${way} of ${the(nearest.name)}, seen from above`;
}

const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"] as const;
/** The compass name of a direction; null while the user has not said where north is. */
const compassName = (direction: number, north: number | null): string | null =>
  north === null ? null : (COMPASS[Math.round(turn(direction - north) / EIGHTH) % COMPASS.length] ?? null);

const LIGHT_WORDS: Record<SunLight, string> = { clear: "clear sky", soft: "soft light through haze", overcast: "overcast sky" };

/** The sun against the building, in the words the user reads and every request states. */
export function sunName(sun: Sun, { sides, north }: BuildingSides): string {
  const against = place(sun, sides);
  const compass = compassName(sun.direction, north);
  return `${heightWord(sun.height)} sun from ${compass ? `the ${compass} (${against})` : against}, about ${Math.round(sun.height)}° above the horizon, ${LIGHT_WORDS[sun.light]}`;
}

/** Where light from a direction comes from in the picture of a camera that looks at `looks`. */
function inFrame(direction: number, looks: number): string {
  const ahead = "from ahead, towards the camera", behind = "from behind the camera";
  const FROM = [[ahead], ["from the right", ahead], ["from the right"], ["from the right", behind], [behind], ["from the left", behind], ["from the left"], ["from the left", ahead]];
  return list(FROM[Math.round(turn(direction - looks) / EIGHTH) % FROM.length] ?? []);
}

/** Outside: each side the view shows, lit while the sun stands before it. */
function sidesOutside(sun: Sun, shown: readonly Side[]): string {
  if (sun.light === "overcast") return "The light is even, without hard shadows.";
  if (!shown.length) return "";
  const told = list(shown.map(({ name, faces }) => `${the(name)} is ${apart(sun.direction, faces) < 90 ? "lit" : "in shade"}`));
  return `${told.charAt(0).toUpperCase()}${told.slice(1)}.`;
}

/** Inside: the windows in the picture the sun comes through. */
function windowsInside(sun: Sun, shown: readonly Side[]): string {
  if (sun.light === "overcast") return "Even daylight comes in, no direct sun.";
  const open = shown.filter(({ faces }) => apart(sun.direction, faces) < 90);
  return open.length
    ? `The sun comes in through the windows of ${list(open.map(({ name }) => the(name)))}.`
    : "No direct sun comes into the room, only soft daylight.";
}

type ViewLike = { relPath: string; group: "exterior" | "interior" | null };

/** The sun as the request of one view states it: its name, the same in every view, then what it does in this frame. */
export function sunInView(sun: Sun, building: BuildingSides, view: ViewLike): string {
  const name = `One sun for every view: ${sunName(sun, building)}.`;
  const camera = building.cameras.find((candidate) => candidate.view === view.relPath);
  if (!camera) return name;
  const shown = building.sides.filter((side) => camera.shows.includes(side.name));
  const inside = view.group === "interior";
  const frame = `In this frame the ${inside ? "light outside" : "light"} comes ${inFrame(sun.direction, camera.looks)}.`;
  return [name, frame, inside ? windowsInside(sun, shown) : sidesOutside(sun, shown)].filter(Boolean).join(" ");
}

export const sameSun = (a: Sun, b: Sun): boolean => a.direction === b.direction && a.height === b.height && a.light === b.light;

const isLight = (value: unknown): value is SunLight => SUN_LIGHTS.some((light) => light === value);

/** The sun a render was made with; null for one made without, or before there was any. */
export function renderSun({ meta }: Pick<Artifact, "meta">): RenderSun | null {
  const { sun } = meta;
  if (typeof sun !== "object" || sun === null) return null;
  const { direction, height, light, name }: { direction?: unknown; height?: unknown; light?: unknown; name?: unknown } = sun;
  return typeof direction === "number" && typeof height === "number" && isLight(light) ? { direction, height, light, name: typeof name === "string" ? name : "" } : null;
}

/** Whether a render was made with another sun than this one, or with none on record. */
export function madeWithOtherSun(render: Pick<Artifact, "meta">, sun: Sun): boolean {
  const made = renderSun(render);
  return !made || !sameSun(made, sun);
}

/** The included views whose chosen render was made with another sun than this one, or with none on record. `renders` are newest first. */
export function viewsWithOtherSun<V extends { relPath: string; included: boolean }>(
  views: readonly V[], renders: readonly Pick<Artifact, "kind" | "meta">[], sun: Sun | null,
): V[] {
  if (!sun) return [];
  return views.filter((view) => {
    if (!view.included) return false;
    const render = chosenRender(renders.filter(({ kind, meta }) => kind === "render" && meta.source === view.relPath));
    return render !== undefined && madeWithOtherSun(render, sun);
  });
}

/** Whether two names mean the same side. */
export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * How far the zero of `now` is turned against the zero of `before`, told by what both name: the side
 * nearest to `near`, else the camera of a view. Null when they have nothing in common.
 */
export function zeroTurned(before: BuildingSides, now: BuildingSides, near: number): number | null {
  const sides = [...before.sides].sort((a, b) => apart(a.faces, near) - apart(b.faces, near));
  for (const side of sides) {
    const same = now.sides.find(({ name }) => sameName(name, side.name));
    if (same) return turn(same.faces - side.faces);
  }
  for (const camera of before.cameras) {
    const same = now.cameras.find(({ view }) => view === camera.view);
    if (same) return turn(same.looks - camera.looks);
  }
  return null;
}

/** The sides with every angle given from a zero `by` degrees further round, as they are stored. */
export const withZeroTurned = ({ sides, cameras, north }: BuildingSides, by: number): BuildingSides => ({
  sides: sides.map((side) => ({ ...side, faces: storedAngle(side.faces - by) })),
  cameras: cameras.map((camera) => ({ ...camera, looks: storedAngle(camera.looks - by) })),
  north: north === null ? null : storedAngle(north - by),
});
