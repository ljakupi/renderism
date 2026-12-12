---
paths:
  - "**/*.ts"
  - "**/*.tsx"
---

# TypeScript in this repository

The compiler settings in `tsconfig.base.json` are strict on purpose (`strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`). Work with them, not around them.

## Types
- No `any` in new code. Where a value comes from outside (request body, database JSON column, model output, a file), parse it with `zod` at the boundary and use the inferred type from there on. Existing `any` (the Agent SDK's usage objects in `packages/agent/src/session.ts`) is not a licence for more.
- No non-null assertion (`!`) unless the line above it proves the value exists. Prefer a check that throws a message someone can act on.
- No `enum`, no `namespace`, no parameter properties: Node runs these files directly by stripping types, so only erasable syntax works.
- `import type` for types. Relative imports carry the `.ts` extension in packages; the web app uses the `@/` alias.
- Export the type next to the function that produces it. Derive types from `zod` schemas and Drizzle tables (`$inferSelect`) rather than writing them twice.

## Shape of the code
- Small modules with one job. A file past about 300 lines is asking to be split by responsibility, not by line count.
- Pure functions for anything that decides or computes (request text, cost, comparisons, grouping); side effects (database, files, network, model calls) at the edges, so the deciding part is testable without them.
- No new dependency without a reason written in the pull request. Prefer the platform and what is already installed (`sharp`, `zod`, `drizzle-orm`, `node:test`). Pin third-party code that parses untrusted files and read it before adding it.
- Errors are for the reader: say what was wrong and what to do. An error the agent will see must let it correct its next call; an error the user will see must be in plain words.
- Comments explain why, or what is not obvious from the code (a threshold's origin, a trap). No comments that restate the code, no commented-out code, no notes about the change being made.
- Names say what a thing is in the product's terms (`view`, `render`, `brief`, `reference crop`), the same word everywhere.

## Async and resources
- Every long call takes an `AbortSignal` where the caller can cancel (agent turn, render job) and honours it.
- No unhandled promises. `await` it, return it, or attach a handler that reports.
- Sizes and limits from outside are checked before work starts (upload size, archive entries, crop boxes).
- Paths from a request, the agent or an archive are resolved with `resolveInProject` (or an equivalent check) so they cannot leave the project folder.

## Before calling it done
- `corepack pnpm typecheck` and `corepack pnpm test` pass. There are no checks on GitHub; this is the gate.
- New behaviour has a test that fails without the change.
