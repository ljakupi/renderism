// The materials of a SketchUp file in the scene contract: what OpenSKP reads of each, joined by its name with
// what the file itself says of it (extract.ts).
import { hold, type Finding, type Occurrence, type Scene } from "@renderism/scene";
import type { Material, SkpModel } from "openskp";
import type { ModelMaterial } from "../model/format.ts";
import { definitionsOf } from "../model/lineage.ts";
import type { Image } from "../model/materials.ts";
import type { MeshBuilder } from "../model/mesh.ts";
import type { MaterialDescription } from "../material-xml.ts";
import type { Placed } from "./views.ts";
import { visibleOccurrences } from "./visible.ts";

export const TEXTURES = "textures";

export type FileMaterials = {
  /** As OpenSKP has them, in the order of the file. */
  materials: Material[];
  /** The same for the model, in the same order; the colours of unpainted faces may follow. */
  model: ModelMaterial[];
  /** The same for their images. */
  images: (Image | null)[];
  descriptions: MaterialDescription[];
};

/** Every material of the file, once; `unmatched` are the places of those that the file does not describe. */
export function sceneMaterials({ materials, model, images, descriptions }: FileMaterials): { materials: Scene["materials"]; unmatched: number[] } {
  const described = new Map(descriptions.map((description) => [description.name, description]));
  const unmatched: number[] = [];
  const joined = materials.map(({ name: sourceName }, i): Scene["materials"][number] => {
    const read = model[i];
    if (!read) throw new Error(`the material "${sourceName}" was not read`);
    const description = described.get(sourceName);
    if (!description) unmatched.push(i);
    const { texture = null, pbr = null } = description ?? {};
    return {
      id: `m${i + 1}`, name: read.name, sourceId: sourceName, color: read.color, opacity: read.opacity,
      texture: read.image && {
        file: `${TEXTURES}/${read.image.file}`,
        repeatM: texture && [texture.widthM, texture.heightM],
        // The colour the image has been given already; nobody gives it once more.
        tint: images[i]?.tinted ? read.color : null,
      },
      pbr: pbrOf(pbr), provenance: "source",
    };
  });
  return { materials: joined, unmatched };
}

function pbrOf(values: MaterialDescription["pbr"]): Scene["materials"][number]["pbr"] {
  const { roughness, metalness } = values ?? {};
  if (roughness === undefined && metalness === undefined) return null;
  return { ...(roughness === undefined ? {} : { roughness }), ...(metalness === undefined ? {} : { metallic: metalness }) };
}

/** Paint that the geometry names and the file has no material for: by number the faces and the placements that have it. */
function lostPaint(model: SkpModel): { faces: Set<number>; placements: Set<number> } {
  const known = new Set(model.materials.map(({ id }) => id));
  const isLost = (id: number | null) => id !== null && !known.has(id);
  const definitions = definitionsOf(model);
  return {
    faces: new Set(definitions.flatMap(({ faces }) => faces).flatMap((face, i) => (isLost(face.materialId) || isLost(face.backMaterialId) ? [i] : []))),
    placements: new Set(definitions.flatMap(({ instances }) => instances).flatMap(({ id, materialId }) => (typeof id === "number" && isLost(materialId) ? [id] : []))),
  };
}

/**
 * A hold for each material that geometry and description do not both have, for the views that show it; for
 * every view when the file has none saved. `unmatched` are the places of the materials without a description.
 */
export function unmatchedFindings(model: SkpModel, unmatched: number[], materials: Scene["materials"], { objects, occurrences }: Placed, meshes: MeshBuilder[], views: Scene["views"]): Finding[] {
  const placementOf = new Map(occurrences.map(({ id }, i) => [id, objects[i]?.entityId]));
  const meshOf = ({ mesh }: Occurrence) => (mesh === null ? undefined : meshes[mesh]);
  /** The views that show one of these, or null when nothing does. */
  const viewsWith = (shows: (occurrence: Occurrence) => boolean): string[] | "all" | null => {
    if (views.length === 0) return visibleOccurrences(occurrences).some(shows) ? "all" : null;
    const showing = views.filter((view) => visibleOccurrences(occurrences, view).some(shows)).map(({ id }) => id);
    return showing.length ? showing : null;
  };
  const findings = unmatched.flatMap((material) => {
    const shown = viewsWith((occurrence) => meshOf(occurrence)?.materials.includes(material) ?? false);
    return shown ? [hold(
      "material-unmatched",
      `The file does not say how large the pattern of the material “${materials[material]?.name}” is, or how it shines.`,
      "Open the model in SketchUp, save it again and add the new file. If that does not help, replace the material there with a new one.",
      shown,
    )] : [];
  });
  const lost = lostPaint(model);
  if (lost.faces.size === 0 && lost.placements.size === 0) return findings;
  const lostMeshes = new Set(meshes.filter(({ sourceFaces }) => sourceFaces.some((face) => lost.faces.has(face))));
  const shown = viewsWith((occurrence) => {
    const [mesh, placement] = [meshOf(occurrence), placementOf.get(occurrence.id)];
    return (mesh !== undefined && lostMeshes.has(mesh)) || (typeof placement === "number" && lost.placements.has(placement));
  });
  return shown ? [...findings, hold(
    "material-unmatched",
    "Some surfaces are painted with a material that is not in the file, so they would be shown without paint.",
    "Open the model in SketchUp, paint those surfaces again, save it and add the new file.",
    shown,
  )] : findings;
}
