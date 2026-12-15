import { z } from "zod";
import { IMAGE_PRICES, tokensUsd } from "./image-prices.ts";

const tokens = z.number().int().nonnegative();
/** The token counts of one image call, as the API returns them and the ledger stores them. */
const imageUsage = z.object({
  total_input_tokens: tokens,
  total_thought_tokens: tokens,
  /** Without the thinking. */
  total_output_tokens: tokens,
  output_tokens_by_modality: z.array(z.object({ modality: z.string(), tokens })).optional(),
});

const hasPrice = (model: string): model is keyof typeof IMAGE_PRICES => Object.hasOwn(IMAGE_PRICES, model);

/**
 * What one call to an image model cost in USD, from its token counts; null when they are missing
 * or cannot be read. Output that is not listed as another modality is charged as image, the dearer
 * price. Throws for a model without a price.
 */
export function imageUsageCost(model: string, usage: unknown): number | null {
  if (!hasPrice(model)) {
    throw new Error(`There is no price for the image model "${model}". Add its list prices to IMAGE_PRICES in packages/core/src/image-prices.ts.`);
  }
  const parsed = imageUsage.safeParse(usage);
  if (!parsed.success) return null;
  const { total_input_tokens: input, total_thought_tokens: thinking, total_output_tokens: output, output_tokens_by_modality: byModality = [] } = parsed.data;
  const text = byModality.filter((entry) => entry.modality !== "image").reduce((sum, entry) => sum + entry.tokens, 0);
  if (text > output) return null;
  return tokensUsd(model, { input, outputText: thinking + text, outputImage: output - text });
}
