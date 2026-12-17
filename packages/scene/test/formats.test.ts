// Issue #150: which format a file really is (sniffFormat), and which reader takes it (adapterFor).
// A file whose name and content disagree, or a format the model route does not read, is refused in
// plain words before any reader is started.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Refusal, SceneAdapter } from "../src/index.ts";
import { fbxBinaryHeader, INTERNAL_WORDS, mockAdapter, PNG_MAGIC, skpFile, skpHeader, type MockAdapter } from "./support/scene-files.ts";

const load = () => import("../src/index.ts");
const bytes = (text: string) => new Uint8Array(Buffer.from(text, "utf8"));

let registered: Promise<{ skp: MockAdapter; fbx: MockAdapter }> | undefined;
const adapters = () => (registered ??= (async () => {
  const scene = await load();
  const skp = mockAdapter({ kind: "sketchup", sceneRevision: scene.sceneRevision });
  const fbx = mockAdapter({ kind: "archicad", sceneRevision: scene.sceneRevision });
  scene.registerSceneAdapter(skp);
  scene.registerSceneAdapter(fbx);
  return { skp, fbx };
})());

function assertRefusal(result: SceneAdapter | Refusal, code: string): Refusal {
  assert.ok(!("extract" in result), `refused, not given to ${"id" in result ? result.id : "a reader"}`);
  assert.equal(result.code, code, result.message);
  assert.match(result.message, /^[A-Z].{14,}[.!]$/s, "the reason is a sentence");
  assert.doesNotMatch(result.message, INTERNAL_WORDS, "in plain words");
  return result;
}

test("sniffFormat tells each format from the start of the file", async () => {
  const { sniffFormat } = await load();
  const cases: [string, Uint8Array][] = [
    ["skp", new Uint8Array(skpFile())],
    ["fbx-binary", new Uint8Array(fbxBinaryHeader())],
    ["fbx-ascii", bytes("; FBX 7.4.0 project file\n; Copyright 2026\n")],
    ["fbx-ascii", bytes("\n   \n; FBX 7.3.0 project file\n")],
    ["collada", bytes('<?xml version="1.0" encoding="utf-8"?>\n<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">')],
    ["ifc", bytes("ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');")],
    ["gltf", new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 0x40, 0, 0, 0])],
    ["gltf", bytes('{\n  "asset": { "version": "2.0" },\n  "scenes": []\n}')],
    ["image", new Uint8Array(PNG_MAGIC)],
    ["image", new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46])],
    ["image", new Uint8Array(Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x24, 0, 0, 0]), Buffer.from("WEBPVP8 ")]))],
    ["unknown", new Uint8Array()],
    ["unknown", bytes("Just some text that is not a model.\n")],
    ["unknown", bytes("hello\n; FBX 7.4.0 project file\n")],
    ["unknown", bytes('{"name":"not a glTF"}')],
  ];
  for (const [format, head] of cases) assert.equal(sniffFormat(head), format, Buffer.from(head.subarray(0, 40)).toString("latin1"));
});

test("sniffFormat reads only the first 4096 bytes", async () => {
  const { sniffFormat } = await load();
  const prolog = '<?xml version="1.0"?>\n<!--';
  const element = '-->\n<COLLADA version="1.4.1">';
  const within = bytes(prolog + "x".repeat(4096 - prolog.length - element.length - 10) + element);
  const beyond = bytes(prolog + "x".repeat(4200) + element);
  assert.equal(sniffFormat(within), "collada");
  assert.equal(sniffFormat(beyond), "unknown");
});

test("adapterFor gives a SketchUp file to the SketchUp reader and an FBX file to the FBX reader, whatever the case of the extension", async () => {
  const { adapterFor } = await load();
  const { skp, fbx } = await adapters();
  assert.equal(adapterFor("house.skp", new Uint8Array(skpHeader())), skp);
  assert.equal(adapterFor("HOUSE.SKP", new Uint8Array(skpHeader())), skp);
  assert.equal(adapterFor("house.fbx", new Uint8Array(fbxBinaryHeader())), fbx);
  assert.equal(adapterFor("House.FBX", bytes("; FBX 7.4.0 project file\n")), fbx);
});

test("an FBX file named .skp is refused with format-mismatch and a message that names FBX", async () => {
  const { adapterFor } = await load();
  const { skp, fbx } = await adapters();
  const refusal = assertRefusal(adapterFor("house.skp", new Uint8Array(fbxBinaryHeader())), "format-mismatch");
  assert.match(refusal.message, /FBX/);
  assert.deepEqual([skp.calls, fbx.calls], [[], []]);
});

test("a PNG named .fbx is refused with format-mismatch, saying it is an image", async () => {
  const { adapterFor } = await load();
  await adapters();
  const refusal = assertRefusal(adapterFor("house.fbx", new Uint8Array(PNG_MAGIC)), "format-mismatch");
  assert.match(refusal.message, /image|picture|PNG/i);
});

test("a .dae, a .ifc and a .pln are each refused with format-unsupported and a plain reason that says what to export instead", async () => {
  const { adapterFor } = await load();
  const { skp, fbx } = await adapters();
  const files: [string, Uint8Array][] = [
    ["house.dae", bytes('<?xml version="1.0"?>\n<COLLADA version="1.4.1">')],
    ["house.ifc", bytes("ISO-10303-21;\nHEADER;")],
    ["house.pln", new Uint8Array([0x47, 0x53, 0x50, 0x4c, 1, 2, 3, 4])],
  ];
  for (const [filename, head] of files) {
    const refusal = assertRefusal(adapterFor(filename, head), "format-unsupported");
    assert.match(refusal.message, /FBX|SketchUp/, filename);
  }
  assert.match(assertRefusal(adapterFor("house.pln", files[2]![1]), "format-unsupported").message, /FBX/, "from Archicad: save as FBX");
  assert.deepEqual([skp.calls, fbx.calls], [[], []]);
});

test(".pla, .rvt and .3dm are refused with format-unsupported as well", async () => {
  const { adapterFor } = await load();
  await adapters();
  for (const filename of ["library.pla", "house.rvt", "house.3dm"]) assertRefusal(adapterFor(filename, new Uint8Array([1, 2, 3, 4])), "format-unsupported");
});

test("a file no reader takes, such as .obj, or a file with no extension, is refused with format-unsupported in plain words", async () => {
  const { adapterFor } = await load();
  const { skp, fbx } = await adapters();
  assertRefusal(adapterFor("house.obj", bytes("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n")), "format-unsupported");
  assertRefusal(adapterFor("house", new Uint8Array(skpHeader())), "format-unsupported");
  assert.deepEqual([skp.calls, fbx.calls], [[], []]);
});
