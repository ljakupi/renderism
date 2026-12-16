// Issue #30 (S2 · Materials from the file): what the reader returns and what it refuses.
//
//   extractSkp(file, outDir, { limits? }) -> Promise<{
//     version: "26.2.0",               from the file's header, without the braces
//     thumbnail: string | null,        the model thumbnail (meta/model_thumbnail.png), written into outDir
//     materials: [{
//       name,                          as SketchUp shows it: without the brackets of "[Oak]"
//       color: { r, g, b }, opacity,   0 to 255; opacity 0 to 1, 1 is opaque
//       texture: { file, widthM, heightM } | null,   the real size of one repeat, in metres (the file has inches)
//       pbr: { metalness?, roughness?, normalScale?, occlusionStrength? } | null,   only the fields the file switches on
//     }],
//     tags: [{ name, color }],         the colours of the tags ("Layer_roof" is the tag "roof"), not materials
//   }>
// `file` is the path of the .skp. Files are written under outDir, made when it is missing, and named
// relative to it. Entries the file has beside these are not needed: a file without a thumbnail is read too.
//
//   limits: { maxEntries, maxUnpackedBytes }: how many entries the archive may have, and what all of them
//   together may take unpacked (model.dat and the rest included). Exactly the limit is allowed.
//
// A file that cannot be read rejects with an error that carries a `reason` in plain words
// (FailureWithReason of @renderism/core), one for each of: not a SketchUp file, damaged, older format.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { DAMAGED, filesUnder, FIXTURE, materialEntry, materialXml, NOT_SKETCHUP, OLDER_FORMAT, skpFile, skpHeader, smallSkp, zip, type Entry } from "./support/skp-files.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-skp-"));
process.env.RENDERISM_DATA_DIR = join(dir, "data");
const { reasonOf } = await import("@renderism/core");
after(() => rmSync(dir, { recursive: true, force: true }));

type Limits = { maxEntries?: number; maxUnpackedBytes?: number };
let count = 0;
/** A folder of its own for one reading, with the file in it and `out` two levels down, so a step or two out of it is still seen. */
function place(bytes: Uint8Array) {
  const root = join(dir, `case-${++count}`);
  mkdirSync(join(root, "project"), { recursive: true });
  const file = join(root, "model.skp");
  writeFileSync(file, bytes);
  return { root, file, out: join(root, "project", "extracted") };
}
async function extract(at: { file: string; out: string }, limits?: Limits) {
  const { extractSkp } = await import("../src/index.ts");
  return limits ? extractSkp(at.file, at.out, { limits }) : extractSkp(at.file, at.out);
}
async function read(bytes: Uint8Array, limits?: Limits) {
  const at = place(bytes);
  return { ...at, contents: await extract(at, limits) };
}

/** Read a file that must be refused: nothing outside the target folder may change. Returns the plain reason. */
async function refused(bytes: Uint8Array, limits?: Limits): Promise<string> {
  const at = place(bytes);
  await import("../src/index.ts");
  const before = filesUnder(at.root, at.out);
  let error: unknown;
  try {
    await extract(at, limits);
  } catch (thrown) {
    error = thrown;
  }
  assert.ok(error, "the file is refused");
  assert.deepEqual(filesUnder(at.root, at.out), before, "nothing is written outside the target folder");
  const reason = reasonOf(error);
  assert.ok(reason, `the refusal carries a reason in plain words: ${String(error)}`);
  assert.match(reason, /^[A-Z].{14,}[.!]$/s, "the reason is a sentence");
  assert.doesNotMatch(reason, /\b(zip|xml|entry|entries|container|central directory|header|undefined|null)\b|\/|\\/i, "the reason has no internal words or paths");
  return reason;
}

const named = <T extends { name: string }>(list: T[], name: string): T => {
  const found = list.filter((item) => item.name === name);
  assert.equal(found.length, 1, `"${name}" is there once among: ${list.map((item) => item.name).join(", ")}`);
  return found[0]!;
};
const near = (actual: number | undefined, expected: number, what: string) =>
  assert.ok(actual !== undefined && Math.abs(actual - expected) < 0.001, `${what}: expected ${expected}, got ${actual}`);

// --- The fixture ------------------------------------------------------------------------------------

const fixtureBytes = readFileSync(FIXTURE);
let fixtureRead: ReturnType<typeof read> | undefined;
const fixture = () => (fixtureRead ??= read(fixtureBytes));

test("fixture: the version is 26.2.0", async () => {
  assert.equal((await fixture()).contents.version, "26.2.0");
});

test("fixture: 27 surface materials, and its 4 tag colours apart from them", async () => {
  const { contents } = await fixture();
  assert.equal(contents.materials.length, 27);
  assert.deepEqual(contents.materials.filter((material) => /layer/i.test(material.name)), []);
  assert.deepEqual(contents.tags.map((tag) => tag.name).sort(), ["1st floor", "2nd floor", "Layer0", "roof"]);
  assert.deepEqual(named(contents.tags, "roof").color, { r: 153, g: 0, b: 255 });
  assert.deepEqual(named(contents.tags, "1st floor").color, { r: 102, g: 68, b: 0 });
});

test("fixture: 16 materials have a texture file that exists after extraction, under a safe name", async () => {
  const { contents, out } = await fixture();
  const textured = contents.materials.filter((material) => material.texture !== null);
  assert.equal(textured.length, 16);
  for (const { name, texture } of textured) {
    assert.match(texture!.file, /^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/, `${name}: ${texture!.file}`);
    assert.equal(readFileSync(join(out, texture!.file)).subarray(0, 2).toString("hex"), "ffd8", `${name}: its file is the JPEG`);
  }
});

test('fixture: "Cladding Stucco White" is RGB 250, 250, 250 and opaque, with its own texture image', async () => {
  const { contents, out } = await fixture();
  const stucco = named(contents.materials, "Cladding Stucco White");
  assert.deepEqual(stucco.color, { r: 250, g: 250, b: 250 });
  assert.equal(stucco.opacity, 1);
  assert.ok(stucco.texture);
  assert.equal(readFileSync(join(out, stucco.texture.file)).length, 11_522);
});

test('fixture: "Translucent Glass Gray" is not opaque: three quarters of the light goes through', async () => {
  const glass = named((await fixture()).contents.materials, "Translucent Glass Gray");
  assert.deepEqual(glass.color, { r: 128, g: 128, b: 128 });
  near(glass.opacity, 0.25, "opacity");
  assert.equal(glass.texture, null);
});

test("fixture: every other material is opaque, also the ones whose transparency is stored but switched off", async () => {
  const { contents } = await fixture();
  // "Color_B20", "Mirror 01" and "*1" have a transparency in the file that SketchUp does not use.
  assert.deepEqual(contents.materials.filter((material) => material.opacity !== 1).map((material) => material.name), ["Translucent Glass Gray"]);
});

test("fixture: a texture's size is the real size of one repeat, in metres", async () => {
  const { materials } = (await fixture()).contents;
  for (const [name, width, height] of [["Modern Siding", 0.973, 0.973], ["Cladding Stucco White", 0.4572, 0.6858], ["*1", 1, 1], ["*27", 0.1, 0.1]] as const) {
    const { texture } = named(materials, name);
    near(texture?.widthM, width, `${name}, width`);
    near(texture?.heightM, height, `${name}, height`);
  }
});

test("fixture: a texture kept in another material's folder is found (two carpets share one image)", async () => {
  const { contents, out } = await fixture();
  const [first, second] = ["*26", "*27"].map((name) => named(contents.materials, name));
  assert.deepEqual([first!.color, second!.color], [{ r: 228, g: 234, b: 230 }, { r: 140, g: 135, b: 129 }]);
  for (const material of [first!, second!]) assert.equal(readFileSync(join(out, material.texture!.file)).length, 13_706, material.name);
});

test("fixture: names are as SketchUp shows them: no library brackets, no XML escapes, and none lost or merged", async () => {
  const names = (await fixture()).contents.materials.map((material) => material.name);
  assert.equal(new Set(names).size, 27);
  for (const name of names) assert.doesNotMatch(name, /^\[.*\]$|&(lt|gt|amp|quot);/);
  for (const name of ["Modern Siding", "_Modern Siding_", "images-11", "0135_DarkGray", "*5"]) assert.ok(names.includes(name), name);
});

test("fixture: the thumbnail of the model is extracted", async () => {
  const { contents, out } = await fixture();
  assert.ok(contents.thumbnail);
  const bytes = readFileSync(join(out, contents.thumbnail));
  assert.equal(bytes.subarray(1, 4).toString("latin1"), "PNG");
  assert.equal(bytes.length, 41_536, "meta/model_thumbnail.png, not the preview beside it");
});

test("fixture: no physically based field is switched on, so none is returned", async () => {
  const { materials } = (await fixture()).contents;
  assert.equal(materials.length, 27);
  assert.deepEqual(materials.filter((material) => material.pbr !== null), []);
});

test("fixture: the author's own folders are not in what is returned", async () => {
  assert.doesNotMatch(JSON.stringify((await fixture()).contents), /Users|Ieva|AppData|eDati/i);
});

// --- Small files ------------------------------------------------------------------------------------

test("the physically based fields that are set are returned, and only those", async () => {
  const { contents } = await read(skpFile([
    materialEntry("Steel", { name: "Steel", pbr: { metalness: 0.9, roughness: 0.35 } }),
    materialEntry("Brick", { name: "Brick", pbr: { roughness: 0, normalScale: 0.5, occlusionStrength: 0.8 } }),
    materialEntry("Paint", { name: "Paint" }),
  ]));
  assert.deepEqual(named(contents.materials, "Steel").pbr, { metalness: 0.9, roughness: 0.35 });
  assert.deepEqual(named(contents.materials, "Brick").pbr, { roughness: 0, normalScale: 0.5, occlusionStrength: 0.8 });
  assert.equal(named(contents.materials, "Paint").pbr, null);
});

test("textures with the same file name in different materials keep their own images, whatever their case", async () => {
  const texture = (file: string) => ({ path: `./${file}`, xScale: 10, yScale: 10 });
  const { contents, out } = await read(skpFile([
    materialEntry("a", { name: "A", texture: texture("wood & oak (1).jpg") }),
    { name: "materials/a/wood & oak (1).jpg", data: "image of A", deflate: true },
    materialEntry("b", { name: "B", texture: texture("wood & oak (1).jpg") }),
    { name: "materials/b/wood & oak (1).jpg", data: "image of B" },
    materialEntry("c", { name: "C", texture: texture("WOOD & OAK (1).JPG") }),
    { name: "materials/c/WOOD & OAK (1).JPG", data: "image of C" },
  ]));
  for (const name of ["A", "B", "C"]) {
    const { file } = named(contents.materials, name).texture!;
    assert.match(file, /^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/);
    assert.equal(readFileSync(join(out, file), "utf8"), `image of ${name}`);
  }
});

test("a file without a thumbnail or materials of its own is read: there is none, and that is not a fault", async () => {
  const { contents } = await read(skpFile([materialEntry("Layer_Layer0", { name: "Layer_Layer0", rgb: [1, 2, 3] })], "21.0.339"));
  assert.deepEqual(contents, { version: "21.0.339", thumbnail: null, materials: [], tags: [{ name: "Layer0", color: { r: 1, g: 2, b: 3 } }] });
});

test("a texture the file does not hold leaves the material without one, and a file beside the project is never taken for it", async () => {
  const at = place(skpFile([
    materialEntry("Oak", { name: "Oak", rgb: [150, 111, 51], texture: { path: "../../outside.jpg", xScale: 10, yScale: 10 } }),
    materialEntry("Ash", { name: "Ash", texture: { path: "./gone.jpg", xScale: 10, yScale: 10 } }),
  ]));
  for (const path of ["outside.jpg", "project/outside.jpg"]) writeFileSync(join(at.root, path), "private");
  const { materials } = await extract(at);
  assert.deepEqual(named(materials, "Oak").color, { r: 150, g: 111, b: 51 });
  assert.deepEqual(materials.map((material) => material.texture), [null, null]);
  assert.ok(![...filesUnder(at.out).values()].includes(Buffer.from("private").toString("base64")));
});

// --- Files that are refused -------------------------------------------------------------------------

test("a text file renamed to .skp is refused as not a SketchUp file, and so are an empty file and another program's archive", async () => {
  for (const bytes of [Buffer.from("Notes about the house.\n".repeat(200)), Buffer.alloc(0), zip([{ name: "word/document.xml", data: "<w/>" }])]) {
    const reason = await refused(bytes);
    assert.match(reason, NOT_SKETCHUP);
    assert.doesNotMatch(reason, DAMAGED);
  }
});

test("a truncated copy of the fixture is refused as damaged, wherever it was cut", async () => {
  for (const length of [fixtureBytes.length - 30, Math.floor(fixtureBytes.length / 2), 200, 60]) {
    assert.match(await refused(fixtureBytes.subarray(0, length)), DAMAGED, `cut to ${length} bytes`);
  }
});

test("a file saved before SketchUp 2021 is refused with what to do: save it in a newer format", async () => {
  const body = Buffer.alloc(4000, "CArchive ");
  // An older file can hold the first bytes of a zip by chance, for example in an image.
  for (const bytes of [Buffer.concat([skpHeader("20.0.362"), body]), Buffer.concat([skpHeader("8.0.3117"), body, Buffer.from("504b0304", "hex"), body])]) {
    const reason = await refused(bytes);
    assert.match(reason, OLDER_FORMAT);
    assert.doesNotMatch(reason, DAMAGED);
  }
});

test("an archive with an entry named ../x, or any other name that leads out of the folder, is refused and writes nothing outside", async () => {
  for (const name of ["../x", "materials/../../x", "materials/[Oak]/../../../x.jpg", "..\\x", "C:\\x", "/x", join(dir, "absolute.txt")]) {
    assert.ok(await refused(smallSkp({ name, data: "outside" })), name);
    assert.ok(!existsSync(join(dir, "absolute.txt")), name);
  }
});

test("two dots inside a name lead nowhere: such a file is read", async () => {
  const { contents } = await read(smallSkp({ name: "thumbnails/Door 80..90 cm.png", data: "image" }));
  assert.deepEqual(contents.materials.map((material) => material.name), ["Oak"]);
});

test("a file with more entries than the limit is refused; one with exactly as many is read", async () => {
  const bytes = smallSkp({ name: "thumbnails/1.png", data: "1" }, { name: "thumbnails/2.png", data: "2" });
  assert.equal((await read(bytes, { maxEntries: 3 })).contents.materials.length, 1);
  assert.ok(await refused(bytes, { maxEntries: 2 }));
});

test("a file that unpacks to more than the limit is refused; one that unpacks to exactly the limit is read", async () => {
  const entries: Entry[] = [materialEntry("Oak", { name: "Oak" }), { name: "model.dat", data: Buffer.alloc(50_000), deflate: true }];
  const total = entries.reduce((sum, entry) => sum + Buffer.from(entry.data).length, 0);
  assert.equal((await read(skpFile(entries), { maxUnpackedBytes: total })).contents.materials.length, 1);
  assert.ok(await refused(skpFile(entries), { maxUnpackedBytes: total - 1 }));
});

test("a texture that unpacks to more than it claims is refused, and is not written past the limit", async () => {
  const MB = 1024 * 1024;
  const at = place(skpFile([
    materialEntry("Oak", { name: "Oak", texture: { path: "./oak.jpg", xScale: 10, yScale: 10 } }),
    { name: "materials/Oak/oak.jpg", data: Buffer.alloc(8 * MB), deflate: true, claims: 10 },
  ]));
  const { extractSkp } = await import("../src/index.ts");
  await assert.rejects(extractSkp(at.file, at.out, { limits: { maxUnpackedBytes: MB } }), (error) => Boolean(reasonOf(error)));
  for (const [name, bytes] of filesUnder(at.out)) assert.ok(Buffer.from(bytes, "base64").length <= MB, name);
});

test("without limits given, a file that claims to unpack to 40 GB is refused", async () => {
  assert.ok(await refused(smallSkp(...Array.from({ length: 10 }, (_, i): Entry => ({ name: `thumbnails/${i}.png`, data: "x", deflate: true, claims: 0xfffffff0 })))));
});

test("an entry whose checksum does not match its content is refused as damaged: a texture, and the description of a material", async () => {
  const oak = materialEntry("Oak", { name: "Oak", texture: { path: "./oak.jpg", xScale: 10, yScale: 10 } });
  const image: Entry = { name: "materials/Oak/oak.jpg", data: "image of oak" };
  assert.equal((await read(skpFile([oak, image]))).contents.materials.length, 1);
  assert.match(await refused(skpFile([oak, { ...image, checksum: 1 }])), DAMAGED, "the texture");
  assert.match(await refused(skpFile([{ ...oak, checksum: 1 }, image])), DAMAGED, "the material");
});

// --- The description of a material ------------------------------------------------------------------

const OAK = materialXml({ name: "Oak", rgb: [150, 111, 51], texture: { path: "./oak.jpg", xScale: 10, yScale: 20 }, pbr: { roughness: 0.4 } });
/** A file with one material, described by `xml`. */
const describedBy = (xml: string) => skpFile([{ name: "materials/Oak/material.xml", data: xml, deflate: true }, { name: "materials/Oak/oak.jpg", data: "image of oak" }]);
/** The description of the oak with one part of it replaced. */
function changed(from: string, to: string): string {
  assert.ok(OAK.includes(from), from);
  return OAK.replace(from, to);
}
const padded = (bytes: number) => changed("  </mat:material>", `${" ".repeat(bytes)}  </mat:material>`);

test("a material.xml that is far too large (32 MB) is refused; one of 1 MB is read", async () => {
  const MB = 1024 * 1024;
  assert.equal((await read(describedBy(padded(MB)))).contents.materials.length, 1);
  assert.ok(await refused(describedBy(padded(32 * MB))));
});

test("a material.xml with a missing or invalid value is refused as damaged, not read as some other material", async () => {
  for (const [what, xml] of [
    ["nothing in it", ""],
    ["not a material", "<other/>"],
    ["no name", changed(' name="Oak"', "")],
    ["no red", changed(' colorRed="150"', "")],
    ["a red that is not a number", changed('colorRed="150"', 'colorRed="red"')],
    ["a red above 255", changed('colorRed="150"', 'colorRed="256"')],
    ["a red below 0", changed('colorRed="150"', 'colorRed="-1"')],
    ["a texture size that is not a number", changed('xScale="10"', 'xScale="wide"')],
    ["a roughness that is not a number", changed("<mat:roughnessFactor>0.4<", "<mat:roughnessFactor>rough<")],
  ] as const) {
    assert.match(await refused(describedBy(xml)), DAMAGED, what);
  }
});

test("a material.xml with an empty value is refused as damaged: empty is not 0", async () => {
  for (const [what, xml] of [
    ["an empty red", changed('colorRed="150"', 'colorRed=""')],
    ["an empty transparency that is switched on", changed('trans="0" useTrans="0"', 'trans="" useTrans="1"')],
    ["an empty roughness that is switched on", changed("<mat:roughnessFactor>0.4<", "<mat:roughnessFactor><")],
  ] as const) {
    assert.match(await refused(describedBy(xml)), DAMAGED, what);
  }
});

test("a comment or a CDATA block that holds elements of the same names does not change the material", async () => {
  const other = materialXml({ name: "Wrong", rgb: [1, 2, 3], texture: { path: "./wrong.jpg", xScale: 99, yScale: 99 }, pbr: { metalness: 0.9, roughness: 0.9, normalScale: 0.9, occlusionStrength: 0.9 } }).replace(/^<\?xml.*\n/, "");
  const plain = (await read(describedBy(OAK))).contents;
  assert.deepEqual(plain.materials.map(({ name, pbr }) => ({ name, pbr })), [{ name: "Oak", pbr: { roughness: 0.4 } }]);
  for (const [what, block] of [["comment", `<!-- <![CDATA[ ${other} -->`], ["CDATA block", `<mat:note><![CDATA[ <!-- ${other} ]]></mat:note>`]] as const) {
    for (const before of ["  <mat:material ", "    <mat:texture ", "    <mat:pbrMR "]) {
      assert.deepEqual((await read(describedBy(changed(before, `${block}\n${before}`)))).contents, plain, `${what} before ${before.trim()}`);
    }
  }
});
