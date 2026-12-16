// Issue #24, amended on 2026-12-16: nothing that the views share is left out of the comparison silently. The contract:
//
//   set_brief takes, besides the view map as text, `shared`: string[], the name of every element that more than one
//     view shows, as the view map names it. Stored with the project: given anew it replaces the list, left out it
//     stays. A blank name, and one given twice (sameName: capitals and outer spaces do not count), are refused and
//     nothing is stored. <project_state> gives the names. The text of the view map is never searched for them. The turns
//     of the sun control that may save the view map may save the list too.
//   compare_elements: each entry's `element` is one of these names (by sameName). An entry may have a `part`, a string
//     that says which material or piece of the element it compares ("timber"), so an element of several
//     materials is given once for each; its line then holds both. While the project has a list, a name that is not on it is
//     refused, with that name and those of the list in the message, and nothing of the call counts as compared.
//   The answer names the shared elements that were not compared yet on one line that says "not compared", each name as
//     the list has it and in double quotes, and no other name in quotes on that line. It has no such line when all were.
//     "Yet" counts over calls and turns: an element was compared when it, or a part of it, was in an answered call.
//     It is so for the renders that stand for their views (chosenRender): once another render stands for a
//     view, what was compared with the one before is named again, until it is compared with the new one.
//     A newer render of the view that has been compared stands for it as well, before it is chosen, because views are
//     compared first and chosen after. An older version that is compared again does not take the place of a newer chosen one.
//     Between the chosen render and the newer ones, the last act decides: the one last compared with another view, or chosen
//     after that, stands for the view. So when a correction was compared and the earlier render is then kept with
//     set_final_render, that one stands again, with all it was compared by, in every later call, also one that shows
//     other views only; until the correction is compared once more. Compared in the same call, the newer one stands.
//     A render rejected because its camera moved does not stand for its view, however new and whatever it was compared by,
//     unless it is chosen all the same (isRejected).
//     Renders of a view that was deleted have no say; those made from something else than an uploaded view, such as a preview
//     of the model, count like any other.
//     Left open: whether a newer render that was neither chosen nor compared stands for its view.
//     Two versions of one view are not a comparison between views, so that call leaves the element named. Renders of a view
//     the user left out of the shot list have no say: a new one does not bring an element back on the line.
//   A call tells open pages of each render once (artifact.created), however many elements it compared.
//   A project without a list (its brief was saved before there was one) takes any name, as before, and is
//     compared as before. Its answer says that the list is missing: it names set_brief and `shared`, and does not
//     claim that everything was compared.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { z } from "zod";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-shared-elements-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"]) delete process.env[key];
const realFetch = globalThis.fetch;
globalThis.fetch = (async () => {
  throw new Error("network access is not allowed in tests");
}) as typeof fetch;

// A database as the app made it before this change, with a project whose brief was saved then.
const OLD_PROJECT = "old-project-0024";
const OLD_MAP = "CAMERAS\nFront: at eye level. Iso: from above.\nSHARED ELEMENTS\n- Deck: Front: bottom band. Iso: lower right.\n- Outdoor lounge set (black frames, white cushions): Front: right. Iso: centre.";
const Database = createRequire(new URL("../../core/package.json", import.meta.url))("better-sqlite3") as new (file: string) => { exec(sql: string): void; pragma(text: string): void; prepare(sql: string): { run(...values: string[]): void }; close(): void };
const old = new Database(join(dir, "renderism.sqlite"));
old.exec(readFileSync(new URL("../../core/test/fixtures/database-version-11.sql", import.meta.url), "utf8"));
old.pragma("user_version = 11");
old.prepare("INSERT INTO projects (id, title, start_mode, brief_views, created_at, updated_at) VALUES (?, 'Made before', 'existing', ?, 1, 1)").run(OLD_PROJECT, OLD_MAP);
old.close();

const sharp = createRequire(new URL("../../render/package.json", import.meta.url))("sharp") as typeof import("../../render/node_modules/sharp");
const core = await import("@renderism/core");
const { setFinalRender } = await import("@renderism/render");
const { projectHooks, projectStateBlock, SYSTEM_PROMPT } = await import("../src/index.ts");
const { projectTools } = await import("../src/tools.ts");
after(() => {
  globalThis.fetch = realFetch;
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const picture = await sharp({ create: { width: 200, height: 100, channels: 3, background: "#cbc1b1" } }).png().toBuffer();
/** The renders of the two views, and the one that takes the place of the second. */
const [FRONT, ISO, ISO_AGAIN] = ["renders/aaaaaaaa.png", "renders/bbbbbbbb.png", "renders/cccccccc.png"] as const;

/** Another version of the first view, and two of a third one. */
const [FRONT_AGAIN, GARDEN, GARDEN_AGAIN] = ["renders/dddddddd.png", "renders/eeeeeeee.png", "renders/ffffffff.png"] as const;

/** A render that stands for its view from now on. */
function choose(projectId: string, source: string, relPath: string) {
  writeFileSync(core.resolveInProject(projectId, relPath), picture);
  core.addArtifact({ projectId, kind: "render", relPath, meta: { source } });
  setFinalRender(projectId, relPath);
}
/** Two views in a project, each with its chosen render; every element in them has the same colour. */
function addViews(projectId: string) {
  core.ensureProjectDirs(projectId);
  const [front, iso] = ["front.png", "iso.png"].map((filename) => core.saveInput(projectId, { filename, mime: "image/png", bytes: picture, kind: "snapshot", size: { width: 200, height: 100 } }).relPath) as [string, string];
  choose(projectId, front, FRONT);
  choose(projectId, iso, ISO);
  return { id: projectId, front, iso };
}
async function project(shared?: string[]) {
  const made = addViews(core.createProject({ title: "Shared" }).id);
  if (shared) await saved(made.id, { shared });
  return made;
}

type Tool = { inputSchema: z.ZodRawShape; handler: (input: unknown, extra: unknown) => Promise<{ isError?: boolean; content: { text?: string }[] }> };
/** A tool called as the SDK does it. An input its schema does not know is dropped there, so it is refused here. */
async function call(projectId: string, name: "set_brief" | "compare_elements", given: object): Promise<{ failed: boolean; text: string }> {
  const tool = (projectTools(projectId, new AbortController().signal) as unknown as Record<string, Tool>)[name]!;
  const input = z.strictObject(tool.inputSchema).safeParse(given);
  if (!input.success) return { failed: true, text: input.error.message };
  const result = await tool.handler(input.data, {});
  return { failed: result.isError === true, text: result.content.map((part) => part.text ?? "").join("\n") };
}
async function saved(projectId: string, brief: object) {
  const { failed, text } = await call(projectId, "set_brief", brief);
  assert.equal(failed, false, text);
}
type Named = string | { element: string; part: string };
const entries = (names: Named[], second: string = ISO) => names.map((name) => ({
  ...(typeof name === "string" ? { element: name } : name), seen: [{ render: FRONT, box: [0.1, 0.1, 0.5, 0.5] }, { render: second, box: [0.2, 0.2, 0.6, 0.6] }],
}));
async function compared(projectId: string, names: Named[], second?: string) {
  const { failed, text } = await call(projectId, "compare_elements", { elements: entries(names, second) });
  assert.equal(failed, false, text);
  return text;
}
const missingLines = (text: string) => text.split("\n").filter((line) => /\bnot (yet )?(been )?compared\b/i.test(line));
/** The elements the answer names as not compared yet. */
const missing = (text: string) => missingLines(text).flatMap((line) => [...line.matchAll(/"([^"]+)"/g)].map((match) => match[1]!));

const ELEMENTS = ["Roof slab with white fascia", "Terrace side, upper floor", "Balcony slab with balustrade", "Deck", "Deck chairs", "Outdoor lounge set"];

test("the answer names the shared elements that were not compared, and says nothing of the kind when all were", async () => {
  const { id } = await project(ELEMENTS);
  assert.deepEqual(missing(await compared(id, ["Roof slab with white fascia", "Deck chairs"])).sort(), ["Balcony slab with balustrade", "Deck", "Outdoor lounge set", "Terrace side, upper floor"]);
  const { id: other } = await project(ELEMENTS);
  assert.deepEqual(missingLines(await compared(other, ELEMENTS)), []);
});

test("what was compared in an earlier call counts, so only what is left is named", async () => {
  const { id } = await project(ELEMENTS);
  await compared(id, ELEMENTS.slice(0, 3));
  assert.deepEqual(missing(await compared(id, ["Deck"])).sort(), ["Deck chairs", "Outdoor lounge set"]);
  assert.deepEqual(missingLines(await compared(id, ["Deck chairs", "Outdoor lounge set"])), []);
});

test("an element is matched whatever its capitals and outer spaces, and one of several materials by its name with each part", async () => {
  const { id } = await project(["Terrace side, upper floor", "Deck"]);
  const text = await compared(id, [" terrace side, Upper floor ", { element: "Terrace side, upper floor", part: "timber strip" }]);
  assert.ok(text.split("\n").some((line) => line.includes("Terrace side, upper floor") && line.includes("timber strip")), text);
  assert.deepEqual(missing(text), ["Deck"]);
  const { id: other } = await project(["Terrace side, upper floor"]);
  assert.deepEqual(missingLines(await compared(other, [{ element: "Terrace side, upper floor", part: "pale grey render" }])), []);
});

test("a name that is not among the shared elements is refused with the names there are, and nothing of that call counts as compared", async () => {
  const { id } = await project(ELEMENTS);
  const { failed, text } = await call(id, "compare_elements", { elements: entries(["Deck", "Timber cladding, terrace side upper floor"]) });
  assert.equal(failed, true, text);
  for (const name of ["Timber cladding, terrace side upper floor", ...ELEMENTS]) assert.ok(text.includes(name), `${name} in: ${text}`);
  assert.ok(missing(await compared(id, ["Deck chairs"])).includes("Deck"));
});

test("once another render stands for a view, what was compared with the one before is named again until it is compared with the new one", async () => {
  const { id, iso } = await project(["Deck", "Outdoor lounge set"]);
  assert.deepEqual(missingLines(await compared(id, ["Deck", "Outdoor lounge set"])), []);
  choose(id, iso, ISO_AGAIN);
  assert.deepEqual(missing(await compared(id, ["Deck"], ISO_AGAIN)), ["Outdoor lounge set"]);
  assert.deepEqual(missingLines(await compared(id, ["Outdoor lounge set"], ISO_AGAIN)), []);
});

test("comparing two versions of the same view does not count: the element is still named as not compared", async () => {
  const { id, front } = await project(["Deck", "Outdoor lounge set"]);
  choose(id, front, FRONT_AGAIN); // FRONT stays as an earlier version of the same view
  const { failed, text } = await call(id, "compare_elements", { elements: entries(["Deck"], FRONT_AGAIN) });
  assert.ok(failed || missing(text).includes("Deck"), text);
  const lounge = [{ element: "Outdoor lounge set", seen: [{ render: FRONT_AGAIN, box: [0.1, 0.1, 0.5, 0.5] }, { render: ISO, box: [0.1, 0.1, 0.5, 0.5] }] }];
  assert.deepEqual(missing((await call(id, "compare_elements", { elements: lounge })).text), ["Deck"]);
});

test("a render of a view the user left out of the shot list does not keep an element among those not compared", async () => {
  const { id } = await project(["Deck", "Outdoor lounge set"]);
  const garden = core.saveInput(id, { filename: "garden.png", mime: "image/png", bytes: picture, kind: "snapshot", size: { width: 200, height: 100 } }).relPath;
  choose(id, garden, GARDEN);
  const lounge = entries(["Outdoor lounge set"]).map((entry) => ({ ...entry, seen: [...entry.seen, { render: GARDEN, box: [0.1, 0.1, 0.5, 0.5] }] }));
  const { failed, text } = await call(id, "compare_elements", { elements: lounge });
  assert.equal(failed, false, text);
  choose(id, garden, GARDEN_AGAIN);
  const include = (included: boolean) => core.editViews(id, [{ id: core.listViews(id).find((view) => view.relPath === garden)!.id, included }]);
  assert.deepEqual(missing(await compared(id, ["Deck"])), ["Outdoor lounge set"], "its new render was not compared");
  include(false);
  assert.deepEqual(missingLines(await compared(id, ["Deck"])), []);
  include(true);
  assert.deepEqual(missing(await compared(id, ["Deck"])), ["Outdoor lounge set"]);
});

/** A newer render of a view that is not chosen yet: made after every render there is. */
async function tryAgain(projectId: string, source: string, relPath: string) {
  await new Promise((resolve) => setTimeout(resolve, 5)); // renders are put in order by the millisecond they were made
  writeFileSync(core.resolveInProject(projectId, relPath), picture);
  core.addArtifact({ projectId, kind: "render", relPath, meta: { source } });
}
/** Compare elements between these renders, and return what is named as not compared yet. */
async function missingAfter(projectId: string, names: string[], renders: string[]) {
  const elements = names.map((element) => ({ element, seen: renders.map((render) => ({ render, box: [0.1, 0.1, 0.5, 0.5] })) }));
  const { failed, text } = await call(projectId, "compare_elements", { elements });
  assert.equal(failed, false, text);
  return missing(text);
}

test("after views are rendered again, what was compared between the renders before and not between the new ones is named, though the new ones are not chosen yet", async () => {
  const { id, front, iso } = await project(["Wall", "Deck", "Roof"]);
  assert.deepEqual(await missingAfter(id, ["Wall", "Deck", "Roof"], [FRONT, ISO]), []);
  await tryAgain(id, front, FRONT_AGAIN);
  await tryAgain(id, iso, ISO_AGAIN);
  assert.deepEqual((await missingAfter(id, ["Wall"], [FRONT_AGAIN, ISO_AGAIN])).sort(), ["Deck", "Roof"]);
  assert.deepEqual(await missingAfter(id, ["Deck", "Roof"], [FRONT_AGAIN, ISO_AGAIN]), []);
});

test("after one view is rendered again, what was not compared with its new render is named, though that is not chosen yet", async () => {
  const { id, iso } = await project(["Wall", "Deck"]);
  assert.deepEqual(await missingAfter(id, ["Wall", "Deck"], [FRONT, ISO]), []);
  await tryAgain(id, iso, ISO_AGAIN);
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT, ISO_AGAIN]), ["Deck"]);
  assert.deepEqual(await missingAfter(id, ["Deck"], [FRONT, ISO_AGAIN]), []);
});

test("what was compared between new renders is not named, though older ones that were never compared are still the chosen ones", async () => {
  const { id, front, iso } = await project(["Wall", "Deck"]);
  await tryAgain(id, front, FRONT_AGAIN);
  await tryAgain(id, iso, ISO_AGAIN);
  assert.deepEqual(await missingAfter(id, ["Wall", "Deck"], [FRONT_AGAIN, ISO_AGAIN]), []);
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT_AGAIN, ISO_AGAIN]), [], "nor when one of them is compared again");
  setFinalRender(id, FRONT_AGAIN);
  setFinalRender(id, ISO_AGAIN);
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT_AGAIN, ISO_AGAIN]), [], "nor once they are chosen");
});

test("an older version of a view that is compared again does not take the place of the newer chosen one", async () => {
  const { id, iso } = await project(["Wall", "Deck"]);
  await tryAgain(id, iso, ISO_AGAIN);
  setFinalRender(id, ISO_AGAIN);
  assert.deepEqual(await missingAfter(id, ["Wall", "Deck"], [FRONT, ISO]), ["Wall", "Deck"]);
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT, ISO_AGAIN]), ["Deck"]);
  assert.deepEqual(await missingAfter(id, ["Wall", "Deck"], [FRONT, ISO]), ["Deck"], "the new one was compared by the wall only");
});

/** Choose this render for its view, some time after the last act and before the next, so that their order is certain. */
async function keep(projectId: string, relPath: string) {
  await new Promise((resolve) => setTimeout(resolve, 5));
  setFinalRender(projectId, relPath);
  await new Promise((resolve) => setTimeout(resolve, 5));
}
/** The chosen renders compared by everything, then a correction of the first view compared by the wall only. */
async function withCorrection() {
  const made = await project(["Wall", "Deck", "Roof"]);
  assert.deepEqual(await missingAfter(made.id, ["Wall", "Deck", "Roof"], [FRONT, ISO]), []);
  await tryAgain(made.id, made.front, FRONT_AGAIN);
  assert.deepEqual(await missingAfter(made.id, ["Wall"], [FRONT_AGAIN, ISO]), ["Deck", "Roof"]);
  return made;
}

test("when the earlier render is kept instead of a correction, nothing is named after everything is compared with it again", async () => {
  const { id } = await withCorrection();
  await keep(id, FRONT);
  assert.deepEqual(await missingAfter(id, ["Wall", "Deck", "Roof"], [FRONT, ISO]), []);
  assert.deepEqual(await missingAfter(id, ["Wall", "Deck", "Roof"], [FRONT, ISO]), [], "nor when that is repeated");
});

test("what was compared with the render that is kept is not named when one element is compared again, until the correction is compared once more", async () => {
  const { id } = await withCorrection();
  await keep(id, FRONT);
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT, ISO]), []);
  assert.deepEqual(await missingAfter(id, ["Deck"], [FRONT, ISO]), []);
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT_AGAIN, ISO]), ["Deck", "Roof"], "the correction stands for the view again");
});

test("what was compared with the render that is kept is not named either when the next call compares other views only", async () => {
  const { id } = await withCorrection();
  choose(id, "previews/0a1b2c3d.png", GARDEN);
  await keep(id, FRONT);
  assert.deepEqual(await missingAfter(id, ["Wall"], [ISO, GARDEN]), []);
});

test("when a correction is compared in the same call as the render before it, the correction stands for the view", async () => {
  const { id, front } = await project(["Wall", "Deck"]);
  assert.deepEqual(await missingAfter(id, ["Wall", "Deck"], [FRONT, ISO]), []);
  await tryAgain(id, front, FRONT_AGAIN);
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT_AGAIN, FRONT, ISO]), ["Deck"]);
});

test("a render rejected because its camera moved does not stand for its view, though it is newer than the chosen one and was compared", async () => {
  const { id, front } = await project(["Wall", "Deck"]);
  assert.deepEqual(await missingAfter(id, ["Wall", "Deck"], [FRONT, ISO]), []);
  await tryAgain(id, front, FRONT_AGAIN);
  core.updateArtifactMeta(core.getArtifactByPath(id, FRONT_AGAIN)!.id, { rejected: true });
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT_AGAIN, ISO]), [], "the deck was compared with the chosen render");
  setFinalRender(id, FRONT_AGAIN);
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT_AGAIN, ISO]), ["Deck"], "chosen all the same, it stands for the view");
});

test("what was compared with a rejected render only is still named as not compared", async () => {
  const { id, front } = await project(["Wall", "Deck"]);
  await tryAgain(id, front, FRONT_AGAIN);
  core.updateArtifactMeta(core.getArtifactByPath(id, FRONT_AGAIN)!.id, { rejected: true });
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT_AGAIN, ISO]), ["Wall", "Deck"]);
});

test("a call that compares many elements tells open pages of each render once", async () => {
  const { id } = await project(ELEMENTS);
  const told: string[] = [];
  const stop = core.subscribe(id, (event) => {
    if (event.type === "artifact.created") told.push(event.artifact.relPath);
  });
  try {
    assert.deepEqual(await missingAfter(id, ELEMENTS, [FRONT, ISO]), []);
  } finally {
    stop();
  }
  assert.deepEqual(told.sort(), [FRONT, ISO]);
});

/** A third picture that shows the wall, compared with the others, and then given a new chosen render that is not. */
async function withThird(source: (projectId: string) => string) {
  const { id } = await project(["Wall"]);
  const third = source(id);
  choose(id, third, GARDEN);
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT, ISO, GARDEN]), []);
  await tryAgain(id, third, GARDEN_AGAIN);
  setFinalRender(id, GARDEN_AGAIN);
  return { id, third };
}

test("a view that was deleted does not keep an element among those not compared", async () => {
  const { id, third } = await withThird((projectId) => core.saveInput(projectId, { filename: "garden.png", mime: "image/png", bytes: picture, kind: "snapshot", size: { width: 200, height: 100 } }).relPath);
  core.deleteInput(core.listInputs(id).find(({ relPath }) => relPath === third)!.id);
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT, ISO]), []);
});

test("a render made from a preview of the model counts like that of an uploaded view: its new version has to be compared too", async () => {
  const { id } = await withThird(() => "previews/0a1b2c3d.png");
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT, ISO]), ["Wall"]);
  assert.deepEqual(await missingAfter(id, ["Wall"], [FRONT, ISO, GARDEN_AGAIN]), []);
});

test("a project whose brief was saved before there was a list keeps working: any name is compared, and the answer says how to save the list", async () => {
  assert.equal(core.requireProject(OLD_PROJECT).briefViews, OLD_MAP);
  assert.ok(projectStateBlock(OLD_PROJECT).includes("Outdoor lounge set"));
  addViews(OLD_PROJECT);
  const text = await compared(OLD_PROJECT, ["Timber cladding, terrace side upper floor"]);
  assert.ok(text.includes("Timber cladding, terrace side upper floor"), text);
  for (const said of [/set_brief/, /\bshared\b/]) assert.match(text, said);

  await saved(OLD_PROJECT, { shared: ["Deck", "Outdoor lounge set"] });
  core.closeDb(); // as after a restart
  assert.equal(core.requireProject(OLD_PROJECT).briefViews, OLD_MAP, "the view map stays");
  assert.deepEqual(missing(await compared(OLD_PROJECT, ["Deck"])), ["Outdoor lounge set"]);
});

test("the list is replaced when it is given anew and stays when other parts of the brief are saved, and the project's state gives its names", async () => {
  const { id } = await project(["Deck", "Old hedge"]);
  await saved(id, { shared: ["Deck", "Outdoor lounge set"] });
  await saved(id, { views: "Two cameras.", look: "Quiet and warm." });
  assert.deepEqual(missing(await compared(id, ["Deck"])), ["Outdoor lounge set"]);
  const state = projectStateBlock(id);
  assert.ok(state.includes("Outdoor lounge set") && !state.includes("Old hedge"), state);
});

test("a list with a blank name or with one name twice is refused, and nothing is stored", async () => {
  const { id } = await project(["Deck", "Outdoor lounge set"]);
  for (const [shared, said] of [[["Hedge", "  "], /name/i], [["Hedge", "hedge "], /hedge/i]] as const) {
    const { failed, text } = await call(id, "set_brief", { shared, look: "Not to be stored" });
    assert.equal(failed, true, text);
    assert.match(text, said);
  }
  assert.notEqual(core.requireProject(id).briefLook, "Not to be stored");
  assert.deepEqual(missing(await compared(id, ["Deck"])), ["Outdoor lounge set"]);
});

test("the turns of the sun control may save the list with the view map", async () => {
  const { id, front } = await project();
  await saved(id, { scene: "Pale render and timber.", look: "Quiet." });
  const turns: Parameters<typeof projectHooks>[2][] = [{ task: "render", views: [{ source: front, name: "Front" }] }, { task: "sides", limitUsd: 1 }];
  for (const turn of turns) {
    const input = { hook_event_name: "PreToolUse", tool_name: "mcp__renderism__set_brief", tool_input: { views: "Two cameras.", shared: ["Deck"] }, tool_use_id: "t", session_id: "s", transcript_path: "", cwd: "" };
    for (const hook of (projectHooks(id, { turnId: "turn", capUsd: 3 }, turn).PreToolUse ?? []).flatMap((matcher) => matcher.hooks)) {
      assert.deepEqual(await hook(input as Parameters<typeof hook>[0], "t", { signal: new AbortController().signal }), {});
    }
  }
});

test("the instructions ask for the list when the views are mapped, and for its names in the comparison", () => {
  const passages = SYSTEM_PROMPT.split(/\n\s*\n/);
  assert.ok(passages.some((passage) => /\bset_brief\b/.test(passage) && /`shared`/.test(passage) && /\b(every|each|all)\b/i.test(passage)), "the step that maps the views does not ask for `shared`");
  assert.ok(passages.some((passage) => /\bcompare_elements\b/.test(passage) && /\bnot (yet )?(been )?compared\b|\bleft out\b|`shared`/i.test(passage)), "the comparison does not say what becomes of elements that were left out");
});
