// Issue #24 (C4 · Cross-view colour check): the assistant's side. What counts as a mismatch is tested in
// packages/render/test/consistency.test.ts. Here:
//
//   compare_elements { elements: { element: string; seen: { render: string; box: Box; side?: string }[] }[] }
//     a free tool of the assistant: `element` is the shared element's name (the list of them, and which were not
//     compared yet, is in shared-elements.test.ts), `seen` where each
//     chosen render shows it (at least two), `side` the side of the building a wall belongs to, by its name in
//     the saved sides. It compares each element with compareElement and the project's sun.
//   Its answer has one line for each element, with the element's name. The word "mismatch" stands only on the
//     lines of elements that have one, and such a line names by their files the renders that depart, and no
//     others. With a mismatch the answer also says what becomes of it: correct it with render_view, or
//     report it in the caveats of set_final_render. It holds no measured numbers, so none can reach the user.
//   Only another colour is a mismatch (the owner's amendment of 2026-12-16). Of an element that differs in light alone, its
//     line says so and, of one side with the sun known, names by its file the render that disagrees with the sun, and no
//     other. The answer then asks to confirm it with look_at, as it may be a cast shadow, and to tell the user
//     of a confirmed fault and note it with set_final_render. While that is all that was found it does not name render_view.
//   Of an element that differs in colour and in brightness, the line itself asks to compare again in the same light
//     (both parts in the sun or both in shade), before anything in the answer speaks of render_view. The line
//     of one that differs in colour alone does not. The answer also says, on one line, what to do where there are no such
//     parts (a wall wholly in the sun in one render and wholly in shade in the other): judge it by looking, leave it
//     as it is where shade explains it, and tell and note a doubt that remains. The instructions say the same.
//   Refused, with the render, element or side at fault in the message: a file that is not a render of the
//     project, an element seen in fewer than two renders or twice in one, a side that is not among the saved ones. While the
//     project has no saved sides, any name will do: regions with the same one are of the same side.
//   Only renders made in the same light are compared: those whose recorded suns (meta.sun, as renderSun reads it) are
//     the same by sameSun, or that have none on record. Each such group is judged by the sun it was made with,
//     the ones without a record by the project's sun. Between renders of different groups neither light nor
//     colour is a mismatch: another sun, or an overcast sky, changes both, and the render of the other light cannot
//     be used to correct one (#115 refuses it). One with a sun on record and one without are of different
//     groups too, as #115 counts a render with none on record as made in another light. An element whose renders are not all
//     of one group has in the answer that they were made in (or with) another, other or different light or sun;
//     it is not said to match. On the line of a mismatch the files of other groups are not named either.
//   A turn about one view may not save the brief (onlyViewGuard), so in it neither <project_state> nor the answer, also one
//     that refuses a name, asks to save the list of shared elements with set_brief. In any other turn they do.
//   The tool log (logs/agent-tools.jsonl) keeps the name of every element of a call, however many.
//   The turn that renders views again with another sun may call it; the turn that only works out the sides may not.
import { replyEnds, replyStarts, scriptTurn, turnEnds } from "./support/live-sdk.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { z } from "zod";
import { BEIGE, FRONT_WALL, lit, paintedView, type Colour } from "../../verification/test/support/painted-views.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-consistency-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"]) delete process.env[key];
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
const realFetch = globalThis.fetch;
let requests = 0;
globalThis.fetch = (async () => {
  requests += 1;
  throw new Error("network access is not allowed in tests");
}) as typeof fetch;
const core = await import("@renderism/core");
const { PAID_TOOLS, projectHooks, startAgentTurn, SYSTEM_PROMPT, TOOL_NAMES } = await import("../src/index.ts");
const { projectTools } = await import("../src/tools.ts");
after(() => {
  globalThis.fetch = realFetch;
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const COOL_GREY: Colour = [184, 190, 196];
const IN_SHADE = lit(BEIGE, 0.6);
const STREET = "renders/aaaaaaaa.png", ABOVE = "renders/bbbbbbbb.png";
const [STREET_WALL, ABOVE_WALL] = [FRONT_WALL["street-side.jpg"], FRONT_WALL["from-above.jpg"]];
/** Asks to compare once more with both parts in the sun or both in shade. */
const IN_THE_SAME_LIGHT = /\b(compare|measure)\b[^.\n]*\bagain\b[^.\n]*\b(same light|in (the )?(sun|shade))\b/i;
/** One line says what to do where no parts are in the same light. */
const saysWithoutSuchParts = (text: string) => text.split("\n").some((line) => [
  /\b(no|nowhere|without)\b[^.,;:]{0,40}\b(parts?|place|patch|area|boxes)\b|\b(not|cannot|neither|never|no)\b[^.]{0,60}\bsame light\b|\b(wholly|entirely|completely)\b[^.]{0,30}\bin (the )?(sun|shade)\b/i,
  /\blook/i,
  /\bshade\b[^.]*\bexplain|\bexplain\w*\b[^.]*\bshade\b/i,
  /\b(leave|left|keep|stays?)\b|\b(nothing|not|no|never)\b[^.]*\brender(ed)?\b/i,
  /\b(doubt|unsure|not sure|uncertain)\b/i,
].every((said) => said.test(line)));
/** A part of both views that is the same plain white in every render made here. */
const SKY = [0.8, 0.02, 0.95, 0.2];

/** A project with two views, and a render of each, whose front walls have these colours. */
async function project(inStreet: Colour, fromAbove: Colour, sunDirection?: number) {
  const { id } = core.createProject({ title: "Two views" });
  core.ensureProjectDirs(id);
  const view = async (filename: "street-side.jpg" | "from-above.jpg", relPath: string, colour: Colour) => {
    const bytes = await paintedView(filename, colour);
    const source = core.saveInput(id, { filename, mime: "image/jpeg", bytes, kind: "snapshot", size: { width: 1480, height: 740 } }).relPath;
    writeFileSync(core.resolveInProject(id, relPath), bytes);
    core.addArtifact({ projectId: id, kind: "render", relPath, meta: { source } });
    return source;
  };
  const street = await view("street-side.jpg", STREET, inStreet);
  const above = await view("from-above.jpg", ABOVE, fromAbove);
  if (sunDirection !== undefined) {
    core.setSides(id, {
      sides: [{ name: "street side", faces: 0 }, { name: "garden side", faces: 180 }], north: null,
      cameras: [{ view: street, looks: 180, shows: ["street side"] }, { view: above, looks: 180, shows: ["street side"] }],
    });
    core.setSun(id, { direction: sunDirection, height: 35, light: "clear", why: "The canopy throws its shadow to the left." });
  }
  return { id, street };
}

type Seen = { render: string; box: readonly number[]; side?: string };
type Element = { element: string; seen: Seen[] };
const frontWall = (side?: string): Element => ({
  element: "front wall", seen: [{ render: STREET, box: STREET_WALL, ...(side ? { side } : {}) }, { render: ABOVE, box: ABOVE_WALL, ...(side ? { side } : {}) }],
});
const sky: Element = { element: "open sky", seen: [{ render: STREET, box: SKY }, { render: ABOVE, box: SKY }] };

type Tool = { inputSchema: z.ZodRawShape; handler: (input: unknown, extra: unknown) => Promise<{ isError?: boolean; content: { text?: string }[] }> };
/** The tool called as the SDK does it: what its own schema refuses is an error too. */
async function compare(projectId: string, elements: Element[]): Promise<{ failed: boolean; text: string }> {
  const tool = (projectTools(projectId, new AbortController().signal) as unknown as Record<string, Tool | undefined>).compare_elements;
  assert.ok(tool, "the assistant has the tool compare_elements");
  const input = z.object(tool.inputSchema).safeParse({ elements });
  if (!input.success) return { failed: true, text: input.error.message };
  const result = await tool.handler(input.data, {});
  return { failed: result.isError === true, text: result.content.map((part) => part.text ?? "").join("\n") };
}
async function lineOf(projectId: string, elements: Element[], element: string) {
  const { failed, text } = await compare(projectId, elements);
  assert.equal(failed, false, text);
  const lines = text.split("\n").filter((line) => line.includes(element));
  assert.equal(lines.length, 1, `one line about ${element}:\n${text}`);
  return { line: lines[0]!, text };
}

// --- The tool ---------------------------------------------------------------------------------------

test("the tool returns per element whether the renders match, and names the render that departs", async () => {
  const { id } = await project(BEIGE, COOL_GREY);
  const { line: wall, text } = await lineOf(id, [sky, frontWall()], "front wall");
  assert.match(wall, /mismatch/i);
  assert.ok(wall.includes(ABOVE) && !wall.includes(STREET), wall);
  const { line: same } = await lineOf(id, [sky, frontWall()], "open sky");
  assert.doesNotMatch(same, /mismatch/i);
  assert.ok(!same.includes(ABOVE) && !same.includes(STREET), same);
  // Every mismatch is corrected or reported.
  for (const said of [/render_view/, /set_final_render/, /caveats/]) assert.match(text, said);
  assert.doesNotMatch(wall, IN_THE_SAME_LIGHT, "both parts are in the same light already");
});

test("an element in another colour and another brightness is a mismatch, and its line asks to compare again in the same light before anything is corrected", async () => {
  for (const side of [undefined, "street side"]) {
    const { id } = await project(BEIGE, lit(COOL_GREY, 0.6), 20);
    const { line, text } = await lineOf(id, [frontWall(side), sky], "front wall");
    assert.match(line, /mismatch/i);
    assert.ok(line.includes(ABOVE), line);
    assert.match(line, IN_THE_SAME_LIGHT);
    const [asked, corrected] = [text.search(IN_THE_SAME_LIGHT), text.indexOf("render_view")];
    assert.ok(corrected === -1 || asked < corrected, text);
  }
});

test("for another colour and another brightness the answer also says what to do where no parts are in the same light", async () => {
  const { id } = await project(BEIGE, lit(COOL_GREY, 0.6), 20);
  const { text } = await lineOf(id, [frontWall("street side")], "front wall");
  assert.ok(saysWithoutSuchParts(text), text);
});

test("a wall that is only darker in one render is told as a difference in light, not as a mismatch", async () => {
  const { id } = await project(BEIGE, IN_SHADE);
  const { line } = await lineOf(id, [frontWall()], "front wall");
  assert.doesNotMatch(line, /mismatch/i);
  assert.match(line, /light|dark|bright|shade/i);
});

/** The answer tells a difference in light as something to look at, and asks for nothing to be rendered. */
function assertToLookAt(line: string, text: string) {
  assert.doesNotMatch(text, /mismatch/i);
  assert.doesNotMatch(text, /render_view/, "no render is asked for because of light alone");
  assert.match(line, /light|sun|shade|bright/i);
  for (const said of [/look_at/, /\bshadow/i, /\buser\b/i, /set_final_render/]) assert.match(text, said);
}

test("the same side of the building, lit in one render and shaded in the other, is a difference in light to look at and no mismatch: the render that disagrees with the project's sun is named, and no new render is asked for", async () => {
  for (const [sun, departs, other] of [[20, ABOVE, STREET], [180, STREET, ABOVE]] as const) {
    const { id } = await project(BEIGE, IN_SHADE, sun);
    const { line, text } = await lineOf(id, [frontWall("street side"), sky], "front wall");
    assertToLookAt(line, text);
    assert.ok(line.includes(departs) && !line.includes(other), line);
  }
});

test("an element far lighter or darker than sun and shade make it is told as something to look at too, without asking for a new render", async () => {
  const { id } = await project(BEIGE, lit(BEIGE, 0.2), 20);
  const { line, text } = await lineOf(id, [frontWall()], "front wall");
  assert.doesNotMatch(text, /mismatch|render_view/i);
  assert.match(line, /light|dark|bright|shade/i);
  assert.match(text, /look_at/);
});

test("the answer holds no measured numbers, whatever was found", async () => {
  for (const [colour, side] of [[BEIGE, "street side"], [COOL_GREY, undefined], [IN_SHADE, undefined], [IN_SHADE, "street side"]] as const) {
    const { id } = await project(BEIGE, colour, 20);
    const { failed, text } = await compare(id, [frontWall(side), sky]);
    assert.equal(failed, false, text);
    assert.doesNotMatch(text, /\d[.,]\d|\d\s?%|\bdelta\b|ΔE|\bLab\b|\bhue angle\b/i);
  }
});

test("what cannot be compared is refused with a message that says what is wrong", async () => {
  const { id, street } = await project(BEIGE, BEIGE, 20);
  const [inStreet, fromAbove] = frontWall().seen as [Seen, Seen];
  const refused = async (seen: Seen[], said: string | RegExp) => {
    const { failed, text } = await compare(id, [{ element: "front wall", seen }]);
    assert.equal(failed, true, text);
    assert.ok(typeof said === "string" ? text.includes(said) : said.test(text), text);
  };
  await refused([inStreet, { ...fromAbove, render: "renders/cccccccc.png" }], "renders/cccccccc.png");
  await refused([{ ...inStreet, render: street }, fromAbove], street);
  await refused([inStreet, { ...fromAbove, box: [0.6, 0.4, 0.4, 0.5] }], /box/i);
  await refused([{ ...inStreet, side: "harbour side" }, { ...fromAbove, side: "street side" }], "harbour side");
  const { failed } = await compare(id, [{ element: "front wall", seen: [inStreet] }]);
  assert.equal(failed, true, "one render is nothing to compare");
});

type Sun = { direction: number; height: number; light: "clear" | "soft" | "overcast" };
const sunFrom = (direction: number, light: Sun["light"] = "clear"): Sun => ({ direction, height: 35, light });
/** Put on record which sun a render was made with, as render_view does. */
const madeWith = (projectId: string, file: string, sun: Sun) => core.updateArtifactMeta(core.getArtifactByPath(projectId, file)!.id, { sun: { ...sun, name: "a sun" } });
/** One more render that shows the front wall as it is seen from the street. */
async function oneMore(projectId: string, name: string, colour: Colour, sun: Sun): Promise<Seen> {
  const render = `renders/${name}.png`;
  writeFileSync(core.resolveInProject(projectId, render), await paintedView("street-side.jpg", colour));
  core.addArtifact({ projectId, kind: "render", relPath: render, meta: { source: "inputs/another-view.jpg", sun: { ...sun, name: "a sun" } } });
  return { render, box: STREET_WALL, side: "street side" };
}
/** The answer says that renders were made in another light. */
const IN_ANOTHER_LIGHT = /\bmade\b[^.\n]*\b(another|other|different|differ\w*)\b[^.\n]*\b(light|suns?)\b/i;

async function assertNotJudged(projectId: string, elements: Element[]) {
  const { line, text } = await lineOf(projectId, elements, "front wall");
  assert.doesNotMatch(text, /mismatch/i);
  assert.doesNotMatch(text, /render_view/, "there is nothing to correct");
  assert.match(text, IN_ANOTHER_LIGHT);
  assert.doesNotMatch(line, /\bmatch(es)?\b/i, "what was not compared is not said to match");
}

test("renders made with different suns are not judged against each other: one side in the sun in one and rightly in shade in the other is no mismatch, and the answer says that they were made in another light", async () => {
  const { id } = await project(BEIGE, IN_SHADE, 0);
  madeWith(id, STREET, sunFrom(0));
  madeWith(id, ABOVE, sunFrom(180));
  await assertNotJudged(id, [frontWall("street side")]);
});

test("renders made with the same place of the sun but another light, clear and overcast, are not judged against each other, in brightness or in colour", async () => {
  for (const fromAbove of [IN_SHADE, COOL_GREY]) {
    const { id } = await project(BEIGE, fromAbove, 0);
    madeWith(id, STREET, sunFrom(0));
    madeWith(id, ABOVE, sunFrom(0, "overcast"));
    await assertNotJudged(id, [frontWall("street side")]);
  }
});

test("a render with a sun on record and one without are not judged against each other", async () => {
  for (const recorded of [STREET, ABOVE]) {
    const { id } = await project(BEIGE, IN_SHADE, 0);
    madeWith(id, recorded, sunFrom(0));
    await assertNotJudged(id, [frontWall("street side")]);
  }
});

test("renders made with the same sun are compared, also beside one made in another light, which is not named", async () => {
  for (const [colour, isMismatch] of [[IN_SHADE, false], [COOL_GREY, true]] as const) {
    const { id } = await project(BEIGE, IN_SHADE, 0);
    madeWith(id, STREET, sunFrom(0));
    madeWith(id, ABOVE, sunFrom(180));
    const third = await oneMore(id, "cccccccc", colour, sunFrom(0));
    const { line, text } = await lineOf(id, [{ element: "front wall", seen: [...frontWall("street side").seen, third] }], "front wall");
    assert.equal(/mismatch/i.test(line), isMismatch, line);
    assert.ok(line.includes(third.render) && !line.includes(STREET) && !line.includes(ABOVE), line);
    assert.match(text, IN_ANOTHER_LIGHT);
  }
});

test("two renders of each of two suns, each right for its own, are no mismatch", async () => {
  const { id } = await project(BEIGE, IN_SHADE, 0);
  madeWith(id, STREET, sunFrom(0));
  madeWith(id, ABOVE, sunFrom(180));
  const more = [await oneMore(id, "cccccccc", BEIGE, sunFrom(0)), await oneMore(id, "dddddddd", IN_SHADE, sunFrom(180))];
  const { text } = await lineOf(id, [{ element: "front wall", seen: [...frontWall("street side").seen, ...more] }], "front wall");
  assert.doesNotMatch(text, /mismatch/i);
  assert.match(text, IN_ANOTHER_LIGHT);
});

test("renders made with one sun are judged by that sun, also when the project's sun has changed since", async () => {
  const { id } = await project(BEIGE, IN_SHADE, 0);
  for (const file of [STREET, ABOVE]) madeWith(id, file, sunFrom(180)); // behind the side, so the sunlit render is the wrong one
  const { line, text } = await lineOf(id, [frontWall("street side")], "front wall");
  assertToLookAt(line, text);
  assert.ok(line.includes(STREET) && !line.includes(ABOVE), line);
});

test("an element given twice in the same render is refused, with or without another render, and the message names the element", async () => {
  const { id } = await project(BEIGE, BEIGE);
  const [inStreet, fromAbove] = frontWall().seen as [Seen, Seen];
  const elsewhere = { ...inStreet, box: [0.3, 0.43, 0.4, 0.47] };
  for (const seen of [[inStreet, elsewhere], [inStreet, elsewhere, fromAbove]]) {
    const { failed, text } = await compare(id, [{ element: "front wall", seen }]);
    assert.equal(failed, true, text);
    assert.ok(text.includes("front wall"), text);
  }
});

test("while the project has no saved sides, a side can still be named: sunlit in one render and in shade in the other, it is a difference in light to look at, and no render is named", async () => {
  const { id } = await project(BEIGE, IN_SHADE);
  const { line, text } = await lineOf(id, [frontWall("street side")], "front wall");
  assertToLookAt(line, text);
  assert.ok(!line.includes(STREET) && !line.includes(ABOVE), line);
});

test("the assistant has the check among its tools, and it is free: no request, no charge, not a paid step", async () => {
  assert.ok((TOOL_NAMES as readonly string[]).includes("compare_elements"));
  assert.ok(!("compare_elements" in PAID_TOOLS));
  const { id } = await project(BEIGE, COOL_GREY);
  const before = requests;
  await lineOf(id, [frontWall()], "front wall");
  assert.equal(requests, before);
  assert.equal(core.db().select().from(core.schema.costLedger).all().filter((row) => row.projectId === id).length, 0);
});

// --- In a turn ----------------------------------------------------------------------------------------

const refusal = async (projectId: string, only: Parameters<typeof projectHooks>[2], input: unknown) => {
  const call = { hook_event_name: "PreToolUse", tool_name: "mcp__renderism__compare_elements", tool_input: input, tool_use_id: "t", session_id: "s", transcript_path: "", cwd: "" };
  for (const hook of (projectHooks(projectId, { turnId: "turn", capUsd: 3 }, only).PreToolUse ?? []).flatMap((matcher) => matcher.hooks)) {
    const answer = (await hook(call as Parameters<typeof hook>[0], "t", { signal: new AbortController().signal })) as { hookSpecificOutput?: { permissionDecision?: string } };
    if (answer.hookSpecificOutput?.permissionDecision === "deny") return true;
  }
  return false;
};

test("the turn that renders views again with another sun may compare them with each other", async () => {
  const { id, street } = await project(BEIGE, BEIGE);
  assert.equal(await refusal(id, { task: "render", views: [{ source: street, name: "Street side" }] }, { elements: [frontWall()] }), false);
});

test("regression guard: a turn about one view may use the check, and the turn that only works out the sides may not", async () => {
  const { id, street } = await project(BEIGE, BEIGE);
  assert.equal(await refusal(id, { source: street, name: "Street side" }, { elements: [frontWall()] }), false);
  assert.equal(await refusal(id, { task: "sides", limitUsd: 1 }, { elements: [frontWall()] }), true);
});

test("in the transcript the check has a description instead of its internal name, and does not show the compared renders as new pictures", async () => {
  const { id } = await project(BEIGE, COOL_GREY);
  const input = { elements: [frontWall()] };
  let ran = false;
  scriptTurn(async function* ({ guardedCall }) {
    yield replyStarts("reply-1", 0.01);
    yield { type: "assistant", parent_tool_use_id: null, message: { id: "reply-1", usage: {}, content: [{ type: "tool_use", id: "call-1", name: "mcp__renderism__compare_elements", input }] } };
    yield replyEnds(0.01);
    const result = await guardedCall("compare_elements", input).catch((error: unknown) => ({ ran: false, text: String(error) }));
    ran = result.ran;
    yield { type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "call-1", is_error: !result.ran, content: [{ type: "text", text: `${result.text}\n${ABOVE}` }] }] } };
    yield turnEnds(0.02);
  });
  await startAgentTurn(id, "Compare my views").done;
  const row = core.listMessages(id).find((message) => message.kind === "tool")!;
  assert.equal(ran, true, "the tool ran");
  assert.doesNotMatch(String(row.data.summary), /compare_elements/);
  assert.deepEqual(row.data.images, []);
});

/** A request to save something with set_brief, not a mention of the tool. */
const ASKS_TO_SAVE = /\bsave\b[^.\n]*\bset_brief\b|\bset_brief\b[^.\n]*\b(first|save)\b/i;
/** What the assistant reads in a turn: the lines of <project_state> about the shared elements, the tool's answer, and whether set_brief ran. */
async function readInTurn(projectId: string, only?: { source: string; name: string }) {
  let read = { state: "", answer: "", briefSaved: false };
  scriptTurn(async function* ({ prompt, guardedCall }) {
    const { text } = await guardedCall("compare_elements", { elements: [frontWall()] });
    const { ran } = await guardedCall("set_brief", { shared: ["front wall"] });
    read = { state: prompt.split("\n").filter((line) => /\bshared\b/i.test(line)).join("\n"), answer: text, briefSaved: ran };
    yield turnEnds(0);
  });
  await startAgentTurn(projectId, "Compare my views", "", only).done;
  return read;
}

test("in a turn about one view, which may not save the brief, neither the project's state nor the answer asks to save the list of shared elements", async () => {
  const { id, street } = await project(BEIGE, BEIGE);
  const only = { source: street, name: "Street side" };
  const withoutList = await readInTurn(id, only);
  assert.equal(withoutList.briefSaved, false, "the turn refuses set_brief");
  assert.match(withoutList.answer, /front wall/);
  assert.doesNotMatch(`${withoutList.state}\n${withoutList.answer}`, ASKS_TO_SAVE);
  // The same in a turn about the whole project does ask for it.
  const whole = await readInTurn(id);
  assert.match(whole.state, ASKS_TO_SAVE);
  assert.match(whole.answer, ASKS_TO_SAVE);
  assert.equal(whole.briefSaved, true);

  core.setSharedElements(id, ["Deck"]);
  const otherName = await readInTurn(id, only);
  assert.match(otherName.answer, /front wall[^]*Deck/, "the name is refused with those of the list");
  assert.doesNotMatch(`${otherName.state}\n${otherName.answer}`, ASKS_TO_SAVE);
});

test("the tool log keeps the name of every element of a large call", async () => {
  const { id } = core.createProject({ title: "Log" });
  const elements = Array.from({ length: 50 }, (_, i) => ({ ...frontWall("street side"), element: `shared element number ${i + 1} of the site` }));
  const call = { hook_event_name: "PostToolUse", tool_name: "mcp__renderism__compare_elements", tool_input: { elements }, tool_response: {}, tool_use_id: "t", session_id: "s", transcript_path: "", cwd: "" };
  for (const hook of (projectHooks(id, { turnId: "turn", capUsd: 3 }).PostToolUse ?? []).flatMap((matcher) => matcher.hooks)) {
    await hook(call as Parameters<typeof hook>[0], "t", { signal: new AbortController().signal });
  }
  const lines = readFileSync(core.resolveInProject(id, "logs/agent-tools.jsonl"), "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  const logged = String((JSON.parse(lines[0]!) as { input: unknown }).input);
  assert.deepEqual(elements.map(({ element }) => element).filter((name) => !logged.includes(name)), []);
});

// --- The instructions -----------------------------------------------------------------------------------

test("the instructions require the check for every shared element before finishing, and each mismatch corrected or reported", () => {
  const passages = SYSTEM_PROMPT.split(/\n\s*\n/).filter((passage) => passage.includes("compare_elements"));
  const needed = [
    /\b(every|each|all)\b[^.]*\bshared elements?\b/i,
    /\bbefore\b[^.]*\b(finish|set_final_render|choos)|\bnot (optional|finished)\b/i,
    /\bmismatch/i,
    /\b(correct|fix|re-render|render)\b/i,
    /\b(report|tell the user|caveats?|note)\b/i,
  ];
  assert.ok(passages.some((passage) => needed.every((said) => said.test(passage))), "no step of the instructions says all of it");
});

const sentences = (text: string) => text.split(/(?<=[.:;!?])\s+|\n/);
const comparison = () => SYSTEM_PROMPT.split(/\n\s*\n/).filter((passage) => passage.includes("compare_elements")).join("\n\n");

test("the instructions do not call one side of the building, sunlit in one view and in shade in another, a mismatch", () => {
  const called = [/\b(side|facade|light|brightness)\b/i, /\b(sunlit|lit|sun)\b/i, /\b(shade|shaded)\b/i, /\bmismatch/i];
  assert.deepEqual(sentences(SYSTEM_PROMPT).filter((sentence) => called.every((said) => said.test(sentence)) && !/\b(no|not|never|nor)\b/i.test(sentence)), []);
});

test("the instructions say what becomes of a difference in light: look whether it is a cast shadow, note and tell a confirmed fault, and render nothing again because of it alone", () => {
  const text = comparison();
  assert.match(text, /\b(cast )?shadow\b/i);
  const spoken = text.split(/(?<=[.!?])\s+|\n/);
  assert.ok(spoken.some((sentence) => /\b(never|not|no|nothing)\b/i.test(sentence) && /\b(re-?render|render|rendered)\b/i.test(sentence) && /\b(light|brightness)\b[^.]*\b(alone|only)\b|\b(alone|only)\b[^.]*\b(light|brightness)\b/i.test(sentence)), "no sentence says that nothing is rendered again because of light alone");
});

test("the instructions ask to compare again in the same light when colour and brightness both differ", () => {
  assert.match(comparison(), IN_THE_SAME_LIGHT);
});

test("the instructions say what to do where no parts are in the same light: look, leave what shade explains, and tell and note a doubt", () => {
  assert.ok(saysWithoutSuchParts(comparison()), "no line of the comparison says it");
});

test("the instructions for the comparison say what becomes of renders that were made in another light", () => {
  const passages = SYSTEM_PROMPT.split(/\n\s*\n/).filter((passage) => passage.includes("compare_elements"));
  assert.ok(passages.some((passage) => IN_ANOTHER_LIGHT.test(passage)), "the step of the comparison does not say it");
});
