// Issue #39 (W1 · Shot list), the agent's side.
//
// - projectStateBlock(projectId) (the <project_state> block sent with every message) lists the
//   shot list instead of raw file names: each view on one line with its name from the list and its
//   file (the path the tools take), in the list's order; a view the user left out is marked as left
//   out; views sorted into exterior and interior are listed under a heading of their group; a group
//   with no views is not mentioned. Renders so far name their view by its name in the list.
//
// - The agent can name and classify views and propose an order, with one new tool:
//
//     set_shot_list({
//       views: { view: string; name?: string; group?: "exterior" | "interior" }[],
//       order?: string[],
//     })
//
//   `view` and the entries of `order` are a view's file as <project_state> lists it (inputs/...).
//   Names and groups are stored for the views given; `order`, when given, must list every view of
//   the project once and becomes the list's order. A call that names a file that is not a view of
//   the project, gives an empty name, or an order that misses or repeats a view is refused with an
//   error the agent can act on, and changes nothing. The tool cannot include or leave out a view:
//   that is the user's decision. The tool is in TOOL_NAMES, so the agent is allowed to call it.
//
// - The browser test's stand-in agent (RENDERISM_STUB_AGENT) renders the included views in the
//   list's order, skips the ones left out, and its tool log names each view by its list name.
//
// The shot list's functions are @renderism/core's (packages/core/test/shot-list.test.ts).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-shot-list-"));
process.env.RENDERISM_DATA_DIR = dir;
process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "renderism-no-claude-config-"));
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const agent = await import("../src/index.ts");
const toolsModule = await import("../src/tools.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
  rmSync(process.env.CLAUDE_CONFIG_DIR!, { recursive: true, force: true });
});

const KEYS = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"] as const;
const realFetch = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("network access is not allowed in tests");
  }) as typeof fetch;
  for (const key of KEYS) delete process.env[key];
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of KEYS) delete process.env[key];
});

type Group = "exterior" | "interior";
type View = { id: string; inputId: string | null; relPath: string; name: string; group: Group | null; included: boolean };
const shot = core as unknown as {
  listViews(projectId: string): View[];
  updateView(viewId: string, patch: { name?: string; group?: Group; included?: boolean }): View;
  reorderViews(projectId: string, viewIds: string[]): View[];
};

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));

/** A project with three views of the design and a style reference. */
function project(title: string) {
  const projectId = core.createProject({ title }).id;
  core.updateProject(projectId, { startMode: "existing" });
  const add = (filename: string, bytes: Buffer, kind: "snapshot" | "reference" = "snapshot") =>
    core.saveInput(projectId, { filename, mime: "image/jpeg", bytes, kind, size: { width: 400, height: 200 } });
  const street = add("street-side.jpg", fixture("front.jpg"));
  const above = add("from-above.jpg", fixture("side.jpg"));
  const garden = add("garden-side.jpg", fixture("front.jpg"));
  const reference = add("mood.jpg", fixture("style.jpg"), "reference");
  const viewOf = (input: { id: string }) => {
    const view = shot.listViews(projectId).find((candidate) => candidate.inputId === input.id);
    assert.ok(view, "every uploaded view is in the shot list");
    return view;
  };
  return { projectId, street, above, garden, reference, viewOf };
}

const lines = (block: string) => block.split("\n");
/** The one line of the block that holds `path`. */
function lineOf(block: string, path: string): { text: string; index: number } {
  const all = lines(block);
  const found = all.map((text, index) => ({ text, index })).filter((line) => line.text.includes(path));
  assert.ok(found.length >= 1, `the block lists ${path}:\n${block}`);
  return found[0]!;
}

// ---------------------------------------------------------------------------------------------
// <project_state> lists the shot list.
// ---------------------------------------------------------------------------------------------

test("project state: each view is listed by its name from the list, with its file, in the list's order", () => {
  const { projectId, street, above, garden, viewOf } = project("State, order");
  shot.updateView(viewOf(above).id, { name: "Bird's-eye from the north" });
  shot.reorderViews(projectId, [viewOf(garden).id, viewOf(street).id, viewOf(above).id]);
  const block = agent.projectStateBlock(projectId);

  const gardenLine = lineOf(block, garden.relPath);
  const streetLine = lineOf(block, street.relPath);
  const aboveLine = lineOf(block, above.relPath);
  assert.ok(gardenLine.text.includes("Garden side"), `the garden view's line names it: ${gardenLine.text}`);
  assert.ok(streetLine.text.includes("Street side"), `the street view's line names it: ${streetLine.text}`);
  assert.ok(aboveLine.text.includes("Bird's-eye from the north"), `the renamed view's line has its new name: ${aboveLine.text}`);
  assert.ok(gardenLine.index < streetLine.index && streetLine.index < aboveLine.index, `the views are listed in the list's order:\n${block}`);
});

test("project state: a view the user left out is marked as left out, and the others are not", () => {
  const { projectId, street, above, garden, viewOf } = project("State, left out");
  shot.updateView(viewOf(above).id, { included: false });
  const block = agent.projectStateBlock(projectId);
  const marked = /left out|excluded|not included|do not render/i;
  assert.match(lineOf(block, above.relPath).text, marked);
  assert.doesNotMatch(lineOf(block, street.relPath).text, marked);
  assert.doesNotMatch(lineOf(block, garden.relPath).text, marked);
});

test("project state: views sorted into exterior and interior are each listed under a heading of their own group", () => {
  const { projectId, street, above, garden, viewOf } = project("State, groups");
  shot.updateView(viewOf(street).id, { group: "exterior" });
  shot.updateView(viewOf(above).id, { group: "interior", name: "Kitchen" });
  shot.updateView(viewOf(garden).id, { group: "exterior" });
  const block = agent.projectStateBlock(projectId);
  const all = lines(block);
  /** The nearest heading above a line that names a group: a line that is not a list entry. */
  const headingAbove = (index: number) => {
    for (let i = index - 1; i >= 0; i--) {
      const text = all[i]!;
      if (/^\s*-/.test(text)) continue;
      if (/\b(exterior|outside)\b/i.test(text)) return "exterior";
      if (/\b(interior|inside)\b/i.test(text)) return "interior";
    }
    return null;
  };
  assert.equal(headingAbove(lineOf(block, street.relPath).index), "exterior", block);
  assert.equal(headingAbove(lineOf(block, garden.relPath).index), "exterior", block);
  assert.equal(headingAbove(lineOf(block, above.relPath).index), "interior", block);
});

test("project state: a project with only interior views says nothing of exterior views, and the other way round", () => {
  const inside = project("Only one group, A");
  for (const input of [inside.street, inside.above, inside.garden]) shot.updateView(inside.viewOf(input).id, { group: "interior" });
  const insideBlock = agent.projectStateBlock(inside.projectId);
  assert.match(insideBlock, /\b(interior|inside)\b/i, insideBlock);
  assert.doesNotMatch(insideBlock, /\b(exterior|outside)\b/i, `no exterior group is mentioned:\n${insideBlock}`);

  const outside = project("Only one group, B");
  for (const input of [outside.street, outside.above, outside.garden]) shot.updateView(outside.viewOf(input).id, { group: "exterior" });
  const outsideBlock = agent.projectStateBlock(outside.projectId);
  assert.match(outsideBlock, /\b(exterior|outside)\b/i, outsideBlock);
  assert.doesNotMatch(outsideBlock, /\b(interior|inside)\b/i, `no interior group is mentioned:\n${outsideBlock}`);
});

test("project state: renders so far name their view by its name in the list", () => {
  const { projectId, above, viewOf } = project("State, renders");
  shot.updateView(viewOf(above).id, { name: "Bird's-eye from the north" });
  core.addArtifact({ projectId, kind: "render", relPath: "renders/aa11bb22.png", meta: { source: above.relPath, structure: 0.7 } });
  const block = agent.projectStateBlock(projectId);
  const renderLine = lineOf(block, "renders/aa11bb22.png");
  assert.ok(renderLine.text.includes("Bird's-eye from the north"), `the render's line names its view: ${renderLine.text}`);
});

test("project state (regression guard): style references are still listed with their files", () => {
  const { projectId, reference } = project("State, references");
  const block = agent.projectStateBlock(projectId);
  assert.match(block, /style references \(other buildings, look only\):/);
  lineOf(block, reference.relPath);
});

// ---------------------------------------------------------------------------------------------
// The agent names, sorts and orders views with set_shot_list.
// ---------------------------------------------------------------------------------------------

type ToolResult = { content: { type: string; text?: string }[]; isError?: boolean };
type ToolDefinition = { inputSchema: z.ZodRawShape; handler: (args: unknown, extra: unknown) => Promise<ToolResult> };

function shotListTool(projectId: string): ToolDefinition {
  const tools = toolsModule.projectTools(projectId, new AbortController().signal) as unknown as Record<string, ToolDefinition | undefined>;
  const tool = tools.set_shot_list;
  assert.ok(tool, "the agent has a set_shot_list tool");
  return tool;
}

/** Call a tool as the agent would: input checked against its schema, then its handler. A schema refusal counts as refused. */
async function call(tool: ToolDefinition, input: unknown): Promise<{ refused: boolean; text: string }> {
  const parsed = z.object(tool.inputSchema).safeParse(input);
  if (!parsed.success) return { refused: true, text: parsed.error.message };
  const result = await tool.handler(parsed.data, undefined);
  return { refused: Boolean(result.isError), text: result.content.map((part) => part.text ?? "").join("\n") };
}

const snapshotOf = (projectId: string) => shot.listViews(projectId).map((view) => [view.name, view.group, view.included]);

test("set_shot_list: the tool is among the tools the agent may call", () => {
  assert.ok((agent.TOOL_NAMES as readonly string[]).includes("set_shot_list"), `TOOL_NAMES: ${agent.TOOL_NAMES.join(", ")}`);
});

test("set_shot_list: the agent names and sorts views and sets their order; whether a view is included stays the user's", async () => {
  const { projectId, street, above, garden, viewOf } = project("Tool, names");
  shot.updateView(viewOf(garden).id, { included: false });
  const result = await call(shotListTool(projectId), {
    views: [
      { view: street.relPath, name: "Entrance court", group: "exterior" },
      { view: above.relPath, group: "exterior" },
      { view: garden.relPath, name: "Garden terrace", group: "exterior" },
    ],
    order: [above.relPath, street.relPath, garden.relPath],
  });
  assert.equal(result.refused, false, result.text);
  assert.deepEqual(snapshotOf(projectId), [
    ["From above", "exterior", true],
    ["Entrance court", "exterior", true],
    ["Garden terrace", "exterior", false],
  ]);
});

test("set_shot_list: names alone leave the order as it was", async () => {
  const { projectId, street, above, garden, viewOf } = project("Tool, names only");
  shot.reorderViews(projectId, [viewOf(garden).id, viewOf(above).id, viewOf(street).id]);
  const result = await call(shotListTool(projectId), { views: [{ view: above.relPath, name: "Kitchen", group: "interior" }] });
  assert.equal(result.refused, false, result.text);
  assert.deepEqual(shot.listViews(projectId).map((view) => view.name), ["Garden side", "Kitchen", "Street side"]);
});

test("set_shot_list: a file that is not a view, an empty name, or an order that misses or repeats a view is refused and changes nothing", async () => {
  const { projectId, street, above, garden, reference } = project("Tool, refused");
  const before = snapshotOf(projectId);
  const cases: [string, unknown][] = [
    ["a file that is not in the project", { views: [{ view: "inputs/00000000-nowhere.jpg", name: "Nowhere" }] }],
    ["a style reference", { views: [{ view: reference.relPath, name: "Mood" }] }],
    ["an empty name", { views: [{ view: street.relPath, name: "   " }] }],
    ["a name that is too long", { views: [{ view: street.relPath, name: "A".repeat(121) }] }],
    ["an order that misses a view", { views: [{ view: street.relPath, name: "Entrance" }], order: [above.relPath, street.relPath] }],
    ["an order that repeats a view", { views: [], order: [above.relPath, street.relPath, garden.relPath, garden.relPath] }],
  ];
  for (const [what, input] of cases) {
    const result = await call(shotListTool(projectId), input);
    assert.equal(result.refused, true, `${what}: refused`);
    assert.ok(result.text.trim().length > 0, `${what}: the agent is told why`);
    assert.deepEqual(snapshotOf(projectId), before, `${what}: nothing changed`);
  }
  const unknown = await call(shotListTool(projectId), { views: [{ view: "inputs/00000000-nowhere.jpg", name: "Nowhere" }] });
  assert.ok(unknown.text.includes("inputs/00000000-nowhere.jpg"), `the refusal names the file the agent gave: ${unknown.text}`);
});

test("set_shot_list: the tool cannot leave a view out or include it", async () => {
  const { projectId, street, viewOf } = project("Tool, included");
  shot.updateView(viewOf(street).id, { included: false });
  await call(shotListTool(projectId), { views: [{ view: street.relPath, name: "Entrance", included: true }] });
  assert.equal(viewOf(street).included, false);
});

// ---------------------------------------------------------------------------------------------
// The browser test's stand-in agent follows the list.
// ---------------------------------------------------------------------------------------------

test("stand-in agent: a run renders the included views in the list's order, skips the view left out, and its tool log names the views by their list names", async () => {
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const { projectId, street, above, garden, viewOf } = project("Stand-in follows the list");
  shot.updateView(viewOf(above).id, { name: "Garden elevation" });
  shot.updateView(viewOf(street).id, { included: false });
  shot.reorderViews(projectId, [viewOf(above).id, viewOf(street).id, viewOf(garden).id]);

  await agent.startAgentTurn(projectId, "Make photoreal renders of my uploaded views.").done;

  const renders = core.listArtifacts(projectId, 1000).filter((a) => a.kind === "render").sort((a, b) => a.createdAt - b.createdAt);
  assert.deepEqual(renders.map((render) => render.meta.source), [above.relPath, garden.relPath], "the included views, in the list's order; not the one left out");
  const toolRows = core.listMessages(projectId).filter((m) => m.role === "tool" && m.data.name === "render_view");
  assert.equal(toolRows.filter((row) => row.data.status !== "done").length, 0, "no render call failed");
  const summaries = toolRows.map((row) => String(row.data.summary ?? ""));
  assert.ok(summaries.some((summary) => summary.includes("Garden elevation")), `the tool log names the renamed view: ${summaries.join(" | ")}`);
  assert.ok(summaries.some((summary) => summary.includes("Garden side")), `the tool log names the other view: ${summaries.join(" | ")}`);
  assert.ok(!summaries.some((summary) => /from-above|garden-side|street-side/.test(summary)), `no file names in the tool log: ${summaries.join(" | ")}`);
});

test("stand-in agent: with every view left out, a run renders nothing, makes no render call, and tells the user", async () => {
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
  const { projectId, street, above, garden, viewOf } = project("Stand-in, all left out");
  for (const input of [street, above, garden]) shot.updateView(viewOf(input).id, { included: false });

  await agent.startAgentTurn(projectId, "Make photoreal renders of my uploaded views.").done;

  assert.deepEqual(core.listArtifacts(projectId, 1000).filter((a) => a.kind === "render"), [], "nothing was rendered");
  const messages = core.listMessages(projectId);
  assert.deepEqual(messages.filter((m) => m.role === "tool" && m.data.name === "render_view"), [], "no render was attempted");
  assert.equal(messages.filter((m) => m.kind === "error").length, 0, "the run did not fail");
  const replies = messages.filter((m) => m.role === "assistant" && m.kind === "text").map((m) => String(m.data.text ?? ""));
  assert.ok(replies.some((text) => text.trim().length > 0), "the user is told why nothing was rendered");
});
