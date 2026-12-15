// The benchmark set: the views in evals/benchmark.json with their frozen briefs in evals/briefs/, and the
// owner's views listed the same way in evals/local/benchmark.json and evals/local/briefs/ (never in git).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { fixtureDir, isLocalFixture, localDir } from "./seed.ts";

export const evalsDir = dirname(fileURLToPath(import.meta.url));

const box = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)])
  .refine(([x0, y0, x1, y1]) => x1 > x0 && y1 > y0, "a crop box is [left, top, right, bottom] as fractions, right of left and below top");
const crop = z.object({ box, what: z.string().trim().min(10).max(300) });
/** A file of the owner's or a fixture's folder, named from inside it. */
export const relativeFile = z.string().regex(/^[\w.-]+(\/[\w.-]+)*$/, "a plain relative path").refine((p) => !p.split("/").includes(".."), "no ..");

/** A view id: lower-case letters, digits and dashes. It names files and page elements, so nothing else is allowed. */
export const viewId = z.string().regex(/^[a-z0-9-]+$/, {
  error: (issue) => `the view id ${JSON.stringify(issue.input)} is not allowed: use lower-case letters, digits and dashes only`,
});

const briefFile = z.object({
  scene: z.string().trim().min(1).max(8000),
  look: z.string().trim().min(1).max(8000),
  viewMap: z.string().trim().max(8000).default(""),
  styleReferences: z.array(relativeFile).max(4).default([]),
  views: z.record(z.string(), z.object({ viewNotes: z.string().trim().min(1).max(4000), crops: z.array(crop).max(10).default([]) })),
});

const benchmarkFile = z.object({
  views: z.array(z.object({
    id: viewId,
    fixture: z.string().regex(/^[a-z0-9-]+$/),
    source: relativeFile,
    kind: z.enum(["exterior", "interior"]),
    hero: z.boolean(),
    brief: relativeFile,
  })).min(1),
});

export type Crop = z.infer<typeof crop>;
export type Brief = {
  scene: string; look: string; viewMap: string; viewNotes: string;
  /** Fixture files passed as style references, in order. */
  styleReferences: string[];
  /** Reference crops cut from the group's hero render. */
  crops: Crop[];
};
export type BenchmarkView = Omit<z.infer<typeof benchmarkFile>["views"][number], "brief"> & {
  brief: Brief;
  /** One of the owner's views, from the local list: its images and results stay out of git. */
  local: boolean;
};

/** A group is one fixture's exterior or interior views: one brief, one hero view. */
export const groupOf = (view: Pick<BenchmarkView, "fixture" | "kind">) => `${view.fixture}/${view.kind}`;

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} could not be read as JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function parse<T>(schema: z.ZodType<T>, file: string): T {
  const result = schema.safeParse(readJson(file));
  if (!result.success) throw new Error(`${file} is not a valid benchmark file: ${z.prettifyError(result.error)}`);
  return result.data;
}

function inside(base: string, relPath: string): string {
  const full = resolve(base, relPath);
  if (!full.startsWith(base + sep)) throw new Error(`${relPath} is outside ${base}`);
  return full;
}

/** The views of one list, each with its brief from the `briefs` folder beside the list. */
function readList(folder: string, local: boolean): BenchmarkView[] {
  const file = resolve(folder, "benchmark.json");
  const briefsDir = resolve(folder, "briefs");
  const briefs = new Map<string, z.infer<typeof briefFile>>();
  return parse(benchmarkFile, file).views.map((entry): BenchmarkView => {
    const briefPath = inside(briefsDir, entry.brief);
    const brief = briefs.get(briefPath) ?? parse(briefFile, briefPath);
    briefs.set(briefPath, brief);
    const forView = brief.views[entry.id];
    if (!forView) throw new Error(`${briefPath} has no notes for the view "${entry.id}"`);
    // Where the images are decides whose they are: a committed view's run is committed, so it may not show a real design.
    if (!local && isLocalFixture(entry.fixture)) {
      throw new Error(`${file}: the view "${entry.id}" names "${entry.fixture}", which is one of the owner's local fixtures; list it in evals/local/benchmark.json instead`);
    }
    const dir = fixtureDir(entry.fixture);
    for (const path of [entry.source, ...brief.styleReferences]) {
      if (!existsSync(inside(dir, path))) throw new Error(`${entry.id}: the fixture "${entry.fixture}" has no file ${path}`);
    }
    return {
      ...entry, local,
      brief: { scene: brief.scene, look: brief.look, viewMap: brief.viewMap, styleReferences: brief.styleReferences, viewNotes: forView.viewNotes, crops: forView.crops },
    };
  });
}

/**
 * Reads and checks the benchmark views of both lists (the owner's list only where it exists), each with its
 * frozen brief. `committedDir` holds the committed list and its briefs/ (default evals/).
 */
export function loadBenchmark(options: { committedDir?: string } = {}): BenchmarkView[] {
  const local = localDir();
  const views = [...readList(options.committedDir ?? evalsDir, false), ...(existsSync(resolve(local, "benchmark.json")) ? readList(local, true) : [])];
  const where = "the benchmark lists (evals/benchmark.json and the owner's evals/local/benchmark.json)";
  const ids = new Set<string>();
  for (const view of views) {
    if (ids.has(view.id)) throw new Error(`${where}: the view id "${view.id}" is used twice`);
    ids.add(view.id);
    const heroes = views.filter((v) => v.hero && groupOf(v) === groupOf(view));
    if (heroes.length !== 1) throw new Error(`${where}: the ${view.kind} views of "${view.fixture}" need exactly one hero view, found ${heroes.length}`);
    if (view.hero && view.brief.crops.length) throw new Error(`${where}: the hero view "${view.id}" cannot take reference crops; it is rendered first`);
  }
  return views;
}

/** Absolute path of a file of a fixture. */
export const fixtureFile = (view: Pick<BenchmarkView, "fixture">, relPath: string) => inside(fixtureDir(view.fixture), relPath);

/**
 * Refuses the owner's folder (evals/local, or RENDERISM_EVALS_LOCAL) when its images could reach git: files in it
 * already tracked, or a git working tree that does not ignore it. Outside any working tree nothing can be committed
 * from it. When git cannot answer (missing, or failing for another reason), a folder inside this repository is
 * refused rather than let through.
 */
export function assertOwnerFolderIgnored(): void {
  const dir = resolve(localDir());
  if (!existsSync(dir)) return;
  const git = (...args: string[]) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const insideThisRepository = dir.startsWith(resolve(evalsDir, "..") + sep);
  const cannotCheck = (why: string) =>
    new Error(`Could not check with git that the owner's views folder ${dir} is kept out of git (${why}). It is inside this repository, so the run is refused. Make git work here (try: git -C "${dir}" status) and run again.`);

  const inside = git("rev-parse", "--is-inside-work-tree");
  if (inside.error || inside.status !== 0) {
    const why = inside.error ? `git could not be run: ${inside.error.message}` : inside.stderr.trim() || `git exited with ${inside.status}`;
    if (/not a git repository/i.test(why) || !insideThisRepository) return;
    throw cannotCheck(why);
  }
  if (inside.stdout.trim() !== "true") return; // inside a .git folder or a bare repository: nothing is committed from here

  // A tracked file stays in git when its folder is ignored afterwards, and check-ignore then reports the folder as not ignored.
  const tracked = git("ls-files", "--", ".");
  if (tracked.error || tracked.status !== 0) throw cannotCheck(tracked.stderr.trim() || `git ls-files exited with ${tracked.status}`);
  const files = tracked.stdout.split("\n").filter(Boolean);
  if (files.length) {
    throw new Error(`${files.length} file${files.length === 1 ? " is" : "s are"} in the owner's views folder ${dir} tracked by git (for example ${files[0]}), so real designs are in git already. Take them out with: git -C "${dir}" rm -r --cached . (and remove them from history if they were pushed), then run again.`);
  }
  const ignored = git("check-ignore", "-q", dir);
  if (ignored.status === 0) return;
  if (ignored.status !== 1) throw cannotCheck(ignored.stderr.trim() || `git check-ignore exited with ${ignored.status}`);
  throw new Error(`The owner's views folder ${dir} is inside a git working tree that does not ignore it, so its images could be committed. Add it to that repository's .gitignore (evals/local/ is ignored by default) and run again.`);
}
