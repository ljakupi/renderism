// Issue #150: the JSON Schemas in contracts/ are generated from the zod schemas and committed, for the
// workers in other languages. They must equal what `corepack pnpm contracts` writes now.
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { cubeScene, importRecord, mockAdapter, skpFile, temporaryFolder } from "./support/scene-files.ts";
import { writeFileSync } from "node:fs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FILES = ["contracts/scene/scene.schema.json", "contracts/scene/import.schema.json"];
const load = () => import("../src/index.ts");
const loadScript = () => import("../scripts/contracts.ts");
const folders: string[] = [];
after(() => { for (const folder of folders) rmSync(folder, { recursive: true, force: true }); });

test("the committed contracts/scene/scene.schema.json and import.schema.json equal what the contracts script generates", async () => {
  const { generateContracts } = await loadScript();
  const generated: Record<string, string> = await generateContracts();
  for (const file of FILES) {
    assert.ok(file in generated, `the contracts script generates ${file}`);
    const path = join(ROOT, file);
    assert.ok(existsSync(path), `${file} is committed`);
    assert.equal(readFileSync(path, "utf8"), generated[file], `${file} differs from what \`corepack pnpm contracts\` generates; run it and commit the result`);
  }
});

test("the generated schemas describe every field of scene.json version 1 and of import.json", async () => {
  const { generateContracts } = await loadScript();
  const generated: Record<string, string> = await generateContracts();
  const sceneFields = Object.keys(JSON.parse(generated[FILES[0]!]!).properties ?? {}).sort();
  assert.deepEqual(sceneFields, ["capabilities", "findings", "layers", "lights", "materials", "meshes", "occurrences", "site", "source", "sun", "units", "version", "views"]);
  const importFields = Object.keys(JSON.parse(generated[FILES[1]!]!).properties ?? {}).sort();
  assert.deepEqual(importFields, ["adapter", "boundsM", "counts", "findings", "peakMemoryMb", "sceneRevision", "skipped", "timings"]);
});

test("the root script `contracts` runs packages/scene/scripts/contracts.ts", () => {
  const scripts = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts ?? {};
  assert.match(scripts.contracts ?? "", /packages\/scene\/scripts\/contracts\.ts/);
});

test("a scene.json written by a mock adapter validates against the committed schema; a changed version does not", async () => {
  const { sceneRevision } = await load();
  const committed = JSON.parse(readFileSync(join(ROOT, FILES[0]!), "utf8"));
  const schema = z.fromJSONSchema(committed);
  const adapter = mockAdapter({ kind: "sketchup", sceneRevision });
  const folder = temporaryFolder();
  folders.push(folder);
  const file = join(folder, "house.skp");
  writeFileSync(file, skpFile({ do: "cube" }));
  const out = join(folder, "out");
  await adapter.extract(file, out, { signal: new AbortController().signal, progress() {} });
  const written = JSON.parse(readFileSync(join(out, "scene.json"), "utf8"));
  const result = schema.safeParse(written);
  assert.ok(result.success, JSON.stringify(result.error?.issues?.slice(0, 3)));
  assert.equal(schema.safeParse({ ...written, version: 2 }).success, false);
  assert.equal(schema.safeParse({ ...written, units: { ...written.units, upAxis: "y" } }).success, false, "the world is Z up");
});

test("sceneSchema and importRecordSchema accept what a reader writes", async () => {
  const { sceneSchema, importRecordSchema, sceneRevision } = await load();
  const scene = cubeScene();
  assert.ok(sceneSchema.safeParse(scene.json).success);
  const record = importRecord(scene.json, { id: "mock-skp", version: "1.0.0", settings: {} }, sceneRevision({ fileSha256: "0".repeat(64), adapterId: "mock-skp", adapterVersion: "1.0.0", settings: {} }));
  const parsed = importRecordSchema.safeParse(record);
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues?.slice(0, 3)));
  const committed = z.fromJSONSchema(JSON.parse(readFileSync(join(ROOT, FILES[1]!), "utf8")));
  assert.ok(committed.safeParse(record).success, "and the committed import schema accepts it");
});

test("sceneSchema refuses a provenance or capability outside its list, and a colour outside 0–255", async () => {
  const { sceneSchema } = await load();
  const { json } = cubeScene();
  assert.equal(sceneSchema.safeParse({ ...json, materials: [{ ...json.materials[0], provenance: "guessed" }] }).success, false);
  assert.equal(sceneSchema.safeParse({ ...json, capabilities: { ...json.capabilities, sun: "maybe" } }).success, false);
  assert.equal(sceneSchema.safeParse({ ...json, materials: [{ ...json.materials[0], color: [256, 0, 0] }] }).success, false);
  assert.equal(sceneSchema.safeParse({ ...json, materials: [{ ...json.materials[0], opacity: 1.5 }] }).success, false);
});
