// Puts the reader's triangles, which come in one set per material, together into one mesh.
import type { LocalPrimitive } from "openskp";
import type { CornerNormal, Lineage } from "./lineage.ts";

type Corner = [number, number, number];

/** One place for each vertex of the reader's set, so that a set can be split. */
export class MeshBuilder {
  readonly positions: number[] = [];
  readonly uvs: number[] = [];
  /** Three vertices per triangle. */
  readonly corners: number[] = [];
  /** Per triangle: the place of its material in `materials`. */
  readonly slots: number[] = [];
  /** Per triangle: 0 on the front of its face, 1 on the back. */
  readonly sides: number[] = [];
  /** With a lineage only. Per triangle: the face of the file it came from. */
  readonly sourceFaces: number[] = [];
  /** With a lineage only. Per vertex: x, y, z. */
  readonly normals: number[] = [];
  /** With a lineage only. How many triangles were left out because they are lines. */
  flat = 0;
  /** The materials on the mesh, by their number in the model. */
  readonly materials: number[] = [];

  get vertices() { return this.positions.length / 3; }
  get triangles() { return this.slots.length; }

  /**
   * Add triangles of a set, by their number in it. `reversed` adds them as seen from behind: every face is
   * there once for each of its sides, as in SketchUp, where each side has its own paint. With `lineage` each
   * triangle keeps its face, and a vertex is there once for each normal it has.
   */
  add(set: LocalPrimitive, triangles: Iterable<number>, material: number, reversed: boolean, lineage?: Lineage) {
    const placed = new Map<string, number>();
    /** The triangles that the reader has turned round itself, where a face has other paint on its back. */
    const backs = new Set(set.backTriangles);
    const vertex = (index: number, normal: CornerNormal | undefined, back: boolean) => {
      const key = normal ? `${index} ${normal.key} ${back}` : `${index}`;
      let place = placed.get(key);
      if (place === undefined) {
        place = this.vertices;
        placed.set(key, place);
        if (normal) this.normals.push(...(back ? normal.normal.map((value) => -value) : normal.normal));
        const [x, y, z] = cornerOf(set, index);
        this.positions.push(x, -z, y); // the reader gives y up
        this.uvs.push(set.uvs[index * 2] ?? 0, set.uvs[index * 2 + 1] ?? 0);
      }
      return place;
    };
    let slot = this.materials.indexOf(material);
    if (slot < 0) slot = this.materials.push(material) - 1;
    for (const triangle of triangles) {
      const [a, b, c] = triangleOf(set, triangle);
      const turnedRound = backs.has(triangle);
      const back = reversed || turnedRound;
      const source = lineage?.(seen([cornerOf(set, a), cornerOf(set, b), cornerOf(set, c)], turnedRound), material, back);
      if (source === null) {
        this.flat++;
        continue;
      }
      const [atA, atB, atC] = source ? seen(source.normals, turnedRound) : [];
      const corners = seen<[number, CornerNormal | undefined]>([[a, atA], [b, atB], [c, atC]], reversed !== (source?.turned ?? false));
      this.corners.push(...corners.map(([index, normal]) => vertex(index, normal, back)));
      this.slots.push(slot);
      this.sides.push(back ? 1 : 0);
      if (source) this.sourceFaces.push(source.face);
    }
  }

  /** The mesh's numbers, in the order `ModelMesh` (format.ts) gives. */
  toBytes(): Buffer {
    const parts = [Float32Array.from(this.positions), Float32Array.from(this.uvs), Uint32Array.from(this.corners), Uint32Array.from(this.slots)];
    return Buffer.concat(parts.map((part) => Buffer.from(part.buffer)));
  }
}

/** The three corners of a triangle in their order, or in the order in which its other side shows them. */
const seen = <T>([a, b, c]: [T, T, T], behind: boolean): [T, T, T] => (behind ? [a, c, b] : [a, b, c]);

export const triangleCount = (set: LocalPrimitive) => set.indices.length / 3;
/** The numbers of a triangle's three vertices. */
export const triangleOf = (set: LocalPrimitive, triangle: number): Corner => [set.indices[triangle * 3]!, set.indices[triangle * 3 + 1]!, set.indices[triangle * 3 + 2]!];
/** A vertex as the reader has it: metres, y up. */
export const cornerOf = (set: LocalPrimitive, index: number): Corner => [set.positions[index * 3]!, set.positions[index * 3 + 1]!, set.positions[index * 3 + 2]!];
