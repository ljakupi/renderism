// Issue #31 (S3 · Model audit and "what's in your file"): the audit, a function over what was read from a file.
//
//   auditModel({ materials, scenes, site, work }) -> {
//     unclearNames: string[],      names that say nothing about the material ("_1", "Color_000", "images-11")
//     untextured: string[],        materials without a texture image
//     clearGlass: string[],        materials that are fully transparent (opacity 0)
//     savedScenes: { count, names } | "unknown",
//     site: { ground, neighbours } | "unknown" | "not needed",
//   }
// `materials` is the list extractSkp gives (names are listed as they are in it, in its order), `scenes` the names
// of the saved scenes and `site` what readSkpModel says of the surroundings (site-context.test.ts); both
// are null when they are not known. `work` is what the renders are for: "exterior", "interior", or null when nothing
// says so. The site is "not needed" for "interior" only. The audit informs: it never throws for what it finds.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { SkpMaterial } from "../src/index.ts";
import { FIXTURE } from "./support/skp-files.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-skp-audit-"));
process.env.RENDERISM_DATA_DIR = join(dir, "data");
after(() => rmSync(dir, { recursive: true, force: true }));

type Asked = { materials: SkpMaterial[]; scenes: string[] | null; site: { ground: boolean; neighbours: boolean } | null; work: "exterior" | "interior" | null };
const EMPTY: Asked = { materials: [], scenes: [], site: { ground: true, neighbours: true }, work: "exterior" };
async function audit(asked: Partial<Asked>) {
  const { auditModel } = await import("../src/index.ts");
  return auditModel({ ...EMPTY, ...asked });
}
const material = (name: string, more: Partial<SkpMaterial> = {}): SkpMaterial => ({ name, color: { r: 120, g: 110, b: 100 }, opacity: 1, texture: null, pbr: null, ...more });
const TEXTURE = { file: "textures/1-wall.jpg", widthM: 1, heightM: 1 };

let fixture: Promise<SkpMaterial[]> | undefined;
const fixtureMaterials = () => (fixture ??= import("../src/index.ts").then(({ extractSkp }) => extractSkp(FIXTURE, join(dir, "fixture"))).then(({ materials }) => materials));

test("fixture: the unnamed materials are listed, and the ones whose name says what they are made of are not", async () => {
  const { unclearNames } = await audit({ materials: await fixtureMaterials() });
  // "0135_DarkGray", "<Black>" and "<Burnt Umber>1" name a colour and no material: either answer is right for them.
  const named = unclearNames.filter((name) => !["0135_DarkGray", "<Black>", "<Burnt Umber>1"].includes(name));
  assert.deepEqual(named, ["*5", "Color_000", "images-11", "images-12", "*1", "Color_008", "Color_B20", "*27", "*26", "Color_C09"]);
});

test("fixture: the 11 materials without a texture are listed", async () => {
  const { untextured } = await audit({ materials: await fixtureMaterials() });
  assert.deepEqual(untextured, [
    "Translucent Glass Gray", "0135_DarkGray", "*5", "Metal_Corrogated_Shiny2", "Color_000", "Wood Veneer 01",
    "<Black>", "Color_008", "Color_B20", "Vegetation Blur 03", "Color_C09",
  ]);
});

test("fixture: its glass lets three quarters of the light through, so it is not reported as fully transparent", async () => {
  assert.deepEqual((await audit({ materials: await fixtureMaterials() })).clearGlass, []);
});

test("names that say nothing are listed: numbers, colour codes, image names and a program's defaults", async () => {
  const names = ["_1", "*12", "003", "Color_000", "Color_M07", "images-11", "IMG_2041", "Material", "Material 12"];
  assert.deepEqual((await audit({ materials: names.map((name) => material(name)) })).unclearNames, names);
});

test("names that say something are not listed, whatever their language, numbering or punctuation", async () => {
  const names = ["Oak", "Brick_02", "_Modern Siding_", "Blacktop Old 02", "Eiche hell", "Beton", "木材", "Colored Concrete"];
  assert.deepEqual((await audit({ materials: names.map((name) => material(name)) })).unclearNames, []);
});

test("a material with a texture is not listed as untextured, and one with an unclear name and no texture is in both lists", async () => {
  const found = await audit({ materials: [material("Oak", { texture: TEXTURE }), material("images-3", { texture: TEXTURE }), material("_1")] });
  assert.deepEqual([found.untextured, found.unclearNames], [["_1"], ["images-3", "_1"]]);
});

test("glass that is fully transparent is listed, and glass that can just be seen is not", async () => {
  const found = await audit({ materials: [material("Glass Clear", { opacity: 0 }), material("Glass Thin", { opacity: 0.05 }), material("Wall")] });
  assert.deepEqual(found.clearGlass, ["Glass Clear"]);
});

test("the saved scenes are counted and named; none is said as none, and not known is not said as none", async () => {
  assert.deepEqual((await audit({ scenes: ["Street", "Grundriß / Plan"] })).savedScenes, { count: 2, names: ["Street", "Grundriß / Plan"] });
  assert.deepEqual((await audit({ scenes: [] })).savedScenes, { count: 0, names: [] });
  assert.equal((await audit({ scenes: null })).savedScenes, "unknown");
});

test("for exterior work, and while nothing says what the work is, the audit says whether the file has ground and neighbours", async () => {
  for (const work of ["exterior", null] as const) {
    assert.deepEqual((await audit({ work, site: { ground: false, neighbours: false } })).site, { ground: false, neighbours: false });
    assert.deepEqual((await audit({ work, site: { ground: true, neighbours: false } })).site, { ground: true, neighbours: false });
    assert.equal((await audit({ work, site: null })).site, "unknown", "not read is not the same as not there");
  }
});

test("a file for interiors only is not reported as lacking a site", async () => {
  for (const site of [{ ground: false, neighbours: false }, null]) assert.equal((await audit({ work: "interior", site })).site, "not needed");
});

test("a file without any material is audited too", async () => {
  const found = await audit({});
  assert.deepEqual([found.unclearNames, found.untextured, found.clearGlass], [[], [], []]);
});
