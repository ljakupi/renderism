import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "./db/client.ts";
import { emitEvent } from "./events.ts";
import { newId, now } from "./ids.ts";
import { requireProject } from "./projects.ts";
import type { Artifact } from "./types.ts";

const fromRow = (row: typeof schema.artifacts.$inferSelect): Artifact => ({ ...row, meta: JSON.parse(row.meta) });

/** Register a file of a project. Refused when the project is gone: a job can outlive it for a moment. */
export function addArtifact(a: { projectId: string; kind: string; relPath: string; label?: string; meta?: Record<string, unknown>; jobId?: string }): Artifact {
  requireProject(a.projectId);
  const artifact: Artifact = {
    id: newId(), projectId: a.projectId, kind: a.kind, relPath: a.relPath, label: a.label ?? "",
    meta: a.meta ?? {}, jobId: a.jobId ?? null, createdAt: now(),
  };
  db().insert(schema.artifacts).values({ ...artifact, meta: JSON.stringify(artifact.meta) }).run();
  emitEvent(a.projectId, { type: "artifact.created", artifact });
  return artifact;
}

export const listArtifacts = (projectId: string, limit = 200): Artifact[] =>
  db().select().from(schema.artifacts).where(eq(schema.artifacts.projectId, projectId))
    .orderBy(desc(schema.artifacts.createdAt)).limit(limit).all().map(fromRow);

/**
 * Every artifact of one kind, newest first, however many. A view's versions are numbered by their
 * place among all of its renders, so every place that numbers them reads them from here.
 */
export const listArtifactsOfKind = (projectId: string, kind: string): Artifact[] =>
  db().select().from(schema.artifacts).where(and(eq(schema.artifacts.projectId, projectId), eq(schema.artifacts.kind, kind)))
    .orderBy(desc(schema.artifacts.createdAt)).all().map(fromRow);

export function getArtifactByPath(projectId: string, relPath: string): Artifact | undefined {
  const row = db().select().from(schema.artifacts)
    .where(and(eq(schema.artifacts.projectId, projectId), eq(schema.artifacts.relPath, relPath))).get();
  return row ? fromRow(row) : undefined;
}

/** Merge `patch` into an artifact's meta and tell the UI. */
export function updateArtifactMeta(id: string, patch: Record<string, unknown>): Artifact {
  const row = db().select().from(schema.artifacts).where(eq(schema.artifacts.id, id)).get();
  if (!row) throw new Error("artifact not found");
  const artifact = fromRow(row);
  artifact.meta = { ...artifact.meta, ...patch };
  db().update(schema.artifacts).set({ meta: JSON.stringify(artifact.meta) }).where(eq(schema.artifacts.id, id)).run();
  emitEvent(artifact.projectId, { type: "artifact.created", artifact }); // the UI upserts by id
  return artifact;
}
