// Issue #152: SketchUp files with random bytes changed are never published in part. Two small test files are
// written here; 160 copies of them, each with one to four bytes changed at random places (fixed seed), are
// each added to a project of their own and imported with scene.import. A copy is either refused, with a
// reason in plain words and nothing under scenes/, or published whole: the same scene.bin and the same
// scene.json, apart from what it says of the file itself (`source`), as the unchanged file gives.
//
// skppy reads settings only, so it is left out here (RENDERISM_SKPPY_PYTHON names a missing file), which
// saves a process per import. The 160 imports still start one each, one after the other: a minute and a half
// on a quiet machine, over ten on one with a load of 200. The reader ends a single file that hangs after five
// minutes itself, so the limit of the test is only there for what the reader does not notice.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { INTERNAL_WORDS } from "../../scene/test/support/scene-files.ts";
import { SENTENCE, seeded, temporaryData } from "./support/skp-scene.ts";
import { box, m, newModel } from "./support/skp-writer.ts";

const { dir, remove } = temporaryData("skp-scene-damaged");
process.env.RENDERISM_SKPPY_PYTHON = join(dir, "no-python");
const core = await import("@renderism/core");
after(() => {
  core.closeDb();
  remove();
});

let loaded: Promise<typeof import("../../scene/src/index.ts")> | undefined;
const load = () => (loaded ??= (async () => {
  const skp = await import("../src/index.ts");
  const scene = await import("../../scene/src/index.ts");
  skp.registerSkpJobs();
  scene.registerSceneJobs();
  return scene;
})());

/** A room with a bench in it and one beside it, the ground drawn outside any group, a tag, a face painted on both sides and a saved scene. */
function room(): Uint8Array {
  const model = newModel();
  const oak = model.addMaterial("Oak", [150, 111, 51]);
  const render = model.addMaterial("Render", [236, 232, 222]);
  const walls = model.addLayer("Walls");
  const bench = model.addComponentDefinition("Bench", (def) => box(def, [1.6, 0.4, 0.45], { material: oak }));
  model.addGroup("Room", (group) => {
    box(group, [4, 3, 2.5], { material: render, backMaterial: oak });
    group.addInstance(bench, { translation: m(0.2, 0.5, 0) });
  }, { layer: walls });
  model.addInstance(bench, { translation: m(5, 0, 0) });
  model.addFace([m(-1, -1, 0), m(7, -1, 0), m(7, 5, 0), m(-1, 5, 0)]);
  model.addScene("Street", m(3, -12, 1.6), m(3, 0, 1.6), { fov: 50 });
  return model.toBytes();
}
function oneBox(): Uint8Array {
  const model = newModel();
  model.addGroup("Box", (group) => box(group, [2, 2, 2]));
  return model.toBytes();
}

const MANY_IMPORTS = { timeout: 3 * 3_600_000 };

type Outcome = { projectId: string; job: Awaited<ReturnType<typeof core.waitForJob>> };
async function importInNewProject(bytes: Uint8Array): Promise<Outcome> {
  const scene = await load();
  const { id } = core.createProject({ title: "Damaged copy" });
  const job = scene.startSceneImport(core.saveInput(id, { filename: "model.skp", mime: "", bytes }));
  assert.ok(job, "adding the .skp starts scene.import: a reader for .skp is registered");
  return { projectId: id, job: await core.waitForJob(job.id) };
}
const scenesOf = (projectId: string) => {
  const folder = core.resolveInProject(projectId, "scenes");
  return existsSync(folder) ? readdirSync(folder) : [];
};
/** What a published scene is, apart from what it says of the file it came from. */
function publishedContent(projectId: string): string {
  const revision = core.listArtifactsOfKind(projectId, "scene_revision")[0]?.meta.sceneRevision;
  const folder = core.resolveInProject(projectId, `scenes/${String(revision)}`);
  const { source: _source, ...json } = JSON.parse(readFileSync(join(folder, "scene.json"), "utf8")) as Record<string, unknown>;
  return `${JSON.stringify(json)}\n${readFileSync(join(folder, "scene.bin")).toString("base64")}`;
}

test("of 160 copies of the test files with random bytes changed (fixed seed), none is published in part; each refused copy has a reason in plain words and leaves no folder under scenes/", MANY_IMPORTS, async () => {
  const files = [room(), oneBox()];
  const whole: string[] = [];
  for (const bytes of files) {
    const { projectId, job } = await importInNewProject(bytes);
    assert.equal(job.status, "succeeded", `the unchanged file is published: ${job.error}`);
    whole.push(publishedContent(projectId));
  }

  const random = seeded(152);
  let refused = 0;
  for (let copy = 0; copy < 160; copy++) {
    const which = copy % files.length;
    const bytes = Buffer.from(files[which]!);
    const changes = 1 + Math.floor(random() * 4);
    for (let i = 0; i < changes; i++) {
      const at = Math.floor(random() * bytes.length);
      bytes[at] = (bytes[at]! + 1 + Math.floor(random() * 255)) % 256;
    }
    const { projectId, job } = await importInNewProject(bytes);
    if (job.status === "succeeded") {
      assert.equal(publishedContent(projectId), whole[which], `copy ${copy} is published, and not as the whole file`);
      continue;
    }
    refused++;
    assert.equal(job.status, "failed", `copy ${copy}`);
    assert.match(job.reason ?? "", SENTENCE, `copy ${copy}: the reason is a sentence: ${job.reason}`);
    assert.notEqual(job.reason, core.GENERAL_REASON, `copy ${copy}`);
    assert.doesNotMatch(job.reason ?? "", INTERNAL_WORDS, `copy ${copy}: in plain words`);
    assert.doesNotMatch(job.reason ?? "", /openskp|skppy|zod|SIG[A-Z]+|stack|\bat \S+ \(/i, `copy ${copy}: in plain words`);
    assert.deepEqual(scenesOf(projectId), [], `copy ${copy} leaves a folder under scenes/`);
    assert.deepEqual(core.listArtifactsOfKind(projectId, "scene_revision"), [], `copy ${copy} is registered`);
  }
  // Nearly all bytes of the files are checked by the container's checksums: most copies are refused.
  assert.ok(refused >= 100, `${refused} of 160 copies refused`);
});
