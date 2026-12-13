// Issue #58, added after review, from the acceptance criterion "a long one is cut at a sentence end
// at or under 200 characters" and the scope item "the first two views that have a render":
// abbreviations are not sentence ends, a look written as lines is not cut inside a word, and renders
// whose view is no longer a view are not among the renders to judge the look on.
//
//   lookSummary(look: string): string                      (apps/web/lib/look.ts)
//   rendersToJudge(views, groups, count = 2)
//     => Array<{ view, group, version }>                   (in the order of the views; version counted from 1)
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-look-review-"));
process.env.RENDERISM_DATA_DIR = dir;
const look = import("../lib/look.ts");
look.catch(() => {});
after(() => rmSync(dir, { recursive: true, force: true }));

const LIMIT = 200;
const normal = (text: string) => text.replace(/\s+/g, " ").trim();
const withoutEllipsis = (summary: string) => summary.replace(/\s*(…|\.\.\.)$/, "");
const ABBREVIATION_END = /\b(e\.g|i\.e|approx)\.$/i;

/** A summary of a look with no sentence end at or under 200 characters: the start of the look, short enough, ending between words. */
function assertCutBetweenWords(text: string, summary: string) {
  const kept = normal(withoutEllipsis(summary));
  const whole = normal(text);
  assert.ok(kept.length > 0, "the summary is not empty");
  assert.ok(kept.length <= LIMIT, `the summary has ${kept.length} characters before its ellipsis, more than ${LIMIT}`);
  assert.ok(whole.startsWith(kept), `the summary is not the start of the look: "${summary}"`);
  assert.match(whole.slice(kept.length), /^[\s,;:]/, `the summary is cut inside a word: "…${kept.slice(-30)}" | "${whole.slice(kept.length, kept.length + 20)}…"`);
}

// ---------------------------------------------------------------------------------------------
// "Cut at a sentence end": an abbreviation is not one
// ---------------------------------------------------------------------------------------------

test('summary: when the last full stop under 200 characters is that of "approx.", the cut is at the sentence end before it', async () => {
  const { lookSummary } = await look;
  const text = "Even morning light from the east. The planting along the street stays low and loose, with grasses and a few small trees that let the ground floor be seen, approx. as on the planting plan, and the paving is a warm grey stone. Brick is red.";
  assert.equal(text.lastIndexOf(". ", LIMIT), text.indexOf("approx.") + "approx".length, "fixture: the last full stop and space under 200 characters is in approx.");
  assert.equal(lookSummary(text), "Even morning light from the east.");
});

test('summary: when the only full stop under 200 characters is in "e.g.", the summary does not end at "e.g." and is still at most 200 characters', async () => {
  const { lookSummary } = await look;
  const text = "Soft north light with materials taken from the references, e.g. warm brick, pale stone and dark bronze frames, with the planting kept low along the street so that the ground floor reads clearly from the corner. The sky is pale.";
  assert.ok(text.indexOf("corner.") + "corner.".length > LIMIT, "fixture: the first sentence ends past 200 characters");
  const summary = lookSummary(text);
  assert.doesNotMatch(withoutEllipsis(summary), ABBREVIATION_END, `the summary ends at an abbreviation: "${summary}"`);
  assert.ok(summary.length > "Soft north light with materials taken from the references, e.g.".length, `the summary stops at "e.g.": "${summary}"`);
  assertCutBetweenWords(text, summary);
});

// ---------------------------------------------------------------------------------------------
// A look written as lines, with no sentence end under 200 characters
// ---------------------------------------------------------------------------------------------

test("summary: a look written as lines of words, with no sentence end under 200 characters, is not cut inside a word", async () => {
  const { lookSummary } = await look;
  const text = [
    "Light: low winter sun from the south-west",
    "Sky: clear and pale blue, with haze over the roofs",
    "Brick: warm red, darker at the base",
    "Glass: reflects the sky and the bare trees opposite",
    "People: a cyclist passing the entrance",
    "Cars: two at the kerb, in muted colours",
  ].join("\n");
  assert.ok(text.length > LIMIT && !/[.!?]/.test(text), "fixture");
  assertCutBetweenWords(text, lookSummary(text));
});

test("summary: a look written as one word per line, with no space at all, is not cut inside a word", async () => {
  const { lookSummary } = await look;
  const words = ["Overcast", "Daylight", "Brick", "Limestone", "Bronze", "Wet-paving", "Plane-trees", "Cyclist", "Parked-cars", "Haze", "Puddles", "Lamplight"];
  const text = Array.from({ length: 30 }, (_, index) => words[index % words.length]).join("\n");
  assert.ok(text.length > LIMIT && !text.includes(" "), "fixture");
  assertCutBetweenWords(text, lookSummary(text));
});

// ---------------------------------------------------------------------------------------------
// The renders to judge the look on: the first two views that have a render
// ---------------------------------------------------------------------------------------------

type View = { id: string; relPath: string };
type Version = { id: string };
const view = (id: string): View => ({ id, relPath: `inputs/${id}.jpg` });
const group = (source: string, versions: string[], chosen: string) => ({ source, versions: versions.map((id): Version => ({ id })), chosen: { id: chosen } });

test("renders to judge: a render whose view is no longer a view (removed, or turned into a reference photo) is not among them", async () => {
  const { rendersToJudge } = await look;
  const b = view("b");
  const orphan = group("inputs/a.jpg", ["a1"], "a1");
  assert.deepEqual(rendersToJudge([b], [orphan]), []);
});

test("renders to judge: the first two views, in the order of the views, that have a render, each with its chosen version's number", async () => {
  const { rendersToJudge } = await look;
  const [a, b, c, d] = [view("a"), view("b"), view("c"), view("d")];
  const groups = [group("inputs/d.jpg", ["d1"], "d1"), group("inputs/old.jpg", ["o1"], "o1"), group("inputs/c.jpg", ["c1", "c2", "c3"], "c2"), group("inputs/a.jpg", ["a1", "a2"], "a2")];
  const picked = rendersToJudge([a, b, c, d], groups);
  assert.deepEqual(picked.map((entry) => [entry.view.id, entry.group.source, entry.version]), [
    ["a", "inputs/a.jpg", 2],
    ["c", "inputs/c.jpg", 2],
  ]);
});
