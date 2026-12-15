// Issue #56: thumbnails. A small JPEG copy of an image in the project (an uploaded view or a
// render), made the first time it is asked for, kept in the project's folder under thumbs/, never
// remade, and removed with its view. The sizes are one short fixed list; the views panel's is
// 104 x 72 px (its 52 x 36 px box at twice its size).
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const dir = mkdtempSync(join(tmpdir(), "renderism-thumbs-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { ensureThumbnail, THUMBNAIL_SIZES } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** The sample building's street-side view (evals/fixtures/sample-building), 1480 x 740. */
const STREET_SIDE = fileURLToPath(new URL("../../../evals/fixtures/sample-building/views/street-side.jpg", import.meta.url));
const FROM_ABOVE = fileURLToPath(new URL("../../../evals/fixtures/sample-building/views/from-above.jpg", import.meta.url));

const newProject = (title: string) => core.createProject({ title }).id;
function addView(projectId: string, filename: string, bytes: Uint8Array) {
  return core.saveInput(projectId, { filename, mime: filename.endsWith(".png") ? "image/png" : "image/jpeg", bytes, kind: "snapshot" });
}
const addFixtureView = (projectId: string, path: string, filename: string) => addView(projectId, filename, readFileSync(path));
const thumbsDir = (projectId: string) => join(core.projectDir(projectId), "thumbs");

/** Every file under a folder, at any depth; none when the folder does not exist. */
function filesUnder(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(folder, entry.name)) : [join(folder, entry.name)]);
}

async function pixel(path: string, x: number, y: number): Promise<[number, number, number]> {
  const { data, info } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i]!, data[i + 1]!, data[i + 2]!];
}

test("thumbnails: the sizes are one fixed list, and the views panel's size is 104 x 72 px", () => {
  assert.deepEqual(THUMBNAIL_SIZES.panel, { width: 104, height: 72 });
});

test("thumbnails: the panel thumbnail of the sample building's street-side view is a JPEG of at most 104 x 72 px, under 20 KB, kept under thumbs/", async () => {
  const projectId = newProject("Street side");
  const view = addFixtureView(projectId, STREET_SIDE, "street-side.jpg");

  const path = await ensureThumbnail(projectId, view.relPath, "panel");

  assert.ok(path.startsWith(thumbsDir(projectId) + sep), `${path} is not under the project's thumbs/ folder`);
  const meta = await sharp(path).metadata();
  assert.equal(meta.format, "jpeg");
  assert.ok(meta.width! <= 104 && meta.height! <= 72, `the thumbnail is ${meta.width} x ${meta.height}`);
  // The view (2:1) is larger than the box both ways, so it fills the box, cropped to its shape.
  assert.deepEqual([meta.width, meta.height], [104, 72]);
  assert.ok(statSync(path).size < 20_000, `the thumbnail is ${statSync(path).size} bytes`);
});

test("thumbnails: asking for the same thumbnail a second time does not write the file again", async () => {
  const projectId = newProject("Asked twice");
  const view = addFixtureView(projectId, STREET_SIDE, "street-side.jpg");
  const first = await ensureThumbnail(projectId, view.relPath, "panel");
  const past = new Date("2026-01-01T00:00:00Z");
  utimesSync(first, past, past);
  const before = statSync(first);

  const second = await ensureThumbnail(projectId, view.relPath, "panel");

  assert.equal(second, first);
  const after = statSync(second);
  assert.equal(after.mtimeMs, before.mtimeMs, "the file was written again");
  assert.equal(after.ino, before.ino, "the file was replaced");
});

test("thumbnails: two requests at once for the same missing thumbnail leave one whole file and nothing half-written", async () => {
  const projectId = newProject("Asked at once");
  const view = addFixtureView(projectId, FROM_ABOVE, "from-above.jpg");

  const [a, b] = await Promise.all([ensureThumbnail(projectId, view.relPath, "panel"), ensureThumbnail(projectId, view.relPath, "panel")]);

  assert.equal(a, b);
  const meta = await sharp(a).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ["jpeg", 104, 72]);
  assert.deepEqual(filesUnder(thumbsDir(projectId)), [a], "only the finished thumbnail is left in thumbs/");
});

test("thumbnails: a source smaller than the box is not enlarged", async () => {
  const projectId = newProject("Small source");
  const small = await sharp({ create: { width: 60, height: 40, channels: 3, background: { r: 120, g: 110, b: 100 } } }).png().toBuffer();
  const view = addView(projectId, "small.png", small);

  const meta = await sharp(await ensureThumbnail(projectId, view.relPath, "panel")).metadata();

  assert.equal(meta.format, "jpeg");
  assert.ok(meta.width! <= 60 && meta.height! <= 40, `a 60 x 40 source became ${meta.width} x ${meta.height}`);
});

test("thumbnails: the transparent parts of an image are put on white", async () => {
  const projectId = newProject("Transparent");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="208" height="144"><rect x="84" y="52" width="40" height="40" fill="#203040"/></svg>`;
  const view = addView(projectId, "cut-out.png", await sharp(Buffer.from(svg)).png().toBuffer());

  const path = await ensureThumbnail(projectId, view.relPath, "panel");

  const [r, g, b] = await pixel(path, 2, 2);
  assert.ok(r > 240 && g > 240 && b > 240, `a transparent corner became rgb(${r}, ${g}, ${b}), not white`);
});

test("thumbnails: the photo's rotation is applied", async () => {
  const projectId = newProject("Rotated photo");
  // Stored 144 x 208, left half red and right half blue, tagged "rotate 90 degrees clockwise":
  // it is seen as 208 x 144 (the box's shape), red on top and blue below.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="144" height="208"><rect width="72" height="208" fill="#ff0000"/><rect x="72" width="72" height="208" fill="#0000ff"/></svg>`;
  const photo = await sharp(Buffer.from(svg)).jpeg({ quality: 95 }).withMetadata({ orientation: 6 }).toBuffer();
  assert.equal((await sharp(photo).metadata()).orientation, 6, "the test photo carries its rotation");
  const view = addView(projectId, "phone-photo.jpg", photo);

  const path = await ensureThumbnail(projectId, view.relPath, "panel");

  const topRight = await pixel(path, 78, 8);
  const bottomLeft = await pixel(path, 26, 64);
  assert.ok(topRight[0] > 180 && topRight[2] < 90, `the top of the thumbnail should be red, it is rgb(${topRight.join(", ")})`);
  assert.ok(bottomLeft[2] > 180 && bottomLeft[0] < 90, `the bottom of the thumbnail should be blue, it is rgb(${bottomLeft.join(", ")})`);
});

test("thumbnails: a render, under renders/, gets a thumbnail too", async () => {
  const projectId = newProject("Render thumbnail");
  core.ensureProjectDirs(projectId);
  const relPath = "renders/street-side-1.jpg";
  copyFileSync(STREET_SIDE, core.resolveInProject(projectId, relPath));

  const meta = await sharp(await ensureThumbnail(projectId, relPath, "panel")).metadata();

  assert.deepEqual([meta.format, meta.width, meta.height], ["jpeg", 104, 72]);
});

test("thumbnails: a size that is not on the list is refused", async () => {
  const projectId = newProject("Unknown size");
  const view = addFixtureView(projectId, STREET_SIDE, "street-side.jpg");
  for (const size of ["huge", "", "Panel", "constructor", "__proto__", "toString"]) {
    await assert.rejects(ensureThumbnail(projectId, view.relPath, size), `the size "${size}" should be refused`);
  }
  assert.deepEqual(filesUnder(thumbsDir(projectId)), [], "nothing was written");
});

test("thumbnails: a path that leaves the project is refused", async () => {
  const projectId = newProject("Asking");
  const otherId = newProject("Someone else's");
  const other = addFixtureView(otherId, STREET_SIDE, "street-side.jpg");
  for (const relPath of [`../${otherId}/${other.relPath}`, `inputs/../../${otherId}/${other.relPath}`, core.resolveInProject(otherId, other.relPath)]) {
    await assert.rejects(ensureThumbnail(projectId, relPath, "panel"), `${relPath} should be refused`);
  }
  assert.deepEqual(filesUnder(thumbsDir(projectId)), [], "nothing was written in the asking project");
  assert.deepEqual(filesUnder(thumbsDir(otherId)), [], "nothing was written in the other project");
});

test("thumbnails: only an image under the project's inputs/ or renders/ is accepted", async () => {
  const projectId = newProject("Other folders");
  core.ensureProjectDirs(projectId);
  for (const relPath of ["scene/street-side.jpg", "logs/street-side.jpg", "previews/street-side.jpg", "street-side.jpg"]) {
    mkdirSync(join(core.projectDir(projectId), relPath, ".."), { recursive: true });
    copyFileSync(STREET_SIDE, core.resolveInProject(projectId, relPath));
    await assert.rejects(ensureThumbnail(projectId, relPath, "panel"), `${relPath} should be refused`);
  }
  assert.deepEqual(filesUnder(thumbsDir(projectId)), [], "nothing was written");
});

test("thumbnails: a file that is not a readable image is refused, and leaves nothing behind", async () => {
  const projectId = newProject("Not an image");
  const broken = addView(projectId, "broken.jpg", new TextEncoder().encode("this is not an image"));
  const model = core.saveInput(projectId, { filename: "house.skp", mime: "application/octet-stream", bytes: new TextEncoder().encode("SketchUp Model"), kind: "model_3d" });

  await assert.rejects(ensureThumbnail(projectId, broken.relPath, "panel"), "a text file named .jpg should be refused");
  await assert.rejects(ensureThumbnail(projectId, model.relPath, "panel"), "a model file should be refused");
  await assert.rejects(ensureThumbnail(projectId, "inputs/no-such-file.jpg", "panel"), "a missing file should be refused");
  assert.deepEqual(filesUnder(thumbsDir(projectId)), [], "nothing was written");
});

test("thumbnails: removing a view removes its thumbnails, and only its own", async () => {
  const projectId = newProject("Removing a view");
  const removed = addFixtureView(projectId, STREET_SIDE, "street-side.jpg");
  const kept = addFixtureView(projectId, FROM_ABOVE, "from-above.jpg");
  const removedThumb = await ensureThumbnail(projectId, removed.relPath, "panel");
  const keptThumb = await ensureThumbnail(projectId, kept.relPath, "panel");

  core.deleteInput(removed.id);

  assert.equal(existsSync(removedThumb), false, "the removed view's thumbnail is still there");
  assert.equal(existsSync(keptThumb), true, "the other view's thumbnail was removed too");
});
