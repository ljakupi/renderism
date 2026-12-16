// Issue #115 (W25 · Sun control for uploaded images): the assistant's side. The contract of the sun is in
// packages/core/test/support/sun.ts. Here:
//
//   set_brief takes, besides its texts, `sides` (BuildingSides; `north` may be left out) and `sun`
//     ({ direction, height, light, why }), stored with setSides and setSun, so the card shows what the
//     assistant read from the views and why. Without `why` it comes back as an error that asks for it.
//     Once the user has chosen the light, the assistant's `sun` still changes the direction, the height and
//     the explanation, and the answer says that the light is the user's. What does not fit is answered as
//     an error it can correct.
//   Writing the sides anew never moves the sun to another side of the
//     building. Left out, `north` is kept. Sides without a name or a view in common with the ones before
//     are refused while a sun is set.
//   <project_state> holds sunName of the sun and, once it is so, that the user chose the light, and on a
//     line about the sun the names of viewsWithOtherSun, when there are any.
//   The check (#112) is told sunInView(...) of the sun the render was made with, not the one of now.
//   render_view answers a crop from a render made with another light as an error, with the way out.
//   The browser test's stand-in agent stores sides with a camera for every view it renders, and a sun with
//   an explanation, before it renders.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { z } from "zod";
import { sidesOf, storedIn, storedSun, sun, sunOf, sunRead, WHY, type BuildingSides } from "../../core/test/support/sun.ts";
import { answerChecks } from "./support/checker-service.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-sun-"));
process.env.RENDERISM_DATA_DIR = dir;
process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "renderism-no-claude-config-"));
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const sharp = createRequire(new URL("../../render/package.json", import.meta.url))("sharp") as typeof import("../../render/node_modules/sharp");
const core = await import("@renderism/core");
const { registerRenderJobs, renderView } = await import("@renderism/render");
const { projectStateBlock, startAgentTurn } = await import("../src/index.ts");
const { projectTools } = await import("../src/tools.ts");
const api = sunOf(core);
const realFetch = globalThis.fetch;
beforeEach(() => {
  for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"]) delete process.env[key];
  globalThis.fetch = (async () => {
    throw new Error("network access is not allowed in tests");
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
  rmSync(process.env.CLAUDE_CONFIG_DIR!, { recursive: true, force: true });
});

const view = await sharp({ create: { width: 1480, height: 740, channels: 3, background: "#b8a999" } }).jpeg().toBuffer();
const picture = await sharp(view).resize(1426, 713, { fit: "fill" }).png().toBuffer();
function project() {
  const { id } = core.createProject({ title: "Sun" });
  for (const filename of ["main-entrance.jpg", "terrace.jpg", "driveway.jpg"]) core.saveInput(id, { filename, mime: "image/jpeg", bytes: view, kind: "snapshot", size: { width: 1480, height: 740 } });
  const [front, back, corner] = core.listViews(id);
  return { id, front: front!, back: back!, corner: corner!, sides: sidesOf(front!.relPath, back!.relPath, corner!.relPath) };
}
const imageModel = () => registerRenderJobs({ generate: async () => ({ png: picture, seconds: 1, usage: null }) });

type Tool = { inputSchema: z.ZodRawShape; handler: (input: unknown, extra: unknown) => Promise<{ isError?: boolean; content: { text?: string }[] }> };
/** A call as the SDK makes it: what the tool's schema does not know does not reach it, and what it refuses is answered as an error. */
async function call(projectId: string, name: "set_brief" | "check_render" | "render_view", input: object) {
  const tool = projectTools(projectId, new AbortController().signal)[name] as unknown as Tool;
  const parsed = z.object(tool.inputSchema).safeParse(input);
  if (!parsed.success) return { failed: true, text: parsed.error.message };
  const result = await tool.handler(parsed.data, {});
  return { failed: result.isError === true, text: result.content.map((part) => part.text ?? "").join("\n") };
}

test("the assistant saves the sides of the building and the sun it read from the views, with its explanation, and the card has it", async () => {
  const made = project();
  const { north: _north, ...sides } = made.sides;
  const { failed, text } = await call(made.id, "set_brief", { look: "Warm, quiet, natural colours.", sides, sun: sunRead(45, { light: "soft" }) });
  assert.equal(failed, false, text);
  const stored = storedIn(core, made.id);
  assert.deepEqual([stored.sides, stored.sun, stored.briefLook], [made.sides, storedSun(45, { light: "soft" }), "Warm, quiet, natural colours."]);

  await call(made.id, "set_brief", { sun: sunRead(90) });
  assert.deepEqual(storedIn(core, made.id).sun, storedSun(90), "it may still correct what it read");
});

test("the assistant's sun needs an explanation: without one it is refused with a message that asks for it, and the sun before stays", async () => {
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sunRead(90));
  for (const given of [sun(45), { ...sun(45), why: "" }, { ...sun(45), why: "   " }]) {
    const { failed, text } = await call(made.id, "set_brief", { sun: given });
    assert.equal(failed, true, text);
    assert.match(text, /\bwhy\b|expla/i);
    assert.deepEqual(storedIn(core, made.id).sun, storedSun(90));
  }
});

test("once the user has chosen the light the assistant changes the direction, the height and the explanation but not the light, and it is told whose the light is", async () => {
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sunRead(180));
  api.setLight(made.id, "overcast");
  const why = "The right face is the lightest, so the sun stands before it.";
  const { failed, text } = await call(made.id, "set_brief", { look: "Cool morning air.", sun: sunRead(45, { height: 50, why }) });
  assert.equal(failed, false, text);
  assert.deepEqual(storedIn(core, made.id).sun, storedSun(45, { height: 50, light: "overcast", why, lightBy: "user" }));
  assert.equal(core.requireProject(made.id).briefLook, "Cool morning air.");
  assert.match(text, /\blight\b/i);
  assert.match(text, /\buser\b/i);
});

test("a sun without sides, and a camera showing a side that is not listed, come back to the assistant as an error", async () => {
  const made = project();
  const noSides = await call(made.id, "set_brief", { sun: sunRead(0) });
  assert.equal(noSides.failed, true);
  assert.match(noSides.text, /sides/i);
  const unknown = await call(made.id, "set_brief", { sides: { ...made.sides, north: undefined, cameras: [{ view: made.front.relPath, looks: 180, shows: ["river side"] }] } });
  assert.equal(unknown.failed, true);
  assert.match(unknown.text, /river side/);
  assert.deepEqual([storedIn(core, made.id).sun, storedIn(core, made.id).sides], [null, null]);
});

test("writing the view map anew with another zero does not move the sun to another side", async () => {
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sunRead(0));
  const turn = (angle: number) => (angle + 180) % 360;
  const turned: BuildingSides = {
    sides: made.sides.sides.map((side) => ({ ...side, faces: turn(side.faces) })), cameras: made.sides.cameras.map((camera) => ({ ...camera, looks: turn(camera.looks) })), north: null,
  };
  await call(made.id, "set_brief", { sides: { sides: turned.sides, cameras: turned.cameras } });
  const now = storedIn(core, made.id);
  assert.match(api.sunName(now.sun!, now.sides!), /street side/);
  assert.match(api.sunInView(now.sun!, now.sides!, made.front), /street side is lit/);
});

/** The same building and cameras with every angle given from a zero half a turn round. */
const turnedRound = ({ sides, cameras }: BuildingSides) => ({
  sides: sides.map((side) => ({ ...side, faces: (side.faces + 180) % 360 })), cameras: cameras.map((camera) => ({ ...camera, looks: (camera.looks + 180) % 360 })),
});

for (const by of ["assistant", "user"] as const) {
  test(`sides written anew from another zero are saved, and the sun, its light chosen by the ${by}, keeps its place on the building and in each view`, async () => {
    const made = project();
    api.setSides(made.id, made.sides);
    api.setSun(made.id, sunRead(45));
    if (by === "user") api.setLight(made.id, "clear");
    const { failed, text } = await call(made.id, "set_brief", { sides: turnedRound(made.sides) });
    assert.equal(failed, false, text);
    const now = storedIn(core, made.id);
    assert.deepEqual([now.sun!.lightBy, now.sun!.why], [by, WHY]);
    for (const each of [made.front, made.back, made.corner]) assert.equal(api.sunInView(now.sun!, now.sides!, each), api.sunInView(sun(45), made.sides, each));
  });
}

test("north is kept when the sides are written anew without it, and still lies on the same side of the building", async () => {
  for (const write of [({ sides, cameras }: BuildingSides) => ({ sides, cameras }), turnedRound]) {
    const made = project();
    const known = { ...made.sides, north: 180 }; // the garden is to the north
    api.setSides(made.id, known);
    api.setSun(made.id, sunRead(0));
    const { failed, text } = await call(made.id, "set_brief", { sides: write(made.sides) });
    assert.equal(failed, false, text);
    const now = storedIn(core, made.id);
    assert.notEqual(now.sides!.north, null);
    assert.match(api.sunName(now.sun!, now.sides!), /\bsouth\b/i);
    assert.match(api.sunName(now.sun!, now.sides!), /street side/);
  }
});

test("a sun given together with the sides is meant in the angles of that call, also when they count from another zero than before", async () => {
  const made = project();
  api.setSides(made.id, made.sides);
  const { failed, text } = await call(made.id, "set_brief", { sides: turnedRound(made.sides), sun: sunRead(180) });
  assert.equal(failed, false, text);
  const now = storedIn(core, made.id);
  assert.match(api.sunInView(now.sun!, now.sides!, made.front), /street side is lit/, "180 is where the street side faces in this call");
});

test("sides that were all renamed keep the sun in its place by the views they have in common", async () => {
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sunRead(45));
  const other = (name: string) => `new ${name}`;
  const { sides, cameras } = turnedRound(made.sides);
  const { failed, text } = await call(made.id, "set_brief", {
    sides: { sides: sides.map((side) => ({ ...side, name: other(side.name) })), cameras: cameras.map((camera) => ({ ...camera, shows: camera.shows.map(other) })) },
  });
  assert.equal(failed, false, text);
  const now = storedIn(core, made.id);
  const said = api.sunInView(now.sun!, now.sides!, made.front);
  assert.match(said, /new street side is lit/);
  assert.match(said, /\bleft\b/);
});

test("sides that share no name and no view with the ones before are refused while a sun is set, and nothing is stored; without a sun they are saved", async () => {
  const made = project();
  api.setSides(made.id, { ...made.sides, cameras: made.sides.cameras.slice(0, 1) });
  const strange = { sides: [{ name: "river side", faces: 0 }, { name: "hill side", faces: 180 }], cameras: [{ view: made.back.relPath, looks: 180, shows: ["river side"] }] };
  api.setSun(made.id, sunRead(45));
  const before = storedIn(core, made.id);
  const refused = await call(made.id, "set_brief", { sides: strange, look: "Another look." });
  assert.equal(refused.failed, true, refused.text);
  const now = storedIn(core, made.id);
  assert.deepEqual([now.sides, now.sun, now.briefLook], [before.sides, before.sun, before.briefLook]);
  const free = project();
  api.setSides(free.id, { ...free.sides, cameras: [] });
  const { failed, text } = await call(free.id, "set_brief", { sides: { sides: strange.sides, cameras: [] } });
  assert.equal(failed, false, text);
  assert.deepEqual(storedIn(core, free.id).sides!.sides, strange.sides);
});

for (const [from, write] of [["the same zero", (sides: BuildingSides) => sides], ["another zero", turnedRound]] as const) {
  test(`a camera added from ${from} leaves the cameras of the other views as they were`, async () => {
    const made = project();
    api.setSides(made.id, { ...made.sides, cameras: made.sides.cameras.slice(0, 2) });
    api.setSun(made.id, sunRead(45));
    const { sides, cameras } = write(made.sides);
    const { failed, text } = await call(made.id, "set_brief", { sides: { sides, cameras: cameras.slice(2) } });
    assert.equal(failed, false, text);
    const now = storedIn(core, made.id);
    assert.deepEqual(now.sides!.cameras.map((camera) => camera.view).sort(), made.sides.cameras.map((camera) => camera.view).sort());
    for (const each of [made.front, made.back, made.corner]) assert.equal(api.sunInView(now.sun!, now.sides!, each), api.sunInView(sun(45), made.sides, each));
  });
}

test("a camera that is sent replaces the one its view had, and the others stay", async () => {
  const made = project();
  api.setSides(made.id, made.sides);
  const corrected = { view: made.front.relPath, looks: 270, shows: ["car park side"] };
  const { failed, text } = await call(made.id, "set_brief", { sides: { sides: made.sides.sides, cameras: [corrected] } });
  assert.equal(failed, false, text);
  const byView = (cameras: { view: string }[]) => [...cameras].sort((a, b) => (a.view < b.view ? -1 : 1));
  assert.deepEqual(byView(storedIn(core, made.id).sides!.cameras), byView([corrected, ...made.sides.cameras.slice(1)]));
});

test("a camera that was left out goes when a side it shows is gone, or its view is no longer in the project", async () => {
  const made = project();
  api.setSides(made.id, made.sides);
  const sides = made.sides.sides.filter((side) => side.name !== "neighbour side"); // seen at the corner
  const write = () => call(made.id, "set_brief", { sides: { sides, cameras: [] } });
  const first = await write();
  assert.equal(first.failed, false, first.text);
  const views = () => storedIn(core, made.id).sides!.cameras.map((camera) => camera.view).sort();
  assert.deepEqual(views(), [made.front.relPath, made.back.relPath].sort());
  core.deleteInput(made.back.inputId!);
  const second = await write();
  assert.equal(second.failed, false, second.text);
  assert.deepEqual(views(), [made.front.relPath]);
});

test("north is unknown again once the sides have nothing in common with the ones it was said for, until it is given anew", async () => {
  const strange = { sides: [{ name: "river side", faces: 0 }, { name: "hill side", faces: 180 }], cameras: [] };
  for (const [given, stored] of [[{}, null], [{ north: 90 }, 90]] as const) {
    const made = project();
    api.setSides(made.id, { ...made.sides, north: 180 });
    const { failed, text } = await call(made.id, "set_brief", { sides: { ...strange, ...given } });
    assert.equal(failed, false, text);
    assert.deepEqual(storedIn(core, made.id).sides, { ...strange, north: stored });
  }
});

test("the project state tells the assistant the sun, when its light is the user's, and which views were rendered with another", async () => {
  imageModel();
  const made = project();
  api.setSides(made.id, made.sides);
  const sunLines = () => projectStateBlock(made.id).split("\n").filter((line) => /\bsun\b/i.test(line)).join("\n");
  const sunLine = (now: ReturnType<typeof sun>) => sunLines().split("\n").find((each) => each.includes(api.sunName(now, made.sides))) ?? "";
  api.setSun(made.id, sunRead(0));
  assert.ok(sunLine(sun(0)), "the sun is there");
  assert.doesNotMatch(sunLine(sun(0)), /(set|chosen) by the user\b/i);
  api.setLight(made.id, "soft");
  const soft = sun(0, { light: "soft" });
  assert.match(sunLine(soft), /\buser\b/i);
  assert.match(sunLine(soft), /\blight\b/i);
  for (const each of [made.front, made.back]) await renderView(made.id, { source: each.relPath });
  assert.doesNotMatch(sunLines(), /Main entrance|Terrace|Driveway/, "every render has this sun");
  api.setSun(made.id, sunRead(90));
  await renderView(made.id, { source: made.back.relPath });
  assert.match(sunLines(), /Main entrance/);
  assert.doesNotMatch(sunLines(), /Terrace|Driveway/, "one was rendered again, one has no render");
});

test("the checker is told the sun the render was made with, in the terms of its view, also after the sun or its light was changed", async () => {
  imageModel();
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sunRead(45));
  const { relPath } = await renderView(made.id, { source: made.back.relPath });
  api.setSun(made.id, sunRead(270, { height: 70 }));
  api.setLight(made.id, "overcast");
  const requests = answerChecks([]);
  const { failed, text } = await call(made.id, "check_render", { render: relPath });
  assert.equal(failed, false, text);
  assert.ok(requests[0]!.text.includes(api.sunInView(sun(45), made.sides, made.back)), "the sun of the render");
  assert.ok(!requests[0]!.text.includes(api.sunName(sun(270, { height: 70, light: "overcast" }), made.sides)), "not the one of now");
});

test("a crop from a render in another light comes back to the assistant as an error with the way out, and nothing is rendered", async () => {
  imageModel();
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sunRead(45));
  const { relPath } = await renderView(made.id, { source: made.back.relPath });
  api.setLight(made.id, "overcast");
  const jobs = core.listJobs(made.id).length;
  const { failed, text } = await call(made.id, "render_view", { source: made.front.relPath, view_notes: "", style_references: [], samples: [{ from: relPath, box: [0.1, 0.1, 0.5, 0.5], what: "facade plaster" }], label: "" });
  assert.equal(failed, true, text);
  assert.ok(text.includes(relPath), text);
  assert.match(text, /\blight\b/i);
  assert.match(text, /\bwithout\b/i);
  assert.equal(core.listJobs(made.id).length, jobs);
});

/** The direction and the height of the sun as <project_state> shows them to the assistant. */
function shownSun(projectId: string) {
  const [, direction, height] = /\bdirection\D{1,5}([\d.]+)\D+height\D{1,5}([\d.]+)/.exec(projectStateBlock(projectId)) ?? [];
  return { direction: Number(direction), height: Number(height) };
}
const cropFrom = (from: string) => ({ from, box: [0.1, 0.1, 0.5, 0.5], what: "facade plaster" });

for (const [direction, height] of [[33.33, 12.34], [359.97, 89.96], [0.04, 0.04]] as const) {
  test(`a sun at ${direction} degrees, ${height} high, saved again with the angles the project state shows is the same sun: its renders can still be used`, async () => {
    imageModel();
    const made = project();
    api.setSides(made.id, made.sides);
    api.setSun(made.id, sunRead(direction, { height }));
    const { relPath } = await renderView(made.id, { source: made.back.relPath });
    const saved = await call(made.id, "set_brief", { sun: sunRead(0, shownSun(made.id)) });
    assert.equal(saved.failed, false, saved.text);
    assert.deepEqual(api.viewsWithOtherSun(core.listViews(made.id), core.listArtifactsOfKind(made.id, "render"), storedIn(core, made.id).sun), []);
    const { failed, text } = await call(made.id, "render_view", { source: made.front.relPath, view_notes: "", style_references: [], samples: [cropFrom(relPath)], label: "" });
    assert.equal(failed, false, text);
  });
}

test("the same sun saved again together with the sides, counted from another zero, is the same sun: its renders can still be used", async () => {
  imageModel();
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sunRead(33.3));
  await renderView(made.id, { source: made.back.relPath });
  const by = (angle: number) => Math.round(((angle + 100.1) % 360) * 10) / 10;
  const sides = { sides: made.sides.sides.map((side) => ({ ...side, faces: by(side.faces) })), cameras: made.sides.cameras.map((camera) => ({ ...camera, looks: by(camera.looks) })) };
  const { failed, text } = await call(made.id, "set_brief", { sides, sun: sunRead(by(33.3)) });
  assert.equal(failed, false, text);
  assert.deepEqual(api.viewsWithOtherSun(core.listViews(made.id), core.listArtifactsOfKind(made.id, "render"), storedIn(core, made.id).sun), []);
});

test("scripted agent: a turn stores the sides of the building with a camera for every view it renders, and a sun with an explanation that every render has", async () => {
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const made = project();
  await startAgentTurn(made.id, "Make photoreal renders of my 3 uploaded views.").done;
  const { sides, sun: stored } = storedIn(core, made.id);
  assert.ok(sides && sides.sides.length >= 2, "the sides of the building are known");
  assert.deepEqual(sides.cameras.map((camera) => camera.view).sort(), [made.front, made.back, made.corner].map((each) => each.relPath).sort());
  assert.ok(stored && stored.why.trim().length > 10, "a sun and why");
  assert.equal(stored.lightBy, "assistant");
  const { direction, height, light } = stored;
  const recorded = { direction, height, light, name: api.sunName(stored, sides) };
  assert.deepEqual(core.listArtifactsOfKind(made.id, "render").map((render) => render.meta.sun), [recorded, recorded, recorded]);
});
