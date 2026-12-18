// Issue #31: what the panel of a SketchUp file works out from what was read (apps/web/lib/skp-contents.ts).
// The wording is not tested, only the figures and what is left out:
//
//   versionName(version)                  has the year SketchUp goes by, and the version itself
//   materialLine({ texture, opacity })    has the size of one repeat of the texture, width before height, and how much can be
//                                         seen through a material that is not opaque, in percent
//   failures(file)                        the reasons of the parts that failed, each once; of a file
//                                         that no reader could read (`unreadable`) only the materials reader's
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ModelFile } from "@renderism/blender";
import { failures, materialLine, versionName } from "../lib/skp-contents.ts";

const repeat = (widthM: number, heightM: number) => ({ file: "materials/a/wall.jpg", widthM, heightM });

/** The two lengths in a line, in metres. A unit that is given once counts for both. */
function lengths(line: string): number[] {
  const [, width, widthUnit, height, heightUnit] = /([\d.]+)\s*(cm|m)?\s*[×x]\s*([\d.]+)\s*(cm|m)\b/.exec(line) ?? [];
  assert.ok(width && height && heightUnit, `"${line}" has a size`);
  const inMetres = (figure: string, unit: string) => Number(figure) * (unit === "cm" ? 0.01 : 1);
  return [inMetres(width, widthUnit ?? heightUnit), inMetres(height, heightUnit)];
}
const percent = (line: string) => /([\d.]+)\s*%/.exec(line)?.[1];

test("the version is given with its year", () => {
  for (const [version, year] of [["26.2.0", "2026"], ["21.0.339", "2021"]] as const) {
    assert.ok(versionName(version).includes(year) && versionName(version).includes(version), versionName(version));
  }
});

test("the size of one repeat is right, from millimetres to metres, also when width and height have other units", () => {
  for (const [width, height] of [[0.973, 0.973], [0.1, 0.0254], [0.004, 0.0996], [0.5, 2], [3.048, 0.61], [1, 0.999], [12.5, 10]] as const) {
    const line = materialLine({ texture: repeat(width, height), opacity: 1 });
    const [shownWidth, shownHeight] = lengths(line);
    for (const [shown, real] of [[shownWidth!, width], [shownHeight!, height]] as const) assert.ok(Math.abs(shown - real) <= real * 0.02, `${real} m in "${line}"`);
  }
});

test("a material without a texture has no size", () => {
  assert.doesNotMatch(materialLine({ texture: null, opacity: 1 }), /\d/);
});

test("how much can be seen through a material is the rest of its opacity; nothing is said of an opaque one", () => {
  for (const texture of [null, repeat(1, 1)]) {
    assert.equal(percent(materialLine({ texture, opacity: 0.25 })), "75");
    assert.equal(percent(materialLine({ texture, opacity: 0 })), "100");
    assert.equal(percent(materialLine({ texture, opacity: 1 })), undefined);
  }
});

test("the reasons of the parts that failed are given, one that both share only once, and none for what is read or being read", () => {
  const file = (surfaces: unknown, geometry: unknown) => ({ inputId: "1", filename: "house.skp", source: "inputs/house.skp", surfaces, geometry }) as ModelFile;
  const failed = (reason: string) => ({ status: "failed", reason });
  const read = { status: "read", scenes: [], site: null };
  assert.deepEqual(failures(file(failed("Damaged."), failed("Damaged."))), ["Damaged."]);
  assert.deepEqual(failures(file(failed("Damaged."), failed("No Blender."))), ["Damaged.", "No Blender."]);
  assert.deepEqual(failures(file({ status: "reading" }, failed("No Blender."))), ["No Blender."]);
  assert.deepEqual(failures(file({ status: "reading" }, read)), []);
});

test("a file that no reader could read gives one reason, the materials reader's; two problems of a file that was read give both, and the same sentence from both is given once", () => {
  const file = (geometryReason: string, unreadable?: true) => ({
    inputId: "1", filename: "house.skp", source: "inputs/house.skp",
    surfaces: { status: "failed", reason: "The materials are damaged." }, geometry: { status: "failed", reason: geometryReason }, ...(unreadable ? { unreadable } : {}),
  }) satisfies ModelFile;
  assert.deepEqual(failures(file("The scene is damaged.", true)), ["The materials are damaged."]);
  assert.deepEqual(failures(file("The scene is damaged.")), ["The materials are damaged.", "The scene is damaged."]);
  assert.deepEqual(failures(file("The materials are damaged.")), ["The materials are damaged."]);
});
