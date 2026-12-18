// Writes the JSON Schemas in contracts/ from the zod schemas, for the workers in other languages.
// `corepack pnpm contracts` runs it; a test fails when a committed file differs from what it generates.
// Later issues add their schemas to CONTRACTS.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { renderRecordSchema, workerLineSchema } from "../../physical/src/schema.ts";
import { importRecordSchema, sceneSchema } from "../src/schema.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** Each contract file, by its path from the repository root. */
const CONTRACTS: Record<string, z.ZodType> = {
  "contracts/scene/scene.schema.json": sceneSchema,
  "contracts/scene/import.schema.json": importRecordSchema,
  "contracts/worker/mitsuba-request.schema.json": workerLineSchema,
  "contracts/worker/mitsuba-result.schema.json": renderRecordSchema,
};

/** The text of every contract file, by its path from the repository root. */
export function generateContracts(): Record<string, string> {
  return Object.fromEntries(Object.entries(CONTRACTS).map(([file, schema]) => [file, `${JSON.stringify(z.toJSONSchema(schema), null, 2)}\n`]));
}

if (import.meta.main) {
  for (const [file, text] of Object.entries(generateContracts())) {
    const path = join(ROOT, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    console.log(`wrote ${file}`);
  }
}
