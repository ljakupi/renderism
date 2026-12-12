---
paths:
  - "packages/core/**"
---

# Database and stored data

- SQLite through `better-sqlite3` and Drizzle. The schema is in `packages/core/src/db/schema.ts`; migrations are the `MIGRATIONS` array in `packages/core/src/db/client.ts`, applied in order and tracked with `PRAGMA user_version`.
- **A migration is only ever appended.** Never edit or reorder an entry that has been committed: existing databases have already run it. Use the `add-migration` skill.
- Two branches that each append a migration conflict. `/implement-issue` runs such issues one after the other for that reason; if you add a migration outside it, say so in the pull request.
- New columns are `NOT NULL` with a default, or nullable, so existing rows stay valid. Text columns that hold JSON are parsed with `zod` where they are read.
- Size limits for text that users or the agent write are set in the `zod` schema of the patch (`projectPatch`), and nothing may be cut off silently: reject with a message instead.
- Everything written to the project folder goes through `resolveInProject`; new kinds of files get their subfolder in `PROJECT_SUBDIRS`.
- Costs: every paid call writes one ledger row (`addCost`) and is checked against the budget first (`checkBudget`). A new paid action that skips either is a defect.
- State that the page shows changes through an event (`emitEvent`), so open pages update without a reload.
- A running dev server keeps the old database handle: restart it after adding a migration.
