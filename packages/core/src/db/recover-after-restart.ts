// What a previous run of the app left open. Job handlers, approval waiters and agent turns live in memory,
// so anything still open when the process starts belongs to that run and can never finish by itself.
import { existsSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import type Database from "better-sqlite3";
import { INTERRUPTED_REASON } from "../failures.ts";
import { projectsDir } from "../paths.ts";

export type RequeuedJob = { id: string; type: string };

/** Free, local work that nobody has to click for again. Any other job (one that costs money, or that the user asked for by a click) fails. */
const QUEUED_AGAIN = ["physical.inspect", "physical.render"];

/** Close what was left open, and return the jobs that are to run again, oldest first. A turn's cost so far stays as it is. */
export function recoverAfterRestart(raw: Database.Database): RequeuedJob[] {
  removePhysicalAttempts();
  const t = Date.now();
  const runsAgain = `requeued = 0 AND type IN (${QUEUED_AGAIN.map(() => "?").join(", ")})`;
  raw.prepare(
    `UPDATE jobs SET status = 'failed', error = 'Interrupted: the app was restarted.', reason = ?, finished_at = ? WHERE status IN ('queued', 'running') AND NOT (${runsAgain})`,
  ).run(INTERRUPTED_REASON, t, ...QUEUED_AGAIN);
  const again = raw.prepare<[], RequeuedJob>("SELECT id, type FROM jobs WHERE status IN ('queued', 'running') ORDER BY created_at").all();
  raw.prepare("UPDATE jobs SET status = 'queued', requeued = 1, progress = 0, message = '', started_at = NULL WHERE status IN ('queued', 'running')").run();
  raw.prepare(
    "UPDATE approvals SET status = 'expired', note = 'The app was restarted before this was answered.', resolved_at = ? WHERE status = 'pending'",
  ).run(t);
  raw.prepare(
    "UPDATE cost_ledger SET meta = json_set(json_remove(meta, '$.running'), '$.stopped', json('true')) WHERE kind = 'agent_turn' AND CASE WHEN json_valid(meta) THEN json_extract(meta, '$.running') END",
  ).run();
  return again;
}

/** The folders of renders that were not finished. Housekeeping: one that cannot be removed does not keep the app from starting. */
function removePhysicalAttempts() {
  if (!existsSync(projectsDir())) return;
  for (const project of readdirSync(projectsDir())) {
    const physical = resolve(projectsDir(), project, "physical");
    if (!existsSync(physical)) continue;
    for (const name of readdirSync(physical)) {
      if (!name.startsWith(".attempt-")) continue;
      try {
        rmSync(resolve(physical, name), { recursive: true, force: true });
      } catch (error) {
        console.error(`The unfinished render ${name} of project ${project} could not be removed:`, error);
      }
    }
  }
}
