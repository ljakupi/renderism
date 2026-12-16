// What the sun control decides and works out without a browser: the steps it moves in, its drawing of
// the building's sides, and what it says about renders made with another sun.
import { apart, turn, viewsWithOtherSun, type Side, type Sun } from "@renderism/core/sun";
import type { Artifact, View } from "@renderism/core";
import { chosenRender } from "@renderism/core/chosen-render";
import { inWords } from "./client.ts";

/** Degrees one step moves the sun: fine enough to place it, coarse enough to see each step. */
export const SUN_STEP = 5;
const LARGE_STEP = 45;
/** Straight overhead the sun comes from no side, so the slider ends before that. */
export const HIGHEST_SUN = 85;

/** Where the control starts in a project whose sun nobody has chosen: before the first side, turned a little, at middle height. */
export const firstSun = (sides: readonly Side[]): Sun => ({ direction: turn((sides[0]?.faces ?? 0) + 30), height: 35, light: "clear" });

/** To the next step round in that direction, or the step nearest to an angle. */
export const toStep = (angle: number): number => turn(Math.round(angle / SUN_STEP) * SUN_STEP);

/** Where a key moves the sun around the building, across zero in both directions; null for a key that does not. */
export function directionForKey(key: string, direction: number): number | null {
  const by = { ArrowRight: SUN_STEP, ArrowUp: SUN_STEP, ArrowLeft: -SUN_STEP, ArrowDown: -SUN_STEP, PageUp: LARGE_STEP, PageDown: -LARGE_STEP }[key];
  return by === undefined ? null : toStep(direction + by);
}

/** The direction of a point from the middle of the drawing (x to the right, y down), clockwise from the top. */
export const directionOf = (x: number, y: number): number => turn((Math.atan2(x, -y) * 180) / Math.PI);

/** To a hundredth: the last digits of a sine differ between the server and a browser, and the drawing must not. */
const hundredth = (value: number) => Math.round(value * 100) / 100;

/** A point that lies in a direction, so far from the middle. */
export const at = (direction: number, distance: number): [number, number] => {
  const angle = (direction * Math.PI) / 180;
  return [hundredth(Math.sin(angle) * distance), hundredth(-Math.cos(angle) * distance)];
};

/** A wall longer than this many times its distance from the middle is cut off there: the sides beside it are far round, or not known. */
const LONGEST = 1.1;

/** Each side of the building as a line in the drawing, at `distance` from the middle and as long as it takes to meet the sides beside it. */
export function wallLines(sides: readonly Side[], distance: number): { from: [number, number]; to: [number, number] }[] {
  return sides.map(({ faces }) => {
    const reach = (gap: number) => distance * (gap > 0 && gap < 180 ? Math.min(Math.tan((gap * Math.PI) / 360), LONGEST) : LONGEST);
    // A side that faces the same way is not a neighbour.
    const gaps = (round: (other: number) => number) => Math.min(...sides.map((other) => round(other.faces) || 360));
    const [x, y] = at(faces, distance);
    const [left, right] = [at(faces - 90, reach(gaps((other) => turn(faces - other)))), at(faces + 90, reach(gaps((other) => turn(other - faces))))];
    return { from: [hundredth(x + left[0]), hundredth(y + left[1])], to: [hundredth(x + right[0]), hundredth(y + right[1])] };
  });
}

/** Sides that face nearly the same way would have their names on top of each other, so these share one label. */
const SHARED_LABEL = 35;
export function sideLabels(sides: readonly Side[]): { faces: number; names: string }[] {
  const labels: { faces: number; names: string[] }[] = [];
  for (const { name, faces } of sides) {
    const near = labels.find((label) => apart(label.faces, faces) < SHARED_LABEL);
    if (near) near.names.push(name);
    else labels.push({ faces, names: [name] });
  }
  return labels.map(({ faces, names }) => ({ faces, names: names.join(", ") }));
}

const NAMED = 3;
const shortList = (names: readonly string[]) => (names.length > NAMED + 1 ? `${names.slice(0, NAMED).join(", ")} and ${names.length - NAMED} more` : inWords(names));

/** Which of the rendered views have this sun, in a sentence, with the names of the others in full; null while nothing is rendered. */
export function otherSunLine(views: readonly View[], renders: readonly Artifact[], sun: Sun | null): { text: string; names: string } | null {
  if (!sun) return null;
  const rendered = views.filter((view) => view.included && chosenRender(renders.filter(({ kind, meta }) => kind === "render" && meta.source === view.relPath)));
  if (!rendered.length) return null;
  const names = viewsWithOtherSun(views, renders, sun).map((view) => view.name);
  const text = names.length === 0 ? (rendered.length === 1 ? "The render has this sun." : "All renders have this sun.")
    : names.length === rendered.length ? "No view has been rendered with this sun yet."
    : `Not every view has this sun yet: ${shortList(names)} ${names.length === 1 ? "was" : "were"} rendered with another, or before one was set.`;
  return { text, names: inWords(names) };
}

/** A sentence from words that start in lower case. */
export const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
