// Whether a model has any site context, told from its geometry: names say too little. Walls give the
// buildings: where tall upright faces close round a footprint, as seen from above. A building that
// stands apart from another, and not within its walls, is a neighbour; a surface that lies round a building is ground.
import type { Matrix, ModelMesh, ModelObject, SiteContext } from "./format.ts";

/** The grid that walls are drawn into, seen from above, in metres. */
const CELL_M = 1;
/** Upright faces at one place that span less are fences, hedges and furniture; a low storey spans this. */
const WALL_HEIGHT_M = 2.2;
/** The footprint of a small garage, in cells, and how much of the rectangle round it a building fills; the crossed pictures of a tree fill less. */
const MIN_FOOTPRINT = 15;
const MIN_FILLED = 0.4;
/** Longer faces and wider footprints are no building: backdrops, skies, a stray line far away. */
const MAX_WALL_M = 1000;
/** How far from the walls ground is looked for, beyond plinths, rims and most terraces. */
const REACH_M = 5;
/** How far below the foot of the walls ground may lie, on a slope. */
const MAX_DROP_M = 10;
/** A surface above a place that comes this near the top of the walls, or lies over it, is a roof. */
const ROOF_M = 0.5;
/** The places round a building, on each of its sides, where ground is looked for; at half of all places it counts. */
const PLACES_PER_SIDE = 12;
/** The largest buildings ground is looked for at: the one it was drawn for is among them. */
const MAX_CHECKED = 4;

type Corners = [x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number];
/** A footprint on the grid: its place, its size, and which of its cells are in it. `enclosed`: it stands within the walls of a larger one, as a house behind a garden wall does. */
type Building = { x: number; y: number; width: number; depth: number; cells: Uint8Array; area: number; bottom: number; top: number; enclosed: boolean };

export function siteContext(objects: ModelObject[], meshes: ModelMesh[], data: Buffer): SiteContext {
  const walls = new Walls();
  eachTriangle(objects, meshes, data, (corners, slope) => slope < 0.1 && walls.add(corners));
  const buildings = walls.buildings();

  const rings = buildings.slice(0, MAX_CHECKED).map((building) => ({ ...building, places: placesRound(building) }));
  if (rings.length) {
    eachTriangle(objects, meshes, data, (corners, slope) => {
      if (slope < 0.1) return;
      for (const { places, bottom, top } of rings) {
        for (const place of places) {
          const height = heightAt(corners, place);
          if (height === null) continue;
          if (height > top - ROOF_M) place.roofed = true;
          if (height >= bottom - MAX_DROP_M && height <= top) place.covered = true;
        }
      }
    });
  }
  return {
    // Inside a larger building the surface round a lift shaft is a floor, with a roof over it; a garden is open.
    ground: rings.some(({ places, enclosed }) => places.filter(({ covered, roofed }) => covered && !(enclosed && roofed)).length >= places.length / 2),
    neighbours: buildings.filter(({ enclosed }) => !enclosed).length > 1,
  };
}

/** Calls `visit` for every triangle placed in the model, in metres; `slope` is 0 for an upright one and 1 for a flat one. */
function eachTriangle(objects: ModelObject[], meshes: ModelMesh[], data: Buffer, visit: (corners: Corners, slope: number) => void) {
  const placed: Matrix[] = [];
  const corners: Corners = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const object of objects) {
    const within = object.parent === null ? undefined : placed[object.parent];
    const matrix = within ? times(within, object.matrix) : object.matrix;
    placed.push(matrix);
    const mesh = object.mesh === null ? undefined : meshes[object.mesh];
    if (!mesh) continue;
    const points = placedPoints(new Float32Array(data.buffer, data.byteOffset + mesh.offset, mesh.vertices * 3), matrix);
    // After x, y, z and u, v of every vertex (format.ts).
    const indices = new Uint32Array(data.buffer, data.byteOffset + mesh.offset + mesh.vertices * 20, mesh.triangles * 3);
    for (let i = 0; i < indices.length; i += 3) {
      for (let corner = 0; corner < 3; corner++) {
        for (let axis = 0; axis < 3; axis++) corners[corner * 3 + axis] = points[indices[i + corner]! * 3 + axis]!;
      }
      const [x0, y0, z0, x1, y1, z1, x2, y2, z2] = corners;
      const [ax, ay, az, bx, by, bz] = [x1 - x0, y1 - y0, z1 - z0, x2 - x0, y2 - y0, z2 - z0];
      const [nx, ny, nz] = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
      const size = Math.hypot(nx, ny, nz);
      if (size > 0) visit(corners, Math.abs(nz) / size);
    }
  }
}

function times(a: Matrix, b: Matrix): Matrix {
  return a.map((_, i) => {
    const [row, column] = [i - (i % 4), i % 4];
    return a[row]! * b[column]! + a[row + 1]! * b[column + 4]! + a[row + 2]! * b[column + 8]! + a[row + 3]! * b[column + 12]!;
  });
}

function placedPoints(points: Float32Array, m: Matrix): Float64Array {
  const placed = new Float64Array(points.length);
  for (let i = 0; i < points.length; i += 3) {
    const [x, y, z] = [points[i]!, points[i + 1]!, points[i + 2]!];
    for (let row = 0; row < 3; row++) placed[i + row] = m[row * 4]! * x + m[row * 4 + 1]! * y + m[row * 4 + 2]! * z + m[row * 4 + 3]!;
  }
  return placed;
}

/** The upright faces of a model as seen from above: lines on a grid, with how far up and down they go at each place. */
class Walls {
  private readonly cells = new Map<number, { x: number; y: number; bottom: number; top: number }>();

  add([x0, y0, z0, x1, y1, z1, x2, y2, z2]: Corners) {
    const bottom = Math.min(z0, z1, z2);
    const top = Math.max(z0, z1, z2);
    // From above an upright triangle is a line: the longest of its three sides.
    const [from, to] = ([[x0, y0, x1, y1], [x1, y1, x2, y2], [x2, y2, x0, y0]] as const)
      .map(([ax, ay, bx, by]) => [[ax, ay], [bx, by]] as const)
      .reduce((longest, side) => (length(side) > length(longest) ? side : longest));
    const steps = Math.ceil(length([from, to]) / (CELL_M / 2));
    if (!(steps <= MAX_WALL_M / (CELL_M / 2))) return;
    for (let step = 0; step <= steps; step++) {
      const along = steps ? step / steps : 0;
      const x = Math.floor((from[0] + (to[0] - from[0]) * along) / CELL_M);
      const y = Math.floor((from[1] + (to[1] - from[1]) * along) / CELL_M);
      const cell = this.cells.get(key(x, y));
      if (!cell) this.cells.set(key(x, y), { x, y, bottom, top });
      else {
        cell.bottom = Math.min(cell.bottom, bottom);
        cell.top = Math.max(cell.top, top);
      }
    }
  }

  /** The buildings the walls stand for, the one with the largest footprint first. */
  buildings(): Building[] {
    const tall = new Map([...this.cells].filter(([, { bottom, top }]) => top - bottom >= WALL_HEIGHT_M));
    const buildings: Building[] = [];
    for (const [first, cell] of tall) {
      tall.delete(first);
      // Walls up to two cells from each other belong together: an opening is no gap between buildings.
      const group = [cell];
      for (const { x, y } of group) {
        for (let dx = -3; dx <= 3; dx++) {
          for (let dy = -3; dy <= 3; dy++) {
            const near = tall.get(key(x + dx, y + dy));
            if (near && tall.delete(key(x + dx, y + dy))) group.push(near);
          }
        }
      }
      const building = footprint(group);
      if (building) buildings.push(building);
    }
    buildings.sort((a, b) => b.area - a.area);
    return buildings.map((building, i) => ({ ...building, enclosed: buildings.slice(0, i).some((larger) => isInside(building, larger)) }));
  }
}

const length = ([[ax, ay], [bx, by]]: readonly [readonly [number, number], readonly [number, number]]) => Math.hypot(bx - ax, by - ay);
/** One number for a cell, as long as it is less than 2^25 cells from the origin. */
const key = (x: number, y: number) => x * 2 ** 26 + y;

/** The ground plan that walls close round, or null when it is not one of a building. */
function footprint(walls: { x: number; y: number; bottom: number; top: number }[]): Building | null {
  const bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, bottom: Infinity, top: -Infinity };
  for (const { x, y, bottom, top } of walls) {
    bounds.x0 = Math.min(bounds.x0, x);
    bounds.y0 = Math.min(bounds.y0, y);
    bounds.x1 = Math.max(bounds.x1, x);
    bounds.y1 = Math.max(bounds.y1, y);
    bounds.bottom = Math.min(bounds.bottom, bottom);
    bounds.top = Math.max(bounds.top, top);
  }
  // Two cells of margin, so that the outside goes all the way round.
  const [x, y, width, depth] = [bounds.x0 - 2, bounds.y0 - 2, bounds.x1 - bounds.x0 + 5, bounds.y1 - bounds.y0 + 5];
  if (width > MAX_WALL_M || depth > MAX_WALL_M) return null;

  // Walls are made a cell thicker to all sides, which closes openings; the outside then comes a cell back in.
  const thick = new Uint8Array(width * depth);
  for (const wall of walls) {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) thick[(wall.y - y + dy) * width + wall.x - x + dx] = 1;
  }
  const outside = new Uint8Array(width * depth);
  outside[0] = 1;
  const reached = [0];
  for (const at of reached) {
    for (const next of [at % width > 0 ? at - 1 : -1, at % width < width - 1 ? at + 1 : -1, at - width, at + width]) {
      if (next < 0 || next >= outside.length || outside[next] || thick[next]) continue;
      outside[next] = 1;
      reached.push(next);
    }
  }
  const cells = new Uint8Array(width * depth);
  let area = 0;
  for (let row = 1; row < depth - 1; row++) {
    for (let column = 1; column < width - 1; column++) {
      const at = row * width + column;
      const nearOutside = [-width - 1, -width, -width + 1, -1, 0, 1, width - 1, width, width + 1].some((step) => outside[at + step]);
      if (!nearOutside) area += cells[at] = 1;
    }
  }
  const isBuilding = area >= MIN_FOOTPRINT && area >= MIN_FILLED * (width - 4) * (depth - 4);
  return isBuilding ? { x, y, width, depth, cells, area, bottom: bounds.bottom, top: bounds.top, enclosed: false } : null;
}

/** Whether the middle of a footprint lies in another. */
function isInside(building: Building, larger: Building): boolean {
  const column = building.x + Math.floor(building.width / 2) - larger.x;
  const row = building.y + Math.floor(building.depth / 2) - larger.y;
  return column >= 0 && row >= 0 && column < larger.width && row < larger.depth && larger.cells[row * larger.width + column] === 1;
}

type Place = { x: number; y: number; covered: boolean; roofed: boolean };

/** Places all round the rectangle of a building, REACH_M from its walls. */
function placesRound({ x, y, width, depth }: Building): Place[] {
  const [left, right] = [(x + 2) * CELL_M - REACH_M, (x + width - 2) * CELL_M + REACH_M];
  const [front, back] = [(y + 2) * CELL_M - REACH_M, (y + depth - 2) * CELL_M + REACH_M];
  return Array.from({ length: PLACES_PER_SIDE }, (_, i) => i / PLACES_PER_SIDE).flatMap((part) => [
    { x: left + (right - left) * part, y: front, covered: false, roofed: false },
    { x: right, y: front + (back - front) * part, covered: false, roofed: false },
    { x: right - (right - left) * part, y: back, covered: false, roofed: false },
    { x: left, y: back - (back - front) * part, covered: false, roofed: false },
  ]);
}

/** The height at which a triangle that is not upright passes over or under a place; null when it does not. */
function heightAt([x0, y0, z0, x1, y1, z1, x2, y2, z2]: Corners, { x, y }: Place): number | null {
  if ((x < x0 && x < x1 && x < x2) || (x > x0 && x > x1 && x > x2) || (y < y0 && y < y1 && y < y2) || (y > y0 && y > y1 && y > y2)) return null;
  const whole = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
  const b = ((x - x0) * (y2 - y0) - (x2 - x0) * (y - y0)) / whole;
  const c = ((x1 - x0) * (y - y0) - (x - x0) * (y1 - y0)) / whole;
  if (b < 0 || c < 0 || b + c > 1) return null;
  return z0 + b * (z1 - z0) + c * (z2 - z0);
}
