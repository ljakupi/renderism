// How large the model is where it stands.
import type { Occurrence } from "@renderism/scene";
import type { MeshBuilder } from "../model/mesh.ts";
import { times } from "../model/site.ts";
import { visibleOccurrences } from "./visible.ts";

type Point = [number, number, number];

/** The box round everything that is not hidden, as its lowest and highest corner in metres; null when there is nothing. */
export function placedBounds(occurrences: Occurrence[], meshes: MeshBuilder[]): [Point, Point] | null {
  const low: Point = [Infinity, Infinity, Infinity];
  const high: Point = [-Infinity, -Infinity, -Infinity];
  const visible = new Set(visibleOccurrences(occurrences));
  const placed: number[][] = [];
  for (const occurrence of occurrences) {
    const within = occurrence.parent === null ? undefined : placed[occurrence.parent];
    const matrix = within ? times(within, occurrence.matrix) : occurrence.matrix;
    placed.push(matrix);
    const positions = occurrence.mesh === null || !visible.has(occurrence) ? [] : (meshes[occurrence.mesh]?.positions ?? []);
    for (let at = 0; at < positions.length; at += 3) {
      for (const axis of [0, 1, 2] as const) {
        const row = axis * 4;
        const value = matrix[row]! * positions[at]! + matrix[row + 1]! * positions[at + 1]! + matrix[row + 2]! * positions[at + 2]! + matrix[row + 3]!;
        if (value < low[axis]) low[axis] = value;
        if (value > high[axis]) high[axis] = value;
      }
    }
  }
  return low[0] <= high[0] ? [low, high] : null;
}
