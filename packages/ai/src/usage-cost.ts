// What the assistant's model costs, from the token counts the service reports. A turn's cost is
// worked out from its own token usage: on a resumed conversation the SDK's total_cost_usd is the
// running total of the whole conversation, not of the turn (measured: three turns reported 0.42,
// 0.66, 0.70 for a real spend of 0.42, 0.23, 0.04).

/** USD per million tokens for claude-opus-5-5. */
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite5m: 5, cacheWrite1h: 8 };

/**
 * What one check is expected to cost: about 15,000 tokens in (twelve pictures of up to 1,036 tokens
 * and the text) and 4,000 out, thinking included, at list prices $0.14. The tokens out are a guess
 * until evals/check-cases.ts has been run.
 */
export const CHECK_ESTIMATE_USD = 0.15;

/**
 * The token counts of one model request, as the service reports them. Every field may be left out
 * or null: a report sent when a reply starts has no output count yet.
 */
export type TokenUsage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  /** How the cache writes split by lifetime, when the service says. */
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
};

const COUNTS = ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"] as const;

/**
 * Combine two usage reports of the same API message. Later reports repeat or extend earlier
 * ones (counts only grow), and a report may leave fields out, so each count keeps its largest value.
 * The result has the fields of both reports, so what the caller knew of either is kept in its type.
 */
export function mergeUsage<N extends TokenUsage>(previous: undefined, next: N): N;
export function mergeUsage<P extends TokenUsage, N extends TokenUsage>(previous: P, next: N): P & N;
export function mergeUsage<P extends TokenUsage, N extends TokenUsage>(previous: P | undefined, next: N): N | (P & N);
export function mergeUsage(previous: TokenUsage | undefined, next: TokenUsage): TokenUsage {
  if (!previous) return next;
  const merged: TokenUsage = { ...previous, ...next };
  for (const key of COUNTS) merged[key] = Math.max(previous[key] ?? 0, next[key] ?? 0);
  merged.cache_creation = next.cache_creation ?? previous.cache_creation;
  return merged;
}

/** Cost in USD of the model requests whose usage records are given. */
export function usageCost(usages: Iterable<TokenUsage>): number {
  let usd = 0;
  for (const u of usages) {
    // Cache writes cost more with the one-hour lifetime; without the breakdown assume five minutes.
    const write1h = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
    const write5m = u.cache_creation?.ephemeral_5m_input_tokens ?? Math.max(0, (u.cache_creation_input_tokens ?? 0) - write1h);
    usd += ((u.input_tokens ?? 0) * PRICE.input + (u.output_tokens ?? 0) * PRICE.output +
      (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead + write5m * PRICE.cacheWrite5m + write1h * PRICE.cacheWrite1h) / 1e6;
  }
  return usd;
}
