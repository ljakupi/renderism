// Issue #113 (W23 · Spending overview): what the next step is said to cost, from this installation's own
// history. A file of its own, with its own data folder, because the history is that of every project.
//
// The contract, in @renderism/core (requests and views are recorded as in spending.test.ts):
//   estimateRequest(views) -> { lowUsd, usd, highUsd, basis: "history" | "fixed" }
//       usd is the median of the finished requests, of every project, that made images of exactly that
//       many different views, once there are five; until then views * AGENT_USD_PER_VIEW.
//       Views are told apart by their image within a request. A request that is running, or was cut short
//       (meta.stopped), is not part of the history.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-spending-estimate-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("../src/index.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

/** Equal to the hundredth of a cent. */
const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 0.00005, `${what}: ${actual}, not ${expected}`);
const IMAGE_USD = 0.05;
const image = (projectId: string, turnId: string, view: string) =>
  core.addCost(projectId, { provider: "gemini", kind: "render", amountUsd: IMAGE_USD, turnId, view });

/**
 * A finished request in a project of its own that rendered `views` different views, at `totalUsd`.
 * Each test below uses a number of views no other does: the history is the installation's.
 */
function pastRequest(views: number, totalUsd: number, meta: Record<string, unknown> = { subtype: "success" }) {
  const { id } = core.createProject({ title: "Past work" });
  const turnId = core.addMessage({ projectId: id, role: "user", kind: "text", data: { text: "Render my views" } }).id;
  for (let i = 0; i < views; i++) image(id, turnId, `inputs/view-${i}.png`);
  core.addCost(id, { provider: "anthropic", kind: "agent_turn", amountUsd: totalUsd - views * IMAGE_USD, turnId, meta });
  return { id, turnId };
}

test("the estimate is the fixed figure with four similar requests, and the median of the history with five", () => {
  for (const usd of [2, 9, 3, 2.5]) pastRequest(2, usd);
  const fixed = core.estimateRequest(2);
  assert.equal(fixed.basis, "fixed");
  near(fixed.usd, 2 * core.AGENT_USD_PER_VIEW, "the fixed figure");

  pastRequest(2, 4);
  const history = core.estimateRequest(2);
  assert.equal(history.basis, "history");
  near(history.usd, 3, "the median, the assistant's work and the images together");
});

test("with an even number of similar requests the median lies midway between the two in the middle", () => {
  for (const usd of [1, 2, 3, 4, 20, 30]) pastRequest(4, usd);
  near(core.estimateRequest(4).usd, 3.5, "the median");
});

test("a project with three views is not estimated as one with one", () => {
  for (const usd of [0.7, 0.8, 0.9, 1, 1.1]) pastRequest(1, usd);
  near(core.estimateRequest(1).usd, 0.9, "one view, from its history");
  const three = core.estimateRequest(3);
  assert.equal(three.basis, "fixed", "requests about one view are no history for three");
  near(three.usd, 3 * core.AGENT_USD_PER_VIEW, "three views");
  for (const usd of [2.1, 2.2, 2.3, 2.4, 2.5]) pastRequest(3, usd);
  near(core.estimateRequest(3).usd, 2.3, "three views, from their own history");
  near(core.estimateRequest(1).usd, 0.9, "one view, still from its own");
});

test("a second image of the same view does not make a request one about more views", () => {
  for (const usd of [3, 3, 3, 3, 3]) {
    const { id, turnId } = pastRequest(5, usd);
    image(id, turnId, "inputs/view-0.png");
  }
  assert.equal(core.estimateRequest(6).basis, "fixed");
  near(core.estimateRequest(5).usd, 3.05, "five views, the corrected one counted once");
});

test("requests that were stopped are no history: they cost less than the work they were asked for", () => {
  for (const usd of [1, 1, 1, 1]) pastRequest(8, usd);
  pastRequest(8, 1, { stopped: true });
  assert.equal(core.estimateRequest(8).basis, "fixed");
});

test("the estimate is a range around its middle figure, from the history and from the fixed figure", () => {
  for (const usd of [4, 5, 6, 7, 8]) pastRequest(9, usd);
  for (const views of [9, 10]) {
    const { lowUsd, usd, highUsd, basis } = core.estimateRequest(views);
    assert.equal(basis, views === 9 ? "history" : "fixed");
    assert.ok(0 < lowUsd && lowUsd < usd && usd < highUsd, `${views} views: ${lowUsd} to ${highUsd} around ${usd}`);
  }
});
