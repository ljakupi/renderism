// Issue #169 (M21 · Image helpers, AI clients and image checks in packages of their own): where each moved
// name lives, and which way the packages depend on each other.
//   Dependency direction (docs/architecture/model-route.md §2): images <- ai, verification <- render <- agent.
//   @renderism/images imports nothing of ours; @renderism/ai and @renderism/verification never import
//   @renderism/render or @renderism/agent. Checked in every package.json and in every import of their src.
//   No name has two homes: each moved name is exported by its new package and by none of
//   @renderism/images, @renderism/ai, @renderism/verification, @renderism/render, @renderism/agent besides.
//   @renderism/render/framing is gone; @renderism/verification/framing takes its place.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "renderism-package-homes-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"]) delete process.env[key];
after(() => rmSync(dir, { recursive: true, force: true }));

const PACKAGES = fileURLToPath(new URL("../../", import.meta.url));

// --- Dependency direction -------------------------------------------------------------------------

/** Every module specifier in the .ts files under a folder: static imports, re-exports, dynamic imports, require. */
function importsUnder(folder: string): { file: string; specifier: string }[] {
  const found: { file: string; specifier: string }[] = [];
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.[cm]?tsx?$/.test(entry.name)) continue;
    const file = join(entry.parentPath, entry.name);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)["']([^"']+)["']/g)) {
      found.push({ file: relative(PACKAGES, file), specifier: match[1]! });
    }
  }
  return found;
}

/** The packages of ours a package reaches: by name in package.json and in its imports, or by a relative path into another package. */
function reaches(name: string): { where: string; target: string }[] {
  const root = join(PACKAGES, name);
  assert.ok(existsSync(join(root, "package.json")), `packages/${name}/package.json exists`);
  assert.ok(existsSync(join(root, "src")), `packages/${name}/src exists`);
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Record<string, Record<string, string> | undefined>;
  const listed = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap((field) =>
    Object.keys(manifest[field] ?? {}).map((dependency) => ({ where: `packages/${name}/package.json ${field}`, target: dependency })),
  );
  const imported = importsUnder(join(root, "src")).flatMap(({ file, specifier }) => {
    if (specifier.startsWith("@renderism/")) return [{ where: file, target: specifier.split("/").slice(0, 2).join("/") }];
    if (!specifier.startsWith(".")) return [];
    const landsIn = relative(PACKAGES, resolve(dirname(join(PACKAGES, file)), specifier)).split(/[\\/]/)[0]!;
    return landsIn === name ? [] : [{ where: file, target: `packages/${landsIn}` }];
  });
  return [...listed, ...imported].filter(({ target }) => target.startsWith("@renderism/") || target.startsWith("packages/"));
}

const named = (found: { where: string; target: string }[]) => found.map(({ where, target }) => `${where} -> ${target}`);

test("dependency direction: @renderism/images imports no @renderism package", () => {
  assert.deepEqual(named(reaches("images")), []);
});

test("dependency direction: @renderism/ai imports neither @renderism/render nor @renderism/agent", () => {
  const found = reaches("ai").filter(({ target }) => ["@renderism/render", "@renderism/agent", "packages/render", "packages/agent"].includes(target));
  assert.deepEqual(named(found), []);
});

test("dependency direction: @renderism/verification imports neither @renderism/render nor @renderism/agent", () => {
  const found = reaches("verification").filter(({ target }) => ["@renderism/render", "@renderism/agent", "packages/render", "packages/agent"].includes(target));
  assert.deepEqual(named(found), []);
});

// docs/architecture/model-route.md §2: verification "never [depends] on render, ai or agent", and ai "depends on
// images and core". The two are siblings above images: neither reaches the other.
test("dependency direction: @renderism/verification does not import @renderism/ai", () => {
  const found = reaches("verification").filter(({ target }) => ["@renderism/ai", "packages/ai"].includes(target));
  assert.deepEqual(named(found), []);
});

test("dependency direction: @renderism/ai does not import @renderism/verification", () => {
  const found = reaches("ai").filter(({ target }) => ["@renderism/verification", "packages/verification"].includes(target));
  assert.deepEqual(named(found), []);
});

// --- One home for each moved name -----------------------------------------------------------------

const HOMES = {
  "@renderism/images": [
    "imageSize", "measureImage", "encodeImage", "readPart", "boxSize", "writeWebCopy", "THUMBNAIL_MAX_PIXELS", "thumbnailJpeg",
    "readPixels", "fromPixels", "pngFromPixels",
  ],
  "@renderism/ai": [
    "IMAGE_MODEL", "IMAGE_SIZES", "WORKING_SIZE", "DELIVERY_SIZE", "ESTIMATED_PRICE_USD", "NoImageReturned", "imageModelReason",
    "generateImage", "upscaleImage", "askModel", "mergeUsage", "usageCost", "CHECK_ESTIMATE_USD", "MODEL",
  ],
  "@renderism/verification": [
    "checkCamera", "framingChange", "storedCameraReport", "compareElement", "OUTSIDE_COLOUR", "checkAreas", "checkPairs",
    "BLANK", "PLANTING", "outlineMaps", "compareStructure",
  ],
} as const;

test("no name has two homes: each moved name is exported by its new package and not by @renderism/render or @renderism/agent", async () => {
  const exported: Record<string, string[]> = {};
  for (const specifier of [...Object.keys(HOMES), "@renderism/render"]) exported[specifier] = Object.keys(await import(specifier));
  exported["@renderism/agent"] = Object.keys(await import("../src/index.ts"));
  for (const [home, names] of Object.entries(HOMES)) {
    for (const name of names) {
      const homes = Object.keys(exported).filter((specifier) => exported[specifier]!.includes(name));
      assert.deepEqual(homes, [home], `${name} is exported by exactly ${home}`);
    }
  }
});

test("no name has two homes: @renderism/render/framing is gone and @renderism/verification/framing holds framingChange and storedCameraReport", async () => {
  const oldPath: string = "@renderism/render/framing";
  await assert.rejects(import(oldPath), "@renderism/render/framing can no longer be imported");
  const framing = await import("@renderism/verification/framing");
  const verification = await import("@renderism/verification");
  assert.deepEqual(Object.keys(framing).sort(), ["framingChange", "storedCameraReport"]);
  assert.equal(framing.framingChange, verification.framingChange);
  assert.equal(framing.storedCameraReport, verification.storedCameraReport);
});
