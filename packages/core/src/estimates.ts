/** Round cost figures shown before money is spent. Kept free of Node imports so the browser can use them. */
import { IMAGE_MODEL, tokensUsd } from "./image-prices.ts";

/**
 * About what the agent's work on one view costs: the brief, the render and its checks, the image
 * included ($1.20 for two views). The benchmark runner states it, and the app until this installation
 * has a history of its own (`estimateFrom`).
 * An estimate until #21 and #27 have measured it.
 */
export const AGENT_USD_PER_VIEW = 0.6;

/** Most one chat turn may spend on the assistant's work, its checks of renders included, on top of the project budget check. */
export const TURN_CAP_USD = 3;

/**
 * About what one 4K version of a render costs. The only copy: the server checks the budget with it
 * (ESTIMATED_PRICE_USD in packages/render) and charges it when the image model returned no token
 * counts, the 4K question of "Download all" totals it, and the page states it.
 */
export const PRICE_4K_USD = 0.11;

/** An image sent to the image model is this many input tokens, and a picture at working size this many output tokens. */
const IMAGE_TOKENS = 1120;
/**
 * The text and the thinking of one render: the request of a measured render was 1,776 tokens of
 * text, and the measured renders thought for 1,218 and 1,628 tokens (2026-12-13). Rounded towards
 * the larger, so that the budget check rather asks for a little too much than too little.
 */
const TEXT_TOKENS = 1800;
const THINKING_TOKENS = 1600;

/**
 * What one render at working size is expected to cost, with `referenceImages` images sent besides
 * the source view (style references, reference crops, the attempt to correct). The budget check
 * uses it, and the ledger when the image model returned no token counts.
 */
export function renderEstimateUsd(referenceImages: number): number {
  return tokensUsd(IMAGE_MODEL, {
    input: TEXT_TOKENS + (1 + referenceImages) * IMAGE_TOKENS, outputText: THINKING_TOKENS, outputImage: IMAGE_TOKENS,
  });
}

/** The estimate of a render without references, as the assistant is told it. */
export const PRICE_RENDER_USD = renderEstimateUsd(0);

/** What a request of the user is expected to cost, the assistant's work and the images together. */
export type RequestEstimate = {
  lowUsd: number;
  /** The middle figure. */
  usd: number;
  highUsd: number;
  /** Worked out from earlier requests about as many views, or the fixed figure until there are enough of them. */
  basis: "history" | "fixed";
};

/** The estimates this installation's own requests give, by the number of views they rendered (`requestHistory`). */
export type RequestHistory = Record<number, RequestEstimate>;

/** The fixed figure was never measured, so its range is wide: from half to twice. */
const FIXED_RANGE = { low: 0.5, high: 2 };

/**
 * What a request that renders `views` views is expected to cost: from the history when it holds
 * enough requests about as many views, until then from the fixed figure per view. The server and
 * the page both estimate with this.
 */
export function estimateFrom(history: RequestHistory, views: number): RequestEstimate {
  const usd = views * AGENT_USD_PER_VIEW;
  return history[views] ?? { lowUsd: usd * FIXED_RANGE.low, usd, highUsd: usd * FIXED_RANGE.high, basis: "fixed" };
}

/** What rendering `views` views again with another sun is expected to cost: the estimate for one view, times the views. */
export function newSunEstimate(history: RequestHistory, views: number): RequestEstimate {
  const { lowUsd, usd, highUsd, basis } = estimateFrom(history, 1);
  return { lowUsd: lowUsd * views, usd: usd * views, highUsd: highUsd * views, basis };
}

/**
 * The most that working out the sides of the building may cost, in whole cents. Not measured on its own:
 * it is a part of what rendering the views takes, and a turn never spends more than its cap. The button
 * states it, and the turn it starts is paused at it.
 */
export function findSidesLimit(history: RequestHistory, views: number): number {
  return Math.round(Math.min(estimateFrom(history, views).highUsd, TURN_CAP_USD) * 100) / 100;
}
