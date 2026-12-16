// Issue #115 (W25 · Sun control for uploaded images): the assistant's side. The contract of the sun is in
// packages/core/test/support/sun.ts. Here:
//
//   set_brief takes, besides its texts, `sides` (BuildingSides; `north` may be left out) and `sun`
//     ({ direction, height, light }), stored with setSides and setSun(..., "assistant"), so the control
//     shows the assistant's choice. Once the user has set the sun, the assistant's `sun` changes nothing:
//     the rest of the brief is saved, and the answer says that the sun is the user's. What does not fit is
//     answered as an error it can correct.
//   Writing the sides anew never moves the sun, the user's or the assistant's, to another side of the
//     building. Left out, `north` is kept. Sides without a name or a view in common with the ones before
//     are refused while a sun is set.
//   <project_state> holds sunName of the sun and whether the user or the assistant chose it, and on a
//     line about the sun the names of viewsWithOtherSun, when there are any.
//   The check (#112) is told sunInView(...) of the sun the render was made with, not the one of now.
//   The browser test's stand-in agent stores sides with a camera for every view it renders.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { z } from "zod";
import { sidesOf, storedIn, sun, sunOf, type BuildingSides } from "../../core/test/support/sun.ts";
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
/** A call as the SDK makes it: what the tool's schema does not know does not reach it. */
async function call(projectId: string, name: "set_brief" | "check_render", input: object) {
  const tool = projectTools(projectId, new AbortController().signal)[name] as unknown as Tool;
  const result = await tool.handler(z.object(tool.inputSchema).parse(input), {});
  return { failed: result.isError === true, text: result.content.map((part) => part.text ?? "").join("\n") };
}

test("the assistant saves the sides of the building and its choice of the sun with the brief, and the control has that choice", async () => {
  const made = project();
  const { north: _north, ...sides } = made.sides;
  const { failed, text } = await call(made.id, "set_brief", { look: "Warm, quiet, natural colours.", sides, sun: sun(45, { light: "soft" }) });
  assert.equal(failed, false, text);
  const stored = storedIn(core, made.id);
  assert.deepEqual([stored.sides, stored.sun, stored.briefLook], [made.sides, { ...sun(45, { light: "soft" }), by: "assistant" }, "Warm, quiet, natural colours."]);

  await call(made.id, "set_brief", { sun: sun(90) });
  assert.deepEqual(storedIn(core, made.id).sun, { ...sun(90), by: "assistant" }, "it may still change its own choice");
});

test("once the user has set the sun the assistant does not change it: the rest of the brief is saved and it is told", async () => {
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sun(180));
  const { failed, text } = await call(made.id, "set_brief", { look: "Cool morning air.", sun: sun(45) });
  assert.equal(failed, false, text);
  assert.deepEqual(storedIn(core, made.id).sun, { ...sun(180), by: "user" });
  assert.equal(core.requireProject(made.id).briefLook, "Cool morning air.");
  assert.match(text, /\bsun\b/i);
  assert.match(text, /\buser\b/i);
});

test("a sun without sides, and a camera showing a side that is not listed, come back to the assistant as an error", async () => {
  const made = project();
  const noSides = await call(made.id, "set_brief", { sun: sun(0) });
  assert.equal(noSides.failed, true);
  assert.match(noSides.text, /sides/i);
  const unknown = await call(made.id, "set_brief", { sides: { ...made.sides, north: undefined, cameras: [{ view: made.front.relPath, looks: 180, shows: ["river side"] }] } });
  assert.equal(unknown.failed, true);
  assert.match(unknown.text, /river side/);
  assert.deepEqual([storedIn(core, made.id).sun, storedIn(core, made.id).sides], [null, null]);
});

test("writing the view map anew with another zero does not move the user's sun to another side", async () => {
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sun(0));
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
  test(`sides written anew from another zero are saved, and the sun the ${by} chose keeps its place on the building and in each view`, async () => {
    const made = project();
    api.setSides(made.id, made.sides);
    api.setSun(made.id, sun(45), by);
    const { failed, text } = await call(made.id, "set_brief", { sides: turnedRound(made.sides) });
    assert.equal(failed, false, text);
    const now = storedIn(core, made.id);
    assert.equal(now.sun!.by, by);
    for (const each of [made.front, made.back, made.corner]) assert.equal(api.sunInView(now.sun!, now.sides!, each), api.sunInView(sun(45), made.sides, each));
  });
}

test("north is kept when the sides are written anew without it, and still lies on the same side of the building", async () => {
  for (const write of [({ sides, cameras }: BuildingSides) => ({ sides, cameras }), turnedRound]) {
    const made = project();
    const known = { ...made.sides, north: 180 }; // the garden is to the north
    api.setSides(made.id, known);
    api.setSun(made.id, sun(0));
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
  const { failed, text } = await call(made.id, "set_brief", { sides: turnedRound(made.sides), sun: sun(180) });
  assert.equal(failed, false, text);
  const now = storedIn(core, made.id);
  assert.match(api.sunInView(now.sun!, now.sides!, made.front), /street side is lit/, "180 is where the street side faces in this call");
});

test("sides that were all renamed keep the sun in its place by the views they have in common", async () => {
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sun(45));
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
  for (const by of ["assistant", "user"] as const) {
    api.setSun(made.id, sun(45), by);
    const before = storedIn(core, made.id);
    const { failed, text } = await call(made.id, "set_brief", { sides: strange, look: "Another look." });
    assert.equal(failed, true, text);
    const now = storedIn(core, made.id);
    assert.deepEqual([now.sides, now.sun, now.briefLook], [before.sides, before.sun, before.briefLook]);
  }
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
    api.setSun(made.id, sun(45));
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

test("the project state tells the assistant the sun, who chose it, and which views were rendered with another", async () => {
  imageModel();
  const made = project();
  api.setSides(made.id, made.sides);
  const sunLines = () => projectStateBlock(made.id).split("\n").filter((line) => /\bsun\b/i.test(line)).join("\n");
  for (const [by, other] of [["assistant", "user"], ["user", "assistant"]] as const) {
    api.setSun(made.id, sun(0), by);
    const line = sunLines().split("\n").find((each) => each.includes(api.sunName(sun(0), made.sides))) ?? "";
    assert.ok(new RegExp(`\\b${by}\\b`, "i").test(line), `chosen by the ${by}: ${line}`);
    assert.ok(!new RegExp(`(set|chosen) by the ${other}\\b`, "i").test(line), line);
  }
  for (const each of [made.front, made.back]) await renderView(made.id, { source: each.relPath });
  assert.doesNotMatch(sunLines(), /Main entrance|Terrace|Driveway/, "every render has this sun");
  api.setSun(made.id, sun(90));
  await renderView(made.id, { source: made.back.relPath });
  assert.match(sunLines(), /Main entrance/);
  assert.doesNotMatch(sunLines(), /Terrace|Driveway/, "one was rendered again, one has no render");
});

test("the checker is told the sun the render was made with, in the terms of its view, also after the user moved it", async () => {
  imageModel();
  const made = project();
  api.setSides(made.id, made.sides);
  api.setSun(made.id, sun(45));
  const { relPath } = await renderView(made.id, { source: made.back.relPath });
  api.setSun(made.id, sun(270, { height: 70 }));
  const requests = answerChecks([]);
  const { failed, text } = await call(made.id, "check_render", { render: relPath });
  assert.equal(failed, false, text);
  assert.ok(requests[0]!.text.includes(api.sunInView(sun(45), made.sides, made.back)), "the sun of the render");
  assert.ok(!requests[0]!.text.includes(api.sunName(sun(270, { height: 70 }), made.sides)), "not the one of now");
});

test("scripted agent: a turn stores the sides of the building with a camera for every view it renders", async () => {
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const made = project();
  await startAgentTurn(made.id, "Make photoreal renders of my 3 uploaded views.").done;
  const { sides } = storedIn(core, made.id);
  assert.ok(sides && sides.sides.length >= 2, "the sides of the building are known");
  assert.deepEqual(sides.cameras.map((camera) => camera.view).sort(), [made.front, made.back, made.corner].map((each) => each.relPath).sort());
  assert.equal(core.listArtifactsOfKind(made.id, "render").length, 3);
});
