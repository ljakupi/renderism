// Issue #56: the brand rule changes with the shell. The layout section of .claude/rules/brand.md
// must place the views panel on the left, beside the tool rail, and nowhere still on the right
// (criterion: "nothing in them still places the views panel on the right"). The rest of the
// wording, and the picture on /brand, are judged in review.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const brand = readFileSync(new URL("../../../.claude/rules/brand.md", import.meta.url), "utf8");
const layout = brand.split(/^## /m).find((section) => section.startsWith("Layout of a project screen")) ?? "";
/** Sentences (or clauses) of the layout section that talk about the panel listing the views. */
const viewsPanelLines = layout.split(/[.;\n]/).filter((sentence) => /views panel|list of views|panel of views/i.test(sentence));

test("regression guard: brand.md keeps its section on the layout of a project screen", () => {
  assert.ok(layout.length > 0, 'brand.md should keep its "## Layout of a project screen" section');
});

test("brand.md places the views panel on the left, and nowhere on the right", () => {
  assert.ok(viewsPanelLines.length > 0, "the layout section should describe the views panel");
  assert.deepEqual(viewsPanelLines.filter((line) => /\bright\b/i.test(line)), [], "these sentences still place the views panel on the right");
  assert.ok(viewsPanelLines.some((line) => /\bleft\b/i.test(line)), `the views panel should be described on the left:\n${viewsPanelLines.join("\n")}`);
});

test("brand.md describes the running indicator in the top bar", () => {
  assert.match(layout, /running/i, "the layout section should describe the indicator of what is running");
});
