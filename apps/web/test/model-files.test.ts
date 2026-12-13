// Issue #57: what each chosen or dropped file becomes on the Model canvas, decided before any upload
// starts, by a pure function in apps/web/lib/model-files.ts:
//
//   planFiles<F extends { name: string; size: number; type?: string }>(files: readonly F[])
//     => Array<{ file: F; becomes: "view" } | { file: F; becomes: "model-file" } | { file: F; becomes: "refused"; reason: string }>
//
// One entry per file, in the order given, each carrying the file it was given. A refused file has
// one plain sentence on what is wrong and what to do. The size limit is the upload limit
// (MAX_UPLOAD_BYTES in @renderism/core).
//
// Also here: the Model tools in the rail (apps/web/lib/phases.ts).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-model-files-"));
process.env.RENDERISM_DATA_DIR = dir;
const { MAX_UPLOAD_BYTES } = await import("@renderism/core");
// Loaded per test, so that while the module is missing each test fails on its own instead of the file not loading.
const modelFiles = import("../lib/model-files.ts");
modelFiles.catch(() => {});
after(() => rmSync(dir, { recursive: true, force: true }));

type Chosen = { name: string; size: number; type?: string };
const file = (name: string, size = 250_000, type = ""): Chosen => ({ name, size, type });
const MB = 1024 * 1024;
const LIMIT_TEXT = `${MAX_UPLOAD_BYTES / MB} MB`;

/** What a refusal must be: one or two plain sentences, for an architect, saying what to do. */
function assertPlainSentence(reason: unknown, what: string) {
  assert.equal(typeof reason, "string", `${what}: a refused file carries its reason`);
  const text = reason as string;
  assert.match(text, /^[A-Z]/, `${what}: "${text}" starts as a sentence`);
  assert.match(text, /[.!]$/, `${what}: "${text}" ends as a sentence`);
  assert.doesNotMatch(text, /\binputs?\b|snapshot|mime|model_3d|\bkind\b/i, `${what}: "${text}" uses internal words`);
}
const ACTION = /\b(export|save|add|choose|convert)\b/i;

test("plan: an empty list of files gives an empty plan", async () => {
  const { planFiles } = await modelFiles;
  assert.deepEqual(planFiles([]), []);
});

test("plan: JPEG and PNG images become views, whatever the case of their extension", async () => {
  const { planFiles } = await modelFiles;
  const files = [file("street-side.jpg", 58_000, "image/jpeg"), file("from-above.jpeg"), file("garden.png", 900_000, "image/png"), file("Hof.JPG"), file("Dach.PNG")];
  const plan = planFiles(files);
  assert.deepEqual(plan.map((entry) => entry.becomes), ["view", "view", "view", "view", "view"]);
});

test("plan: a SketchUp file becomes a model file, not a view", async () => {
  const { planFiles } = await modelFiles;
  const plan = planFiles([file("modern-house-furnished.skp", 4_875_156), file("ENTWURF.SKP")]);
  assert.deepEqual(plan.map((entry) => entry.becomes), ["model-file", "model-file"]);
});

test("plan: a HEIC photo is refused with a sentence that names what to do (export it as JPEG or PNG)", async () => {
  const { planFiles } = await modelFiles;
  for (const name of ["terrace.heic", "IMG_0042.HEIC"]) {
    const [entry] = planFiles([file(name, 2_000_000, "image/heic")]);
    assert.equal(entry?.becomes, "refused", `${name} is refused`);
    const reason = entry && "reason" in entry ? entry.reason : undefined;
    assertPlainSentence(reason, name);
    assert.match(reason as string, /JPEG|PNG/, `${name}: the sentence names the format to use`);
    assert.match(reason as string, ACTION, `${name}: the sentence says what to do`);
  }
});

test("plan: a text file is refused with a sentence that names what to do", async () => {
  const { planFiles } = await modelFiles;
  const [entry] = planFiles([file("notes.txt", 1_200, "text/plain")]);
  assert.equal(entry?.becomes, "refused");
  const reason = entry && "reason" in entry ? entry.reason : undefined;
  assertPlainSentence(reason, "notes.txt");
  assert.match(reason as string, /JPEG|PNG|SketchUp/i, "the sentence names what can be added instead");
  assert.match(reason as string, ACTION, "the sentence says what to do");
});

test("plan: a file over the size limit is refused before any upload starts, an image as well as a model file, with the limit in the sentence", async () => {
  const { planFiles } = await modelFiles;
  for (const name of ["street-side.jpg", "modern-house.skp"]) {
    const [entry] = planFiles([file(name, MAX_UPLOAD_BYTES + 1)]);
    assert.equal(entry?.becomes, "refused", `${name} one byte over the limit is refused`);
    const reason = entry && "reason" in entry ? entry.reason : undefined;
    assertPlainSentence(reason, `${name} over the limit`);
    assert.ok((reason as string).includes(LIMIT_TEXT), `the sentence "${reason}" states the limit, ${LIMIT_TEXT}`);
  }
});

test("plan: a file exactly at the size limit, and a 400 MB file, are not refused for their size", async () => {
  const { planFiles } = await modelFiles;
  const plan = planFiles([file("at-limit.jpg", MAX_UPLOAD_BYTES), file("at-limit.skp", MAX_UPLOAD_BYTES), file("big.png", 400 * MB), file("big.skp", 400 * MB)]);
  assert.deepEqual(plan.map((entry) => entry.becomes), ["view", "model-file", "view", "model-file"]);
});

test("plan: one entry per file, in the order given, each carrying its own file; one bad file does not stop the others", async () => {
  const { planFiles } = await modelFiles;
  const files = [file("street-side.jpg"), file("terrace.heic"), file("modern-house.skp"), file("notes.txt"), file("from-above.png"), file("huge.jpg", MAX_UPLOAD_BYTES + 1)];
  const plan = planFiles(files);
  assert.equal(plan.length, files.length);
  plan.forEach((entry, index) => assert.equal(entry.file, files[index], `entry ${index} carries the file it was given`));
  assert.deepEqual(plan.map((entry) => entry.becomes), ["view", "refused", "model-file", "refused", "view", "refused"]);
  for (const entry of plan) {
    if (entry.becomes !== "refused") assert.ok(!("reason" in entry) || entry.reason === undefined, `${entry.file.name} is not refused and carries no reason`);
  }
});

test("rail: the Model tools are Select, Add views and Add a model file, in that order", async () => {
  const { phaseTools } = await import("../lib/phases.ts");
  assert.deepEqual(phaseTools("model").map((tool) => tool.name), ["Select", "Add views", "Add a model file"]);
  assert.deepEqual(phaseTools("model").map((tool) => tool.kind), ["mode", "action", "action"]);
});
