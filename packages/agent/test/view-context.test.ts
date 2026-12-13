// Issue #60: while One view is open, a message to the assistant can be about the view and version
// on screen (the chip in the composer). What is added to the message for the agent is built by a
// pure function, exported from the package's entry point:
//
//   viewContextBlock(about: { view: string; version: number; render: string } | null | undefined): string
//
//     view    the view's name, as the app shows it (its file name)
//     version the version's number among the view's renders, oldest first, counted from 1
//     render  the render's file, as a path in the project (the artifact's relPath, "renders/....png"),
//             so the agent can find the render with its tools and in <project_state>
//
//   With the chip removed (null or undefined) nothing is added: the result is "".
//
// The chat route (apps/web/test/chat-context.test.ts) passes this text to the agent's turn; the
// user's own text is stored without it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-view-context-"));
process.env.RENDERISM_DATA_DIR = dir;
// Loaded per test, so that while the export is missing each test fails on its own.
const agent = import("../src/index.ts");
agent.catch(() => {});
after(async () => {
  (await import("@renderism/core")).closeDb();
  rmSync(dir, { recursive: true, force: true });
});

type About = { view: string; version: number; render: string };
async function viewContextBlock(about: About | null | undefined): Promise<string> {
  const exported = (await agent) as unknown as { viewContextBlock?: (about: About | null | undefined) => string };
  assert.equal(typeof exported.viewContextBlock, "function", "@renderism/agent exports viewContextBlock");
  return exported.viewContextBlock!(about);
}

const FROM_ABOVE: About = { view: "from-above.jpg", version: 6, render: "renders/3f9a12bc.png" };
/** "version 6", "Version: 6", "version #6": the word and the number, close together. */
const versionNumber = (n: number) => new RegExp(`\\bversion\\b\\D{0,3}${n}(?!\\d)`, "i");

test("view context: it names the view, the version number and the render's file", async () => {
  const text = await viewContextBlock(FROM_ABOVE);
  assert.ok(text.trim().length > 0, "something is added for the agent");
  assert.ok(text.includes("from-above.jpg"), `the view's name is in it: ${text}`);
  assert.match(text, versionNumber(6), `the version number is in it: ${text}`);
  assert.ok(text.includes("renders/3f9a12bc.png"), `the render's file is in it, as a path the agent can use: ${text}`);
});

test("view context: another view and version give their own name, number and file, and nothing of the first", async () => {
  const text = await viewContextBlock({ view: "Living room, south wall.png", version: 12, render: "renders/0c4d5e6f.png" });
  assert.ok(text.includes("Living room, south wall.png"), text);
  assert.match(text, versionNumber(12), text);
  assert.ok(text.includes("renders/0c4d5e6f.png"), text);
  assert.doesNotMatch(text, versionNumber(6), text);
  assert.ok(!text.includes("from-above.jpg") && !text.includes("renders/3f9a12bc.png"), text);
});

test("view context: version 1 is named as version 1", async () => {
  const text = await viewContextBlock({ ...FROM_ABOVE, version: 1 });
  assert.match(text, versionNumber(1), text);
  assert.doesNotMatch(text, versionNumber(6), text);
});

test("view context: with the chip removed nothing is added", async () => {
  assert.equal(await viewContextBlock(null), "");
  assert.equal(await viewContextBlock(undefined), "");
});

test("view context: the same view and version always give the same text (it depends on nothing else)", async () => {
  assert.equal(await viewContextBlock({ ...FROM_ABOVE }), await viewContextBlock({ ...FROM_ABOVE }));
});
