// Issue #5 (G5 · Benchmark runner), owner's decision after review (2026-12-13): the cost question shows the most a
// run can cost, next to the estimate, so the yes covers the real maximum. Per agent run that is the agent's per-turn
// cap (TURN_CAP_USD) plus the project's image budget (the default budget of a new project), times runs and repeats.
// In render mode the number of renders is fixed, so the maximum equals the estimate.
// Nothing runs: every question is answered no. The owner's folder is a temporary stand-in for evals/local.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { NOW, isolate, ownerFolder, repoRoot, stubImageModel, solid, tempDir } from "./helpers.ts";

isolate("renderism-cost-maximum-");
const local = tempDir("renderism-evals-local-");
process.env.RENDERISM_EVALS_LOCAL = local;
ownerFolder(local);

const core = await import("@renderism/core");
const { TURN_CAP_USD } = await import(join(repoRoot, "packages/agent/src/session.ts"));
const { ESTIMATED_PRICE_USD, WORKING_SIZE } = await import(join(repoRoot, "packages/render/src/index.ts"));
const DEFAULT_BUDGET_USD: number = core.createProject({ title: "Default budget" }).budgetUsd;
const PER_AGENT_RUN: number = TURN_CAP_USD + DEFAULT_BUDGET_USD;

/** Asks the cost question and answers no; returns the question as shown. */
async function question(argv: string[]) {
  const { parseRunArgs, runBenchmark } = await import("../run.ts");
  const questions: string[] = [];
  const { generate, calls } = stubImageModel((call) => solid(call, "#808080"));
  const agentRuns: string[] = [];
  await runBenchmark(parseRunArgs(argv), {
    generate,
    runAgent: async (projectId: string) => { agentRuns.push(projectId); },
    confirm: async (q: string) => { questions.push(q); return false; },
    log: () => {}, now: NOW, resultsDir: tempDir("renderism-results-"),
  });
  assert.equal(questions.length, 1, "the cost question was asked once");
  assert.equal(calls.length + agentRuns.length, 0, "something ran without a yes");
  return questions[0]!;
}

const dollars = (amount: number) => new RegExp(`\\$${amount.toFixed(2).replace(".", "\\.")}(?!\\d)|\\$${Math.round(amount)}(?![.\\d])`);
const amountsIn = (text: string) => [...text.matchAll(/\$(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));

test("cost question: an agent run shows its maximum, the per-turn cap plus the project's image budget", async () => {
  assert.equal(PER_AGENT_RUN, 28, "TURN_CAP_USD $3 plus the default budget $25");
  const text = await question(["--agent", "--views", "sample-street-side"]);
  assert.match(text, dollars(PER_AGENT_RUN), `"${text}" does not show the maximum of $${PER_AGENT_RUN}`);
  assert.match(text, /\$1\.2\d(?!\d)/, `"${text}" does not show the estimate next to it`);
});

test("cost question: the agent maximum is multiplied by the repeats", async () => {
  const text = await question(["--agent", "--views", "sample-street-side", "--repeat", "2"]);
  assert.match(text, dollars(2 * PER_AGENT_RUN), `"${text}" does not show the maximum of two agent runs`);
});

test("cost question: the agent maximum is multiplied by the agent runs, one per fixture", async () => {
  const text = await question(["--agent", "--views", "sample-street-side,owner-street"]);
  assert.match(text, dollars(2 * PER_AGENT_RUN), `"${text}" does not show the maximum of two agent runs`);
});

test("regression guard: in render mode the cost question shows no maximum above the estimate", async () => {
  const text = await question(["--views", "sample-street-side,sample-from-above"]);
  const estimate = Number((2 * ESTIMATED_PRICE_USD[WORKING_SIZE]).toFixed(2));
  const amounts = amountsIn(text);
  assert.ok(amounts.includes(estimate), `"${text}" does not show the estimate of $${estimate}`);
  assert.ok(amounts.every((amount) => amount <= estimate), `"${text}" shows an amount above the estimate of two renders`);
});
