// How the page writes what was spent and what the next step will cost. The figures come from the cost
// ledger through @renderism/core; nothing is worked out here.
import type { RequestEstimate, Spent } from "@renderism/core";
import { count, money } from "./client.ts";

const isSpent = (value: unknown): value is Spent =>
  typeof value === "object" && value !== null &&
  ["assistantUsd", "images", "imagesUsd", "totalUsd", "estimatedUsd"].every((key) => typeof Reflect.get(value, key) === "number");

/**
 * The line under a reply, from the data of the message that closes its turn: what the assistant and
 * the images cost, and the total. A turn closed before images were recorded with it has only the
 * assistant's cost. Null when there is no cost to show.
 */
export function replyCostLine(data: Record<string, unknown>): string | null {
  const { cost, costUsd } = data;
  if (isSpent(cost)) {
    if (cost.totalUsd === 0) return null;
    const images = cost.images === 0 ? "no new images" : `${count(cost.images, "image", "images")} ${money(cost.imagesUsd)}`;
    return `Cost ${money(cost.totalUsd)}: assistant ${money(cost.assistantUsd)}, ${images}${cost.estimatedUsd > 0 ? " (partly an estimate)" : ""}`;
  }
  return typeof costUsd === "number" && costUsd > 0 ? `Assistant ${money(costUsd)}, without images` : null;
}

/** The price said before a run: both ends of the estimate, or one figure when they read the same. */
export function estimateRange({ lowUsd, highUsd }: Pick<RequestEstimate, "lowUsd" | "highUsd">): string {
  const [low, high] = [money(lowUsd), money(highUsd)];
  return low === high ? low : `${low} to ${high}`;
}

/** Where an estimate comes from, to end a sentence about it. */
export const estimateBasis = ({ basis }: Pick<RequestEstimate, "basis">, views: number): string =>
  basis === "history" ? `from what your earlier requests for ${count(views, "view", "views")} cost` : "a rough figure until there are enough earlier requests to go by";
