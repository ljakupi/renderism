// The placements of groups and components as objects: each with its parent, its tag and its mesh, which
// is shared by all placements that look the same. What SketchUp hides is left out and counted.
import type { Definition, InstancedNode, InstancedScene, LocalPrimitive, SkpModel } from "openskp";
import { tooLarge } from "../refusals.ts";
import { faceTagFinder } from "./face-tags.ts";
import type { Matrix, ModelMesh, ModelObject, Skipped } from "./format.ts";
import type { Paint } from "./materials.ts";
import { cornerOf, MeshBuilder, triangleCount, triangleOf } from "./mesh.ts";

/** Far above a large model (the sample house has 1439), and more than Blender handles with ease. */
const MAX_PLACEMENTS = 100_000;
/** The tag of everything that is on no other, as the file calls it. */
const UNTAGGED = "Layer0";
const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

export type PlacedModel = {
  objects: ModelObject[];
  /** How many of the objects are placements; the others are the faces drawn outside any group. */
  placements: number;
  meshes: ModelMesh[];
  /** The numbers of the meshes, as `ModelMesh` (format.ts) says. */
  data: Buffer;
  skipped: Skipped[];
};

export function placeObjects(model: SkpModel, scene: InstancedScene, paints: Paint[]): PlacedModel {
  const meshes: ModelMesh[] = [];
  const chunks: Buffer[] = [];
  let bytes = 0;
  const addMesh = (name: string, mesh: MeshBuilder): number => {
    const chunk = mesh.toBytes();
    meshes.push({ name, offset: bytes, vertices: mesh.vertices, triangles: mesh.triangles, materials: mesh.materials });
    chunks.push(chunk);
    bytes += chunk.length;
    return meshes.length - 1;
  };

  const resources = new Map(scene.meshResources.map((resource) => [resource.id, resource]));
  const meshOf = new Map<string, number>();
  const sharedMesh = (id: string | undefined): number | null => {
    const resource = id === undefined ? undefined : resources.get(id);
    if (!resource) return null;
    let mesh = meshOf.get(resource.id);
    if (mesh === undefined) {
      mesh = addMesh(resource.definitionName, buildMesh(resource.primitives, paints));
      meshOf.set(resource.id, mesh);
    }
    return mesh;
  };

  const objects: ModelObject[] = [];
  const visited = new Set<Definition>([model.root]);
  let hiddenPlacements = 0;
  let facesOnOtherTags = 0;
  const place = (nodes: InstancedNode[], within: Definition | undefined, parent: number | null, parentTag: string) => {
    for (const [i, node] of nodes.entries()) {
      if (node.hidden) {
        hiddenPlacements++;
        continue;
      }
      if (objects.length >= MAX_PLACEMENTS) throw tooLarge(`more than ${MAX_PLACEMENTS} placements of groups and components`);
      const tag = node.layer === UNTAGGED ? parentTag : node.layer;
      const number = objects.push({
        name: node.nameIsGenerated ? node.definitionName || node.name : node.name,
        parent, tag, matrix: zUp(node.matrix), mesh: sharedMesh(node.meshResourceId),
      }) - 1;
      // The reader's nodes are in the order of the placements in the definition they are in.
      const definition = model.definitions.get(within?.instances[i]?.refIdx ?? Number.NaN);
      if (definition && !visited.has(definition)) {
        visited.add(definition);
        facesOnOtherTags += definition.faces.filter((face) => !face.hidden && face.layer && face.layer !== UNTAGGED && face.layer !== tag).length;
      }
      place(node.children, definition, number, tag);
    }
  };
  place(scene.sceneHierarchy.children, model.root, null, UNTAGGED);
  const placements = objects.length;

  const loose = resources.get(scene.sceneHierarchy.meshResourceId ?? "");
  for (const [tag, mesh] of loose ? meshPerTag(loose.primitives, model.root, paints) : []) {
    objects.push({ name: tag === UNTAGGED ? "Loose faces" : `Loose faces, ${tag}`, parent: null, tag, matrix: IDENTITY, mesh: addMesh("Loose faces", mesh) });
  }

  const inVisited = (count: (definition: Definition) => number) => [...visited].reduce((sum, definition) => sum + count(definition), 0);
  return {
    objects, placements, meshes, data: Buffer.concat(chunks),
    skipped: [
      { what: "Hidden groups and components", count: hiddenPlacements, why: "They are hidden in SketchUp, so they are left out with everything in them." },
      { what: "Hidden faces", count: inVisited((definition) => definition.faces.filter((face) => face.hidden).length), why: "They are hidden in SketchUp." },
      { what: "Tags of single faces inside a group", count: facesOnOtherTags, why: "The faces are there, but they are shown and switched off with the tag of their group." },
      { what: "Lines that belong to no face", count: scene.curveResources?.reduce((sum, { curves }) => sum + curves.length, 0) ?? 0, why: "Only surfaces are imported." },
      { what: "Texts and dimensions", count: inVisited(({ texts, dimensions }) => texts.length + dimensions.length), why: "They are notes on the model, not part of the building." },
      { what: "Guides", count: inVisited(({ constructionLines, constructionPoints }) => constructionLines.length + constructionPoints.length), why: "They are aids for drawing, not part of the building." },
      { what: "Section planes", count: inVisited(({ sectionPlanes }) => sectionPlanes.length), why: "Section cuts are not imported; the model is whole." },
    ],
  };
}

function buildMesh(sets: LocalPrimitive[], paints: Paint[]): MeshBuilder {
  const mesh = new MeshBuilder();
  for (const set of sets) addTriangles(mesh, set, Array(triangleCount(set)).keys(), paints);
  return mesh;
}

/** The faces drawn outside any group, as a mesh for each tag that has some. */
function meshPerTag(sets: LocalPrimitive[], root: Definition, paints: Paint[]): Map<string, MeshBuilder> {
  const tagOf = faceTagFinder(root, UNTAGGED);
  const meshes = new Map<string, MeshBuilder>();
  for (const set of sets) {
    const byTag = new Map<string, number[]>();
    for (let triangle = 0; triangle < triangleCount(set); triangle++) {
      const [a, b, c] = triangleOf(set, triangle);
      const tag = tagOf([cornerOf(set, a), cornerOf(set, b), cornerOf(set, c)]);
      const triangles = byTag.get(tag);
      if (triangles) triangles.push(triangle);
      else byTag.set(tag, [triangle]);
    }
    for (const [tag, triangles] of byTag) {
      const mesh = meshes.get(tag) ?? new MeshBuilder();
      meshes.set(tag, mesh);
      addTriangles(mesh, set, triangles, paints);
    }
  }
  return meshes;
}

function addTriangles(mesh: MeshBuilder, set: LocalPrimitive, triangles: Iterable<number>, paints: Paint[]) {
  const paint = paints[set.materialIndex];
  if (!paint) throw new Error(`a mesh of the model names the material ${set.materialIndex}, which does not exist`);
  const list = [...triangles];
  mesh.add(set, list, paint.material, false);
  if (paint.bothSides) mesh.add(set, list, paint.material, true);
}

/** The reader's matrix (column by column, y up) as one of the model's own axes, row by row. */
function zUp(matrix: number[]): Matrix {
  const [from, sign] = [[0, 2, 1, 3], [1, -1, 1, 1]];
  return [0, 1, 2, 3].flatMap((row) => [0, 1, 2, 3].map((column) => sign[row]! * sign[column]! * (matrix[from[column]! * 4 + from[row]!] ?? 0)));
}
