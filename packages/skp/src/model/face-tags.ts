// Which tag a triangle of the reader's mesh is on. The reader gives a mesh per material, without the
// faces its triangles come from; what is drawn outside any group is split by tag here, so that a tag can
// be switched off.
import type { Definition } from "openskp";
import { METRES_PER_INCH } from "./cameras.ts";

type Point = [number, number, number];
/** A position of the reader's mesh (metres, y up) as text. A vertex of the file gives the same text as its copy in the mesh. */
const keyOf = (x: number, y: number, z: number) => `${Math.fround(x)},${Math.fround(y)},${Math.fround(z)}`;
const keyOfVertex = ({ x, y, z }: { x: number; y: number; z: number }) => keyOf(x * METRES_PER_INCH, z * METRES_PER_INCH, -y * METRES_PER_INCH);

type TaggedFace = { tag: string; normal: Point; edges: [Point, Point][] };

/** Finds the tag of the face a triangle is part of, from the triangle's corners in the reader's mesh. */
export function faceTagFinder(definition: Definition, untagged: string): (corners: [Point, Point, Point]) => string {
  const vertices = new Map(definition.vertices.map((vertex) => [vertex.id, vertex]));
  const edges = new Map(definition.edges.map((edge) => [edge.id, edge]));
  const facesAt = new Map<string, Set<TaggedFace>>();
  for (const face of definition.faces) {
    if (face.hidden) continue;
    const tagged: TaggedFace = { tag: face.layer || untagged, normal: face.normal, edges: [] };
    for (const { edgeId } of face.loops.flat()) {
      const edge = edges.get(edgeId);
      const ends = [edge && vertices.get(edge.v1Id), edge && vertices.get(edge.v2Id)] as const;
      if (!ends[0] || !ends[1]) continue;
      tagged.edges.push([[ends[0].x, ends[0].y, ends[0].z], [ends[1].x, ends[1].y, ends[1].z]]);
      for (const end of [ends[0], ends[1]]) {
        const key = keyOfVertex(end);
        facesAt.set(key, (facesAt.get(key) ?? new Set()).add(tagged));
      }
    }
  }
  return (corners) => {
    const [first, second, third] = corners.map((corner) => facesAt.get(keyOf(...corner)) ?? new Set<TaggedFace>());
    const candidates = [...first!].filter((face) => second!.has(face) && third!.has(face));
    if (new Set(candidates.map((face) => face.tag)).size > 1) {
      // A face and one in its opening share corners. Faces do not overlap, so only one has the triangle's middle.
      const middle = [0, 1, 2].map((i) => corners.reduce((sum, corner) => sum + corner[i]!, 0) / 3 / METRES_PER_INCH);
      const inside = candidates.find((face) => contains(face, [middle[0]!, -middle[2]!, middle[1]!]));
      if (inside) return inside.tag;
    }
    return candidates[0]?.tag ?? untagged;
  };
}

/** Whether a point in the plane of a face is on the face: a line from it crosses the outline an odd number of times. */
function contains({ normal, edges }: TaggedFace, point: Point): boolean {
  const steepest = normal.map(Math.abs).reduce((best, size, i, all) => (size > all[best]! ? i : best), 0);
  const [u, v] = [0, 1, 2].filter((axis) => axis !== steepest) as [number, number];
  const crossings = edges.filter(([a, b]) =>
    a[v]! > point[v]! !== b[v]! > point[v]! && point[u]! < a[u]! + ((point[v]! - a[v]!) / (b[v]! - a[v]!)) * (b[u]! - a[u]!));
  return crossings.length % 2 === 1;
}
