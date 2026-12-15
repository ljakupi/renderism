import { appendFileSync } from "node:fs";
import { ensureProjectDirs, resolveInProject } from "@renderism/core";

/** A gap between our figure and the SDK's is reported when it is above both: below them it is rounding, not a miscount. */
const MAX_GAP_SHARE = 0.02;
const MAX_GAP_USD = 0.01;

/**
 * What the SDK says a turn cost: the increase of the conversation's running total (`total_cost_usd`)
 * since the turn before. `previousTotalUsd` is 0 for a new conversation and undefined when the turn
 * before left no total. Undefined when the increase cannot be known: the SDK reports zero for a run
 * that failed, and a total that went down does not continue the one before.
 */
export function sdkTurnCost(totalUsd: number | undefined, previousTotalUsd: number | undefined): number | undefined {
  if (!totalUsd || previousTotalUsd === undefined || totalUsd < previousTotalUsd) return undefined;
  return totalUsd - previousTotalUsd;
}

/** A sentence saying that the two figures of a turn differ by more than is allowed, or undefined when they agree. */
export function costWarning(recordedUsd: number, sdkTurnUsd: number): string | undefined {
  const gapUsd = Math.abs(recordedUsd - sdkTurnUsd);
  if (gapUsd <= MAX_GAP_USD || gapUsd <= MAX_GAP_SHARE * sdkTurnUsd) return undefined;
  return `The recorded cost of this turn ($${recordedUsd.toFixed(4)}) is $${gapUsd.toFixed(4)} ${recordedUsd > sdkTurnUsd ? "above" : "below"} the SDK's figure ($${sdkTurnUsd.toFixed(4)}). ` +
    "The same factor on every turn points to the prices in usage-cost.ts, a varying one to the token counting.";
}

/** Append a warning to the project's log when a turn's recorded cost and the SDK's figure differ. */
export function logCostGap(projectId: string, recordedUsd: number, sdkTurnUsd: number) {
  const warning = costWarning(recordedUsd, sdkTurnUsd);
  if (!warning) return;
  try {
    ensureProjectDirs(projectId);
    const entry = { at: new Date().toISOString(), warning, recordedUsd, sdkTurnUsd };
    appendFileSync(resolveInProject(projectId, "logs/agent-tools.jsonl"), JSON.stringify(entry) + "\n");
  } catch (error) {
    // The turn is done and paid for, and both figures are in the ledger: a log that cannot be written must not fail it.
    console.error(`The cost warning of project ${projectId} could not be written to its log. ${warning}`, error);
  }
}
