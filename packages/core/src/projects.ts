import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "./db/client.ts";
import { emitEvent } from "./events.ts";
import { newId, now } from "./ids.ts";
import { cancelProjectJobs } from "./jobs.ts";
import { ensureProjectDirs, removeProjectDir } from "./paths.ts";
import { sharedElementsFromRow } from "./shared-elements.ts";
import { STAGES, START_MODES, type Stage, type StartMode } from "./stages.ts";
import { sidesFromRow, sunFromRow } from "./sun-schema.ts";
import type { Project } from "./types.ts";

export { STAGES, START_MODES, type Stage, type StartMode };

export const projectInput = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000).default(""),
  buildingType: z.string().trim().max(80).default(""),
  styleNotes: z.string().trim().max(2000).default(""),
});
export const projectPatch = projectInput.partial().extend({
  stage: z.enum(STAGES).optional(),
  budgetUsd: z.number().min(0).max(10000).optional(),
  startMode: z.enum(START_MODES).optional(),
  briefScene: z.string().trim().max(8000).optional(),
  briefLook: z.string().trim().max(8000).optional(),
  briefViews: z.string().trim().max(8000).optional(),
});

/** The budget a new project starts with, in USD: what its renders and agent turns may spend before the user raises it. */
export const DEFAULT_BUDGET_USD = 25;

/** A project was asked to start in a way that is not offered, with the reason in a sentence. */
export class StartRefused extends Error {}

export function createProject(input: z.input<typeof projectInput>): Project {
  const values = projectInput.parse(input);
  const t = now();
  const project = { id: newId(), ...values, stage: "upload", budgetUsd: DEFAULT_BUDGET_USD, startMode: "existing", briefScene: "", briefLook: "", briefViews: "", sharedElements: null, sides: null, sun: null, createdAt: t, updatedAt: t };
  db().insert(schema.projects).values(project).run();
  ensureProjectDirs(project.id);
  return project;
}

type ProjectRow = typeof schema.projects.$inferSelect;
const fromRow = (row: ProjectRow): Project => ({ ...row, sharedElements: sharedElementsFromRow(row.sharedElements, row.id), sides: sidesFromRow(row.sides), sun: sunFromRow(row.sun) });

export const listProjects = (): Project[] =>
  db().select().from(schema.projects).orderBy(desc(schema.projects.updatedAt)).all().map(fromRow);

export function getProject(id: string): Project | undefined {
  const row = db().select().from(schema.projects).where(eq(schema.projects.id, id)).get();
  return row && fromRow(row);
}

export function requireProject(id: string): Project {
  const project = getProject(id);
  if (!project) throw new Error(`project ${id} not found`);
  return project;
}

export function updateProject(id: string, patch: z.input<typeof projectPatch>): Project {
  const values = projectPatch.parse(patch);
  if (values.startMode === "scratch" && requireProject(id).startMode !== "scratch") {
    throw new StartRefused("Starting from scratch is coming later. Start from a design you already have: add images of its views.");
  }
  return storeProject(id, values);
}

/** Write checked values to a project's row, and tell open pages. */
export function storeProject(id: string, values: Partial<ProjectRow>): Project {
  db().update(schema.projects).set({ ...values, updatedAt: now() }).where(eq(schema.projects.id, id)).run();
  const project = requireProject(id);
  emitEvent(id, { type: "project.updated", project });
  return project;
}

export const touchProject = (id: string) =>
  db().update(schema.projects).set({ updatedAt: now() }).where(eq(schema.projects.id, id)).run();

/** Stops the project's jobs, and deletes its rows and its folder on disk. */
export function deleteProject(id: string) {
  requireProject(id);
  cancelProjectJobs(id);
  const d = db();
  d.transaction((tx) => {
    for (const table of [schema.inputs, schema.marks, schema.requestedChanges, schema.views, schema.viewRevisions, schema.jobs, schema.artifacts, schema.approvals, schema.costLedger, schema.messages]) {
      tx.delete(table).where(eq(table.projectId, id)).run();
    }
    tx.delete(schema.agentSessions).where(eq(schema.agentSessions.projectId, id)).run();
    tx.delete(schema.projects).where(eq(schema.projects.id, id)).run();
  });
  removeProjectDir(id);
}
