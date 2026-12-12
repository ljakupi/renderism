---
name: add-migration
description: Add a database migration to this repository correctly (new column, table or index in the SQLite database). Use whenever a change needs the stored schema to change.
---

# Add a database migration

The database is SQLite. Migrations are SQL strings in the `MIGRATIONS` array in `packages/core/src/db/client.ts`; `migrate()` runs the ones a database has not seen, in order, and records the count in `PRAGMA user_version`. Existing databases (the owner's `data/`) have already run the committed entries, which is why the rules below are strict.

1. **Append one new string to the end of `MIGRATIONS`.** Never edit, reorder or remove an existing entry, not even to fix a typo: write a further migration instead.
2. Keep existing rows valid. A new column is nullable or `NOT NULL DEFAULT ...`. SQLite's `ALTER TABLE` cannot change a column's type or constraints; for that, create a new table, copy, drop, rename, all inside the one migration (it runs in a transaction).
3. Mirror the change in the Drizzle schema, `packages/core/src/db/schema.ts`, in the same commit. The schema and the migrations must describe the same tables.
4. Text columns that hold JSON get a `zod` schema where they are read; size limits for user or agent text go into the patch schema, and over-long input is rejected with a message, never cut off.
5. Add a test in `packages/core/test`: a fresh database reaches the new `user_version`; and a database created at the previous version, with a row in the affected table, migrates and keeps that row readable. Build the old database by running `MIGRATIONS.slice(0, -1)` by hand in the test.
6. `corepack pnpm --filter @renderism/core test`, then the full `corepack pnpm typecheck` and `corepack pnpm test`.
7. A dev server that is already running keeps its old database handle. Restart it before checking the change in the app. Say in the pull request that the change includes a migration.

Two branches that each append a migration conflict when the second is merged, and the order of entries must be the order in which they reach `main`. `/implement-issue` therefore chains such issues. If you are adding one outside that flow while another pull request with a migration is open, branch from that pull request's branch or wait for it.

Never delete or recreate the owner's `data/renderism.sqlite` to get around a migration problem.
