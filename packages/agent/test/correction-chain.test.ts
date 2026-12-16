// Issue #28 (C8 · Corrections restart from the source, not from a chain of attempts): the assistant's side.
// The limit itself is tested in packages/render/test/correction-chain.test.ts. Here:
//   render_view answers a third correction in a chain as an error with the way out;
//   its description states the limit of two corrections;
//   SYSTEM_PROMPT says in one passage (a paragraph or numbered step, without an empty line in it) what to do at
//   the limit: render from the source again, the corrections in view_notes, crops from the best attempt. It
//   also asks for the corrections to be collected instead of made one by one.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { z } from "zod";

const dir = mkdtempSync(join(tmpdir(), "renderism-agent-correction-chain-"));
process.env.RENDERISM_DATA_DIR = dir;
for (const key of ["GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "RENDERISM_STUB_IMAGE_MODEL", "RENDERISM_STUB_AGENT"]) delete process.env[key];
const sharp = createRequire(new URL("../../render/package.json", import.meta.url))("sharp") as typeof import("../../render/node_modules/sharp");
const core = await import("@renderism/core");
const { registerRenderJobs } = await import("@renderism/render");
const { SYSTEM_PROMPT } = await import("../src/index.ts");
const { projectTools } = await import("../src/tools.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const view = await sharp({ create: { width: 1480, height: 740, channels: 3, background: "#b8a999" } }).jpeg().toBuffer();
const picture = await sharp(view).resize(1426, 713, { fit: "fill" }).png().toBuffer();

type Tool = { description: string; inputSchema: z.ZodRawShape; handler: (input: unknown, extra: unknown) => Promise<{ isError?: boolean; content: { text?: string }[] }> };
const renderTool = (projectId: string) => projectTools(projectId, new AbortController().signal).render_view as unknown as Tool;
const sentences = (text: string) => text.split(/(?<=[.:;!?])\s+|\n/);

test("a third correction in a chain comes back to the assistant as an error with the way out, and nothing is rendered", async () => {
  registerRenderJobs({ generate: async () => ({ png: picture, seconds: 1, usage: null }) });
  const { id } = core.createProject({ title: "Corrections" });
  const { relPath: source } = core.saveInput(id, { filename: "street.jpg", mime: "image/jpeg", bytes: view, kind: "snapshot" });
  const tool = renderTool(id);
  const newest = () => core.listJobs(id).map((job) => (job.result as { relPath: string }).relPath);
  const render = async (fixed?: string) => {
    const known = newest();
    const input = { source, view_notes: "", label: "Street", ...(fixed ? { fix: { render: fixed, problems: "The canopy is missing." } } : {}) };
    const result = await tool.handler(z.object(tool.inputSchema).parse(input), {});
    return { failed: result.isError === true, text: result.content.map((part) => part.text ?? "").join("\n"), made: newest().find((file) => !known.includes(file)) };
  };
  const first = await render();
  const second = await render(first.made);
  const third = await render(second.made);
  assert.deepEqual([first.failed, second.failed, third.failed], [false, false, false]);
  const refused = await render(third.made);
  assert.equal(refused.failed, true, "the third correction was made");
  assert.ok(refused.text.includes(third.made!), refused.text);
  for (const said of [/\bsource\b/i, /view_notes/, /\b(crops?|samples)\b/i]) assert.match(refused.text, said);
  assert.equal(refused.made, undefined);
  assert.equal(core.listJobs(id).length, 3);
});

test("the description of render_view states the limit: two corrections in a chain, then from the source again", () => {
  const { id } = core.createProject({ title: "Description" });
  const { description } = renderTool(id);
  assert.ok(sentences(description).some((sentence) => /\bcorrect|\bfix/i.test(sentence) && /\b(two|twice|third|2)\b/i.test(sentence)), description);
});

test("the instructions describe the restart: at the limit, render from the source again with the corrections in the view notes and crops from the best attempt", () => {
  const passages = SYSTEM_PROMPT.split(/\n\s*\n/);
  const needed = [
    /\bcorrect(ions?|ed)\b[^.]*\b(two|twice|third|2)\b|\b(two|twice|third|2)\b[^.]*\b(correct(ions?|ed)|fix(es)?)\b/i,
    /\b(again|anew|afresh|fresh|restart)\b[^.]*\bsource\b|\bsource\b[^.]*\b(again|anew|afresh|fresh|restart)\b/i,
    /view_notes/,
    /\b(crops?|samples)\b[^.]*\bbest\b|\bbest\b[^.]*\b(crops?|samples)\b/i,
  ];
  assert.ok(passages.some((passage) => needed.every((said) => said.test(passage))), "no passage of the instructions says all of it");
});

test("the instructions ask to collect corrections instead of making them one by one", () => {
  const asked = /\b(one by one|one at a time|one after (the other|another)|collect|gather|in one (correction|go|fix)|(all|every) (of )?(them|corrections?|errors?|faults?)[^.]*\b(together|at once))\b/i;
  assert.ok(sentences(SYSTEM_PROMPT).some((sentence) => asked.test(sentence) && /\b(correct|fix|error|fault)/i.test(sentence)), "no sentence asks for it");
});
