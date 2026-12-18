// A SketchUp file as a scene of the model route: scene.json, scene.bin, textures/ and import.json
// (packages/scene). It runs in the process of its own that model/child.ts is. OpenSKP reads the file as it
// does for Blender; here the model keeps the side and the face of each triangle, the path of each placement,
// the normals of smooth edges, and what each saved scene hides and cuts.
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { IMPORT_JSON, info, NO_MATERIAL, SceneWriter, sceneRevision, type Finding, type MeshData, type Occurrence, type Scene } from "@renderism/scene";
import type { SkpModel } from "openskp";
import { describeMaterials } from "../extract.ts";
import type { Skipped } from "../model/format.ts";
import { readMaterials, writeImages } from "../model/materials.ts";
import type { MeshBuilder } from "../model/mesh.ts";
import { meshBytes, placeObjects, type PlacedModel } from "../model/objects.ts";
import { checkContainer, parse, siteOrUnknown } from "../model/read.ts";
import type { SceneTask } from "../model/task.ts";
import { noGeometry } from "../refusals.ts";
import { placedBounds } from "./bounds.ts";
import { sceneMaterials, TEXTURES, unmatchedFindings } from "./materials.ts";
import { ADAPTER, skpImportRecordSchema, type SkpImportRecord } from "./record.ts";
import type { FileSettings } from "./settings.ts";
import { hasSectionPlanes, savedViews } from "./views.ts";

/** Read a .skp and write its scene into the folder of the task. */
export async function readSkpScene(bytes: Buffer, { file, outDir, fileSettings, adapterSettings, startedAt }: SceneTask): Promise<void> {
  const readFrom = performance.now();
  const { version, entries } = await checkContainer(bytes);
  const { surfaces } = await describeMaterials(entries);
  const { model, scene, sizes, tinting } = await parse(bytes);
  const readMs = performance.now() - readFrom;

  const { materials: modelMaterials, images, paints, skipped: skippedImages } = readMaterials(model, scene, sizes);
  const { objects, meshes: built, skipped: skippedObjects } = placeObjects(model, scene, paints, { keepHidden: true, withLineage: true });
  const occurrences = objects.map(({ sourcePath, name, parent, matrix, mesh, tag, hidden }, i): Occurrence => ({ id: `o${i + 1}`, sourcePath, name, parent, matrix, mesh, layer: tag, hidden }));
  const meshes = built.map(({ mesh }) => mesh);
  const boundsM = placedBounds(occurrences, meshes);
  if (!boundsM) throw noGeometry();

  await mkdir(join(outDir, TEXTURES), { recursive: true });
  await writeImages(modelMaterials, images, tinting, join(outDir, TEXTURES));
  const { materials, unmatched } = sceneMaterials({ materials: model.materials, model: modelMaterials, images, descriptions: surfaces.map(({ description }) => description) });
  const { views, findings } = savedViews(model, { objects, occurrences }, boundsM, fileSettings);
  const place = placeOf(model, fileSettings);

  const fileSha256 = createHash("sha256").update(bytes).digest("hex");
  const writer = new SceneWriter({
    source: { product: "sketchup", format: "skp", fileSha256, filename: basename(file), formatVersion: version, exporter: null },
    units: { metresPerUnit: 1, upAxis: "z", sourceUnit: "inch", sourceUpAxis: "z" },
    layers: model.layers.map(({ name, hidden }) => ({ name, hidden })),
    sun: null, site: place.site, lights: [],
    capabilities: {
      layers: "read", savedViews: "read", sides: "read", smoothing: "read", textures: "read", lights: "unsupported-by-reader",
      sun: place.sun, site: place.site ? "read" : place.sun === "read" ? "not-in-source" : place.sun,
      sectionPlanes: !hasSectionPlanes(model) ? "not-in-source" : fileSettings?.scenes ? "read" : "unsupported-by-reader",
    },
    findings: [...unmatchedFindings(model, unmatched, materials, { objects, occurrences }, meshes, views), ...findings],
  });
  for (const material of materials) writer.addMaterial(material);
  for (const [i, { name, mesh }] of built.entries()) writer.addMesh(meshData(`g${i + 1}`, name, mesh, materials.length));
  for (const occurrence of occurrences) writer.addOccurrence(occurrence);
  for (const view of views) writer.addView(view);
  const written = await writer.write(outDir);

  const site = siteOf(objects, built);
  const record: SkpImportRecord = skpImportRecordSchema.parse({
    sceneRevision: sceneRevision({ fileSha256, adapterId: ADAPTER.id, adapterVersion: ADAPTER.version, settings: adapterSettings }),
    adapter: { ...ADAPTER, settings: adapterSettings },
    counts: countsOf(written), boundsM,
    skipped: skippedOf(model, views.length, meshes, [...skippedObjects, ...skippedImages]),
    timings: { readMs: Math.round(readMs), totalMs: Math.max(0, Date.now() - startedAt) },
    peakMemoryMb: Math.round(process.resourceUsage().maxRSS / 1024),
    findings: place.findings,
    site: site && { ...site, provenance: "derived" },
    settingsFromFile: place.settings,
  } satisfies SkpImportRecord);
  await writeFile(join(outDir, IMPORT_JSON), JSON.stringify(record));
}

function meshData(id: string, name: string, mesh: MeshBuilder, materials: number): MeshData {
  // The colours that unpainted faces are shown in follow the file's own materials, and are none.
  const material = (slot: number) => {
    const number = mesh.materials[slot];
    return number !== undefined && number < materials ? number : NO_MATERIAL;
  };
  return {
    id, name,
    positions: Float32Array.from(mesh.positions), normals: Float32Array.from(mesh.normals), uvs: Float32Array.from(mesh.uvs),
    indices: Uint32Array.from(mesh.corners), material: Uint32Array.from(mesh.slots, material),
    side: Uint8Array.from(mesh.sides), sourceFace: Uint32Array.from(mesh.sourceFaces),
  };
}

type Place = { sun: Scene["capabilities"]["sun"]; site: Scene["site"]; settings: SkpImportRecord["settingsFromFile"]; findings: Finding[] };

/** Where the building stands and what the sun is set to. The location SketchUp gives every new model is recorded and not used. */
function placeOf(model: SkpModel, settings: FileSettings | null): Place {
  if (!settings) {
    return {
      sun: "unsupported-by-reader", site: null, settings: undefined,
      findings: [info("sun-not-read", "The date, the time and the place that the sun is set to in SketchUp could not be read.", "The rest of the model is there. To have them read, have the app set up again and add the file again.")],
    };
  }
  const sun = settings.shadow_info;
  if (!sun) return { sun: "not-in-source", site: null, settings: undefined, findings: [] };
  const { latitude, longitude, north_direction: north } = sun;
  const geoReferenced = model.attributeDictionaries.GeoReference?.UsesGeoReferencing === true;
  const located = latitude !== undefined && longitude !== undefined;
  return {
    sun: "read", settings: { ...sun, geoReferenced, provenance: "source" },
    // Clockwise from the model's y axis, seen from above.
    site: geoReferenced && located && north ? { latitude, longitude, northDeg: (Math.atan2(north[0], north[1]) * 180) / Math.PI, provenance: "source" } : null,
    findings: geoReferenced || !located ? [] : [info(
      "location-not-used",
      "The model has not been given a location of its own in SketchUp, so the one in the file, which every new model starts with, was not used.",
      "If the building has a site, set its location in SketchUp (File › Geo-location), save and add the file again.",
    )],
  };
}

/** What stands round the building. What is hidden does not count. */
function siteOf(objects: PlacedModel["objects"], built: PlacedModel["meshes"]) {
  const { meshes, data } = meshBytes(built);
  return siteOrUnknown(objects.map((object) => (object.hidden ? { ...object, mesh: null } : object)), meshes, data);
}

const countsOf = ({ occurrences, meshes, materials, layers, views }: Scene): SkpImportRecord["counts"] => ({
  occurrences: occurrences.length, meshes: meshes.length,
  triangles: meshes.reduce((sum, { triangles }) => sum + triangles, 0),
  placedTriangles: occurrences.reduce((sum, { mesh }) => sum + (mesh === null ? 0 : (meshes[mesh]?.triangles ?? 0)), 0),
  materials: materials.length, texturedMaterials: materials.filter(({ texture }) => texture).length,
  layers: layers.length, views: views.length,
});

const skippedOf = (model: SkpModel, views: number, meshes: MeshBuilder[], parts: Skipped[]): Skipped[] => [
  ...parts,
  { what: "Triangles without a surface", count: meshes.reduce((sum, { flat }) => sum + flat, 0), why: "Their corners are in one line, so there is nothing to see." },
  { what: "Saved scenes without a view of their own", count: model.pages.length - views, why: "They keep other settings, but no camera." },
].filter(({ count }) => count > 0);
