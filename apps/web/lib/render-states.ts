// Where each view stands in the Render phase, and the filters above its grid. Kept pure so the
// decisions are tested without a browser (test/render-states.test.ts).
import type { Artifact, InputFile, Job } from "@renderism/core";
import { failureReason, payloadText } from "./phases.ts";

export type RenderState =
  | { key: "not-rendered"; label: "Not rendered" }
  | { key: "rendering"; label: "Rendering" }
  | { key: "rendered"; label: "Rendered"; version: number; versions: number }
  | { key: "failed"; label: "Failed"; reason: string };
export type RenderStateKey = RenderState["key"];

export type RenderFilter = { key: "all" | RenderStateKey; label: string; count: number };

/** The order the filters are listed in after "All": what needs a look first. */
const FILTER_ORDER: readonly RenderStateKey[] = ["rendering", "failed", "rendered", "not-rendered"];

const isActive = (job: Job) => job.status === "running" || job.status === "queued";
const oldestFirst = <T extends { createdAt: number }>(items: readonly T[]): T[] => [...items].sort((a, b) => a.createdAt - b.createdAt);

/** The view's renders, oldest first. `artifacts` holds every view's records. */
export function rendersOf(view: InputFile, artifacts: readonly Artifact[]): Artifact[] {
  return oldestFirst(artifacts.filter((artifact) => artifact.kind === "render" && artifact.meta.source === view.relPath));
}

/** The view's render jobs, oldest first; making a 4K version is not one of them. */
function renderJobsOf(view: InputFile, jobs: readonly Job[]): Job[] {
  return oldestFirst(jobs.filter((job) => job.type === "render.view" && payloadText(job, "source") === view.relPath));
}

/** The render of the view that runs now, or else the one waiting its turn; null when there is none. */
export function activeRenderJob(view: InputFile, jobs: readonly Job[]): Job | null {
  const active = renderJobsOf(view, jobs).filter(isActive);
  return active.find((job) => job.status === "running") ?? active[0] ?? null;
}

/**
 * Where a view stands: "Rendering" while a render of it runs or waits, even when it has older
 * renders; "Failed" when its latest render failed and no render came after; "Rendered" with the
 * place of the chosen version (the one marked final, else the newest) among its renders; and
 * "Not rendered" when it has none. A render that was stopped is neither a failure nor a version.
 */
export function viewRenderState(view: InputFile, artifacts: readonly Artifact[], jobs: readonly Job[]): RenderState {
  const viewJobs = renderJobsOf(view, jobs);
  if (viewJobs.some(isActive)) return { key: "rendering", label: "Rendering" };

  const renders = rendersOf(view, artifacts);
  const latest = viewJobs.at(-1);
  if (latest?.status === "failed" && !renders.some((render) => render.createdAt > latest.createdAt)) {
    return { key: "failed", label: "Failed", reason: failureReason(latest.error) };
  }
  if (renders.length === 0) return { key: "not-rendered", label: "Not rendered" };

  const chosen = renders.find((render) => render.meta.final);
  return { key: "rendered", label: "Rendered", version: chosen ? renders.indexOf(chosen) + 1 : renders.length, versions: renders.length };
}

/** "All" with the number of views, then one filter per state that at least one view is in, with its count. */
export function renderFilters(states: readonly RenderState[]): RenderFilter[] {
  const filters: RenderFilter[] = [{ key: "all", label: "All", count: states.length }];
  for (const key of FILTER_ORDER) {
    const matching = states.filter((state) => state.key === key);
    const first = matching[0];
    if (first) filters.push({ key, label: first.label, count: matching.length });
  }
  return filters;
}

/** Below this share done, too little of a render has run to say how long the rest takes. */
const KNOWN_FROM = 0.25;

/**
 * About how long a running render still needs, from how long it has run and how far it is; null
 * while that is not known yet (waiting, just started, or no start time).
 */
export function timeLeft(job: Pick<Job, "status" | "progress" | "startedAt">, now: number): string | null {
  if (job.status !== "running" || job.startedAt === null || job.progress < KNOWN_FROM || job.progress >= 1) return null;
  const elapsed = Math.max(0, now - job.startedAt) / 1000;
  const seconds = (elapsed * (1 - job.progress)) / job.progress;
  if (seconds < 5) return "a few seconds left";
  if (seconds < 90) return `about ${Math.ceil(seconds / 5) * 5} s left`;
  return `about ${Math.round(seconds / 60)} min left`;
}
