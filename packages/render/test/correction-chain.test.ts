// Issue #28 (C8 · Corrections restart from the source, not from a chain of attempts).
//
// The contract:
//   A render's artifact meta gets `corrections`: the length of its chain, which is how many corrections its
//   picture went through. 0 for a render made from the view itself without `fix`. One made from another render
//   as its `source` has the length of that render: it still carries those corrections, and adds none.
//   One made with `fix` has one more than the render it corrects, or than its `source` where that is longer.
//   `fixOf` stays as it is. Both attempts of a job whose camera moved have the same length: the second is no
//   correction of the first.
//   A render from before this issue has no `corrections`; its length follows from the `fixOf` records.
//   Damaged records that lead back on themselves have no true length. `fix` with such a render may be taken or
//   refused for its chain, but it comes to an end, and the view itself can still be rendered.
//   `fix` with a render whose length is 2, or with such a render as the `source`, is refused, by renderView before a job is recorded and by the job
//   before a paid call. The error (FailureWithReason) names the render and tells the assistant to render from
//   `source` again without `fix`, with every correction so far in `view_notes` and with `samples` (crops) of the
//   best attempt. Its reason is a plain sentence for the architect.
//   The browser copy of a render, its 4K version and another spelling of its path stand for the render.
//   Only a render from the view itself starts a chain anew.
//
// The image model is stubbed; nothing is paid.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { promisify } from "node:util";
import sharp from "sharp";
import { enlarged, renderOf, sampleView } from "../../verification/test/support/camera-images.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-correction-chain-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
const core = await import("@renderism/core");
const { registerRenderJobs, renderView } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const flat = (background: string, width = 1480, height = 740) => sharp({ create: { width, height, channels: 3, background } });
const VIEW = await flat("#b8a999").jpeg().toBuffer();
const RENDER = await flat("#887766", 1426, 713).png().toBuffer();

/** The image model, replaced; returns the texts of each request as they come in. */
function imageModel(answer: (view: Buffer, call: number) => Promise<Buffer> = async () => RENDER): string[][] {
  const requests: string[][] = [];
  registerRenderJobs({
    generate: async (parts) => {
      const sent = parts as { text?: string; image?: { data: string } }[];
      requests.push(sent.flatMap((part) => part.text ?? []));
      return { png: await answer(Buffer.from(sent.find((part) => part.image)!.image!.data, "base64"), requests.length), seconds: 1, usage: null };
    },
  });
  return requests;
}

function project(view = VIEW) {
  const { id } = core.createProject({ title: "Corrections" });
  const add = (filename: string) => core.saveInput(id, { filename, mime: "image/jpeg", bytes: view, kind: "snapshot" }).relPath;
  return { id, street: add("street.jpg"), garden: add("garden.jpg") };
}
const fix = (render: string) => ({ fix: { render, problems: "The canopy is missing." } });
const meta = (id: string, relPath: string) => core.getArtifactByPath(id, relPath)!.meta;

/** A first attempt of the street view, a correction of it and a correction of that. */
async function chain(id: string, source: string) {
  const first = await renderView(id, { source });
  const second = await renderView(id, { source, ...fix(first.relPath) });
  const third = await renderView(id, { source, ...fix(second.relPath) });
  return [first, second, third] as const;
}

/** Asks for a correction that may not be made, and shows that nothing was recorded, sent or charged. */
async function refusal(id: string, requests: unknown[], payload: Parameters<typeof renderView>[1]): Promise<Error> {
  const paid = () => core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === id).length;
  const state = () => [core.listJobs(id).length, requests.length, paid(), core.listArtifacts(id).length];
  const before = state();
  const error = await renderView(id, payload).then(() => null, (thrown: Error) => thrown);
  assert.ok(error, "the correction was made instead of refused");
  assert.match(error.message, /view_notes/, `refused for the length of its chain: ${error.message}`);
  assert.deepEqual(state(), before, "no job, no call, no charge, no render");
  return error;
}

test("a first correction and a second are accepted, and each render records how long its chain is", async () => {
  const requests = imageModel();
  const { id, street } = project();
  const made = await chain(id, street);
  assert.equal(requests.length, 3);
  assert.deepEqual(made.map(({ relPath }) => meta(id, relPath).corrections), [0, 1, 2]);
  assert.deepEqual(made.map(({ relPath }) => meta(id, relPath).fixOf), [undefined, made[0].relPath, made[1].relPath]);
});

test("a third correction in the same chain is refused before a job or a paid call, and the message says what to do instead", async () => {
  const requests = imageModel();
  const { id, street } = project();
  const [, , last] = await chain(id, street);
  const { message } = await refusal(id, requests, { source: street, ...fix(last.relPath) });
  assert.ok(message.includes(last.relPath), `which render: ${message}`);
  assert.match(message, /\bsource\b/i, "from the source view");
  assert.match(message, /\bwithout\b[^.]*\bfix\b|\b(no|not|leave out|omit)\b[^.]*`fix`/i, "without a correction");
  assert.match(message, /\b(all|every|each)\b[^.]*\bcorrect\w*|\bcorrect\w*[^.]*\b(all|every|each|so far)\b/i, "all corrections so far");
  assert.match(message, /\b(crops?|samples)\b/i, "with reference crops");
  assert.match(message, /\bbest\b/i, "from the best attempt");
});

test("the refusal carries a sentence for the architect in plain words", async () => {
  const requests = imageModel();
  const { id, street } = project();
  const [, , last] = await chain(id, street);
  const reason = core.reasonOf(await refusal(id, requests, { source: street, ...fix(last.relPath) }));
  assert.ok(reason);
  assert.doesNotMatch(reason, /_|`|renders\/|inputs\//);
});

test("a third correction that reaches the job by another way than renderView is refused there, before a paid call", async () => {
  const requests = imageModel();
  const { id, street } = project();
  const [, , last] = await chain(id, street);
  await assert.rejects(core.runJob({ projectId: id, type: "render.view", payload: { source: street, ...fix(last.relPath) } }), /view_notes/);
  assert.equal(requests.length, 3);
  assert.equal(core.listArtifactsOfKind(id, "render").length, 3);
});

test("a fresh render from the source resets the chain: with crops of the best attempt it is accepted, counts as a first attempt and can be corrected twice again", async () => {
  const requests = imageModel();
  const { id, street } = project();
  const [, , last] = await chain(id, street);
  await refusal(id, requests, { source: street, ...fix(last.relPath) });
  const fresh = await renderView(id, {
    source: street, viewNotes: "The canopy runs along the whole entrance.", samples: [{ from: last.relPath, box: [0.1, 0.1, 0.5, 0.5], what: "facade plaster" }],
  });
  assert.equal(meta(id, fresh.relPath).corrections, 0);
  const once = await renderView(id, { source: street, ...fix(fresh.relPath) });
  const twice = await renderView(id, { source: street, ...fix(once.relPath) });
  assert.deepEqual([once, twice].map(({ relPath }) => meta(id, relPath).corrections), [1, 2]);
  await refusal(id, requests, { source: street, ...fix(twice.relPath) });
  await refusal(id, requests, { source: street, ...fix(last.relPath) });
});

test("the limit is on the chain, not on the number of attempts: an earlier attempt and another view can still be corrected", async () => {
  const requests = imageModel();
  const { id, street, garden } = project();
  const [first, second, last] = await chain(id, street);
  const again = [];
  for (const { relPath } of [first, first, second]) again.push(await renderView(id, { source: street, ...fix(relPath) }));
  assert.deepEqual(again.map(({ relPath }) => meta(id, relPath).corrections), [1, 1, 2]);
  const other = await renderView(id, { source: garden });
  const corrected = await renderView(id, { source: garden, ...fix(other.relPath) });
  assert.deepEqual([other, corrected].map(({ relPath }) => meta(id, relPath).corrections), [0, 1]);
  await refusal(id, requests, { source: street, ...fix(last.relPath) });
});

test("the second attempt after a moved camera does not lengthen the chain: both attempts of a correction record the same length", async () => {
  const requests = imageModel(async (view, call) => renderOf(view, async (image) => (call === 2 ? enlarged(image, 1.17) : image)));
  const { id, street } = project(sampleView("street-side.jpg"));
  const first = await renderView(id, { source: street });
  const corrected = await renderView(id, { source: street, ...fix(first.relPath) });
  assert.ok(corrected.rejectedAttempt, "the first attempt of the correction was rejected");
  assert.equal(requests.length, 3);
  assert.deepEqual([corrected.rejectedAttempt, corrected].map(({ relPath }) => meta(id, relPath).corrections), [1, 1]);
  const twice = await renderView(id, { source: street, ...fix(corrected.relPath) });
  assert.equal(meta(id, twice.relPath).corrections, 2);
});

test("the browser copy, the 4K version and another spelling of the path count as the render itself", async () => {
  const requests = imageModel();
  const { id, street } = project();
  const first = await renderView(id, { source: street });
  const second = await renderView(id, { source: street, ...fix(first.webPath) });
  const last = await renderView(id, { source: street, ...fix(second.relPath.replace("renders/", "renders/./")) });
  assert.deepEqual([second, last].map(({ relPath }) => meta(id, relPath).corrections), [1, 2]);

  const large = last.relPath.replace(".png", ".4k.png"); // as the download records it; the same picture serves here
  copyFileSync(core.resolveInProject(id, last.relPath), core.resolveInProject(id, large));
  core.updateArtifactMeta(last.artifactId, { hires: { relPath: large, size: "4K", width: last.width, height: last.height } });
  for (const file of [last.webPath, large, last.relPath.replace("renders/", "renders//"), last.relPath.replace("renders/", "inputs/../renders/")]) {
    await refusal(id, requests, { source: street, ...fix(file) });
  }
});

/** Renders as they were recorded before this issue, each a correction of the one before. */
function olderChain(id: string, source: string, length: number): string[] {
  core.ensureProjectDirs(id);
  const files = Array.from({ length }, (_, i) => `renders/older${i}.png`);
  for (const [i, relPath] of files.entries()) {
    writeFileSync(core.resolveInProject(id, relPath), RENDER);
    core.addArtifact({ projectId: id, kind: "render", relPath, meta: { source, attempt: i + 1, ...(i ? { fixOf: files[i - 1] } : {}) } });
  }
  return files;
}

test("renders made before the length was recorded are counted by what they corrected", async () => {
  const requests = imageModel();
  const { id, street } = project();
  const older = olderChain(id, street, 6);
  const second = await renderView(id, { source: street, ...fix(older[0]!) });
  const third = await renderView(id, { source: street, ...fix(older[1]!) });
  assert.deepEqual([second, third].map(({ relPath }) => meta(id, relPath).corrections), [1, 2]);
  for (const file of [older[2]!, older[5]!, third.relPath]) await refusal(id, requests, { source: street, ...fix(file) });
});

test("only the view itself resets the chain: a render made from a twice corrected render as its source cannot be corrected further", async () => {
  const requests = imageModel();
  const { id, street } = project();
  const [, , last] = await chain(id, street);
  const passedOn = await renderView(id, { source: last.relPath });
  await refusal(id, requests, { source: street, ...fix(passedOn.relPath) });
});

test("a render made from another render without a correction records the length of that render's chain, and adds none", async () => {
  const requests = imageModel();
  const { id, street } = project();
  const [first, second, last] = await chain(id, street);
  const lengths = [];
  for (const source of [first.relPath, second.relPath, last.relPath, last.webPath]) {
    const { relPath } = await renderView(id, { source });
    lengths.push(meta(id, relPath).corrections);
  }
  assert.deepEqual(lengths, [0, 1, 2, 2]);
  assert.equal(requests.length, 7, "each of them is accepted");
});

test("a correction with a twice corrected render as its source is refused, however short the chain of the render it corrects, and the message names the source", async () => {
  const requests = imageModel();
  const { id, street } = project();
  const [first, second, last] = await chain(id, street);
  for (const corrected of [first, second]) {
    const { message } = await refusal(id, requests, { source: last.relPath, ...fix(corrected.relPath) });
    assert.ok(message.includes(last.relPath), `which render: ${message}`);
  }
});

test("a correction with a once corrected render as its source is accepted as the second in the chain", async () => {
  imageModel();
  const { id, street } = project();
  const [first, second] = await chain(id, street);
  for (const corrected of [first, second]) {
    const { relPath } = await renderView(id, { source: second.relPath, ...fix(corrected.relPath) });
    assert.equal(meta(id, relPath).corrections, 2);
  }
});

const SENT = "sent to the image model";
/** Asks for a correction in a process of its own, which is killed when it hangs: a loop without an end cannot be interrupted from within. Returns `SENT`, or the error. */
async function outcomeInProcess(id: string, payload: Parameters<typeof renderView>[1]): Promise<string> {
  const script = `const { registerRenderJobs, renderView } = await import(${JSON.stringify(new URL("../src/index.ts", import.meta.url).href)});
    registerRenderJobs({ generate: async () => { throw new Error(${JSON.stringify(SENT)}); } });
    const [id, payload] = process.argv.slice(1);
    process.stdout.write(await renderView(id, JSON.parse(payload)).catch((error) => error.message));`;
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script, id, JSON.stringify(payload)], { timeout: 120_000, killSignal: "SIGKILL" });
  return stdout;
}

const LOOPS: [string, (street: string) => [string, Record<string, unknown>][]][] = [
  ["a render recorded as a correction of itself", (source) => [["a", { source, fixOf: "renders/a.png" }]]],
  ["two renders recorded as corrections of each other", (source) => [["a", { source, fixOf: "renders/b.png" }], ["b", { source, fixOf: "renders/a.png" }]]],
  ["a render recorded as a correction of one that was made from it", (source) => [["a", { source, fixOf: "renders/b.png" }], ["b", { source: "renders/a.png" }]]],
];
for (const [what, records] of LOOPS) {
  test(`${what}: a correction of it comes to an end, taken or refused for its chain, and a fresh render from the view is accepted`, async () => {
    const { id, street } = project();
    core.ensureProjectDirs(id);
    for (const [name, recorded] of records(street)) {
      writeFileSync(core.resolveInProject(id, `renders/${name}.png`), RENDER);
      core.addArtifact({ projectId: id, kind: "render", relPath: `renders/${name}.png`, meta: recorded });
    }
    const outcome = await outcomeInProcess(id, { source: street, ...fix("renders/a.png") });
    assert.match(outcome, new RegExp(`^${SENT}$|view_notes`), "neither killed nor failed on the records themselves");
    imageModel();
    const { relPath } = await renderView(id, { source: street });
    assert.equal(meta(id, relPath).corrections, 0);
  });
}
