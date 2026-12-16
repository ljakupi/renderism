// What the sun card works out without a browser: its drawing of the building's sides, and what it says
// about renders made with another sun or light.
import { apart, turn, viewsWithOtherSun, type Side, type Sun } from "@renderism/core/sun";
import type { Artifact, View } from "@renderism/core";
import { chosenRender } from "@renderism/core/chosen-render";
import { inWords } from "./client.ts";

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
  const text = names.length === 0 ? (rendered.length === 1 ? "The render has this sun and light." : "All renders have this sun and light.")
    : names.length === rendered.length ? "No view has been rendered with this sun and light yet."
    : `Not in this sun and light yet: ${shortList(names)}.`;
  return { text, names: inWords(names) };
}

/** A sentence from words that start in lower case. */
export const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
