// What the stubbed app spends is nothing (its stand-ins are free), so a test about spending writes
// rows to the ledger of the app under test itself: its database is in the run's temporary folder.
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// better-sqlite3 is a dependency of @renderism/core; the web app does not depend on it directly.
const core = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../packages/core/package.json");
type Statement = { run: (...values: unknown[]) => unknown; get: (...values: unknown[]) => unknown };
type Connection = { prepare: (sql: string) => Statement; close: () => void };
const Database = createRequire(core)("better-sqlite3") as new (path: string, options?: { timeout: number; fileMustExist: boolean }) => Connection;

function withDatabase<T>(use: (database: Connection) => T): T {
  const dir = process.env.RENDERISM_E2E_DIR;
  if (!dir) throw new Error("RENDERISM_E2E_DIR is not set: run the browser tests through playwright.config.ts.");
  const database = new Database(join(dir, "data", "renderism.sqlite"), { timeout: 10_000, fileMustExist: true });
  try {
    return use(database);
  } finally {
    database.close();
  }
}

const SERVICES = { assistant: ["anthropic", "agent_turn"], image: ["gemini", "render"] } as const;

/** Money spent in a project, outside any request. */
export const spend = (projectId: string, service: keyof typeof SERVICES, usd: number) =>
  withDatabase((database) =>
    database.prepare("INSERT INTO cost_ledger (id, project_id, provider, kind, amount_usd, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(randomUUID(), projectId, ...SERVICES[service], usd, Date.now()));

/** A finished request that rendered one view: the user's message, the image and the assistant's work. */
export const pastRequestOfOneView = (projectId: string, usd: { assistant: number; image: number }) =>
  withDatabase((database) => {
    const turnId = randomUUID();
    const charge = database.prepare("INSERT INTO cost_ledger (id, project_id, provider, kind, amount_usd, meta, created_at, turn_id, view) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    database.prepare("INSERT INTO messages (id, project_id, role, kind, data, created_at) VALUES (?, ?, 'user', 'text', ?, ?)").run(turnId, projectId, JSON.stringify({ text: "Render my view" }), Date.now());
    charge.run(randomUUID(), projectId, ...SERVICES.image, usd.image, "{}", Date.now(), turnId, "inputs/past-view.jpg");
    charge.run(randomUUID(), projectId, ...SERVICES.assistant, usd.assistant, JSON.stringify({ subtype: "success" }), Date.now(), turnId, null);
  });

/** What all projects of the app under test have spent. */
export const spentInAll = () =>
  withDatabase((database) => (database.prepare("SELECT sum(amount_usd) AS usd FROM cost_ledger").get() as { usd: number }).usd);
