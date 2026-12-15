// Issue #71 (W17 · Plain words in the chat), the stand-in assistant's side.
//
// The browser test's stand-in (RENDERISM_STUB_AGENT) writes its own sentences and tool rows into the
// transcript, and the chat shows them: none of them says "agent" or "render brief". The words a real
// turn stores are in apps/web/test/plain-chat.test.ts. No network, no paid call.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-plain-chat-"));
process.env.RENDERISM_DATA_DIR = dir;
process.env.CLAUDE_CONFIG_DIR = mkdtempSync(join(tmpdir(), "renderism-no-claude-config-"));
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
const core = await import("@renderism/core");
const { startAgentTurn } = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
  rmSync(process.env.CLAUDE_CONFIG_DIR!, { recursive: true, force: true });
});

const realFetch = globalThis.fetch;
const KEYS = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"] as const;
beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("network access is not allowed in tests");
  }) as typeof fetch;
  for (const key of KEYS) delete process.env[key];
  process.env.RENDERISM_STUB_AGENT = "1";
  process.env.RENDERISM_STUB_IMAGE_MODEL = "1";
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of KEYS) delete process.env[key];
});

const INTERNAL_WORDS = /\bagents?\b|render brief/i;
const image = (name: string) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));
const notAnImage = new TextEncoder().encode("this is not an image");

function projectWith(files: [filename: string, bytes: Uint8Array][]): string {
  const { id } = core.createProject({ title: "Plain words" });
  for (const [filename, bytes] of files) core.saveInput(id, { filename, mime: "image/jpeg", bytes, kind: "snapshot" });
  return id;
}

/** Run the stand-in's turn; what the transcript shows of it: its sentences, and its tool rows with their status. */
async function turn(projectId: string) {
  await startAgentTurn(projectId, "Make photoreal renders of my views.").done;
  const messages = core.listMessages(projectId).filter((m) => m.role !== "user");
  const rows = messages.filter((m) => m.role === "tool");
  const closing = messages.filter((m) => m.role === "assistant" && m.kind === "text").map((m) => String(m.data.text));
  const shown = messages.flatMap((m) => [m.data.summary, m.data.text, m.data.note, m.data.reason]).filter((text): text is string => typeof text === "string");
  assert.equal(closing.length, 1, "the turn closes with a sentence");
  return { statuses: rows.map((m) => [m.data.name, m.data.status]), shown };
}

test('stand-in assistant: a turn that renders every view shows no "agent" and no "render brief"', async () => {
  const { statuses, shown } = await turn(projectWith([["front.jpg", image("front.jpg")], ["side.jpg", image("side.jpg")]]));
  assert.deepEqual(statuses, [["set_brief", "done"], ["render_view", "done"], ["render_view", "done"]]);
  assert.deepEqual(shown.filter((text) => INTERNAL_WORDS.test(text)), []);
});

test('stand-in assistant: a turn in which nothing could be saved or rendered shows no "agent" and no "render brief"', async () => {
  const projectId = projectWith([["broken.jpg", notAnImage]]);
  // The database refuses the brief of this project, so the stand-in's first step fails.
  const database = new DatabaseSync(join(dir, "renderism.sqlite"));
  try {
    database.exec(`CREATE TRIGGER refuse_brief BEFORE UPDATE OF brief_scene ON projects WHEN NEW.id = '${projectId}' BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END`);
  } finally {
    database.close();
  }
  const { statuses, shown } = await turn(projectId);
  assert.deepEqual(statuses, [["set_brief", "error"], ["render_view", "error"]]);
  assert.deepEqual(shown.filter((text) => INTERNAL_WORDS.test(text)), []);
});
