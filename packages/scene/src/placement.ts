// Where the parts of a scene stand in the model: how far a placed mesh reaches, which placements squash
// their part flat, and how the architect can find such a part.
import { type Finding, hold } from "./findings.ts";
import type { Occurrence } from "./schema.ts";

/** A box along the axes, in metres: its lowest x, y and z, then its highest. */
export type Box = [number, number, number, number, number, number];

/** Below this a placement squashes its part flat. */
const SINGULAR_DETERMINANT = 1e-12;

/** The product of two row-major 4 × 4 matrices: `a` applied after `b`. */
export function multiply(a: number[], b: number[]): number[] {
  const out = new Array<number>(16);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += (a[r * 4 + k] ?? 0) * (b[k * 4 + c] ?? 0);
      out[r * 4 + c] = sum;
    }
  }
  return out;
}

/** The determinant of a row-major 4 × 4 matrix, by its 2 × 2 minors. */
function determinant(m: number[]): number {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0, j = 0, k = 0, l = 0, mm = 0, n = 0, o = 0, p = 0] = m;
  const s0 = a * f - e * b, s1 = a * g - e * c, s2 = a * h - e * d, s3 = b * g - f * c, s4 = b * h - f * d, s5 = c * h - g * d;
  const c5 = k * p - o * l, c4 = j * p - n * l, c3 = j * o - n * k, c2 = i * p - mm * l, c1 = i * o - mm * k, c0 = i * n - mm * j;
  return s0 * c5 - s1 * c4 + s2 * c3 + s3 * c2 - s4 * c1 + s5 * c0;
}

/** Gives each point of a mesh where `matrix` puts it. The matrix is taken apart once, not for every vertex. */
export function pointPlacer(matrix: number[]): (x: number, y: number, z: number) => [number, number, number] {
  const [a = 0, b = 0, c = 0, tx = 0, d = 0, e = 0, f = 0, ty = 0, g = 0, h = 0, i = 0, tz = 0] = matrix;
  return (x, y, z) => [a * x + b * y + c * z + tx, d * x + e * y + f * z + ty, g * x + h * y + i * z + tz];
}

/**
 * The box round `box` where `matrix` puts it. It adds in the order `pointPlacer` does, so that rounding
 * cannot leave a placed point outside the box of its mesh.
 */
export function placeBox(matrix: number[], [x0, y0, z0, x1, y1, z1]: Box): Box {
  const [a = 0, b = 0, c = 0, tx = 0, d = 0, e = 0, f = 0, ty = 0, g = 0, h = 0, i = 0, tz = 0] = matrix;
  const { min, max } = Math;
  return [
    min(a * x0, a * x1) + min(b * y0, b * y1) + min(c * z0, c * z1) + tx,
    min(d * x0, d * x1) + min(e * y0, e * y1) + min(f * z0, f * z1) + ty,
    min(g * x0, g * x1) + min(h * y0, h * y1) + min(i * z0, i * z1) + tz,
    max(a * x0, a * x1) + max(b * y0, b * y1) + max(c * z0, c * z1) + tx,
    max(d * x0, d * x1) + max(e * y0, e * y1) + max(f * z0, f * z1) + ty,
    max(g * x0, g * x1) + max(h * y0, h * y1) + max(i * z0, i * z1) + tz,
  ];
}

const around = (a: Box, b: Box): Box => [
  Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]),
  Math.max(a[3], b[3]), Math.max(a[4], b[4]), Math.max(a[5], b[5]),
];

/**
 * A hold for every occurrence whose matrix squashes flat something that would be drawn: its own mesh or
 * one beneath it. An empty group squashed flat hides nothing. The other occurrences are not touched.
 * `meshBoxes` holds, per occurrence, the box round its own mesh in the model; undefined without a mesh.
 */
export function placementFindings(occurrences: Occurrence[], meshBoxes: (Box | undefined)[]): Finding[] {
  const drawn = [...meshBoxes];
  // A parent comes before its children, so walking backwards reaches every child before its parent.
  for (let i = occurrences.length - 1; i >= 0; i--) {
    const parent = occurrences[i]?.parent ?? null;
    const box = drawn[i];
    if (!box || parent === null) continue;
    const others = drawn[parent];
    drawn[parent] = others ? around(others, box) : box;
  }
  const squashed = occurrences.flatMap((o, i) => (drawn[i] && Math.abs(determinant(o.matrix)) < SINGULAR_DETERMINANT ? [i] : []));
  if (!squashed.length) return [];
  const nameInModel = namesInModel(occurrences, drawn);
  return squashed.map((i) => {
    const name = nameInModel(i);
    return hold(
      "singular-transform",
      `${name} is scaled to nothing in the model, so it cannot be drawn.`,
      `In the model, give ${name} its size back (or delete it if it is not needed), save, and add the file again.`,
    );
  });
}

/**
 * How the architect can find an occurrence in the model: its name; where another shares it, the groups
 * it sits in (“Stair” in “South wing”); where those are the same too, where it stands, and the number
 * the file gives it: hard to look up, but it differs also for two parts at one place.
 * What is shared is counted once for all of them, so naming many parts takes no longer for each.
 */
function namesInModel(occurrences: Occurrence[], boxes: (Box | undefined)[]): (index: number) => string {
  const chains: string[] = []; // “South wing” › “Stair”
  // Chains are compared by number: comparing the texts would read a deep one again at every level.
  const chainIds: number[] = [];
  const known = new Map<string, number>();
  for (const { name, parent } of occurrences) {
    const key = `${parent === null ? "" : chainIds[parent]}/${name}`;
    const id = known.get(key) ?? known.size;
    known.set(key, id);
    chainIds.push(id);
    chains.push(parent === null ? `“${name}”` : `${chains[parent]} › “${name}”`);
  }
  const sameName = tally(occurrences.map((o) => o.name));
  const sameChain = tally(chainIds);

  return (index) => {
    const { name = "", parent = null, sourcePath = "" } = occurrences[index] ?? {};
    const quoted = `“${name}”`;
    if (!isShared(sameName, name)) return quoted;
    const where = parent === null ? quoted : `${quoted} in ${chains[parent]}`;
    const box = boxes[index];
    if (!box || !isShared(sameChain, chainIds[index])) return where;
    return `${where} (at ${middleOf(box)}, number ${sourcePath} in the file)`;
  };
}

function tally<T>(values: T[]): Map<T, number> {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

const isShared = <T>(counts: Map<T, number>, value: T | undefined) => value !== undefined && (counts.get(value) ?? 0) > 1;

/** The middle of a box to the centimetre. */
function middleOf(box: Box): string {
  const middle = (low: number, high: number) => Math.round(((low + high) / 2) * 100) / 100 || 0; // never -0
  return `x ${middle(box[0], box[3])} m, y ${middle(box[1], box[4])} m, z ${middle(box[2], box[5])} m`;
}
