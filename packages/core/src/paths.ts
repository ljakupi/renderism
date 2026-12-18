import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

/** Repo root: the nearest ancestor of the working directory that holds pnpm-workspace.yaml. */
export function findRoot(start = process.cwd()): string {
  if (process.env.RENDERISM_ROOT) return process.env.RENDERISM_ROOT;
  let dir = resolve(start);
  for (;;) {
    if (existsSync(resolve(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`renderism root not found above ${start}`);
    dir = parent;
  }
}

export const dataDir = () => process.env.RENDERISM_DATA_DIR ?? resolve(findRoot(), "data");
export const projectsDir = () => resolve(dataDir(), "projects");
export const runDir = () => ensureDir(resolve(dataDir(), "run"));

export const PROJECT_SUBDIRS = ["inputs", "materials", "scene", "scenes", "physical", "previews", "passes", "renders", "panoramas", "videos", "tour", "logs"] as const;

export function projectDir(projectId: string): string {
  if (!/^[a-z0-9-]{8,64}$/.test(projectId)) throw new Error("invalid project id");
  return resolve(projectsDir(), projectId);
}

export function ensureProjectDirs(projectId: string): string {
  const dir = projectDir(projectId);
  for (const sub of PROJECT_SUBDIRS) mkdirSync(resolve(dir, sub), { recursive: true });
  return dir;
}

/** Remove a project's folder. Tried again when a job that is just ending still writes into it. */
export const removeProjectDir = (projectId: string) =>
  rmSync(projectDir(projectId), { recursive: true, force: true, maxRetries: 3 });

export function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Resolve a path inside a project folder. Throws if the result would leave the folder,
 * so a relative path from a request or from the agent can never reach other files.
 */
export function resolveInProject(projectId: string, relPath: string): string {
  const base = projectDir(projectId);
  const full = resolve(base, relPath);
  if (full !== base && !full.startsWith(base + sep)) throw new Error("path escapes the project folder");
  return full;
}

/**
 * Where the thumbnail of a project image is kept: `thumbs/<size>/<the image's path>.jpg`. An image
 * never changes under its path, so its thumbnail never has to be remade.
 */
export const thumbnailRelPath = (size: string, relPath: string) => `thumbs/${size}/${relPath}.jpg`;

/** Remove the thumbnails of a project image, in every size that has been made. */
export function removeThumbnails(projectId: string, relPath: string) {
  const thumbs = resolveInProject(projectId, "thumbs");
  if (!existsSync(thumbs)) return;
  for (const size of readdirSync(thumbs)) rmSync(resolveInProject(projectId, thumbnailRelPath(size, relPath)), { force: true });
}
