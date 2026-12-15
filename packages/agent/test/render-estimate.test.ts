// Issue #46 (W8 · Real image prices): the budget check before a render uses an estimate that covers
// what is sent, so it rises with the number of reference images: style references, reference crops
// (samples) and the earlier attempt to correct (fix). The figure is renderEstimateUsd(referenceImages)
// from @renderism/core/estimates (packages/core/test/image-prices.test.ts).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "renderism-render-estimate-"));
process.env.RENDERISM_DATA_DIR = dir;
const core = await import("@renderism/core");
const { renderEstimateUsd } = (await import("@renderism/core/estimates")) as typeof import("@renderism/core/estimates") & {
  renderEstimateUsd: (referenceImages: number) => number;
};
const { budgetGuard, PAID_TOOLS, SYSTEM_PROMPT } = await import("../src/index.ts");
const { projectTools } = await import("../src/tools.ts");
after(() => {
  core.closeDb();
  rmSync(dir, { recursive: true, force: true });
});

const source = "inputs/ab12cd34-front.jpg";
const sample = { from: "renders/a1.png", box: [0, 0, 0.5, 0.5], what: "facade render" };
const fix = { render: "renders/a2.png", problems: "the door is missing" };
/** What the app's budget check expects this render_view call to cost. */
const estimate = (input: Record<string, unknown>) => PAID_TOOLS.render_view!({ source, view_notes: "", ...input });

async function allowed(budgetUsd: number, input: Record<string, unknown>): Promise<boolean> {
  const { id } = core.createProject({ title: "Estimate" });
  core.updateProject(id, { budgetUsd });
  const answer: any = await budgetGuard(id)(
    { hook_event_name: "PreToolUse", tool_name: "mcp__renderism__render_view", tool_input: { source, view_notes: "", ...input }, tool_use_id: "t1", session_id: "s", transcript_path: "", cwd: "" } as any,
    "t1", { signal: new AbortController().signal },
  );
  return answer.hookSpecificOutput?.permissionDecision !== "deny";
}

test("the budget check before a render uses an estimate that rises with the number of reference images, of every kind", () => {
  const cases: [Record<string, unknown>, number][] = [
    [{}, 0],
    [{ style_references: [], samples: [] }, 0],
    [{ style_references: ["inputs/mood.jpg"] }, 1],
    [{ samples: [sample] }, 1],
    [{ fix }, 1],
    [{ style_references: ["inputs/mood.jpg", "inputs/mood-2.jpg"], samples: [sample, sample, sample], fix }, 6],
  ];
  for (const [input, images] of cases) {
    const usd = estimate(input);
    assert.ok(Math.abs(usd - renderEstimateUsd(images)) < 1e-9, `${JSON.stringify(input)}: ${usd}, not the estimate for ${images} reference images`);
  }
});

test("a budget that covers a render without references, but not one with six, lets the first through and refuses the second", async () => {
  const budgetUsd = (renderEstimateUsd(0) + renderEstimateUsd(6)) / 2;
  assert.equal(await allowed(budgetUsd, {}), true);
  assert.equal(await allowed(budgetUsd, { samples: Array(6).fill(sample) }), false);
});

test("what the assistant is told a render costs covers the inputs: no figure below the estimate without references", () => {
  const { id } = core.createProject({ title: "Description" });
  const { description } = projectTools(id, new AbortController().signal).render_view;
  const instructions = SYSTEM_PROMPT.split("\n").filter((line) => /render_view: |renders are paid/.test(line)).join("\n");
  const lowest = Number(renderEstimateUsd(0).toFixed(2));
  assert.match(description, /\$\d/, "the tool's description says what a render costs");
  for (const text of [description, instructions]) {
    for (const [, figure] of text.matchAll(/\$(\d+\.\d+)/g)) assert.ok(Number(figure) >= lowest, `$${figure} is below $${lowest}`);
  }
});
