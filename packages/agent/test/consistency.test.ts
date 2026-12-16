// Issue #24 (C4 · Cross-view colour check): the assistant's side. What counts as a mismatch is tested in
// packages/render/test/consistency.test.ts. Here:
//
//   compare_elements { elements: { element: string; seen: { render: string; box: Box; side?: string }[] }[] }
//     a free tool of the assistant: `element` is the shared element's name in the view map, `seen` where each
//     chosen render shows it (at least two), `side` the side of the building a wall belongs to, by its name in
//     the saved sides. It compares each element with compareElement and the project's sun.
//   Its answer has one line for each element, with the element's name. The word "mismatch" stands only on the
//     lines of elements that have one, and such a line names by their files the renders that depart, and no
//     others. With a mismatch the answer also says what becomes of it: correct it with render_view, or
//     report it in the caveats of set_final_render. It holds no measured numbers, so none can reach the user.
//   Refused, with the render, element or side at fault in the message: a file that is not a render of the
//     project, an element seen in fewer than two renders or twice in one, a side that is not among the saved ones. While the
//     project has no saved sides, any name will do: regions with the same one are of the same side.
//   The tool log (logs/agent-tools.jsonl) keeps the name of every element of a call, however many.
//   The turn that renders views again with another sun may call it; the turn that only works out the sides may not.
import { replyEnds, replyStarts, scriptTurn, turnEnds } from "./support/live-sdk.ts";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { z } from "zod";
import { BEIGE, FRONT_WALL, lit, paintedView, type Colour } from "../../render/test/support/painted-views.ts";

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
});

test("a wall that is only darker in one render is told as a difference in light, not as a mismatch", async () => {
  const { id } = await project(BEIGE, IN_SHADE);
  const { line } = await lineOf(id, [frontWall()], "front wall");
  assert.doesNotMatch(line, /mismatch/i);
  assert.match(line, /light|dark|bright|shade/i);
});

test("the same side of the building, lit in one render and shaded in the other, is a mismatch, and the render that disagrees with the project's sun is named", async () => {
  for (const [sun, departs, other] of [[20, ABOVE, STREET], [180, STREET, ABOVE]] as const) {
    const { id } = await project(BEIGE, IN_SHADE, sun);
    const { line } = await lineOf(id, [frontWall("street side")], "front wall");
    assert.match(line, /mismatch/i);
    assert.ok(line.includes(departs) && !line.includes(other), line);
  }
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

test("while the project has no saved sides, a side can still be named: sunlit in one render and in shade in the other, it is a mismatch, and a render is named", async () => {
  const { id } = await project(BEIGE, IN_SHADE);
  const { line } = await lineOf(id, [frontWall("street side")], "front wall");
  assert.match(line, /mismatch/i);
  assert.ok(line.includes(STREET) !== line.includes(ABOVE), line);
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

test("the instructions say that one side of the building, sunlit in one view and in shade in another, is a mismatch", () => {
  const sentences = SYSTEM_PROMPT.split(/(?<=[.:;!?])\s+|\n/);
  const needed = [/\b(side|facade)\b/i, /\b(sunlit|lit|sun)\b/i, /\b(shade|shaded)\b/i, /\bmismatch/i];
  assert.ok(sentences.some((sentence) => needed.every((said) => said.test(sentence))), "no sentence says it");
});
