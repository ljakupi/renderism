// Fixtures for model views (issue #151): a project with a model file and a published scene revision
// of it, written as the scene import (#150) publishes one: the scene folder at scenes/<revision>/,
// checked by readScene, and an artifact of kind "scene_revision" whose meta names the model file it was
// read from. The scene is written with SceneWriter (M1), so it needs neither the SketchUp nor the FBX
// reader. Nothing here imports @renderism/core itself: the functions it needs are passed in, so the
// tests of every package can use it with their own copy of the module.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SceneWriter } from "../../../scene/src/buffers.ts";

/** What the fixtures need of @renderism/core. */
export type CoreForScenes = {
  createProject(input: { title: string }): { id: string };
  saveInput(projectId: string, file: { filename: string; mime: string; bytes: Uint8Array; kind?: any; size?: { width: number; height: number } | null }): { id: string; relPath: string; filename: string };
  addArtifact(a: { projectId: string; kind: string; relPath: string; label?: string; meta?: Record<string, unknown> }): { id: string };
  ensureProjectDirs(projectId: string): string;
  resolveInProject(projectId: string, relPath: string): string;
};

/** The two saved views of the scene: "Scene 1" hides a layer and an occurrence, "Garden side" hides nothing. */
export const SCENE_1 = { id: "view-scene-1", name: "Scene 1", hiddenLayers: ["Furniture"], hiddenOccurrences: ["occurrence-1"] } as const;
export const GARDEN_SIDE = { id: "view-garden-side", name: "Garden side", hiddenLayers: [], hiddenOccurrences: [] } as const;

/** Bytes of a model file. Nothing reads them here: only the scene folder is used. */
export const SKP_BYTES = new Uint8Array(Buffer.from("SketchUp Model (a stand-in for the tests of model views)"));
export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let revisions = 0;
/** A new scene revision name: 16 hex characters, as the import makes them. */
export const newRevisionName = () => (0xa1b2c3d4000 + ++revisions).toString(16).padStart(16, "0");

const camera = (position: [number, number, number]) => ({
  position, target: [0.5, 0.5, 0.5] as [number, number, number], up: [0, 0, 1] as [number, number, number],
  projection: "perspective" as const, fovDeg: 50, fovAxis: "horizontal" as const, shift: null, aspect: [16, 9] as [number, number],
});

/** A cube, placed twice (a house and a sofa on the layer "Furniture"), with the two saved views. */
export async function writeSceneFolder(folder: string, filename: string) {
  const writer = new SceneWriter({
    source: { product: "sketchup", format: "skp", fileSha256: "0".repeat(64), filename, formatVersion: "26.2.0", exporter: null },
    units: { metresPerUnit: 1, upAxis: "z", sourceUnit: "m", sourceUpAxis: "z" },
    layers: [{ name: "Untagged", hidden: false }, { name: "Furniture", hidden: false }],
    sun: null, site: null, lights: [],
    capabilities: {
      layers: "read", savedViews: "read", sun: "not-in-source", site: "not-in-source", sides: "read",
      smoothing: "unsupported-by-reader", sectionPlanes: "read", lights: "not-in-source", textures: "read",
    },
    findings: [],
  });
  const material = writer.addMaterial({ id: "material-0", name: "Brick", sourceId: "0", color: [180, 90, 60], opacity: 1, texture: null, pbr: null, provenance: "source" });
  const positions = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1];
  const indices = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  const mesh = writer.addMesh({
    id: "mesh-0", name: "Cube",
    positions: new Float32Array(positions), uvs: new Float32Array(16), indices: new Uint32Array(indices),
    material: new Uint32Array(12).fill(material), side: new Uint8Array(12), sourceFace: Uint32Array.from({ length: 12 }, (_, i) => i),
  });
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  writer.addOccurrence({ id: "occurrence-0", sourcePath: "/House", name: "House", parent: null, matrix: identity, mesh, layer: null, hidden: false });
  writer.addOccurrence({ id: "occurrence-1", sourcePath: "/Sofa", name: "Sofa", parent: null, matrix: [0.2, 0, 0, 0.3, 0, 0.2, 0, 0.3, 0, 0, 0.2, 0, 0, 0, 0, 1], mesh, layer: "Furniture", hidden: false });
  for (const [saved, position] of [[SCENE_1, [5, -8, 1.6]], [GARDEN_SIDE, [-6, 4, 1.6]]] as const) {
    writer.addView({
      id: saved.id, name: saved.name, camera: camera([...position]),
      hiddenLayers: [...saved.hiddenLayers], hiddenOccurrences: [...saved.hiddenOccurrences], sectionPlanes: [],
    });
  }
  await writer.write(folder);
}

/** Publish a scene revision of `input` in the project, as the scene import does. Returns the revision's name. */
export async function publishRevision(core: CoreForScenes, projectId: string, input: { relPath: string; filename: string }, revision = newRevisionName()) {
  core.ensureProjectDirs(projectId);
  const folder = core.resolveInProject(projectId, `scenes/${revision}`);
  await writeSceneFolder(folder, input.filename);
  writeFileSync(join(folder, "import.json"), JSON.stringify({
    sceneRevision: revision,
    adapter: { id: "test-writer", version: "1.0.0", settings: {} },
    counts: { occurrences: 2, meshes: 1, triangles: 12, placedTriangles: 24, materials: 1, texturedMaterials: 0, layers: 2, views: 2 },
    boundsM: [[0, 0, 0], [1, 1, 1]], skipped: [], timings: { readMs: 1, totalMs: 2 }, peakMemoryMb: null, findings: [],
  }));
  core.addArtifact({
    projectId, kind: "scene_revision", relPath: `scenes/${revision}/scene.json`, label: input.filename,
    meta: { source: input.relPath, sceneRevision: revision, adapter: "test-writer", adapterVersion: "1.0.0" },
  });
  return revision;
}

/** A project with one model file ("house.skp") and one published revision of it. */
export async function projectWithModel(core: CoreForScenes, title = "Model views") {
  const projectId = core.createProject({ title }).id;
  const model = core.saveInput(projectId, { filename: "house.skp", mime: "application/octet-stream", bytes: SKP_BYTES, kind: "model_3d" });
  const sceneRevision = await publishRevision(core, projectId, model);
  return { projectId, model, sceneRevision };
}

/** Add an image view of the design ("street-side.png" or the name given). */
export const addImageView = (core: CoreForScenes, projectId: string, filename = "street-side.png") =>
  core.saveInput(projectId, { filename, mime: "image/png", bytes: PNG_BYTES, kind: "snapshot", size: { width: 1480, height: 740 } });

/** The ways a published scene.json can be unreadable, each done to the file given. */
export const DAMAGED_SCENES: Record<string, (file: string) => void> = {
  "is missing": (file) => rmSync(file),
  "is cut off": (file) => writeFileSync(file, '{"version":1,"views":[{"id":"view'),
  "holds something else": (file) => writeFileSync(file, '{"views":"none"}'),
};

/** A sentence for an architect: no path of the machine or the project, and nothing of the error behind it. */
export function assertPlainProblem(text: string | undefined, dataDir: string, revision: string) {
  assert.match(text ?? "", /^\S.{14,}[.!]$/s, `a sentence: ${text}`);
  for (const internal of [dataDir, revision, "scenes/", "scene.json", "ENOENT", "JSON", "expected", "Invalid input"]) {
    assert.ok(!text?.includes(internal), `no "${internal}" in it: ${text}`);
  }
}
