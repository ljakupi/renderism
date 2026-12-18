// Issue #151 (M2 · Model views), the agent's side.
//
// - <project_state> gives each view its id, name, group, whether it is included, and its route
//   ("image" or "model"), on the view's line. For a model view the line adds the model file's name, the
//   saved view's name (or "placed by hand") and "needs a camera" while its camera is null.
// - set_shot_list takes `view` as an image view's file or any view's id; `order` may mix files and ids.
//   An unknown id is refused with the list of known ids, and nothing in that call is stored.
//
// Model views are made with @renderism/core's addModelView (packages/core/test/model-views.test.ts).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, test } from "node:test";
import { z } from "zod";
import { addImageView, GARDEN_SIDE, projectWithModel, SCENE_1 } from "../../core/test/support/model-scene.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-model-views-"));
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
});

type Group = "exterior" | "interior";
type View = { id: string; inputId: string | null; relPath: string; name: string; group: Group | null; included: boolean; revision: number };
const mv = core as unknown as {
  listViews(projectId: string): View[];
  addModelView(projectId: string, input: { inputId: string; sceneRevision: string; savedViewId: string | null; name: string; group: Group | null; aspect: [number, number] | null }): View | Promise<View>;
};

/** A project with an image view ("Street side"), a model view from "Scene 1" and one placed by hand. */
async function project(title: string) {
  const { projectId, model, sceneRevision } = await projectWithModel(core, title);
  const street = addImageView(core, projectId, "street-side.png");
  const image = mv.listViews(projectId).find((view) => view.inputId === street.id)!;
  const fromScene = await mv.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, name: "Corner of the street", group: null, aspect: null });
  const byHand = await mv.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: null, name: "Over the hedge", group: null, aspect: null });
  return { projectId, model, sceneRevision, street, image, fromScene, byHand };
}

/** The one line of the block that holds `text`. */
function lineOf(block: string, text: string): string {
  const found = block.split("\n").filter((line) => line.includes(text));
  assert.equal(found.length, 1, `exactly one line of the block holds ${text}:\n${block}`);
  return found[0]!;
}

// ---------------------------------------------------------------------------------------------
// <project_state>
// ---------------------------------------------------------------------------------------------

test("project state lists model views by id with their route, the model file, the saved view or 'placed by hand', and 'needs a camera'", async () => {
  const { projectId, fromScene, byHand } = await project("State, model views");
  const block = agent.projectStateBlock(projectId);

  const scene = lineOf(block, fromScene.id);
  assert.ok(scene.includes("Corner of the street"), `the line names the view: ${scene}`);
  assert.match(scene, /\bmodel\b/i, `the line gives the route: ${scene}`);
  assert.doesNotMatch(scene, /\bimage\b/i, `a model view is not said to be on the image route: ${scene}`);
  assert.ok(scene.includes("house.skp"), `the line names the model file: ${scene}`);
  assert.ok(scene.includes("Scene 1"), `the line names the saved view: ${scene}`);
  assert.match(scene, /needs a camera/i, scene);
  assert.doesNotMatch(scene, /placed by hand/i, scene);

  const hand = lineOf(block, byHand.id);
  assert.ok(hand.includes("Over the hedge"), hand);
  assert.match(hand, /\bmodel\b/i, hand);
  assert.match(hand, /placed by hand/i, hand);
  assert.match(hand, /needs a camera/i, hand);
});

test("project state gives an image view its id and route image, with its file as before", async () => {
  const { projectId, image, street } = await project("State, image view");
  const block = agent.projectStateBlock(projectId);
  const line = lineOf(block, image.id);
  assert.ok(line.includes(street.relPath), `the image view's file is still on its line: ${line}`);
  assert.ok(line.includes("Street side"), line);
  assert.match(line, /\bimage\b/i, `the line gives the route: ${line}`);
  assert.doesNotMatch(line, /needs a camera/i, line);
});

test("project state marks a model view left out by the user as left out, like an image view", async () => {
  const { projectId, fromScene, byHand } = await project("State, model view left out");
  core.updateView(fromScene.id, { included: false });
  const block = agent.projectStateBlock(projectId);
  assert.match(lineOf(block, fromScene.id), /left out/i);
  assert.doesNotMatch(lineOf(block, byHand.id), /left out/i);
});

test("project state with only one interior model view lists it under interior and says nothing of exterior views", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "State, one interior model view");
  const kitchen = await mv.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: GARDEN_SIDE.id, name: "Kitchen", group: "interior", aspect: null });
  const block = agent.projectStateBlock(projectId);
  assert.ok(lineOf(block, kitchen.id).includes("Kitchen"));
  assert.match(block, /\b(interior|inside)\b/i, block);
  assert.doesNotMatch(block, /\b(exterior|outside)\b/i, `no exterior group is mentioned:\n${block}`);
});

// ---------------------------------------------------------------------------------------------
// set_shot_list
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

const listed = (projectId: string) => mv.listViews(projectId).map((view) => [view.id, view.name, view.group]);

test("set_shot_list names, groups and orders model views by id in the same call as image views by file", async () => {
  const { projectId, street, image, fromScene, byHand } = await project("Tool, mixed");
  const result = await call(shotListTool(projectId), {
    views: [
      { view: street.relPath, name: "Entrance court", group: "exterior" },
      { view: fromScene.id, name: "Living room", group: "interior" },
      { view: byHand.id, group: "exterior" },
    ],
    order: [byHand.id, fromScene.id, street.relPath],
  });
  assert.equal(result.refused, false, result.text);
  assert.deepEqual(listed(projectId), [
    [byHand.id, "Over the hedge", "exterior"],
    [fromScene.id, "Living room", "interior"],
    [image.id, "Entrance court", "exterior"],
  ]);

  // Any view, an image view too, may be named by its id.
  const byId = await call(shotListTool(projectId), { views: [{ view: image.id, name: "Front door" }], order: [image.id, byHand.id, fromScene.id] });
  assert.equal(byId.refused, false, byId.text);
  assert.deepEqual(listed(projectId).map(([, name]) => name), ["Front door", "Over the hedge", "Living room"]);
});

test("set_shot_list refuses an unknown id with the list of known ids, and stores nothing of that call", async () => {
  const { projectId, street, image, fromScene, byHand } = await project("Tool, unknown id");
  const before = listed(projectId);
  const unknown = "00000000-0000-4000-8000-00000000dead";

  const named = await call(shotListTool(projectId), {
    views: [{ view: street.relPath, name: "Entrance court" }, { view: fromScene.id, name: "Living room" }, { view: unknown, name: "Nowhere" }],
  });
  assert.equal(named.refused, true, named.text);
  for (const id of [image.id, fromScene.id, byHand.id]) assert.ok(named.text.includes(id), `the refusal lists the known id ${id}: ${named.text}`);
  assert.deepEqual(listed(projectId), before, "nothing in that call was stored");

  const ordered = await call(shotListTool(projectId), {
    views: [{ view: fromScene.id, name: "Living room" }],
    order: [unknown, fromScene.id, street.relPath],
  });
  assert.equal(ordered.refused, true, ordered.text);
  assert.ok(ordered.text.includes(byHand.id), `the refusal lists the known ids: ${ordered.text}`);
  assert.deepEqual(listed(projectId), before, "nothing in that call was stored");
});

test("set_shot_list (regression guard): a file that is not a view is still refused, naming the file, and stores nothing", async () => {
  const { projectId } = await project("Tool, files");
  const before = listed(projectId);
  const result = await call(shotListTool(projectId), { views: [{ view: "inputs/00000000-nowhere.jpg", name: "Nowhere" }] });
  assert.equal(result.refused, true);
  assert.ok(result.text.includes("inputs/00000000-nowhere.jpg"), result.text);
  assert.deepEqual(listed(projectId), before);
});

// ---------------------------------------------------------------------------------------------
// What the image route counts, reads and renders leaves model views out (added after GREEN)
// ---------------------------------------------------------------------------------------------

/** The lines of <project_state> that state an amount of money: the budget and the estimates. */
const amounts = (projectId: string) => agent.projectStateBlock(projectId).split("\n").filter((line) => line.includes("$"));

test("project state: the cost estimates are for the image views only; adding a model view changes none of them", async () => {
  const { projectId, model, sceneRevision } = await projectWithModel(core, "Estimates");
  const add = (name: string) => mv.addModelView(projectId, { inputId: model.id, sceneRevision, savedViewId: SCENE_1.id, name, group: null, aspect: null });
  const without = amounts(projectId);
  await add("First model view");
  assert.deepEqual(amounts(projectId), without, "with model views only, no render of the image route is estimated");

  addImageView(core, projectId, "street-side.png");
  addImageView(core, projectId, "from-above.png");
  const before = amounts(projectId);
  assert.ok(before.length > without.length, `two image views have an estimate: ${before.join(" | ")}`);
  await add("Second model view");
  assert.deepEqual(amounts(projectId), before);
});

test("project state: a model view is not among the views that need a sun camera, an image view is", async () => {
  const { projectId, image, fromScene, byHand } = await project("Sun cameras");
  core.setSides(projectId, { sides: [{ name: "street side", faces: 0 }], cameras: [{ view: image.relPath, looks: 180, shows: ["street side"] }], north: null });
  const cameras = agent.projectStateBlock(projectId).split("\n").filter((line) => line.includes("camera of "));
  assert.equal(cameras.length, 1, cameras.join("\n"));
  assert.ok(cameras[0]!.includes("Street side"), cameras[0]);
  for (const view of [fromScene, byHand]) assert.ok(!cameras[0]!.includes(view.name));
});

test("set_requested_changes: the views a yes renders, as the question names them, are the image views without the model views", async () => {
  const { projectId, street, image, fromScene, byHand } = await project("Change list");
  core.setViewMarks(image.id, [{ id: "path-1", shape: "point", kind: "add", points: [[0.4, 0.6]], note: "a bench" }]);
  const tool = (toolsModule.projectTools(projectId, new AbortController().signal) as unknown as Record<string, ToolDefinition | undefined>).set_requested_changes;
  assert.ok(tool);
  const answered = call(tool, { changes: [{ marks: ["path-1"], what: "a timber bench", also_in: [{ view: street.relPath, shape: "point", points: [[0.5, 0.6]] }] }] });
  // The approval is stored before the tool waits for the answer, within the same turn of the event loop or a few later.
  let asked = core.listApprovals(projectId).find((approval) => approval.status === "pending");
  for (let tries = 0; !asked && tries < 500; tries++) {
    await new Promise((done) => setTimeout(done, 10));
    asked = core.listApprovals(projectId).find((approval) => approval.status === "pending");
  }
  assert.ok(asked, "the user is asked");
  core.resolveApproval(asked.id, "approved");
  const { refused, text } = await answered;
  assert.equal(refused, false, text);
  assert.ok(asked.detail.includes("1 view"), `one view is rendered: ${asked.detail}`);
  assert.ok(asked.detail.includes("Street side"), asked.detail);
  for (const view of [fromScene, byHand]) assert.ok(!asked.detail.includes(view.name), `${view.name} is not among the views to render: ${asked.detail}`);
});
