// Does one element of the design look the same in every render that shows it? (issue #24) The colour of the
// element is measured in each picture, and what light does to a colour is told apart from another colour.
import { apart, sameName, type BuildingSides, type Sun } from "@renderism/core";
import { readPart, type Box } from "./images.ts";
import type { Pixels } from "./pixels.ts";

/** Where one element is seen: the view's name, the picture's path, the part that shows the element, and for an outer wall the side of the building it belongs to. */
export type ElementRegion = { view: string; image: string; box: Box; side?: string };
/**
 * - colour: another hue or saturation, whatever the light on it. Always a mismatch.
 * - lightness: only lighter or darker, as in sun and shade. A mismatch only when far beyond that.
 * - sunlight: one side of the building, sunlit in one picture and in shade in another. Always a mismatch.
 */
export type ElementDifference = {
  kind: "colour" | "lightness" | "sunlight";
  mismatch: boolean;
  /** The names of the views that depart; empty when the difference is no mismatch. */
  departs: string[];
};
export type ElementComparison = { matches: boolean; differences: ElementDifference[] };
/** The sun the pictures were made with, and the sides it stands against. */
type SunAndSides = { sun: Sun | null; sides: BuildingSides | null };

// Colours are compared in OKLab, where less light on a surface scales the lightness and both colour axes
// alike: divided by the lightness, the axes are the same for a wall in sun and in shade (the `tint`).
// The numbers below were tuned on the front wall of the sample building's two views
// (evals/fixtures/sample-building), recoloured and darkened; the figures are from there. No photographic
// render was among them: when the owner's examples exist (evals/local/calibration/), check the numbers on those.

/**
 * How far apart two tints may be. The beige wall and the nearest grey that is another colour are 0.029
 * apart, a tint nobody sees 0.006. Light from a blue sky in place of the sun moved the beige by 0.015.
 */
const TINT_TOLERANCE = 0.02;
/** In a strong colour the same step is less of a difference, so there this share of its saturation is allowed. Brick at 0.4 of its pixel values was 0.027 away, at a saturation of 0.2. */
const TINT_SHARE = 0.15;
/** Two tints must also be this far apart in OKLab at the lightness of the darker one, or nobody sees it: two blacks of 12 to 16 of 255, one warm and one cool, are 0.008 apart, the beige wall and that grey in shade 0.017. */
const VISIBLE_STEP = 0.01;

// Lightness is compared as the darker one's share of the lighter one. It is the cube root of the light:
// half the light is a share of 0.79, an eighth 0.5.
/**
 * Below this two regions are in different light; on one side of the building that is sun against shade. It stands
 * between what the sample building shows on sides in the same and in different light: its front at 0.92 of its pixel
 * values, as seen a little lighter from above, has 0.94, its lit against its shaded facade 0.86. Those are drawings:
 * in photographs shade is darker (a third of the light is 0.69), but a difference in exposure could reach this too.
 */
const SAME_LIGHT = 0.9;
/** Below this the difference is more than sun and shade: deep shade has an eighth of the light (0.5), the wall at 0.2 of its pixel values 0.33. */
const BEYOND_SHADE = 0.45;
/** Near black, one step of a pixel value is a large share of the colour, so nothing is taken for darker than this (a grey of about 22 of 255). */
const DARKEST = 0.2;

/** The share of the pixels left out at either end, so that a highlight, a reflection or a cast shadow on a part of the surface does not decide. */
const LEFT_OUT = 0.2;
/** No more pixels of a part than this are measured: enough for a median, and a large part takes no longer than a small one. */
const MOST_PIXELS = 20_000;

type Oklab = [lightness: number, a: number, b: number];
/** The colour of a region: how light it is, and its tint (both colour axes as shares of the lightness). */
type Measured = { region: ElementRegion; lightness: number; tint: [a: number, b: number] };

const linear = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
/** The light of each of the 256 pixel values. */
const LINEAR = Array.from({ length: 256 }, (_, value) => linear(value / 255));

/** A pixel in OKLab (Björn Ottosson, 2020; the matrices are his). */
function oklab(red: number, green: number, blue: number): Oklab {
  const [r, g, b] = [LINEAR[red] ?? 0, LINEAR[green] ?? 0, LINEAR[blue] ?? 0];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const median = (values: readonly number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** The colour most of a surface has: the median of its pixels without the brightest and the darkest. */
function surfaceColour({ data, width, height }: Pixels): Oklab {
  const step = Math.ceil((width * height) / MOST_PIXELS);
  const colours: Oklab[] = [];
  for (let i = 0; i + 2 < data.length; i += step * 3) colours.push(oklab(data.readUInt8(i), data.readUInt8(i + 1), data.readUInt8(i + 2)));
  colours.sort((a, b) => a[0] - b[0]);
  const out = Math.floor(colours.length * LEFT_OUT);
  const kept = colours.slice(out, colours.length - out);
  return [median(kept.map(([lightness]) => lightness)), median(kept.map(([, a]) => a)), median(kept.map(([, , b]) => b))];
}

async function measure(region: ElementRegion): Promise<Measured> {
  const [measured, a, b] = surfaceColour(await readPart(region.image, region.box));
  const lightness = Math.max(measured, DARKEST);
  return { region, lightness, tint: [a / lightness, b / lightness] };
}

function sameColour(one: Measured, two: Measured): boolean {
  const distance = Math.hypot(one.tint[0] - two.tint[0], one.tint[1] - two.tint[1]);
  const tolerance = Math.max(TINT_TOLERANCE, TINT_SHARE * Math.max(Math.hypot(...one.tint), Math.hypot(...two.tint)));
  return distance <= tolerance || distance * Math.min(one.lightness, two.lightness) <= VISIBLE_STEP;
}
/** The darker one's lightness as a share of the lighter one's. */
const lightShare = (one: Measured, two: Measured) => Math.min(one.lightness, two.lightness) / Math.max(one.lightness, two.lightness);
const inSameLight = (one: Measured, two: Measured) => lightShare(one, two) >= SAME_LIGHT;
const withinShade = (one: Measured, two: Measured) => lightShare(one, two) >= BEYOND_SHADE;
const oneSide = ({ region: one }: Measured, { region: two }: Measured) => one.side !== undefined && two.side !== undefined && sameName(one.side, two.side);

/** The regions unlike most others: those outside the largest set in which all agree. Of equally large sets the one with the earliest region counts, so of two regions the second departs. */
function unlikeMost(regions: readonly Measured[], agree: (one: Measured, two: Measured) => boolean): Measured[] {
  let largest: Measured[] = [];
  for (const first of regions) {
    const alike = [first];
    for (const region of regions) if (region !== first && alike.every((other) => agree(other, region))) alike.push(region);
    if (alike.length > largest.length) largest = alike;
  }
  return regions.filter((region) => !largest.includes(region));
}

/** Whether the sun shines on a side: undefined while the sun or where the side faces is not known, and under an overcast sky. */
function isSunlit(name: string | undefined, { sun, sides }: SunAndSides): boolean | undefined {
  const side = sides?.sides.find((known) => name !== undefined && sameName(known.name, name));
  return sun && side && sun.light !== "overcast" ? apart(sun.direction, side.faces) < 90 : undefined;
}

const lightestFirst = (one: Measured, two: Measured) => two.lightness - one.lightness;
const without = (regions: readonly Measured[], left: readonly Measured[]) => regions.filter((region) => !left.includes(region));

/** The regions far beyond sun and shade from most others. In a tie those speak last that are lighter than the darkest of their side in shade. */
function farFromMost(regions: readonly Measured[], against: SunAndSides): Measured[] {
  const doubtful = regions.filter((one) => isSunlit(one.region.side, against) === false
    && regions.some((two) => oneSide(one, two) && two.lightness < one.lightness && !inSameLight(one, two)));
  return unlikeMost([...without(regions, doubtful), ...doubtful], withinShade);
}

/** The regions of one side that are right, the one to judge all others by first; none while most others speak against the whole side. */
function rightOnes(ofOneSide: readonly Measured[], all: readonly Measured[], against: SunAndSides): Measured[] {
  const sunlit = isSunlit(ofOneSide[0]?.region.side, against);
  const standing = sunlit ? ofOneSide : without(ofOneSide, farFromMost(all, against));
  if (sunlit === undefined) return without(standing, unlikeMost(standing, inSameLight));
  const right = [...standing].sort(lightestFirst).at(sunlit ? 0 : -1);
  return right ? [right, ...ofOneSide.filter((region) => region !== right && inSameLight(right, region))] : [];
}

/**
 * The regions in the wrong light: beside another one of their side, or far beyond sun and shade. A side in the sun
 * is judged first, by its lightest region; then a side in shade, by its darkest, unless that is far too dark for most
 * others; then one of which the sun says nothing, by most of its regions. What departs has no say in what follows.
 */
function wrongInLight(measured: readonly Measured[], against: SunAndSides): { onOneSide: Measured[]; tooFar: Measured[] } {
  const onOneSide: Measured[] = [], tooFar: Measured[] = [];
  let left = [...measured];
  const order = (region: Measured) => [true, false, undefined].indexOf(isSunlit(region.region.side, against));
  for (const region of [...measured].sort((one, two) => order(one) - order(two) || lightestFirst(one, two))) {
    if (!left.includes(region)) continue;
    const ofOneSide = left.filter((other) => other === region || oneSide(region, other));
    const alone = ofOneSide.length === 1;
    if (alone && !isSunlit(region.region.side, against)) continue;
    const right = rightOnes(ofOneSide, left, against), judge = right[0];
    if (!judge) continue;
    const wrong = without(ofOneSide, right);
    // Alone on its side, the sun only confirms that a region is not too light.
    const far = without(left, ofOneSide).filter((other) => !withinShade(judge, other) && (!alone || other.lightness < judge.lightness));
    onOneSide.push(...wrong);
    tooFar.push(...far);
    left = without(left, [...wrong, ...far]);
  }
  tooFar.push(...unlikeMost(left, withinShade));
  return { onOneSide, tooFar };
}

const pairs = (regions: readonly Measured[]) => regions.flatMap((one, i) => regions.slice(i + 1).map((two) => [one, two] as const));
const mismatch = (kind: ElementDifference["kind"], departing: readonly Measured[]): ElementDifference[] =>
  departing.length ? [{ kind, mismatch: true, departs: [...new Set(departing.map(({ region }) => region.view))] }] : [];

/**
 * Compare one element across the renders that show it, at least two. The accepted render is given first: of
 * two that differ, the second departs. All have to be made in the same light. With their sun and the
 * sides of the building, the sun says which view of a side has the wrong light.
 */
export async function compareElement(regions: readonly ElementRegion[], against: SunAndSides = { sun: null, sides: null }): Promise<ElementComparison> {
  if (regions.length < 2) throw new Error("An element is compared between at least two renders: give another one that shows it.");
  const measured = await Promise.all(regions.map(measure));

  const { onOneSide, tooFar } = wrongInLight(measured, against);
  const onlyLight = pairs(without(measured, onOneSide)).some(([one, two]) => !oneSide(one, two) && !inSameLight(one, two));

  const differences: ElementDifference[] = [
    ...mismatch("colour", unlikeMost(measured, sameColour)),
    ...mismatch("sunlight", measured.filter((region) => onOneSide.includes(region))),
    ...(tooFar.length ? mismatch("lightness", measured.filter((region) => tooFar.includes(region))) : onlyLight ? [{ kind: "lightness" as const, mismatch: false, departs: [] }] : []),
  ];
  return { matches: differences.every((difference) => !difference.mismatch), differences };
}
