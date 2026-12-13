// Issue #58: the Look phase. The look in one line, made from the stored look (the project's
// `briefLook`) by a pure function in apps/web/lib/look.ts, which Node and the browser tests load
// directly (no JSX, no "@/" imports):
//
//   lookSummary(look: string): string
//
// Empty (or blank) gives "". A look of at most 200 characters is returned whole. A longer one is cut
// at a sentence end, at or under 200 characters: the summary is the start of the look, it ends with
// the end of a sentence (".", "!" or "?", possibly followed by a closing quote or bracket), and in
// the look it is followed by a space, so a decimal point ("1.2 m") is never taken for a sentence end.
// It is not a call to any model.
//
// Also here: the Look tools in the rail (apps/web/lib/phases.ts).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

// Nothing here needs the database; the folder is set in case the module under test loads @renderism/core.
const dir = mkdtempSync(join(tmpdir(), "renderism-look-"));
process.env.RENDERISM_DATA_DIR = dir;
// Loaded per test, so that while the module is missing each test fails on its own instead of the file not loading.
const look = import("../lib/look.ts");
look.catch(() => {});
after(() => rmSync(dir, { recursive: true, force: true }));

const LIMIT = 200;

/** The checks every cut summary must pass: short enough, the start of the look, ending where a sentence ends. */
function assertCutAtSentenceEnd(text: string, summary: string) {
  assert.ok(summary.length > 0, "a long look has a summary");
  assert.ok(summary.length <= LIMIT, `the summary has ${summary.length} characters, more than ${LIMIT}: "${summary}"`);
  assert.ok(text.startsWith(summary), `the summary is not the start of the look: "${summary}"`);
  assert.match(summary, /[.!?]["')\]]?$/, `the summary does not end at the end of a sentence: "${summary}"`);
  assert.match(text.slice(summary.length), /^\s/, `the summary is cut inside a word or a number, not after a sentence: "…${summary.slice(-30)}"`);
}

// ---------------------------------------------------------------------------------------------
// Criterion: a pure function turns a stored look into its summary: empty gives nothing; a short
// look is returned whole; a long one is cut at a sentence end at or under 200 characters.
// ---------------------------------------------------------------------------------------------

test("summary: an empty look gives nothing", async () => {
  const { lookSummary } = await look;
  assert.equal(lookSummary(""), "");
});

test("summary: a look of only spaces and line breaks gives nothing", async () => {
  const { lookSummary } = await look;
  assert.equal(lookSummary("   \n\t  \n"), "");
});

test("summary: a short look is returned whole (the look the browser test's stand-in agent writes)", async () => {
  const { lookSummary } = await look;
  const text = "Soft daylight under a light overcast sky, natural colours. (Written by the stand-in agent of the browser test.)";
  assert.equal(lookSummary(text), text);
});

test("summary: a short look without a full stop is returned whole", async () => {
  const { lookSummary } = await look;
  const text = "Warm evening light, low sun from the west";
  assert.equal(lookSummary(text), text);
});

test("summary: a look of exactly 200 characters is short, and returned whole", async () => {
  const { lookSummary } = await look;
  const text = "Soft overcast daylight with no hard shadows. Warm red brick, pale limestone sills and dark bronze window frames. Wet paving after a light rain. Bare plane trees along the street, and some parked cars.";
  assert.equal(text.length, 200, "fixture");
  assert.equal(lookSummary(text), text);
});

test("summary: a look of 201 characters is long, and cut at a sentence end at or under 200 characters", async () => {
  const { lookSummary } = await look;
  const text = "Soft overcast daylight with no hard shadows. Warm red brick, pale limestone sills and dark bronze window frames. Wet paving after a light rain. Bare plane trees along the street, and a few parked cars.";
  assert.equal(text.length, 201, "fixture");
  const summary = lookSummary(text);
  assert.notEqual(summary, text, "a look over 200 characters is not returned whole");
  assertCutAtSentenceEnd(text, summary);
});

test("summary: a long look whose second sentence ends past 200 characters is summed up by its first sentence", async () => {
  const { lookSummary } = await look;
  const first = "Low winter sun from the south-west rakes across the brick facade and throws long, soft-edged shadows over the forecourt, the planting beds and the low concrete wall by the entrance.";
  const text = `${first} The sky is a clear, pale blue that deepens towards the top of the frame, with a thin band of haze above the rooftops of the neighbouring houses.`;
  assert.equal(first.length, 181, "fixture");
  assert.ok(text.length > LIMIT, "fixture");
  assert.equal(lookSummary(text), first);
});

test("summary: a decimal point under 200 characters is not a sentence end; the cut is at the last real one", async () => {
  const { lookSummary } = await look;
  // The last "." at or under 200 characters is the one in "1.2 m"; the only sentence end there is after "east.".
  const text = "Even morning light from the east. The entrance has a deep concrete canopy over a recessed glass door, and the grey paving runs in large square slabs up to a low garden wall that is exactly 1.2 m high, with a timber bench in front of it. Brick is a warm, slightly irregular red.";
  assert.equal(text.lastIndexOf(".", LIMIT - 1), text.indexOf("1.2") + 1, "fixture");
  assert.equal(lookSummary(text), "Even morning light from the east.");
});

test("summary: a look of 4 000 characters is cut at a sentence end at or under 200 characters", async () => {
  const { lookSummary } = await look;
  const sentences = [
    "Soft, even daylight under a high overcast sky.",
    "Warm red brick with lighter mortar, slightly weathered at the base.",
    "Pale limestone sills and copings, clean but not new.",
    "Dark bronze window frames, the glass showing the sky and the trees opposite.",
    "Grey concrete paving, damp in the joints after rain.",
    "Plane trees in early spring, the first leaves just out.",
    "A few parked cars along the kerb, in muted colours.",
  ];
  const text = Array.from({ length: 70 }, (_, index) => sentences[index % sentences.length]).join(" ").slice(0, 4000);
  assert.ok(text.length >= 3900, "fixture");
  assertCutAtSentenceEnd(text, lookSummary(text));
});

test("summary: a long look whose first sentence alone passes 200 characters still gives a summary of about 200 characters at most", async () => {
  const { lookSummary } = await look;
  // No sentence ends at or under 200 characters. The issue's design notes: "at most about 200 characters".
  const text = "A soft, even light from a high overcast sky falls on every facade alike, so that no side of the building is in shadow and the colours of the brick, the stone, the timber cladding and the dark window frames read as they are, without glare and without any reflections of the sun in the glass. The rest follows.";
  assert.ok(text.indexOf(". ") > LIMIT, "fixture");
  const summary = lookSummary(text);
  const withoutEllipsis = summary.replace(/\s*(…|\.\.\.)$/, "");
  assert.ok(withoutEllipsis.length > 0, "the summary is not empty");
  assert.ok(withoutEllipsis.length <= LIMIT, `the summary has ${withoutEllipsis.length} characters before its ellipsis, more than ${LIMIT}`);
  assert.ok(text.startsWith(withoutEllipsis), `the summary is not the start of the look: "${summary}"`);
});

// ---------------------------------------------------------------------------------------------
// Scope: the Look tools in the rail are Select and Add a reference photo.
// ---------------------------------------------------------------------------------------------

test("rail: the Look tools are Select and Add a reference photo, in that order", async () => {
  const { phaseTools } = await import("../lib/phases.ts");
  assert.deepEqual(phaseTools("look").map((tool) => tool.name), ["Select", "Add a reference photo"]);
  assert.deepEqual(phaseTools("look").map((tool) => tool.kind), ["mode", "action"]);
});

test("rail: no other phase offers adding reference photos (regression guard: Model gave it up in #57)", async () => {
  const { phaseTools } = await import("../lib/phases.ts");
  for (const phase of ["model", "render", "deliver"] as const) {
    assert.deepEqual(phaseTools(phase).map((tool) => tool.name).filter((name) => /reference/i.test(name)), [], phase);
  }
});
