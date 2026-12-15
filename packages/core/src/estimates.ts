/** Round cost figures shown before money is spent. Kept free of Node imports so the browser can use them. */
import { IMAGE_MODEL, tokensUsd } from "./image-prices.ts";

/**
 * About what the agent's work on one view costs: the brief, the render and its checks, the image
 * included ($1.20 for two views). The benchmark runner and the app's "Create renders" both state it.
 * An estimate until #21 and #27 have measured it.
 */
export const AGENT_USD_PER_VIEW = 0.6;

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

/** The estimate of a render without references: what the page states before a render is started. */
export const PRICE_RENDER_USD = renderEstimateUsd(0);
