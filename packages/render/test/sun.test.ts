// Issue #115 (W25 · Sun control for uploaded images): the sun in the requests. Its contract is in
// packages/core/test/support/sun.ts. Here, in a project with a stored sun:
//   the main text of every request holds sunInView(...) of its view, says that the shadows drawn in
//   IMAGE 1 are not kept, and that this sun goes before the light THE LOOK speaks of. RULES stay as they are.
//   The style references no longer give the direction of the light.
//   A reference crop or a correction (`fix`) from a render made with another sun or light, or with none on
//   record, is refused before a job is recorded and before a paid call. The message names the render and the
//   way out: render one view without such crops first, then take the crops from that render.
//   The same holds for a render given as a style reference or as `source`, whose message names the file of the
//   view it was made from as the way out, and for a render's browser copy, its 4K version and any other
//   spelling of its path. Pictures that are no renders, and renders with the same sun, are taken.
//   Without a sun the request is the one sent before this issue (fixtures/request-without-marks.json).
import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import sharp from "sharp";
import { sidesOf, storedIn, sun, sunOf, sunRead, type Sun } from "../../core/test/support/sun.ts";
import { enlarged, renderOf, sampleView } from "../../verification/test/support/camera-images.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-sun-requests-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
const core = await import("@renderism/core");
const { registerRenderJobs, renderView, RULES } = await import("../src/index.ts");
const api = sunOf(core);
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const before = JSON.parse(readFileSync(new URL("./fixtures/request-without-marks.json", import.meta.url), "utf8")) as { plain: string[]; full: string[] };
const flat = (background: string, width = 1480, height = 740) => sharp({ create: { width, height, channels: 3, background } });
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

async function project(view?: Buffer) {
  const { id } = core.createProject({ title: "Sun" });
  core.updateProject(id, { briefScene: "Walls of pale lime plaster, a flat roof.", briefLook: "Low evening sun from the entrance side." });
  const add = async (filename: string, bytes: Buffer, kind: "snapshot" | "reference" = "snapshot") => core.saveInput(id, { filename, mime: "image/jpeg", bytes, kind }).relPath;
  const street = await add("street.jpg", view ?? await flat("#b8a999").jpeg().toBuffer());
  const garden = await add("garden.jpg", await flat("#a9b899").jpeg().toBuffer());
  const corner = await add("corner.jpg", await flat("#b899a9").jpeg().toBuffer());
  const style = await add("mood.jpg", await flat("#99a9b8").jpeg().toBuffer(), "reference");
  const sides = sidesOf(street, garden, corner);
  api.setSides(id, sides);
  const said = (now: Sun, relPath: string) => api.sunInView(now, sides, { relPath, group: null });
  return { id, street, garden, corner, style, sides, said };
}
const crop = (from: string) => ({ from, box: [0.1, 0.1, 0.5, 0.5] as [number, number, number, number], what: "facade plaster" });
const metaSun = (id: string, relPath: string) => core.getArtifactByPath(id, relPath)!.meta.sun;

test("a project whose sun was never set sends the same request as before, also when the sides of the building are known", async () => {
  const requests = imageModel();
  const made = await project();
  const { relPath } = await renderView(made.id, { source: made.street });
  await renderView(made.id, {
    source: made.street, viewNotes: "Lawn in the foreground, the entrance in the middle.", styleReferences: [made.style], samples: [crop(relPath)], fix: { render: relPath, problems: "The canopy is missing." },
  });
  assert.deepEqual(requests, [before.plain, before.full]);
  assert.equal(metaSun(made.id, relPath), undefined);
});

for (const light of [null, "overcast", "soft"] as const) {
  test(`every request of a batch states the same stored sun, each in the terms of its view${light ? `, with the light the user chose before it: ${light}` : ""}`, async () => {
    const requests = imageModel();
    const made = await project();
    api.setSun(made.id, sunRead(45));
    if (light) api.setLight(made.id, light);
    const now = sun(45, light ? { light } : {});
    const views = [made.street, made.garden, made.corner];
    for (const source of views) await renderView(made.id, { source });
    for (const [i, source] of views.entries()) {
      const main = requests[i]![0]!;
      assert.ok(main.includes(made.said(now, source)), `the request of ${source} states its sun`);
      assert.ok(main.includes(api.sunName(now, made.sides)), "the same sun in all of them");
    }
    assert.equal(new Set(views.map((source) => made.said(now, source))).size, 3, "in the terms of each view");
  });
}

test("with a sun the request says that the shadows drawn in the view are not kept and that the sun goes before the look, and the fixed rules stay as they are", async () => {
  const requests = imageModel();
  const made = await project();
  api.setSun(made.id, sunRead(270, { light: "soft" }));
  await renderView(made.id, { source: made.street });
  const main = requests[0]![0]!;
  assert.ok(main.startsWith(RULES), "the fixed rules, unchanged");
  const added = main.replace(RULES, "");
  const sentences = added.split(/(?<=[.:])\s+/);
  assert.ok(sentences.some((sentence) => /shadows?\b/i.test(sentence) && /IMAGE 1/.test(sentence) && /\b(not|never|no|ignore|disregard)\b/i.test(sentence)), `the drawn shadows: ${added}`);
  assert.ok(sentences.some((sentence) => /\blook\b/i.test(sentence) && /\b(sun|light)\b/i.test(sentence) && /\b(not|before|over|instead|precedence|replaces?)\b/i.test(sentence)), `the sun and the look: ${added}`);
  assert.doesNotMatch(added, /\b8K\b|hyper|photoreal|ultra/i, "no quality words");
});

test("with a sun the light is not taken from the style references", async () => {
  const requests = imageModel();
  const made = await project();
  api.setSun(made.id, sunRead(180));
  await renderView(made.id, { source: made.street, styleReferences: [made.style] });
  const style = requests[0]!.find((text) => /STYLE REFERENCE/.test(text) && !text.startsWith(RULES));
  assert.ok(style);
  assert.doesNotMatch(style, /quality and direction of light/);
});

test("the second attempt after a moved camera states the same sun as the first, also when the user chose another light meanwhile, and both record it", async () => {
  const made = await project(sampleView("street-side.jpg"));
  api.setSun(made.id, sunRead(45));
  const requests = imageModel(async (view, call) => {
    if (call === 1) api.setLight(made.id, "overcast");
    return renderOf(view, async (image) => (call === 1 ? enlarged(image, 1.17) : image));
  });
  const { relPath, rejectedAttempt } = await renderView(made.id, { source: made.street });
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.ok(request[0]!.includes(made.said(sun(45), made.street)));
    assert.ok(!request[0]!.includes(api.sunName(sun(45, { light: "overcast" }), made.sides)));
  }
  const recorded = { ...sun(45), name: api.sunName(sun(45), made.sides) };
  assert.deepEqual([metaSun(made.id, rejectedAttempt!.relPath), metaSun(made.id, relPath)], [recorded, recorded]);
});

test("a version keeps the sun it was made with, and stays when the view is rendered with another", async () => {
  imageModel();
  const made = await project();
  api.setSun(made.id, sunRead(0));
  const first = await renderView(made.id, { source: made.street });
  api.setSun(made.id, sunRead(90, { height: 70, light: "soft" }));
  const second = await renderView(made.id, { source: made.street });
  assert.deepEqual(core.listArtifactsOfKind(made.id, "render").map((render) => render.relPath).sort(), [first.relPath, second.relPath].sort());
  for (const [{ relPath }, then] of [[first, sun(0)], [second, sun(90, { height: 70, light: "soft" })]] as const) {
    assert.deepEqual(metaSun(made.id, relPath), { ...then, name: api.sunName(then, made.sides) });
  }
  assert.deepEqual(api.viewsWithOtherSun(core.listViews(made.id), core.listArtifactsOfKind(made.id, "render"), storedIn(core, made.id).sun), []);
});

// --- No photograph in another light ------------------------------------------------------------------

const paidRows = (id: string) => core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === id).length;
const USES = {
  "reference crop": (from: string, good: string) => ({ samples: [crop(good), crop(from)] }),
  correction: (from: string) => ({ fix: { render: from, problems: "The canopy is missing." } }),
};
const CHANGES: [string, (id: string) => void][] = [
  ["another direction", (id) => void api.setSun(id, sunRead(90))],
  ["another height", (id) => void api.setSun(id, sunRead(0, { height: 60 }))],
  ["another light", (id) => void api.setLight(id, "overcast")],
];
/** Asks for a render that may not be made, and shows that nothing was recorded, sent or charged. Returns the message for the assistant. */
async function refusal(id: string, requests: unknown[], payload: Parameters<typeof renderView>[1]): Promise<string> {
  const state = () => [core.listJobs(id).length, requests.length, paidRows(id), core.listArtifacts(id).length];
  const before = state();
  let message = "";
  await assert.rejects(renderView(id, payload), (error: Error) => {
    message = error.message;
    assert.doesNotMatch(core.reasonOf(error) ?? "_", /_|renders\//, "with a sentence for the architect in plain words");
    return true;
  });
  assert.deepEqual(state(), before, "no job, no call, no charge, no render");
  return message;
}

for (const [use, payload] of Object.entries(USES)) {
  for (const [what, change] of [...CHANGES, ["no sun on record", null]] as [string, ((id: string) => void) | null][]) {
    test(`a ${use} from a render with ${what} is refused before a job or a paid call, and the message says which render and what to do`, async () => {
      const requests = imageModel();
      const made = await project();
      if (change) api.setSun(made.id, sunRead(0));
      const { relPath: old } = await renderView(made.id, { source: made.street });
      if (change) change(made.id);
      else api.setSun(made.id, sunRead(0));
      const { relPath: good } = await renderView(made.id, { source: made.garden });
      const message = await refusal(made.id, requests, { source: made.street, ...payload(old, good) });
      assert.match(message, /\b(sun|light)\b/i);
      assert.ok(message.includes(old) && !message.includes(good), message);
      assert.match(message, /\brender\b[^]*\bwithout\b|\bwithout\b[^]*\brender\b/i, "render without it first");
    });
  }

  test(`a ${use} from the browser copy of a render with another light is refused as well`, async () => {
    const requests = imageModel();
    const made = await project();
    api.setSun(made.id, sunRead(0));
    const { webPath } = await renderView(made.id, { source: made.street });
    api.setLight(made.id, "overcast");
    const { relPath: good } = await renderView(made.id, { source: made.garden });
    await refusal(made.id, requests, { source: made.street, ...payload(webPath, good) });
  });
}

test("crops and a correction from renders with the same sun are accepted, also after the light was changed and changed back", async () => {
  const requests = imageModel();
  const made = await project();
  api.setSun(made.id, sunRead(0));
  const street = await renderView(made.id, { source: made.street });
  const garden = await renderView(made.id, { source: made.garden });
  api.setLight(made.id, "overcast");
  api.setLight(made.id, "clear");
  await renderView(made.id, { source: made.street, samples: [crop(garden.relPath)], fix: { render: street.relPath, problems: "The canopy is missing." } });
  const sent = requests.at(-1)!;
  assert.ok(sent.some((text) => text.includes("REFERENCE CROP") && text.includes("facade plaster")), "the crop is in the request");
  assert.ok(sent.at(-1)!.includes("The canopy is missing."));
  assert.ok(sent[0]!.includes(made.said(sun(0), made.street)), "and the correction states the sun too");
});

for (const [what, change] of [...CHANGES, ["no sun on record", null]] as [string, ((id: string) => void) | null][]) {
  test(`a render with ${what}, or its browser copy, is refused as the source before a job or a paid call, and the message names the view's own file`, async () => {
    const requests = imageModel();
    const made = await project();
    if (change) api.setSun(made.id, sunRead(0));
    const { relPath, webPath } = await renderView(made.id, { source: made.street });
    if (change) change(made.id);
    else api.setSun(made.id, sunRead(0));
    for (const source of [relPath, webPath]) {
      const message = await refusal(made.id, requests, { source });
      assert.match(message, /\bsource\b/);
      assert.match(message, /\b(sun|light)\b/i);
      assert.ok(message.includes(source) && message.includes(made.street), message);
    }
  });
}

test("a render made from another render and refused as the source is led back to the file of the view, not to the render between them", async () => {
  const requests = imageModel();
  const made = await project();
  api.setSun(made.id, sunRead(0));
  const first = await renderView(made.id, { source: made.street });
  const second = await renderView(made.id, { source: first.relPath });
  api.setLight(made.id, "overcast");
  const message = await refusal(made.id, requests, { source: second.relPath });
  assert.ok(message.includes(made.street) && !message.includes(first.relPath), message);
});

test("a render is taken as the source while it has the project's sun, and in a project without one", async () => {
  const requests = imageModel();
  for (const given of [true, false]) {
    const made = await project();
    if (given) api.setSun(made.id, sunRead(0));
    const { relPath, webPath } = await renderView(made.id, { source: made.street });
    for (const source of [relPath, webPath]) {
      const sent = requests.length;
      await renderView(made.id, { source });
      assert.equal(requests.length, sent + 1);
    }
  }
});

/** Every way a file of the project gets into a request. */
const EVERY_USE = {
  ...USES,
  "style reference": (from: string) => ({ styleReferences: [from] }),
  source: (from: string) => ({ source: from }),
};
for (const [use, payload] of Object.entries(EVERY_USE)) {
  test(`another spelling of the path of a render in another light is refused as a ${use}, before a job or a paid call`, async () => {
    const requests = imageModel();
    const made = await project();
    api.setSun(made.id, sunRead(0));
    const { relPath, webPath } = await renderView(made.id, { source: made.street });
    api.setLight(made.id, "overcast");
    const { relPath: good } = await renderView(made.id, { source: made.garden });
    const [file, copy] = [relPath, webPath].map((path) => path.replace("renders/", ""));
    for (const spelling of [`inputs/../Renders/${file}`, `inputs/../RENDERS/${copy}`, `inputs/../renders/${file}`, `renders/./${file}`, `renders//${file}`, `renders/${file!.toUpperCase()}`, `Renders/${file}`]) {
      await refusal(made.id, requests, { source: made.street, ...payload(spelling, good) });
    }
  });
}

test("a style reference that is a render in another light is refused, and one in the same light is taken", async () => {
  const requests = imageModel();
  const made = await project();
  api.setSun(made.id, sunRead(0));
  const { relPath: old, webPath } = await renderView(made.id, { source: made.street });
  api.setLight(made.id, "overcast");
  const { relPath: good } = await renderView(made.id, { source: made.garden });
  for (const from of [old, webPath]) assert.ok((await refusal(made.id, requests, { source: made.street, styleReferences: [made.style, from] })).includes(from));
  await renderView(made.id, { source: made.street, styleReferences: [made.style, good] });
  assert.ok(requests.at(-1)!.some((text) => text.includes("STYLE REFERENCES")));
});

test("a crop from the 4K version of a render in another light is refused", async () => {
  const requests = imageModel();
  const made = await project();
  api.setSun(made.id, sunRead(0));
  const { relPath, artifactId, width, height } = await renderView(made.id, { source: made.street });
  const large = relPath.replace(".png", ".4k.png"); // as the download records it; the same picture serves here
  copyFileSync(core.resolveInProject(made.id, relPath), core.resolveInProject(made.id, large));
  core.updateArtifactMeta(artifactId, { hires: { relPath: large, size: "4K", width, height } });
  api.setLight(made.id, "overcast");
  await refusal(made.id, requests, { source: made.street, samples: [crop(large)] });
});

test("a crop from an uploaded image is taken while there is a sun, also after the light was changed", async () => {
  const requests = imageModel();
  const made = await project();
  api.setSun(made.id, sunRead(0));
  api.setLight(made.id, "overcast");
  for (const from of [made.garden, made.style]) {
    await renderView(made.id, { source: made.street, samples: [crop(from)] });
    assert.ok(requests.at(-1)!.some((text) => text.includes("REFERENCE CROP") && text.includes("facade plaster")));
  }
});

test("a project with one interior view and nothing else states the sun through its windows", async () => {
  const requests = imageModel();
  const { id } = core.createProject({ title: "Apartment" });
  core.saveInput(id, { filename: "living.jpg", mime: "image/jpeg", bytes: await flat("#eeeeee").jpeg().toBuffer(), kind: "snapshot" });
  const [view] = core.listViews(id);
  core.updateView(view!.id, { group: "interior" });
  const sides = { sides: [{ name: "balcony side", faces: 0 }], cameras: [{ view: view!.relPath, looks: 0, shows: ["balcony side"] }], north: null };
  api.setSides(id, sides);
  api.setSun(id, sunRead(0));
  await renderView(id, { source: view!.relPath });
  const main = requests[0]![0]!;
  assert.ok(main.includes(api.sunInView(sun(0), sides, { relPath: view!.relPath, group: "interior" })));
  assert.match(main.replace(RULES, ""), /through the windows?\b/i);
});
