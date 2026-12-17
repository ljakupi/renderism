// Issue #22 (C2 · Automatic retry when the camera moved): the check and the render job.
//
// The contract, all from @renderism/render's entry point:
//
//   checkCamera(sourcePath, renderPath): Promise<CameraReport>
//   CameraReport = { moved: boolean; scale: number; shiftX: number; shiftY: number }
//     How the render's framing sits against its source. A point of the source at (x, y) from the
//     centre of the frame is at (scale * x + shiftX, scale * y + shiftY) in the render, with every
//     length as a fraction of the frame's WIDTH, right and down positive: `scale` 1.15 means the
//     building is 15 % larger in the frame. `moved` is the verdict. Where nothing can be lined up
//     (a render without outlines) there is no evidence, so `moved` is false.
//
//   The render job ("render.view", renderView): a first attempt that moved is made once more with
//   the same images and the same text plus a line that names the fault, before anything is returned.
//     Every render's meta.camera holds its CameraReport.
//     The first attempt's meta.rejected is true, from the moment it is announced; nothing else's is.
//     RenderResult.camera is the returned render's report. RenderResult.rejectedAttempt is
//     { relPath, camera } of the rejected one, absent without a retry.
//   A retry is a paid call: one that does not fit the project's budget is not made, and the first
//   attempt is then returned as the result, not rejected. When the retry itself fails, the job fails
//   with the retry's error and the first attempt stays stored, charged and rejected.
//   A rejected attempt is never taken as a view's newest render ("Download all").
//
// The image model is stubbed; nothing is paid.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { enlarged, recoloured, reduced, renderOf, SAMPLE_VIEWS, sampleView, shifted, whiteRoom } from "../../verification/test/support/camera-images.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-camera-moved-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { downloadAllPlan, registerRenderJobs, renderView } = await import("../src/index.ts");
const { checkCamera } = await import("@renderism/verification");
const { WORKING_SIZE } = await import("@renderism/ai");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type Frame = (image: Buffer) => Promise<Buffer>;
let files = 0;
/** The check on a source and a recoloured copy of it, framed as `frame` says. */
async function checked(source: Buffer, frame: Frame) {
  const name = join(dir, `pair-${(files += 1)}`);
  writeFileSync(`${name}-source.jpg`, source);
  writeFileSync(`${name}-render.jpg`, await recoloured(await frame(source)));
  return checkCamera(`${name}-source.jpg`, `${name}-render.jpg`);
}
const near = (actual: number, expected: number, within: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual}, not ${expected} (within ${within})`);

// ---------------------------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------------------------

for (const view of SAMPLE_VIEWS) {
  test(`${view}: a copy cropped and enlarged by 15 % is detected, and its size is measured`, async () => {
    const report = await checked(sampleView(view), (image) => enlarged(image, 1.15));
    assert.equal(report.moved, true, JSON.stringify(report));
    near(report.scale, 1.15, 0.03, "scale");
    near(report.shiftX, 0, 0.02, "shift to the right");
    near(report.shiftY, 0, 0.02, "shift down");
  });

  test(`${view}: a copy cropped from the top left corner and enlarged by 15 % is detected, with its scale and its shift`, async () => {
    const report = await checked(sampleView(view), (image) => enlarged(image, 1.15, { x: 0, y: 0 }));
    assert.equal(report.moved, true, JSON.stringify(report));
    near(report.scale, 1.15, 0.03, "scale");
    near(report.shiftX, 0.075, 0.02, "shift to the right"); // half of the 15 % that was cut off
    near(report.shiftY, 0.0375, 0.02, "shift down, as a fraction of the width"); // the view is half as high as it is wide
  });

  test(`${view}: a copy enlarged by 20 % is detected, and so is one in which the building became 15 % smaller`, async () => {
    const larger = await checked(sampleView(view), (image) => enlarged(image, 1.2));
    const smaller = await checked(sampleView(view), (image) => reduced(image, 0.85));
    assert.deepEqual([larger.moved, smaller.moved], [true, true], JSON.stringify({ larger, smaller }));
    near(larger.scale, 1.2, 0.03, "scale of the larger one");
    near(smaller.scale, 0.85, 0.03, "scale of the smaller one");
  });

  test(`${view}: a copy shifted by 10 % of the frame width is detected, sideways and up, with its direction`, async () => {
    const right = await checked(sampleView(view), (image) => shifted(image, 0.1));
    const up = await checked(sampleView(view), (image) => shifted(image, 0, -0.1));
    assert.deepEqual([right.moved, up.moved], [true, true], JSON.stringify({ right, up }));
    near(right.shiftX, 0.1, 0.02, "shift to the right");
    near(right.scale, 1, 0.03, "scale");
    near(up.shiftY, -0.1, 0.02, "shift up");
  });

  test(`${view}: a copy shifted by 2 or 3 % of the frame width is not detected, in any direction`, async () => {
    for (const [right, down] of [[0.02, 0], [0.03, 0], [-0.03, 0], [0, 0.03], [0, -0.03]] as const) {
      const report = await checked(sampleView(view), (image) => shifted(image, right, down));
      assert.equal(report.moved, false, `${right} right, ${down} down: ${JSON.stringify(report)}`);
    }
  });

  test(`${view}: a copy enlarged by 2 % is not detected`, async () => {
    const report = await checked(sampleView(view), (image) => enlarged(image, 1.02));
    assert.equal(report.moved, false, JSON.stringify(report));
  });

  test(`${view}: an unchanged copy with new colours and JPEG re-encoding is not detected`, async () => {
    const report = await checked(sampleView(view), async (image) => image);
    assert.equal(report.moved, false, JSON.stringify(report));
    near(report.scale, 1, 0.02, "scale");
    near(report.shiftX, 0, 0.01, "shift to the right");
    near(report.shiftY, 0, 0.01, "shift down");
  });
}

test("an upright view is checked the same way: unchanged and shifted by 3 % are not detected, enlarged by 15 % is", async () => {
  const upright = await sharp(sampleView("street-side.jpg")).extract({ left: 500, top: 0, width: 500, height: 740 }).jpeg({ quality: 95 }).toBuffer();
  const unchanged = await checked(upright, async (image) => image);
  const slightly = await checked(upright, (image) => shifted(image, 0.03));
  const larger = await checked(upright, (image) => enlarged(image, 1.15));
  assert.deepEqual([unchanged.moved, slightly.moved, larger.moved], [false, false, true], JSON.stringify({ unchanged, slightly, larger }));
});

test("a render without any outlines is no evidence of a moved camera", async () => {
  const blank = await sharp({ create: { width: 1426, height: 713, channels: 3, background: "#808080" } }).png().toBuffer();
  const report = await checked(sampleView("street-side.jpg"), async () => blank);
  assert.equal(report.moved, false, JSON.stringify(report));
});

test("a nearly white view, as interiors often are: enlarged by 15 % is detected, unchanged is not", async () => {
  const room = await whiteRoom();
  const unchanged = await checked(room, async (image) => image);
  const larger = await checked(room, (image) => enlarged(image, 1.15));
  assert.deepEqual([unchanged.moved, larger.moved], [false, true], JSON.stringify({ unchanged, larger }));
  near(larger.scale, 1.15, 0.03, "scale");
});

// ---------------------------------------------------------------------------------------------
// The render job
// ---------------------------------------------------------------------------------------------

const USAGE = {
  total_tokens: 8594, total_input_tokens: 6256, total_cached_tokens: 0, total_thought_tokens: 1218,
  total_output_tokens: 1120, output_tokens_by_modality: [{ modality: "image", tokens: 1120 }],
};
const RENDER_USD = 0.052119; // what USAGE costs (issue #46)

const faithful: Frame = async (image) => image;
const closer: Frame = (image) => enlarged(image, 1.17);
const muchCloser: Frame = (image) => enlarged(image, 1.25);

type Sent = { texts: string[]; images: string[]; size: string | undefined };
/** The image model, stubbed: attempt n is the source view it was sent, framed as `frames[n]` says, or fails with that error. */
function imageModel(...frames: (Frame | Error)[]): Sent[] {
  const sent: Sent[] = [];
  registerRenderJobs({
    generate: async (parts, opts = {}) => {
      const frame = frames[sent.length];
      const images = parts.flatMap((part) => ("image" in part ? [part.image.data] : []));
      sent.push({ texts: parts.flatMap((part) => ("text" in part ? [part.text] : [])), images, size: opts.size });
      if (!frame) throw new Error(`the image model was asked ${sent.length} times`);
      if (frame instanceof Error) throw frame;
      return { png: await renderOf(Buffer.from(images[0]!, "base64"), frame), seconds: 1, usage: USAGE };
    },
  });
  return sent;
}

function project() {
  const { id } = core.createProject({ title: "Moved camera" });
  const add = (filename: string, bytes: Buffer, kind: "snapshot" | "reference") =>
    core.saveInput(id, { filename, mime: "image/jpeg", bytes, kind, size: { width: 1480, height: 740 } }).relPath;
  return { id, source: add("street-side.jpg", sampleView("street-side.jpg"), "snapshot"), style: add("mood.jpg", sampleView("from-above.jpg"), "reference") };
}
/** The project's renders, oldest first. */
const rendersOf = (projectId: string) => core.listArtifactsOfKind(projectId, "render").reverse();
/** What the project was charged for renders, in USD to six decimals, one entry per charge. */
const charges = (projectId: string) =>
  core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === projectId && row.kind === "render").map((row) => Number(row.amountUsd.toFixed(6)));

test("a job whose first attempt is detected makes exactly one retry, stores both, marks the first as rejected and records two charges", async () => {
  const sent = imageModel(closer, faithful);
  const { id, source } = project();

  const result = await renderView(id, { source });

  assert.equal(sent.length, 2, "calls to the image model");
  const renders = rendersOf(id);
  assert.equal(renders.length, 2);
  const [first, second] = renders;
  assert.equal(first!.meta.rejected, true);
  assert.notEqual(second!.meta.rejected, true);
  assert.deepEqual(charges(id), [RENDER_USD, RENDER_USD]);

  assert.equal(result.relPath, second!.relPath, "the job returns the second attempt");
  assert.equal(result.camera.moved, false);
  assert.equal(result.rejectedAttempt?.relPath, first!.relPath);
  assert.equal(result.rejectedAttempt?.camera.moved, true);
  for (const render of renders) {
    assert.ok(existsSync(core.resolveInProject(id, render.relPath)), "the picture is kept");
    assert.ok(existsSync(core.resolveInProject(id, String(render.meta.web))), "with its browser copy");
    assert.equal(render.meta.source, source);
  }
  assert.deepEqual(renders.map((render) => render.meta.attempt), [1, 2]);
});

test("what the check found is stored on both attempts, with the size of the change", async () => {
  imageModel(closer, faithful);
  const { id, source } = project();

  await renderView(id, { source });

  const [first, second] = rendersOf(id).map((render) => render.meta.camera as { moved: boolean; scale: number });
  assert.equal(first!.moved, true);
  near(first!.scale, 1.17, 0.03, "scale of the first attempt");
  assert.equal(second!.moved, false);
  near(second!.scale, 1, 0.02, "scale of the second attempt");
});

test("the retry sends the same request plus a line that names the fault, at working size", async () => {
  const sent = imageModel(closer, faithful);
  const { id, source, style } = project();

  await renderView(id, { source, styleReferences: [style], viewNotes: "The garage door is light grey." });

  assert.equal(sent.length, 2, "calls to the image model");
  const [first, second] = sent as [Sent, Sent];
  assert.deepEqual(second.images, first.images, "the same images in the same order: the rejected picture is not sent");
  assert.deepEqual([first.size, second.size], [WORKING_SIZE, WORKING_SIZE]);
  const lines = (request: Sent) => request.texts.join("\n").split("\n").filter((line) => line.trim());
  const before = new Set(lines(first));
  const after = new Set(lines(second));
  assert.deepEqual([...before].filter((line) => !after.has(line)), [], "nothing of the first request is left out");
  const added = [...after].filter((line) => !before.has(line));
  assert.ok(added.length > 0, "a line is added");
  assert.match(added.join("\n"), /camera|fram(e|ing)|zoom/i);

  const [firstRender, secondRender] = rendersOf(id);
  const recorded = (render: typeof firstRender) => readFileSync(core.resolveInProject(id, String(render!.meta.requestFile)), "utf8");
  for (const line of added) {
    assert.ok(recorded(secondRender).includes(line), "the second request is recorded as it was sent");
    assert.ok(!recorded(firstRender).includes(line), "and so is the first");
  }
});

test("a job whose first attempt passes makes one charge, and nothing is rejected", async () => {
  const sent = imageModel((image) => shifted(image, 0.03));
  const { id, source } = project();

  const result = await renderView(id, { source });

  assert.equal(sent.length, 1, "calls to the image model");
  assert.deepEqual(charges(id), [RENDER_USD]);
  const renders = rendersOf(id);
  assert.equal(renders.length, 1);
  assert.notEqual(renders[0]!.meta.rejected, true);
  assert.equal(result.camera.moved, false);
  assert.equal(result.rejectedAttempt, undefined);
});

test("when both attempts are detected there is no third: the second is returned as moved, and only the first is rejected", async () => {
  const sent = imageModel(closer, muchCloser);
  const { id, source } = project();

  const result = await renderView(id, { source });

  assert.equal(sent.length, 2, "calls to the image model");
  assert.equal(charges(id).length, 2);
  const [first, second] = rendersOf(id);
  assert.equal(result.relPath, second!.relPath);
  assert.equal(result.camera.moved, true);
  near(result.camera.scale, 1.25, 0.03, "scale of the second attempt");
  assert.equal(result.rejectedAttempt?.relPath, first!.relPath);
  near(result.rejectedAttempt!.camera.scale, 1.17, 0.03, "scale of the first attempt");
  assert.deepEqual([first!.meta.rejected === true, second!.meta.rejected === true], [true, false]);
});

test("the rejected attempt is announced to open pages as rejected from the start, so it never shows as a new render", async () => {
  imageModel(closer, faithful);
  const { id, source } = project();
  const announced: { relPath: string; rejected: boolean }[] = [];
  const stop = core.subscribe(id, (event) => {
    if (event.type === "artifact.created" && event.artifact.kind === "render") announced.push({ relPath: event.artifact.relPath, rejected: event.artifact.meta.rejected === true });
  });

  await renderView(id, { source });
  stop();

  const [first] = rendersOf(id);
  const ofFirst = announced.filter((event) => event.relPath === first!.relPath);
  assert.ok(ofFirst.length > 0, "the first attempt is announced");
  assert.ok(ofFirst.every((event) => event.rejected), JSON.stringify(ofFirst));
});

test("a retry that does not fit the project's budget is not made: one charge, and the first attempt is returned as moved, not rejected", async () => {
  const sent = imageModel(closer, faithful);
  const { id, source } = project();
  core.updateProject(id, { budgetUsd: 0.06 }); // one render fits, a second does not

  const result = await renderView(id, { source });

  assert.equal(sent.length, 1, "calls to the image model");
  assert.deepEqual(charges(id), [RENDER_USD]);
  const [only] = rendersOf(id);
  assert.equal(result.relPath, only!.relPath);
  assert.equal(result.camera.moved, true);
  assert.equal(result.rejectedAttempt, undefined);
  assert.notEqual(only!.meta.rejected, true);
});

test("when the retry itself fails, the job fails with its error, and the first attempt stays stored, charged and rejected", async () => {
  imageModel(closer, new Error("the image model is busy"));
  const { id, source } = project();

  await assert.rejects(renderView(id, { source }), /the image model is busy/);

  assert.equal(core.listJobsOfType(id, "render.view")[0]?.status, "failed");
  assert.deepEqual(charges(id), [RENDER_USD]);
  const renders = rendersOf(id);
  assert.equal(renders.length, 1);
  assert.equal(renders[0]!.meta.rejected, true);
});

test("a rejected attempt does not clear the user's approval of the view; the retry that takes the approved render's place does", async () => {
  const { id, source } = project();
  const view = core.listViews(id).find((candidate) => candidate.relPath === source)!;
  const review = () => core.getView(view.id)?.review;
  imageModel(faithful);
  await renderView(id, { source });
  core.setViewReview(view.id, { review: "approved" });

  imageModel(closer, new Error("the image model is busy"));
  await assert.rejects(renderView(id, { source }), /the image model is busy/);
  assert.equal(rendersOf(id).at(-1)!.meta.rejected, true, "only a rejected attempt was added");
  assert.equal(review(), "approved");

  imageModel(closer, faithful);
  await renderView(id, { source });
  assert.equal(review(), null, "a new render of the view is to review");
});

test("Download all never takes a rejected attempt as a view's render: not the newest one, and not the only one", async () => {
  const { id, source } = project();
  const add = async (relPath: string, meta: Record<string, unknown>) => {
    await new Promise((done) => setTimeout(done, 5)); // a later moment for each, so their order is certain
    core.addArtifact({ projectId: id, kind: "render", relPath, meta: { source, width: 1426, height: 713, ...meta } });
  };
  await add("renders/rejected-1.png", { rejected: true });
  assert.equal(downloadAllPlan(id).files, 0, "a view with only a rejected attempt has nothing to download");

  // The accepted render already has its 4K file, so nothing new is needed exactly when it is the one taken.
  core.ensureProjectDirs(id);
  writeFileSync(core.resolveInProject(id, "renders/good.4k.png"), "4K");
  await add("renders/good.png", { hires: { relPath: "renders/good.4k.png", size: "4K", width: 5704, height: 2852 } });
  await add("renders/rejected-2.png", { rejected: true });
  const { files: count, new4k } = downloadAllPlan(id);
  assert.deepEqual({ count, new4k }, { count: 1, new4k: 0 });
});
