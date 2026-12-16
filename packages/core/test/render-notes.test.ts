// Issue #112 (C9 · Check every render against its source, area by area): the assistant's notes on a render.
//
// The contract, from ../src/chosen-render.ts, which the browser can load, and from the package's entry:
//   renderNotes(render: { meta }): string[]
//     Everything the assistant wrote for the user on a render, each an item of its own: first
//     meta.caveats (one text), then each of meta.notes ({ finding, note }[], one per finding of its
//     check). Blank ones are left out. Whatever shows a render's notes, or says that it has any, reads
//     this: One view, the tile, the notes file of the zip, the benchmark.
import assert from "node:assert/strict";
import { test } from "node:test";

const { renderNotes } = (await import("../src/chosen-render.ts")) as unknown as { renderNotes: (render: { meta: Record<string, unknown> }) => string[] };
const notes = [{ finding: "a1", note: "The round window is missing." }, { finding: "b2", note: "The railing has one bar more." }];

test("a render's notes are the caveats and then one item per finding", () => {
  assert.deepEqual(renderNotes({ meta: { caveats: "The sky is invented.", notes } }), ["The sky is invented.", "The round window is missing.", "The railing has one bar more."]);
});

test("a render with notes on findings alone has them, and one with caveats alone, as before this issue, has those", () => {
  assert.deepEqual(renderNotes({ meta: { caveats: "", notes } }), ["The round window is missing.", "The railing has one bar more."]);
  assert.deepEqual(renderNotes({ meta: { caveats: "The sky is invented." } }), ["The sky is invented."]);
});

test("a render without notes has none: nothing stored, blank texts, or something that is not a list of notes", () => {
  for (const meta of [{}, { caveats: "", notes: [] }, { caveats: "  ", notes: [{ finding: "a1", note: " " }] }, { notes: "damaged" }, { notes: [null, { finding: "a1" }] }]) {
    assert.deepEqual(renderNotes({ meta }), [], JSON.stringify(meta));
  }
});
