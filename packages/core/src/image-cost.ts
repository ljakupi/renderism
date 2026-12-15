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

const counted = z.number().positive();
const countedByModality = z.array(z.unknown()).refine((list) => list.some((entry) => z.object({ tokens: counted }).safeParse(entry).success));

/**
 * Whether any token count of an image call is above zero, also when the usage as a whole cannot be
 * read: the call was billed, even if its cost cannot be worked out.
 */
export function showsBilledTokens(usage: unknown): boolean {
  if (typeof usage !== "object" || usage === null) return false;
  return Object.entries(usage).some(([name, value]) =>
    (name.endsWith("_tokens") && counted.safeParse(value).success) || (name.endsWith("_tokens_by_modality") && countedByModality.safeParse(value).success));
}
