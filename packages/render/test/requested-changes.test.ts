// Issue #114 (W24 · Draw on an uploaded view): what the marks become in a render. The contract of the
// marks and of the list is in packages/core/test/support/marks.ts. Here:
//
//   With a confirmed list, the request for a view that a change is placed in holds, in this order: the
//   main text, the view itself (IMAGE 1, as today), a text that introduces the guide, and the guide: a
//   copy of the view with the marks of that view drawn on it, made when the view is rendered and stored
//   nowhere among the project's files. Style references, crops and the attempt to correct follow as before.
//   The main text keeps RULES as it is (they change only with a benchmark run) and adds the list: ONE
//   LINE for each change placed in this view, holding the word add, remove or change, what it is in the
//   words of the list, and where it is, in per cent or fractions of the width and height: a line from its
//   start to its end, a loop or a box by its left, top, right and bottom, a point where it is. It says
//   that only these may differ from the view.
//   The request of a view that no change is placed in, and of a project without marks, is the one sent
//   before this issue (fixtures/request-without-marks.json was written by the code before it).
//   Nothing is rendered in a project with marks, whichever view, until its list is confirmed: the render
//   is refused before a job is recorded.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { mark, marksOf, names, type ChangeInput, type Place, type Point } from "../../core/test/support/marks.ts";
import { enlarged, renderOf, sampleView } from "../../verification/test/support/camera-images.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-requested-changes-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
const core = await import("@renderism/core");
const { registerRenderJobs, renderView, RULES } = await import("../src/index.ts");
const { encodeImage } = await import("@renderism/images");
const marks = marksOf(core);
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const before = JSON.parse(readFileSync(new URL("./fixtures/request-without-marks.json", import.meta.url), "utf8")) as { plain: string[]; full: string[] };
const flat = (background: string, width = 1480, height = 740) => sharp({ create: { width, height, channels: 3, background } });
const RENDER = await flat("#887766", 1426, 713).png().toBuffer();

type Part = { text?: string; image?: { data: string } };
/** The image model, replaced: it answers every request with a plain picture, or with what `answer` makes of the view. */
function imageModel(answer: (view: Buffer, call: number) => Promise<Buffer> = async () => RENDER): Part[][] {
  const requests: Part[][] = [];
  registerRenderJobs({
    generate: async (parts) => {
      requests.push(parts as Part[]);
      const view = (parts as Part[]).find((part) => part.image)!.image!;
      return { png: await answer(Buffer.from(view.data, "base64"), requests.length), seconds: 1, usage: null };
    },
  });
  return requests;
}
const textsOf = (parts: Part[]) => parts.flatMap((part) => (part.text === undefined ? [] : [part.text]));
const imagesOf = (parts: Part[]) => parts.flatMap((part) => (part.image ? [Buffer.from(part.image.data, "base64")] : []));

async function project(view?: Buffer) {
  const { id } = core.createProject({ title: "Requested changes" });
  core.updateProject(id, { briefScene: "Walls of pale lime plaster, a flat roof.", briefLook: "Low evening sun from the entrance side." });
  const add = async (filename: string, bytes: Buffer, kind: "snapshot" | "reference" = "snapshot") => core.saveInput(id, { filename, mime: "image/jpeg", bytes, kind }).relPath;
  await add("street-side.jpg", view ?? await flat("#b8a999").jpeg().toBuffer());
  await add("from-above.jpg", await flat("#a9b899").jpeg().toBuffer());
  await add("garden-side.jpg", await flat("#b899a9").jpeg().toBuffer());
  const style = await add("mood.jpg", await flat("#99a9b8").jpeg().toBuffer(), "reference");
  const [street, above, garden] = core.listViews(id);
  return { id, street: street!, above: above!, garden: garden!, style };
}

const PATH = mark("path", "line", [[0.31, 0.97], [0.36, 0.8], [0.52, 0.64]]);
const SHED = mark("shed", "loop", [[0.71, 0.48], [0.83, 0.5], [0.79, 0.69]], { kind: "remove" });
const DOOR = mark("door", "box", [[0.42, 0.27], [0.58, 0.39]], { kind: "change" });
const LAMPS = [mark("lamp-1", "point", [[0.13, 0.86]]), mark("lamp-2", "point", [[0.22, 0.74]])];
const WHAT = { path: "a light stone path, about 1.2 m wide", shed: "the timber shed by the hedge", door: "the entrance front in dark oak", lamps: "two low garden lights, about 60 cm high" };
const PATH_ABOVE: Point[] = [[0.17, 0.91], [0.46, 0.57]];
/** Everything marked on the street side; the path is seen from above as well, and nothing from the garden. */
async function markedProject(view?: Buffer) {
  const made = await project(view);
  marks.setViewMarks(made.street.id, [PATH, SHED, DOOR, ...LAMPS]);
  const list: ChangeInput[] = [
    { marks: ["path"], what: WHAT.path, alsoIn: [{ view: made.above.relPath, shape: "line", points: PATH_ABOVE }] },
    { marks: ["shed"], what: WHAT.shed }, { marks: ["door"], what: WHAT.door }, { marks: ["lamp-1", "lamp-2"], what: WHAT.lamps },
  ];
  const confirm = () => marks.confirmRequestedChanges(marks.setRequestedChanges(made.id, list).id);
  return { ...made, list, confirm };
}
const lineOf = (text: string, what: string) => {
  const found = text.split("\n").filter((line) => line.includes(what));
  assert.equal(found.length, 1, `one line about "${what}"`);
  return found[0]!;
};
const assertNames = (line: string, ...fractions: number[]) => {
  for (const fraction of fractions) assert.ok(names(line, fraction), `${fraction} is named in: ${line}`);
};

/** How much the guide differs from the clean view around a position: the largest difference of a colour channel. */
async function drawnAt(view: Buffer, guide: Buffer, [x, y]: Point): Promise<number> {
  const { width, height } = await sharp(view).metadata();
  assert.deepEqual([(await sharp(guide).metadata()).width, (await sharp(guide).metadata()).height], [width, height], "the guide is as large as the view");
  const reach = Math.round(width! * 0.02);
  const left = Math.min(Math.max(0, Math.round(x * width!) - reach), width! - 2 * reach);
  const top = Math.min(Math.max(0, Math.round(y * height!) - reach), height! - 2 * reach);
  const cut = (image: Buffer) => sharp(image).extract({ left, top, width: 2 * reach, height: 2 * reach }).removeAlpha().raw().toBuffer();
  const [clean, marked] = [await cut(view), await cut(guide)];
  return clean.reduce((most, value, i) => Math.max(most, Math.abs(value - marked[i]!)), 0);
}
const DRAWN = 45;
const CLEAN = 12; // what JPEG compression does to a plain surface
async function assertGuide(view: Buffer, guide: Buffer, on: Point[], off: Point[]) {
  for (const at of on) assert.ok(await drawnAt(view, guide, at) > DRAWN, `the guide has a mark at ${at}`);
  for (const at of off) assert.ok(await drawnAt(view, guide, at) < CLEAN, `the guide has no mark at ${at}`);
}

// --- Without marks nothing changes --------------------------------------------------------------

/** The request with everything in it: notes, a style reference, a crop and an attempt to correct. */
async function fullRequest(made: Awaited<ReturnType<typeof project>>, first: string) {
  await renderView(made.id, {
    source: made.street.relPath, viewNotes: "Lawn in the foreground, the entrance in the middle.", styleReferences: [made.style],
    samples: [{ from: first, box: [0.1, 0.1, 0.5, 0.5], what: "facade plaster" }], fix: { render: first, problems: "The canopy is missing." },
  });
  const at = (relPath: string) => core.resolveInProject(made.id, relPath);
  return [
    await encodeImage(at(made.street.relPath), { maxEdge: 1920, quality: 95 }), await encodeImage(at(made.style), { maxEdge: 1280, quality: 88 }),
    await encodeImage(at(first), { maxEdge: 1024, minEdge: 512, quality: 92, box: [0.1, 0.1, 0.5, 0.5] }), await encodeImage(at(first), { maxEdge: 1568, quality: 90 }),
  ].map((image) => Buffer.from(image.data, "base64"));
}

test("regression guard: a project without marks sends exactly the request it sent before, texts and images", async () => {
  const requests = imageModel();
  const made = await project();
  const { relPath } = await renderView(made.id, { source: made.street.relPath });
  const images = await fullRequest(made, relPath);
  assert.deepEqual(textsOf(requests[0]!), before.plain);
  assert.deepEqual(imagesOf(requests[0]!), images.slice(0, 1));
  assert.deepEqual(textsOf(requests[1]!), before.full);
  assert.deepEqual(imagesOf(requests[1]!), images);
});

test("a project whose marks were all deleted again sends exactly the request of one that never had any, without a list to confirm", async () => {
  const requests = imageModel();
  const { id, street, confirm } = await markedProject();
  confirm();
  marks.setViewMarks(street.id, []);
  await renderView(id, { source: street.relPath });
  assert.deepEqual(textsOf(requests[0]!), before.plain);
  assert.equal(imagesOf(requests[0]!).length, 1);
});

test("a view that no requested change is placed in sends exactly the request it sends without marks", async () => {
  const requests = imageModel();
  const { id, garden, confirm } = await markedProject();
  confirm();
  await renderView(id, { source: garden.relPath });
  assert.deepEqual(textsOf(requests[0]!), before.plain);
  assert.equal(imagesOf(requests[0]!).length, 1);
});

// --- The request --------------------------------------------------------------------------------

test("the request names each requested change with its kind and its position, and says that only those may differ", async () => {
  const requests = imageModel();
  const { id, street, confirm } = await markedProject();
  confirm();
  await renderView(id, { source: street.relPath });

  const main = textsOf(requests[0]!)[0]!;
  const [path, shed, door, lamps] = [WHAT.path, WHAT.shed, WHAT.door, WHAT.lamps].map((what) => lineOf(main, what));
  assert.match(path!, /\badd/i);
  assertNames(path!, 0.31, 0.97, 0.52, 0.64);
  assert.match(shed!, /\bremove/i);
  assertNames(shed!, 0.71, 0.48, 0.83, 0.69);
  assert.match(door!, /\bchange/i);
  assertNames(door!, 0.42, 0.27, 0.58, 0.39);
  assert.match(lamps!, /\badd/i);
  assertNames(lamps!, 0.13, 0.86, 0.22, 0.74);

  assert.ok(main.includes(RULES), "the fixed rules stay as they are");
  const added = main.replace(RULES, "");
  assert.match(added, /\bonly\b/i);
  assert.match(added, /\bshadows?\b/i, "a change takes the light of the picture");
  assert.match(added, /\bperspective\b/i, "and its perspective");
  assert.doesNotMatch(textsOf(requests[0]!).join("\n").replaceAll(RULES, ""), /\b8K\b|hyper|photoreal|ultra/i, "no quality words");
  for (const part of ["Walls of pale lime plaster, a flat roof.", "Low evening sun from the entrance side."]) assert.ok(main.includes(part), "the brief is still in it");
});

test("the clean view is the first image and the second is a copy with the marks at their places, introduced as a guide whose lines never appear", async () => {
  const requests = imageModel();
  const made = await markedProject();
  made.confirm();
  const { relPath } = await renderView(made.id, { source: made.street.relPath });
  await fullRequest(made, relPath);

  const clean = Buffer.from((await encodeImage(core.resolveInProject(made.id, made.street.relPath), { maxEdge: 1920, quality: 95 })).data, "base64");
  for (const [request, count] of [[requests[0]!, 2], [requests[1]!, 5]] as const) {
    const [view, guide] = imagesOf(request);
    assert.equal(imagesOf(request).length, count);
    assert.deepEqual(view, clean, "IMAGE 1 is the view without a line on it");
    await assertGuide(view!, guide!, [...PATH.points, ...SHED.points, ...DOOR.points, ...LAMPS.flatMap((lamp) => lamp.points)], [[0.05, 0.1], [0.95, 0.1], [0.95, 0.95], [0.6, 0.9]]);
    const introduction = request[request.findIndex((part) => part.image !== undefined) + 1]!.text ?? "";
    assert.match(introduction, /\bguide\b/i);
    assert.match(introduction, /\b(never|not|no)\b/i);
  }
  assert.deepEqual(textsOf(requests[1]!).slice(2, 4), before.full.slice(1, 3), "the references follow, introduced as before");
});

test("in another view that sees a change, the request names its place there and the guide shows it there, and nothing else", async () => {
  const requests = imageModel();
  const { id, above, confirm } = await markedProject();
  confirm();
  await renderView(id, { source: above.relPath });

  const text = textsOf(requests[0]!).join("\n");
  const path = lineOf(textsOf(requests[0]!)[0]!, WHAT.path);
  assertNames(path, 0.17, 0.91, 0.46, 0.57);
  assert.ok(!names(path, 0.31) && !names(path, 0.97), `the place in the other view is not named: ${path}`);
  for (const what of [WHAT.shed, WHAT.door, WHAT.lamps]) assert.ok(!text.includes(what), `"${what}" is not seen here`);
  const [view, guide] = imagesOf(requests[0]!);
  await assertGuide(view!, guide!, PATH_ABOVE, [PATH.points[0]!, SHED.points[0]!, DOOR.points[1]!]);
});

for (const [what, make] of [
  ["a view larger than what is sent", () => flat("#b8a999", 4000, 2000).jpeg().toBuffer()],
  ["a small view", () => flat("#b8a999", 600, 300).jpeg().toBuffer()],
  ["an upright photo stored on its side", () => flat("#b8a999", 1480, 740).jpeg().withMetadata({ orientation: 6 }).toBuffer()],
] as const) {
  test(`the marks are at the same places of the picture in the guide of ${what}`, async () => {
    const requests = imageModel();
    const { id, street } = await project(await make());
    const points: Point[] = [[0.2, 0.1], [0.7, 0.85]];
    marks.setViewMarks(street.id, points.map((point, i) => mark(`point-${i}`, "point", [point])));
    marks.confirmRequestedChanges(marks.setRequestedChanges(id, [{ marks: ["point-0", "point-1"], what: "two garden lights" }]).id);
    await renderView(id, { source: street.relPath });
    const [view, guide] = imagesOf(requests[0]!);
    await assertGuide(view!, guide!, points, [[0.2, 0.85], [0.7, 0.1], [0.1, 0.7], [0.85, 0.3]]);
  });
}

test("the second attempt after a moved camera is asked for the same changes, with the same guide", async () => {
  const requests = imageModel(async (view, call) => renderOf(view, async (image) => (call === 1 ? enlarged(image, 1.17) : image)));
  const { id, street, confirm } = await markedProject(sampleView("street-side.jpg"));
  confirm();
  await renderView(id, { source: street.relPath });
  assert.equal(requests.length, 2);
  for (const what of Object.values(WHAT)) assert.equal(lineOf(textsOf(requests[1]!)[0]!, what), lineOf(textsOf(requests[0]!)[0]!, what));
  assert.deepEqual(imagesOf(requests[1]!), imagesOf(requests[0]!));
  assert.equal(imagesOf(requests[1]!).length, 2);
});

test("rendering with marks leaves the uploaded files byte for byte unchanged and adds none, and the only new picture of the project is the render", async () => {
  imageModel();
  const { id, street, confirm } = await markedProject();
  const uploads = () => readdirSync(core.resolveInProject(id, "inputs")).sort().map((file) => [file, readFileSync(core.resolveInProject(id, `inputs/${file}`)).toString("base64")]);
  const uploaded = uploads();
  confirm();
  const { relPath } = await renderView(id, { source: street.relPath });
  assert.deepEqual(uploads(), uploaded);
  assert.equal(core.listInputs(id).length, 4);
  assert.deepEqual(core.listArtifacts(id).map((artifact) => artifact.relPath), [relPath]);
});

test("a box drawn in any direction is asked for and marked in the guide as the same box", async () => {
  const requests = imageModel();
  const { id, street } = await project();
  const [left, top, right, bottom] = [0.42, 0.27, 0.58, 0.39];
  for (const points of [[[left, top], [right, bottom]], [[right, bottom], [left, top]], [[left, bottom], [right, top]], [[right, top], [left, bottom]]] as Point[][]) {
    marks.setViewMarks(street.id, [mark("door", "box", points, { kind: "change" })]);
    marks.confirmRequestedChanges(marks.setRequestedChanges(id, [{ marks: ["door"], what: WHAT.door }]).id);
    await renderView(id, { source: street.relPath });
    const sent = requests.at(-1)!;
    assert.equal(lineOf(textsOf(sent)[0]!, WHAT.door), lineOf(textsOf(requests[0]!)[0]!, WHAT.door), `drawn from ${points[0]} to ${points[1]}`);
    const [view, guide] = imagesOf(sent);
    await assertGuide(view!, guide!, [[left, top], [right, top], [right, bottom], [left, bottom]], [[0.2, 0.2], [0.8, 0.6]]);
  }
});

test("a correction keeps to the geometry of IMAGE 1 but for the requested changes, and where none is seen its text is as before", async () => {
  const requests = imageModel();
  const made = await markedProject();
  made.confirm();
  const fixOf = async (source: string) => {
    const { relPath } = await renderView(made.id, { source });
    await renderView(made.id, { source, samples: [{ from: relPath, box: [0.1, 0.1, 0.5, 0.5], what: "facade plaster" }], fix: { render: relPath, problems: "The canopy is missing." } });
    return textsOf(requests.at(-1)!).at(-1)!;
  };
  const fix = await fixOf(made.street.relPath);
  assert.ok(fix.includes("The canopy is missing."));
  const geometry = fix.split(/(?<=[.:])\s/).filter((sentence) => /geometry/i.test(sentence));
  assert.ok(geometry.length > 0, "the geometry is still that of the view");
  for (const sentence of geometry) assert.match(sentence, /requested changes/i, "with the requested changes excepted in the same sentence");
  assert.equal(await fixOf(made.garden.relPath), before.full.at(-1), "no change is seen from the garden");
});

// --- Nothing is rendered before the list is confirmed ---------------------------------------------

for (const [what, arrange] of [
  ["there is no list yet", () => {}],
  ["the list was not confirmed", ({ id, list }) => void marks.setRequestedChanges(id, list)],
  ["a mark changed after the list was confirmed", ({ street, confirm }) => {
    confirm();
    marks.setViewMarks(street.id, [{ ...PATH, note: "gravel" }, SHED, DOOR, ...LAMPS]);
  }],
] as [string, (made: Awaited<ReturnType<typeof markedProject>>) => void][]) {
  test(`nothing is rendered while ${what}: every view is refused with a reason, and no job, charge or render is recorded`, async () => {
    const requests = imageModel();
    const made = await markedProject();
    arrange(made);
    for (const view of [made.street, made.above, made.garden]) {
      await assert.rejects(renderView(made.id, { source: view.relPath }), (error: Error) => {
        assert.match(error.message, /confirm/i);
        const reason = core.reasonOf(error);
        assert.ok(reason, "with a sentence for the architect");
        assert.doesNotMatch(reason, /_|inputs\//, "in plain words");
        return true;
      });
    }
    assert.equal(requests.length, 0, "the image model was not asked");
    assert.deepEqual(core.listJobs(made.id), []);
    assert.deepEqual(core.listArtifacts(made.id), []);
    assert.equal(core.costSummary(made.id).spentUsd, 0);

    made.confirm();
    await renderView(made.id, { source: made.garden.relPath });
    assert.equal(requests.length, 1, "confirmed, it is rendered");
  });
}

// --- Changing a mark after rendering --------------------------------------------------------------

test("changing a mark after rendering says which views are affected: those its change was placed in, until each is rendered again", async () => {
  imageModel();
  const { id, street, above, garden, list, confirm } = await markedProject();
  const again = () => marks.viewsToRenderAgain(id).map((view) => view.id);
  confirm();
  assert.deepEqual(again(), [], "a view that was not rendered is not rendered again");
  for (const view of [street, above, garden]) await renderView(id, { source: view.relPath });
  assert.deepEqual(again(), [], "every render has what was asked for");

  marks.setViewMarks(street.id, [{ ...PATH, points: [[0.35, 0.97], [0.52, 0.64]] }, SHED, DOOR, ...LAMPS]);
  assert.deepEqual(again(), [street.id, above.id], "the path is seen from the street and from above");
  marks.confirmRequestedChanges(marks.setRequestedChanges(id, list).id);
  assert.deepEqual(again(), [street.id, above.id], "a confirmed list alone changes no render");
  await renderView(id, { source: street.relPath });
  assert.deepEqual(again(), [above.id]);
  await renderView(id, { source: above.relPath });
  assert.deepEqual(again(), []);
});

test("a deleted mark affects every view its change was placed in, and one seen in a single view only that view", async () => {
  imageModel();
  const { id, street, above, garden, confirm } = await markedProject();
  const again = () => marks.viewsToRenderAgain(id).map((view) => view.id);
  confirm();
  for (const view of [street, above, garden]) await renderView(id, { source: view.relPath });
  marks.setViewMarks(street.id, [PATH, DOOR, ...LAMPS]);
  assert.deepEqual(again(), [street.id], "the shed is seen from the street alone");
  marks.setViewMarks(street.id, []);
  assert.deepEqual(again(), [street.id, above.id], "also with no mark left");
  core.updateView(above.id, { included: false });
  assert.deepEqual(again(), [street.id], "a view left out of the renders is not rendered again");
});

test("a mark added after rendering affects the view it is drawn on, and then each view the list places it in", async () => {
  imageModel();
  const { id, street, above, garden } = await project();
  const again = () => marks.viewsToRenderAgain(id).map((view) => view.id);
  for (const view of [street, above, garden]) await renderView(id, { source: view.relPath });
  assert.deepEqual(again(), []);
  marks.setViewMarks(garden.id, [PATH]);
  assert.deepEqual(again(), [garden.id]);
  const alsoIn: Place[] = [{ view: above.relPath, shape: "line", points: PATH_ABOVE }];
  marks.confirmRequestedChanges(marks.setRequestedChanges(id, [{ marks: ["path"], what: WHAT.path, alsoIn }]).id);
  assert.deepEqual(again(), [above.id, garden.id]);
});
