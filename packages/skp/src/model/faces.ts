// Which face of the file a triangle of the reader's mesh is part of. The reader gives a mesh per material,
// without the faces its triangles come from.
import type { Definition } from "openskp";
import { METRES_PER_INCH } from "./cameras.ts";

type Point = [number, number, number];
/** A position of the reader's mesh (metres, y up) as text. A vertex of the file gives the same text as its copy in the mesh. */
export const keyOf = (x: number, y: number, z: number) => `${Math.fround(x)},${Math.fround(y)},${Math.fround(z)}`;
const keyOfVertex = ({ x, y, z }: { x: number; y: number; z: number }) => keyOf(x * METRES_PER_INCH, z * METRES_PER_INCH, -y * METRES_PER_INCH);

export type FoundFace = {
  /** Its place in the definition's list of faces. */
  index: number;
  /** The tag it carries itself, or "" when it has none. */
  tag: string;
  normal: Point;
  /** The file's number of the material on its front and on its back; null where it has no paint of its own. */
  paint: [number | null, number | null];
  edges: [Point, Point][];
  /** The vertices of its outline, each by its position in the reader's mesh. */
  vertices: Map<string, number>;
};
export type Corners = [Point, Point, Point];
/** What the reader gives a triangle: its side of the face, and the file's number of its material, or null for no paint. */
export type Painted = { back: boolean; material: number | null };

/**
 * Finds the face a triangle is part of, from the triangle's corners in the reader's mesh, which are in the
 * order in which the front of the face shows them.
 */
export function faceFinder(definition: Definition): (corners: Corners, painted?: Painted) => FoundFace | undefined {
  const vertices = new Map(definition.vertices.map((vertex) => [vertex.id, vertex]));
  const edges = new Map(definition.edges.map((edge) => [edge.id, edge]));
  const facesAt = new Map<string, Set<FoundFace>>();
  for (const [index, face] of definition.faces.entries()) {
    if (face.hidden) continue;
    const found: FoundFace = { index, tag: face.layer ?? "", normal: face.normal, paint: [face.materialId, face.backMaterialId], edges: [], vertices: new Map() };
    for (const { edgeId } of face.loops.flat()) {
      const edge = edges.get(edgeId);
      const ends = [edge && vertices.get(edge.v1Id), edge && vertices.get(edge.v2Id)] as const;
      if (!ends[0] || !ends[1]) continue;
      found.edges.push([[ends[0].x, ends[0].y, ends[0].z], [ends[1].x, ends[1].y, ends[1].z]]);
      for (const end of [ends[0], ends[1]]) {
        const key = keyOfVertex(end);
        found.vertices.set(key, end.id);
        facesAt.set(key, (facesAt.get(key) ?? new Set()).add(found));
      }
    }
  }
  return (corners, painted) => {
    const [first, second, third] = corners.map((corner) => facesAt.get(keyOf(...corner)) ?? new Set<FoundFace>());
    const candidates = [...first!].filter((face) => second!.has(face) && third!.has(face));
    if (candidates.length <= 1) return candidates[0];
    // A face and one in its opening share corners, but only one has the triangle's middle.
    const middle = [0, 1, 2].map((i) => corners.reduce((sum, corner) => sum + corner[i]!, 0) / 3 / METRES_PER_INCH);
    const inside = narrowed(candidates, (face) => contains(face, [middle[0]!, -middle[2]!, middle[1]!]));
    // Faces drawn twice in one place all have it: back to back, or with other paint.
    const facing = facingOf(corners);
    const alike = narrowed(inside, ({ normal: [x, y, z] }) => x * facing[0] - y * facing[2] + z * facing[1] > 0);
    return (painted ? narrowed(alike, ({ paint }) => paint[painted.back ? 1 : 0] === painted.material) : alike)[0];
  };
}

/** Those that pass, or all of them when none does. */
function narrowed(faces: FoundFace[], passes: (face: FoundFace) => boolean): FoundFace[] {
  const passing = faces.filter(passes);
  return passing.length ? passing : faces;
}

/** The direction a triangle faces; as long as twice its area. */
export function facingOf([a, b, c]: Corners): Point {
  const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]] as [Point, Point];
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
}

/** Whether a point in the plane of a face is on the face: a line from it crosses the outline an odd number of times. */
function contains({ normal, edges }: FoundFace, point: Point): boolean {
  const steepest = normal.map(Math.abs).reduce((best, size, i, all) => (size > all[best]! ? i : best), 0);
  const [u, v] = [0, 1, 2].filter((axis) => axis !== steepest) as [number, number];
  const crossings = edges.filter(([a, b]) =>
    a[v]! > point[v]! !== b[v]! > point[v]! && point[u]! < a[u]! + ((point[v]! - a[v]!) / (b[v]! - a[v]!)) * (b[u]! - a[u]!));
  return crossings.length % 2 === 1;
}
