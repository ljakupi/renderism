// Where each view stands in the Render phase, and the filters above its grid. Kept pure so the
// decisions are tested without a browser (test/render-states.test.ts).
import type { Artifact, InputFile, Job, View } from "@renderism/core";
import { chosenRender, isRejected } from "@renderism/core/chosen-render";
import { framingChange, storedCameraReport } from "@renderism/verification/framing";
import { jobFailureReason, payloadText } from "./phases.ts";

/** What these decisions need of a view: the image it is rendered from (an upload, or a view of the shot list). */
type ViewImage = Pick<InputFile, "relPath">;

export type RenderState =
  | { key: "not-rendered"; label: "Not rendered" }
  | { key: "rendering"; label: "Rendering" }
  | { key: "rendered"; label: "Rendered"; version: number; versions: number }
  | { key: "failed"; label: "Failed"; reason: string };

/**
 * Where a view of the shot list stands for the user (issue #41): a rendered view is "To review"
 * until they approve it or say it needs changes, with their note.
 */
export type ReviewState =
  | Exclude<RenderState, { key: "rendered" }>
  | { key: "to-review"; label: "To review"; version: number; versions: number }
  | { key: "approved"; label: "Approved"; version: number; versions: number }
  | { key: "needs-changes"; label: "Needs changes"; version: number; versions: number; note: string };

export type RenderStateKey = RenderState["key"] | ReviewState["key"];

export type RenderFilter = { key: "all" | RenderStateKey; label: string; count: number };

/** The order the filters are listed in after "All": what needs a look first. */
const FILTER_ORDER: readonly RenderStateKey[] = ["rendering", "failed", "to-review", "needs-changes", "approved", "rendered", "not-rendered"];

const isActive = (job: Job) => job.status === "running" || job.status === "queued";
const oldestFirst = <T extends { createdAt: number }>(items: readonly T[]): T[] => [...items].sort((a, b) => a.createdAt - b.createdAt);

/** The view's renders, oldest first. `artifacts` holds every view's records. */
export function rendersOf(view: ViewImage, artifacts: readonly Artifact[]): Artifact[] {
  return oldestFirst(artifacts.filter((artifact) => artifact.kind === "render" && artifact.meta.source === view.relPath));
}

export type ViewRenders = { renders: Artifact[]; chosen: Artifact | null; /** The chosen render's place among the renders, from 1; 0 without renders. */ version: number };

/**
 * The view's renders, oldest first, rejected attempts included, so a version keeps its number whether
 * they are shown or not; and the chosen one (`chosenRender`), null when every attempt was rejected.
 */
export function viewRenders(view: ViewImage, artifacts: readonly Artifact[]): ViewRenders {
  const renders = rendersOf(view, artifacts);
  const chosen = chosenRender(renders.toReversed()) ?? null;
  return { renders, chosen, version: chosen ? renders.indexOf(chosen) + 1 : 0 };
}

/** How many attempts a view has when every one of them was rejected; 0 when it has a render to use, or no attempt at all. */
export const rejectedOnlyCount = ({ renders, chosen }: ViewRenders): number => (chosen ? 0 : renders.length);

/** "1 rejected attempt", for the line of state of such a view. */
export const rejectedAttempts = (count: number): string => `${count} rejected ${count === 1 ? "attempt" : "attempts"}`;

export type Version = { render: Artifact; /** Its place among all of the view's renders, from 1. */ version: number };

/** The versions the gallery lists, oldest first: without the rejected attempts, unless the user asked to see them. */
export function galleryVersions(renders: readonly Artifact[], showRejected: boolean): Version[] {
  return renders.map((render, index) => ({ render, version: index + 1 })).filter(({ render }) => showRejected || !isRejected(render));
}

/** The sentence for the user on a render in which the camera moved, with how far; null for any other render. */
export function cameraNote(render: Artifact): string | null {
  const camera = storedCameraReport(render.meta.camera);
  return camera?.moved ? `Compared with your original, ${framingChange(camera)}.` : null;
}

/**
 * The render One view shows: version `version` (counted from 1) when the view has it, else the
 * chosen one; null for a view without renders, or with rejected attempts only.
 */
export function shownRender({ renders, chosen }: ViewRenders, version: number | null): Artifact | null {
  return (version !== null ? renders[version - 1] : undefined) ?? chosen;
}

/**
 * Where One view goes when the view's renders change from `before` to `after` (issue #86): to the
 * new chosen version (counted from 1) when the user was looking at the chosen one (`shown` is the
 * version in the address, null for the chosen one) and a render that was not there before became
 * the chosen one; null to stay where it is. A user looking at another version on purpose stays.
 */
export function followNewRender(shown: number | null, before: ViewRenders, after: ViewRenders): number | null {
  const { chosen } = after;
  if (!chosen || before.renders.some((render) => render.id === chosen.id)) return null;
  return shownRender(before, shown) === before.chosen ? after.version : null;
}

/** The view's render jobs, oldest first; making a 4K version is not one of them. */
function renderJobsOf(view: ViewImage, jobs: readonly Job[]): Job[] {
  return oldestFirst(jobs.filter((job) => job.type === "render.view" && payloadText(job, "source") === view.relPath));
}

/** The render of the view that runs now, or else the one waiting its turn; null when there is none. */
export function activeRenderJob(view: ViewImage, jobs: readonly Job[]): Job | null {
  const active = renderJobsOf(view, jobs).filter(isActive);
  return active.find((job) => job.status === "running") ?? active[0] ?? null;
}

/**
 * Where a view stands: "Rendering" while a render of it runs or waits, even when it has older
 * renders; "Failed" when its latest render failed and no render came after; "Rendered" with the
 * place of the chosen version (the one marked final, else the newest) among its renders; and
 * "Not rendered" when it has none. A render that was stopped is neither a failure nor a version,
 * and an attempt that was rejected does not count as a render.
 */
export function viewRenderState(view: ViewImage, artifacts: readonly Artifact[], jobs: readonly Job[]): RenderState {
  const viewJobs = renderJobsOf(view, jobs);
  if (viewJobs.some(isActive)) return { key: "rendering", label: "Rendering" };

  const { renders, chosen, version } = viewRenders(view, artifacts);
  const latest = viewJobs.at(-1);
  if (latest?.status === "failed" && !renders.some((render) => !isRejected(render) && render.createdAt > latest.createdAt)) {
    return { key: "failed", label: "Failed", reason: jobFailureReason(latest) };
  }
  if (!chosen) return { key: "not-rendered", label: "Not rendered" };
  return { key: "rendered", label: "Rendered", version, versions: renders.length };
}

/** Where a view of the shot list stands: as `viewRenderState`, with the user's decision on a rendered view. */
export function viewReviewState(view: Pick<View, "relPath" | "review" | "reviewNote">, artifacts: readonly Artifact[], jobs: readonly Job[]): ReviewState {
  const state = viewRenderState(view, artifacts, jobs);
  if (state.key !== "rendered") return state;
  const { version, versions } = state;
  if (view.review === "approved") return { key: "approved", label: "Approved", version, versions };
  if (view.review === "needs-changes") return { key: "needs-changes", label: "Needs changes", version, versions, note: view.reviewNote };
  return { key: "to-review", label: "To review", version, versions };
}

/** The "7 of 12 approved" of Render: the views included in the renders, and how many of them are approved. */
export function approvalCount(views: readonly Pick<View, "included" | "review">[]): { approved: number; total: number } {
  const included = views.filter((view) => view.included);
  return { approved: included.filter((view) => view.review === "approved").length, total: included.length };
}

export type RenderCoverage = { rendered: number; total: number };

/**
 * How many of the views have a render, out of how many views there are: a view counts once however
 * many renders it has, whatever its latest render did. Rejected attempts and renders of anything else do not count.
 */
export function renderCoverage(views: readonly ViewImage[], artifacts: readonly Artifact[]): RenderCoverage {
  const sources = new Set(artifacts.flatMap((artifact) => (artifact.kind === "render" && !isRejected(artifact) ? [artifact.meta.source] : [])));
  return { rendered: views.filter((view) => sources.has(view.relPath)).length, total: views.length };
}

/** The sentence Look and Render show while some views have no render: "8 of 20 views have a render." */
export function coverageLine({ rendered, total }: RenderCoverage): string {
  return `${rendered} of ${total} ${total === 1 ? "view" : "views"} ${rendered === 1 ? "has" : "have"} a render.`;
}

/** A filter of Render that holds views still needing a render. */
export type WithoutRender = "not-rendered" | "failed";

/**
 * The filter of Render the link beside the count leads to: the views not rendered yet, else the
 * views whose latest render failed (some of which may have an earlier render, so the link names
 * the filter it opens); null when neither has a view (only renders on their way).
 */
export function withoutRenderFilter(states: readonly { key: RenderStateKey }[]): WithoutRender | null {
  if (states.some((state) => state.key === "not-rendered")) return "not-rendered";
  return states.some((state) => state.key === "failed") ? "failed" : null;
}

/** How many of the newest jobs the page keeps, besides the latest render of each view. */
export const RECENT_JOBS = 30;

/**
 * The jobs the page holds (newest first): the newest few, and the latest render of every view
 * however old, so a view whose last render failed long ago still says so.
 */
export function keepJobs(jobs: Job[]): Job[] {
  const latestOf = new Set<string>();
  const kept = jobs.filter((job, index) => {
    const source = job.type === "render.view" ? payloadText(job, "source") : "";
    const latest = source !== "" && !latestOf.has(source);
    if (latest) latestOf.add(source);
    return index < RECENT_JOBS || latest;
  });
  // The same list when nothing was left out, so what shows it does not re-render.
  return kept.length === jobs.length ? jobs : kept;
}

/** "All" with the number of views, then one filter per state that at least one view is in, with its count. */
export function renderFilters(states: readonly (RenderState | ReviewState)[]): RenderFilter[] {
  const filters: RenderFilter[] = [{ key: "all", label: "All", count: states.length }];
  for (const key of FILTER_ORDER) {
    const matching = states.filter((state) => state.key === key);
    const first = matching[0];
    if (first) filters.push({ key, label: first.label, count: matching.length });
  }
  return filters;
}

/** Below this share done, too little of a render has run to say how long the rest takes from its pace. */
const KNOWN_FROM = 0.25;

/** A number of seconds as the time left, in plain words. */
export function secondsLeft(seconds: number): string {
  if (seconds < 5) return "a few seconds left";
  if (seconds < 90) return `about ${Math.ceil(seconds / 5) * 5} s left`;
  return `about ${Math.round(seconds / 60)} min left`;
}

/**
 * About how long a running render still needs, from how long it has run and how far it is; null
 * while that is not known yet (waiting, just started, or no start time).
 */
export function timeLeft(job: Pick<Job, "status" | "progress" | "startedAt">, now: number): string | null {
  if (job.status !== "running" || job.startedAt === null || job.progress < KNOWN_FROM || job.progress >= 1) return null;
  const elapsed = Math.max(0, now - job.startedAt) / 1000;
  return secondsLeft((elapsed * (1 - job.progress)) / job.progress);
}

/**
 * The seconds a job's own status line says its current step takes, such as "Rendering (about 20
 * seconds)" from packages/render/src/jobs.ts; null when it says none.
 */
export function statedSeconds(message: string): number | null {
  const [, figure, unit] = /\babout (\d+) (second|minute)s?\b/i.exec(message) ?? [];
  if (!figure || !unit) return null;
  return Number(figure) * (unit.toLowerCase() === "minute" ? 60 : 1);
}
