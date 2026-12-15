// Compares the recorded cost of three real agent turns with the SDK's own figures (about $0.20, never meant to pass $0.50):
//   node --env-file-if-exists=../../.env.local scripts/check-cost.ts
// Exits with 1 when a turn is more than 2 % off, has no figure to compare, or did not do what it was meant to measure.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { costSummary, createProject, db, listMessages, resolveInProject, schema, updateProject } from "@renderism/core";
import { z } from "zod";
import { startAgentTurn, stopAgentTurn } from "../src/index.ts";

const LIMIT_USD = 0.5;
// A turn is stopped once it has spent what is left of the budget, which is only known when a reply
// ends. The last reply may go over, so the budget leaves room below the limit for one whole reply:
// 6,000 output tokens are $0.12, and the conversation so far is a few cents to send.
const BUDGET_USD = 0.28;
const MAX_REPLY_TOKENS = 6000;
const TURN_TIMEOUT_MS = 4 * 60_000;
const MAX_GAP_SHARE = 0.02;
// A word is at least one token, so 500 words are at least the 500 tokens the third turn needs.
const LONG_REPLY_WORDS = 500;

const TURNS = [
  { name: "first turn", message: "Reply with the single word: ready. Do not use any tool." },
  { name: "resumed", message: "In one sentence and without any tool: what does a render brief hold?" },
  {
    name: "resumed, tool and long reply",
    message: "Call report_progress once with the message \"Writing\". Use no other tool. Then write about 700 words, as plain paragraphs, on how daylight changes the look of a brick facade through the day.",
  },
];

const turnMeta = z.object({ sdkTurnUsd: z.number().optional() });
const toolLine = z.object({ tool: z.string().optional(), ok: z.boolean().optional() });

const dataFolder = mkdtempSync(join(tmpdir(), "renderism-check-cost-"));
process.env.RENDERISM_DATA_DIR = dataFolder;
process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(MAX_REPLY_TOKENS);
// Only the agent's own cost is measured: without this key no image can be made.
delete process.env.GEMINI_API_KEY;

/** The turn's ledger row: what was recorded, and the SDK's increase when it is known. */
function ledgerRow(projectId: string, turnIndex: number) {
  const row = db().select().from(schema.costLedger).all()
    .filter((entry) => entry.projectId === projectId && entry.kind === "agent_turn")
    .sort((a, b) => a.createdAt - b.createdAt)[turnIndex];
  if (!row) throw new Error("The turn left no row in the cost ledger, so there is nothing to compare.");
  return { recordedUsd: row.amountUsd, sdkTurnUsd: turnMeta.parse(JSON.parse(row.meta)).sdkTurnUsd };
}

async function runTurn(projectId: string, message: string) {
  const before = listMessages(projectId).length;
  const timer = setTimeout(() => stopAgentTurn(projectId), TURN_TIMEOUT_MS);
  try {
    await startAgentTurn(projectId, message).done;
  } finally {
    clearTimeout(timer);
  }
  const added = listMessages(projectId).slice(before);
  const error = added.find((entry) => entry.kind === "error");
  if (error) throw new Error(`The turn failed: ${JSON.stringify(error.data)}`);
  const reply = added.filter((entry) => entry.role === "assistant" && entry.kind === "text").map((entry) => String(entry.data.text)).join("\n");
  return { words: reply.split(/\s+/).filter(Boolean).length };
}

function toolWasCalled(projectId: string): boolean {
  let log: string;
  try {
    log = readFileSync(resolveInProject(projectId, "logs/agent-tools.jsonl"), "utf8");
  } catch {
    return false; // the log is made by the first tool call
  }
  return log.split("\n").filter(Boolean).map((line) => toolLine.parse(JSON.parse(line))).some((line) => line.tool && line.ok);
}

/** Runs the three turns and prints a table. Returns what keeps the check from passing. */
async function check(): Promise<string[]> {
  const projectId = createProject({ title: "Cost check" }).id;
  updateProject(projectId, { budgetUsd: BUDGET_USD });
  const problems: string[] = [];
  console.log("| Turn | Recorded | SDK's increase | Gap | Recorded / SDK | Words in the reply |\n|---|---|---|---|---|---|");
  for (const [index, { name, message }] of TURNS.entries()) {
    const { words } = await runTurn(projectId, message);
    const { recordedUsd, sdkTurnUsd } = ledgerRow(projectId, index);
    if (!sdkTurnUsd) {
      console.log(`| ${index + 1}, ${name} | $${recordedUsd.toFixed(4)} | not known | | | ${words} |`);
      problems.push(`Turn ${index + 1} ended without a figure from the SDK (stopped at the spending or time limit, or failed).`);
      break;
    }
    const gap = Math.abs(recordedUsd - sdkTurnUsd) / sdkTurnUsd;
    console.log(`| ${index + 1}, ${name} | $${recordedUsd.toFixed(4)} | $${sdkTurnUsd.toFixed(4)} | ${(gap * 100).toFixed(2)} % | ${(recordedUsd / sdkTurnUsd).toFixed(4)} | ${words} |`);
    if (gap > MAX_GAP_SHARE) problems.push(`Turn ${index + 1} is ${(gap * 100).toFixed(2)} % off.`);
    if (index === TURNS.length - 1) {
      if (!toolWasCalled(projectId)) problems.push("The last turn called no tool.");
      if (words < LONG_REPLY_WORDS) problems.push(`The last reply has ${words} words; ${LONG_REPLY_WORDS} are needed to be sure of 500 tokens.`);
    }
  }
  console.log(`\nSpent: $${costSummary(projectId).spentUsd.toFixed(4)}`);
  console.log("The first turn's recorded cost is never below the SDK's figure (session.ts takes the larger), so only the resumed turns show an undercount.");
  return problems;
}

console.log(`Three real agent turns, about $0.20. They are stopped at $${BUDGET_USD.toFixed(2)}, which keeps the run under $${LIMIT_USD.toFixed(2)}.\n`);
let problems: string[];
try {
  problems = await check();
} catch (error) {
  problems = [error instanceof Error ? error.message : String(error)];
}
if (problems.length) {
  console.error(`\nNot passed:\n- ${problems.join("\n- ")}\nThe ledger and the log are kept in ${dataFolder}.`);
} else {
  console.log("\nEvery turn is within 2 %.");
  rmSync(dataFolder, { recursive: true, force: true });
}
process.exit(problems.length ? 1 : 0);
