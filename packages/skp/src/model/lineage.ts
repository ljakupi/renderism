// Where the triangles of the reader's meshes come from: the face of the file, and the normals that
// SketchUp's smooth edges give its corners. The reader has normals of its own, but where two faces meet at
// a hard edge it can give their shared corner one normal for both.
import type { Definition, SkpModel } from "openskp";
import { faceFinder, facingOf, keyOf, type Corners } from "./faces.ts";

type Vector = [number, number, number];
/** The normal of a face at one of its corners, at length 1. Equal keys are equal normals. */
export type CornerNormal = { key: string; normal: Vector };
export type TriangleSource = {
  /** Its face, by its number among all faces of the file. */
  face: number;
  /** The normal at each corner. */
  normals: [CornerNormal, CornerNormal, CornerNormal];
  /** The reader wound it against its face: a splinter, where the outline of the face touches itself. */
  turned: boolean;
};
/**
 * Where a triangle comes from, by its corners in the reader's mesh as the front of its face shows them, the
 * place of its material among those of the file, and its side; null when it has no surface.
 */
export type Lineage = (corners: Corners, material: number, back: boolean) => TriangleSource | null;

/**
 * A triangle lower than this is a line: a thousandth of a millimetre for a longest edge of a metre, and
 * about twice the step between two numbers of the reader at the distance of the triangle.
 */
const minHeight = (longest: number, corners: Corners) => Math.max(1e-6 * longest, 2e-7 * Math.max(...corners.flat().map(Math.abs)));

/** Everything that has faces, in the order in which a scene numbers them: what is drawn outside any group first. */
export const definitionsOf = (model: SkpModel): Definition[] => [model.root, ...model.definitions.values()];

/** The lineage of each definition. The faces are numbered through the file, in the order of `definitionsOf`. */
export function lineages(model: SkpModel): (definition: Definition) => Lineage {
  const firstFace = new Map<Definition, number>();
  let count = 0;
  for (const definition of definitionsOf(model)) {
    firstFace.set(definition, count);
    count += definition.faces.length;
  }
  const known = new Map<Definition, Lineage>();
  return (definition) => {
    const lineage = known.get(definition) ?? lineageOf(model, definition, firstFace.get(definition) ?? 0);
    known.set(definition, lineage);
    return lineage;
  };
}

function lineageOf({ materials }: SkpModel, definition: Definition, firstFace: number): Lineage {
  const find = faceFinder(definition);
  const normalAt = cornerNormals(definition);
  return (corners, material, back) => {
    const facing = facingOf(corners);
    const longest = Math.max(...corners.map((corner, i) => Math.hypot(...corner.map((value, axis) => value - corners[(i + 1) % 3]![axis]!))));
    if (Math.hypot(...facing) <= minHeight(longest, corners) * longest) return null;
    const face = find(corners, { back, material: materials[material]?.id ?? null });
    if (!face) throw new Error(`a triangle of "${definition.name}" belongs to none of its faces`);
    const normal = (corner: Vector) => normalAt(face.vertices.get(keyOf(...corner)), face.index);
    return { face: firstFace + face.index, normals: [normal(corners[0]), normal(corners[1]), normal(corners[2])], turned: dot([facing[0], -facing[2], facing[1]], face.normal) < 0 };
  };
}

/**
 * The normal of a face at one of its vertices: the face's own, or the average of the faces round the vertex
 * that smooth edges join to it. An edge joins two faces that are less than a right angle apart, as in the
 * reader; beyond that one of them is most likely turned over, and their average would mean nothing.
 */
function cornerNormals(definition: Definition): (vertex: number | undefined, face: number) => CornerNormal {
  const own = definition.faces.map((face) => unit(face.normal));
  const groups = new Groups();
  const corner = (vertex: number, face: number) => `${vertex}:${face}`;
  for (const [edge, faces] of facesAtSmoothEdges(definition)) {
    const [a, b] = faces;
    if (a === undefined || b === undefined || faces.length > 2 || dot(own[a]!, own[b]!) <= 0) continue;
    for (const vertex of [edge.v1Id, edge.v2Id]) groups.join(corner(vertex, a), corner(vertex, b));
  }
  const sums = new Map<string, Vector>();
  for (const key of groups.members()) {
    const normal = own[Number(key.slice(key.indexOf(":") + 1))]!;
    const sum = sums.get(groups.of(key)) ?? [0, 0, 0];
    sums.set(groups.of(key), [sum[0] + normal[0], sum[1] + normal[1], sum[2] + normal[2]]);
  }
  return (vertex, face) => {
    const group = vertex === undefined ? undefined : groups.find(corner(vertex, face));
    const sum = group === undefined ? undefined : sums.get(group);
    return group !== undefined && sum ? { key: group, normal: unit(sum) } : { key: `face ${face}`, normal: own[face]! };
  };
}

/** The smooth edges, each with the faces on it that are not hidden. */
function facesAtSmoothEdges(definition: Definition): Map<Definition["edges"][number], number[]> {
  const smooth = new Map(definition.edges.filter((edge) => edge.smooth).map((edge) => [edge.id, edge]));
  const faces = new Map<Definition["edges"][number], number[]>();
  if (smooth.size === 0) return faces;
  for (const [index, face] of definition.faces.entries()) {
    if (face.hidden) continue;
    for (const id of new Set(face.loops.flat().map(({ edgeId }) => edgeId))) {
      const edge = smooth.get(id);
      if (edge) faces.set(edge, [...(faces.get(edge) ?? []), index]);
    }
  }
  return faces;
}

/** Sets of keys that are joined two at a time (union-find). */
class Groups {
  readonly #parent = new Map<string, string>();

  members = () => this.#parent.keys();

  /** What stands for the set that `key` is in; not there when it was never joined. */
  find = (key: string): string | undefined => (this.#parent.has(key) ? this.of(key) : undefined);

  of(key: string): string {
    let root = key;
    for (let next = this.#parent.get(root); next !== undefined && next !== root; next = this.#parent.get(root)) root = next;
    this.#parent.set(key, root);
    return root;
  }

  join(a: string, b: string) {
    const [left, right] = [this.of(a), this.of(b)];
    this.#parent.set(left, right);
    this.#parent.set(right, right);
  }
}

const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The vector at length 1; straight up when it has no length. */
function unit([x, y, z]: Vector): Vector {
  const length = Math.hypot(x, y, z);
  return length > 0 && Number.isFinite(length) ? [x / length, y / length, z / length] : [0, 0, 1];
}
