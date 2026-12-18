# Contracts

The JSON Schemas in this folder are generated from the zod schemas of the TypeScript packages (`scene/` from `packages/scene/src/schema.ts`, `worker/` from `packages/physical/src/schema.ts`) by `corepack pnpm contracts`, for the workers written in other languages. Never edit them by hand: change the zod schema, run the command and commit the result; a test fails when a committed file differs from what the command writes.
