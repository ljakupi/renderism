// Puts the reader's triangles, which come in one set per material, together into one mesh.
import type { LocalPrimitive } from "openskp";

type Corner = [number, number, number];

/** One place for each vertex of the reader's set, so that a set can be split. */
export class MeshBuilder {
  private readonly positions: number[] = [];
  private readonly uvs: number[] = [];
  private readonly corners: number[] = [];
  private readonly slots: number[] = [];
  /** The materials on the mesh, by their number in the model. */
  readonly materials: number[] = [];

  get vertices() { return this.positions.length / 3; }
  get triangles() { return this.slots.length; }

  /**
   * Add triangles of a set, by their number in it. `reversed` adds them as seen from behind: every face is
   * there once for each of its sides, as in SketchUp, where each side has its own paint.
   */
  add(set: LocalPrimitive, triangles: Iterable<number>, material: number, reversed: boolean) {
    const placed = new Map<number, number>();
    const vertex = (index: number) => {
      let place = placed.get(index);
      if (place === undefined) {
        place = this.vertices;
        placed.set(index, place);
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
      this.corners.push(vertex(a), ...(reversed ? [vertex(c), vertex(b)] : [vertex(b), vertex(c)]));
      this.slots.push(slot);
    }
  }

  /** The mesh's numbers, in the order `ModelMesh` (format.ts) gives. */
  toBytes(): Buffer {
    const parts = [Float32Array.from(this.positions), Float32Array.from(this.uvs), Uint32Array.from(this.corners), Uint32Array.from(this.slots)];
    return Buffer.concat(parts.map((part) => Buffer.from(part.buffer)));
  }
}

export const triangleCount = (set: LocalPrimitive) => set.indices.length / 3;
/** The numbers of a triangle's three vertices. */
export const triangleOf = (set: LocalPrimitive, triangle: number): Corner => [set.indices[triangle * 3]!, set.indices[triangle * 3 + 1]!, set.indices[triangle * 3 + 2]!];
/** A vertex as the reader has it: metres, y up. */
export const cornerOf = (set: LocalPrimitive, index: number): Corner => [set.positions[index * 3]!, set.positions[index * 3 + 1]!, set.positions[index * 3 + 2]!];
