// The geometry and the saved scenes of a SketchUp file, read with OpenSKP (docs/skp-reader.md) and written
// out for Blender; ../scene/read.ts writes the same reading as a scene of the model route. It takes seconds of one processor and hundreds of megabytes, so it runs in a
// process of its own (child.ts), never in the app's.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { reasonOf } from "@renderism/core";
import { buildInstancedScene, parseSkp, type InstancedScene, type Page, type SkpModel } from "openskp";
import { openContainer, type Container } from "../container.ts";
import { noGeometry, unreadableGeometry } from "../refusals.ts";
import { sceneCamera } from "./cameras.ts";
import type { ModelCamera, ModelFile, ModelMesh, ModelObject, ModelSummary, ReadLimits } from "./format.ts";
import { measureImages, type ImageSize } from "./image-sizes.ts";
import { readMaterials, writeImages } from "./materials.ts";
import { meshBytes, placeObjects } from "./objects.ts";
import { siteContext } from "./site.ts";
import { prepareTinting, type Tinting } from "./tint.ts";

/** What the file may unpack to. The reader holds all of it in memory, beside what it makes of it. */
const MAX_UNPACKED_BYTES = 2 * 1024 ** 3;

/** Read a .skp and write `model.json`, `model.bin` and the images it names (format.ts) into `outDir`. */
export async function readModel(bytes: Buffer, outDir: string, limits: ReadLimits = {}): Promise<ModelSummary> {
  await checkContainer(bytes);
  const { model, scene, sizes, tinting } = await parse(bytes);

  const { materials, images, paints, skipped: skippedImages } = readMaterials(model, scene, sizes);
  const { objects: placed, placements, meshes: built, sectionPlanes, skipped: skippedObjects } = placeObjects(model, scene, paints);
  if (!scene.bounds || built.length === 0) throw noGeometry();
  const objects = placed.map(({ name, parent, tag, matrix, mesh }): ModelObject => ({ name, parent, tag, matrix, mesh }));
  const { meshes, data } = meshBytes(built);

  const corners: [[number, number, number], [number, number, number]] = [toZUp(scene.bounds.min), toZUp(scene.bounds.max)];
  const cameras = model.pages.map((page) => sceneCamera(page, corners)).filter((camera) => camera !== null);

  await mkdir(outDir, { recursive: true });
  await writeImages(materials, images, tinting, outDir);
  const file: ModelFile = { materials, tags: model.layers.map(({ name, hidden }) => ({ name, hidden })), meshes, objects, cameras };
  await writeFile(join(outDir, "model.bin"), data);
  await writeFile(join(outDir, "model.json"), JSON.stringify(file));
  return {
    counts: { objects: placements, materials: model.materials.length, cameras: cameras.length },
    cameras: cameras.map(describe),
    skipped: [
      ...skippedObjects,
      { what: "Section planes", count: sectionPlanes, why: "Section cuts are not imported; the model is whole." },
      ...skippedImages,
      { what: "Saved scenes without a view of their own", count: model.pages.length - cameras.length, why: "They keep other settings, but no camera." },
      { what: "Saved scenes that leave out single objects", count: model.pages.filter(leavesOutObjects).length, why: "Their camera and tags are imported, but not which single objects they leave out." },
    ].filter((entry) => entry.count > 0),
    site: siteOrUnknown(objects, meshes, data, limits.siteTriangles),
  };
}

/** The site, or null when it cannot be told: it only informs, so whatever goes wrong here must not cost the user the import. */
export function siteOrUnknown(objects: ModelObject[], meshes: ModelMesh[], data: Buffer, maxTriangles?: number): ModelSummary["site"] {
  try {
    return siteContext(objects, meshes, data, maxTriangles);
  } catch (error) {
    console.error("What stands round the building could not be told:", error);
    return null;
  }
}

/**
 * Refuse, before the reader sees it, what is no SketchUp file, is damaged or unpacks to too much. The
 * reader does not compare checksums: of a damaged file it may read a part and leave out the rest unsaid.
 */
export async function checkContainer(bytes: Buffer): Promise<Container> {
  const container = await openSkp(bytes);
  for (const entry of container.entries.values()) {
    for await (const _ of entry.chunks()); // unpacked once for its checksum alone
  }
  return container;
}

/** The list of what is in the file, refused when it unpacks to too much. */
export const openSkp = (bytes: Buffer): Promise<Container> => openContainer(bytes, { maxUnpackedBytes: MAX_UNPACKED_BYTES });

export async function parse(bytes: Buffer): Promise<{ model: SkpModel; scene: InstancedScene; sizes: Map<string, ImageSize>; tinting: Tinting }> {
  try {
    const model = parseSkp(bytes);
    const sizes = await measureImages(model.materials);
    const tinting = await prepareTinting(model.materials, sizes);
    return { model, sizes, scene: buildInstancedScene(bytes, { imageCodec: tinting.codec }), tinting };
  } catch (error) {
    if (reasonOf(error)) throw error;
    throw unreadableGeometry(error);
  }
}

/** A point of the reader, which has y up. */
export const toZUp = ([x, y, z]: [number, number, number]): [number, number, number] => [x, -z, y];

const leavesOutObjects = (page: Page) =>
  (page.useHiddenObjects !== false || page.useHiddenGeometry !== false) && (page.hiddenEntityIds?.length ?? 0) > 0;

const describe = (camera: ModelCamera): ModelSummary["cameras"][number] => {
  const { name, hiddenTags } = camera;
  return camera.projection === "perspective"
    ? { name, projection: camera.projection, fovDeg: camera.fovDeg, hiddenTags }
    : { name, projection: camera.projection, heightM: camera.heightM, hiddenTags };
};
