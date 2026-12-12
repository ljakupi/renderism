import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

/** Repo root: the nearest ancestor of the working directory that holds pnpm-workspace.yaml. */
export function findRoot(start = process.cwd()): string {
  if (process.env.RENDERIFY_ROOT) return process.env.RENDERIFY_ROOT;
  let dir = resolve(start);
  for (;;) {
    if (existsSync(resolve(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`renderify root not found above ${start}`);
    dir = parent;
  }
}

export const dataDir = () => process.env.RENDERIFY_DATA_DIR ?? resolve(findRoot(), "data");
export const projectsDir = () => resolve(dataDir(), "projects");
export const runDir = () => ensureDir(resolve(dataDir(), "run"));

export const PROJECT_SUBDIRS = ["inputs", "scene", "previews", "passes", "renders", "panoramas", "videos", "tour", "logs"] as const;

export function projectDir(projectId: string): string {
  if (!/^[a-z0-9-]{8,64}$/.test(projectId)) throw new Error("invalid project id");
  return resolve(projectsDir(), projectId);
}

export function ensureProjectDirs(projectId: string): string {
  const dir = projectDir(projectId);
  for (const sub of PROJECT_SUBDIRS) mkdirSync(resolve(dir, sub), { recursive: true });
  return dir;
}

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
