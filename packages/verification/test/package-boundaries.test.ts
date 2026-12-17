// Issue #174, items 7 and 9: what this package shares with @renderism/images and @renderism/render.
//   7. Images are opened in one place: openImage from @renderism/images. structure.ts uses it and keeps
//      no opener of its own, so its outline maps and the crops cannot disagree about a picture's
//      orientation. Checked from the source, since the criterion is about where the code lives, and by
//      what compareStructure does with a picture stored on its side.
//   9. The tests of this package import nothing from packages/render.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "renderism-package-boundaries-"));
process.env.RENDERISM_DATA_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
/** A file's code without its comments, so a word in a comment does not count. */
const code = (path: string) => readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const tsFiles = (folder: string): string[] => readdirSync(folder, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".ts")).map((name) => join(folder, name));

test("7: structure.ts opens images with openImage from @renderism/images", () => {
  const structure = code(here("../src/structure.ts"));
  assert.match(structure, /import\s*\{[^}]*\bopenImage\b[^}]*\}\s*from\s*["']@renderism\/images["']/, "openImage is imported from @renderism/images");
  assert.match(structure, /\bopenImage\(/, "and used");
});

test("7: structure.ts keeps no image opener of its own: it calls neither sharp(path) nor .rotate()", () => {
  const structure = code(here("../src/structure.ts"));
  assert.doesNotMatch(structure, /\bsharp\(/, "no sharp(...) of its own");
  assert.doesNotMatch(structure, /\.rotate\(/, "no orientation of its own");
});

test("7: no source file of @renderism/verification applies the orientation tag itself; that is left to @renderism/images", () => {
  const where = tsFiles(here("../src")).filter((file) => /\.rotate\(/.test(code(file)));
  assert.deepEqual(where, []);
});

test("7: compareStructure sees a picture stored on its side the way it is displayed (regression guard)", async () => {
  const { compareStructure } = await import("../src/index.ts");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#ffffff"/><rect x="30" y="40" width="80" height="120" fill="#202020"/><rect x="170" y="20" width="100" height="40" fill="#404040"/></svg>`;
  const upright = join(dir, "upright.png");
  await sharp(Buffer.from(svg)).png().toFile(upright);
  // The same picture stored turned a quarter anticlockwise, with the tag that turns it back (6: clockwise).
  const sideways = join(dir, "sideways.jpg");
  await sharp(Buffer.from(svg)).rotate(-90).jpeg({ quality: 95 }).withMetadata({ orientation: 6 }).toFile(sideways);
  const same = await compareStructure(upright, sideways);
  const turned = join(dir, "turned.png");
  await sharp(Buffer.from(svg)).rotate(-90).resize(300, 200, { fit: "fill" }).png().toFile(turned);
  const other = await compareStructure(upright, turned);
  assert.ok(same.score > other.score + 0.2, `as displayed ${same.score}, turned ${other.score}`);
  assert.ok(same.score > 0.8, `as displayed: ${same.score}`);
});

test("9: no test under packages/verification imports from packages/render (regression guard)", () => {
  const files = tsFiles(here("."));
  assert.ok(files.length >= 4, `the tests are found: ${files.length}`);
  for (const file of files) {
    const imports = [...readFileSync(file, "utf8").matchAll(/(?:from\s*|import\s*\(\s*)["']([^"']+)["']/g)].map((m) => m[1]!);
    const fromRender = imports.filter((path) => /(^|[/\\])render[/\\]|@renderism\/render\b/.test(path));
    assert.deepEqual(fromRender, [], file);
  }
});
