import type Database from "better-sqlite3";
import { z } from "zod";
import { imageUsageCost } from "../image-cost.ts";
import { IMAGE_PRICES } from "../image-prices.ts";

const ledgerRow = z.object({ id: z.string(), amount_usd: z.number(), meta: z.string() });
const imageMeta = z.looseObject({ model: z.string().refine((model) => Object.hasOwn(IMAGE_PRICES, model)), usage: z.unknown() });

function readMeta(json: string) {
  try {
    return imageMeta.safeParse(JSON.parse(json)).data;
  } catch {
    return undefined; // not JSON: the row cannot be priced
  }
}

/**
 * Migration (issue #46): image calls were recorded at a fixed guess beside their token counts. The
 * rows that hold readable counts get the cost worked out from them, with the figure they held kept
 * as `earlierUsd`. All others stay as they are.
 */
export function correctImageCosts(raw: Database.Database): void {
  const update = raw.prepare("UPDATE cost_ledger SET amount_usd = ?, meta = ? WHERE id = ?");
  const rows = z.array(ledgerRow).parse(raw.prepare("SELECT id, amount_usd, meta FROM cost_ledger WHERE provider = 'gemini'").all());
  for (const row of rows) {
    const meta = readMeta(row.meta);
    const usd = meta ? imageUsageCost(meta.model, meta.usage) : null;
    if (!meta || !usd) continue;
    const { estimated: _estimated, ...kept } = meta;
    update.run(usd, JSON.stringify({ ...kept, earlierUsd: row.amount_usd }), row.id);
  }
}
