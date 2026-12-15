/**
 * List prices of the image models, in USD per million tokens. The only copy.
 * Source: https://ai.google.dev/gemini-api/docs/pricing (it redirects to
 * https://aistudio.google.com/docs/pricing), standard paid tier, read on 2026-12-15. The page
 * gives no price for cached input, so it counts as input. Kept free of Node imports so the
 * browser can use the estimates made from it.
 */
export const IMAGE_PRICES = {
  "gemini-nano-banana-3": { input: 1.5, outputText: 7.5, outputImage: 30 },
} as const;

/** The image model the app uses; it has to be one with a price. */
export const IMAGE_MODEL = "gemini-nano-banana-3" satisfies keyof typeof IMAGE_PRICES;

/** Tokens of one call by what they are charged as; `outputText` includes the thinking. */
export type ImageTokens = { input: number; outputText: number; outputImage: number };

export function tokensUsd(model: keyof typeof IMAGE_PRICES, tokens: ImageTokens): number {
  const price = IMAGE_PRICES[model];
  return (tokens.input * price.input + tokens.outputText * price.outputText + tokens.outputImage * price.outputImage) / 1e6;
}
