// Text for the blocks the app writes into a turn (<project_state> and the like).
import { estimateRequest } from "@renderism/core";

/**
 * A value from outside (a view's file name is the name the user's file had) as one line of plain
 * text: angle brackets become look-alikes, and control characters and line separators spaces, so a name cannot close
 * the block, open another or start a new line in it.
 */
export const asText = (value: string) => value.replace(/</g, "‹").replace(/>/g, "›").replace(/[\p{Cc}\u2028\u2029]/gu, " ");

/** The app's estimate for a request that renders this many views, the assistant's work and the images together. */
export function estimateRange(views: number): string {
  const { lowUsd, highUsd } = estimateRequest(views);
  return `$${lowUsd.toFixed(2)} to $${highUsd.toFixed(2)}`;
}
