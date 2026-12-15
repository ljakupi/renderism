// Issue #71 (W17 · Plain words in the chat): what the chat is given to show.
//
// 1. Why a tool call failed, in plain words. The contract, in lib/phases.ts beside jobFailureReason:
//
//      toolFailureReason(data: ChatMessage["data"]): string
//
//    for the data of a tool row with status "error": the sentence stored with the failure
//    (`data.reason`, issue #74); for a row that has none, what failureReason() gives for its error.
//    `data.output` holds what the assistant was given, where the app puts "Error: " before the
//    error's message: the mark is not part of the error. The raw error is never the answer.
// 2. The words the app itself writes into the transcript or answers the chat with (the summary of a
//    tool row, the status line, the line of a new conversation, a refusal) say "the assistant",
//    never "agent", and never "render brief". The words inside components/chat.tsx are reviewed in
//    the running app (.claude/rules/testing.md).
//
// The Claude Agent SDK is the stand-in in ./support: no model is asked anything, at no cost.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { ChatMessage } from "@renderism/core";
import { scriptNextTurn } from "./support/route-loader.ts";

const dir = mkdtempSync(join(tmpdir(), "renderism-plain-chat-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "RENDERISM_STUB_AGENT", "RENDERISM_STUB_IMAGE_MODEL"]) delete process.env[key];
process.env.ANTHROPIC_API_KEY = "unit-test-placeholder-the-sdk-is-replaced";
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const agent = await import("@renderism/agent");
const phases = import("../lib/phases.ts") as Promise<{
  failureReason(error: string | null): string;
  toolFailureReason?: (data: ChatMessage["data"]) => string;
}>;
phases.catch(() => {});
const chatRoute = import("../app/api/projects/[id]/chat/route.ts");
chatRoute.catch(() => {});
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

// =============================================================================================
// 1. A failed tool call shows a plain sentence, never the raw error.
// =============================================================================================

/** The data of a failed tool row, as the transcript stores it. */
const failedRow = (fields: ChatMessage["data"]): ChatMessage["data"] => ({ name: "render_view", status: "error", summary: "Rendering: Front", images: [], ...fields });

async function shownReason(fields: ChatMessage["data"]): Promise<string> {
  const { toolFailureReason } = await phases;
  assert.equal(typeof toolFailureReason, "function", "lib/phases.ts exports toolFailureReason");
  return toolFailureReason!(failedRow(fields));
}

const UNREADABLE = "Input file contains unsupported image format";

test("failed tool call: the sentence stored with the failure is shown, whatever its technical error says", async () => {
  const stored = "The image model is busy. Wait a minute and try again.";
  assert.equal(await shownReason({ reason: stored, output: `Error: ${UNREADABLE}` }), stored);
  assert.equal(await shownReason({ reason: stored, output: "" }), stored);
});

test("failed tool call: an older row, with no stored sentence, shows the sentence failureReason gives for its error", async () => {
  const { failureReason } = await phases;
  for (const error of [
    UNREADABLE,
    "inputs/0a1b2c3d-front.jpg does not exist in this project",
    "interrupted: the app was restarted",
    // The program's text: its first letter is small, and it ends like a sentence.
    "connect ECONNREFUSED 127.0.0.1:9.",
    // Written for people: shown as the running indicator shows it, without the mark "Error: ".
    "The project budget is used up. Raise it in the project settings to continue.",
  ]) {
    assert.equal(await shownReason({ output: `Error: ${error}` }), failureReason(error), error);
  }
});

test("failed tool call: an older row never shows the raw error", async () => {
  for (const [error, raw] of [
    [UNREADABLE, /unsupported image format/i],
    ["connect ECONNREFUSED 127.0.0.1:9.", /ECONNREFUSED/],
    ["inputs/0a1b2c3d-front.jpg does not exist in this project", /inputs\//],
  ] as const) {
    const shown = await shownReason({ output: `Error: ${error}` });
    assert.doesNotMatch(shown, raw);
    assert.ok(shown.trim(), "a sentence is shown");
  }
});

test("failed tool call: a scene script that failed shows a plain sentence, not the script's error (a project that started from scratch)", async () => {
  const { failureReason } = await phases;
  // The result blender_exec gives the assistant (packages/agent/src/tools.ts).
  const output = "Script failed at line 3: NameError: name 'wall' is not defined\nThe scene was restored to its last saved state.";
  const shown = await shownReason({ name: "blender_exec", summary: "Build the walls", code: "wall.location.x = 2", output });
  assert.doesNotMatch(shown, /NameError|is not defined|line 3/);
  assert.ok(shown.trim(), "a sentence is shown");
  assert.equal(shown, failureReason(output), "the same sentence failureReason gives");
});

test("failed tool call: a row with an empty stored sentence, or with no error text at all, still shows a sentence", async () => {
  const { failureReason } = await phases;
  assert.equal(await shownReason({ reason: "  ", output: `Error: ${UNREADABLE}` }), failureReason(UNREADABLE));
  assert.equal(await shownReason({ reason: null, output: `Error: ${UNREADABLE}` }), failureReason(UNREADABLE));
  assert.equal(await shownReason({ output: "" }), failureReason(null));
  assert.equal(await shownReason({}), failureReason(null));
});

// =============================================================================================
// 2. The words the app writes for the chat.
// =============================================================================================

const INTERNAL_WORDS = /\bagents?\b|render brief/i;
const HOST = "127.0.0.1:3100";
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

function projectWithView() {
  const projectId = core.createProject({ title: "Plain words" }).id;
  const view = core.saveInput(projectId, { filename: "street-side.jpg", mime: "image/jpeg", bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), kind: "snapshot", size: { width: 1480, height: 740 } });
  return { projectId, view };
}
async function chat(method: "POST" | "DELETE", projectId: string, query = "", body?: unknown): Promise<Response> {
  const handler = (await chatRoute)[method];
  return handler(new Request(`http://${HOST}/api/projects/${projectId}/chat${query}`, {
    method, headers: { "content-type": "application/json", host: HOST }, ...(body ? { body: JSON.stringify(body) } : {}),
  }), { params: Promise.resolve({ id: projectId }) });
}
async function turnEnded(projectId: string) {
  for (let waited = 0; agent.isAgentRunning(projectId); waited += 10) {
    if (waited > 20_000) throw new Error("the turn did not end");
    await pause(10);
  }
}

test('tool log: no summary or status line the app writes for a tool call says "agent" or "render brief"', async () => {
  const { projectId, view } = projectWithView();
  const calls: [name: string, input: Record<string, unknown>][] = [
    ["set_brief", { views: "v", scene: "s", look: "l" }],
    ["set_brief", { look: "l" }],
    ["set_brief", { views: "v" }],
    ["set_shot_list", { views: [] }],
    ["look_at", { images: [{ file: view.relPath }] }],
    ["render_view", { source: view.relPath, view_notes: "" }],
    ["render_view", { source: view.relPath, view_notes: "", fix: { render: "renders/0a1b2c3d.png", problems: "p" } }],
    ["set_final_render", { render: "renders/0a1b2c3d.png" }],
    ["scene_info", {}],
    ["blender_exec", { code: "pass" }],
    ["blender_preview", { view: "top" }],
  ];
  // The calls are only logged: without runTools the stand-in runs none of them.
  scriptNextTurn([{
    type: "assistant", parent_tool_use_id: null, session_id: "stub",
    message: {
      id: "msg-plain-chat", role: "assistant", usage: { input_tokens: 0, output_tokens: 0 },
      content: calls.map(([name, input], index) => ({ type: "tool_use", id: `tool-${index}`, name: `mcp__renderism__${name}`, input })),
    },
  }]);
  const statusLines: string[] = [];
  const stop = core.subscribe(projectId, (event) => {
    if (event.type === "agent.status" && event.activity) statusLines.push(event.activity);
  });
  try {
    const response = await chat("POST", projectId, "", { text: "Make photoreal renders of my views." });
    assert.equal(response.status, 202, await response.clone().text());
    await turnEnded(projectId);
  } finally {
    stop();
  }

  const summaries = core.listMessages(projectId).filter((m) => m.role === "tool").map((m) => String(m.data.summary ?? ""));
  assert.equal(summaries.length, calls.length, "every call is in the tool log");
  assert.ok(summaries.every((summary) => summary.trim()), "every call has a summary");
  assert.deepEqual(summaries.filter((summary) => INTERNAL_WORDS.test(summary)), []);
  assert.ok(statusLines.length >= calls.length, "the status line followed the calls");
  assert.deepEqual(statusLines.filter((line) => INTERNAL_WORDS.test(line)), []);
});

test('new conversation: the line the transcript keeps does not say "agent"', async () => {
  const { projectId } = projectWithView();
  const response = await chat("DELETE", projectId, "?reset=1");
  assert.equal(response.status, 200, await response.clone().text());
  const notes = core.listMessages(projectId).map((m) => String(m.data.note ?? ""));
  assert.equal(notes.length, 1, "the transcript says that a new conversation started");
  assert.ok(notes[0]!.trim());
  assert.doesNotMatch(notes[0]!, INTERNAL_WORDS);
});

test('refused while the assistant is working: a second message and a new conversation answer 409 with a sentence that does not say "agent"', async () => {
  const { projectId } = projectWithView();
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  scriptNextTurn([], { runTools: true, beforeTools: () => held });
  assert.equal((await chat("POST", projectId, "", { text: "Look at my views." })).status, 202);
  try {
    for (const [what, response] of [
      ["a second message", await chat("POST", projectId, "", { text: "And the garden." })],
      ["a new conversation", await chat("DELETE", projectId, "?reset=1")],
    ] as const) {
      assert.equal(response.status, 409, what);
      const { error } = (await response.json()) as { error?: string };
      assert.ok(error?.trim(), `${what}: the answer says why`);
      assert.doesNotMatch(error!, INTERNAL_WORDS, what);
    }
  } finally {
    release();
    await turnEnded(projectId);
  }
});
