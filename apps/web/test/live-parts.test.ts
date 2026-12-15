// Issue #55 (W10 · Keep the app fast with many renders): "an incoming chat or progress event
// re-renders only the part it belongs to", "the project's live state split so that a chat token does
// not re-render the gallery". The whole screen is measured by the performance check; here the split
// itself is tested. Contract:
//   lib/live.ts   createLive(initial) holds the live state, given through LiveContext; a component
//                 reads a piece of it with useLive(piece, same?) and is rendered again when that
//                 piece is another one (by `same`), and not when anything else changes.
//   lib/store.ts  sameButProgress(a, b): whether two lists of jobs differ in nothing but how far the
//                 jobs have come (`progress` and the status line `message`), for the parts that show
//                 which jobs there are but not their progress.
// Which objects an event leaves as they were is tested in live-state.test.ts.
import "./support/route-loader.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import type { Job } from "@renderism/core";
import type { ProjectState } from "../lib/state.ts";
import type { ViewState } from "../lib/store.ts";
import { rootWithoutPage } from "./support/root-without-page.ts";

const { createLive, LiveContext, useLive } = await import("../lib/live.ts");
const { sameButProgress } = await import("../lib/store.ts");

const job = (id: string, patch: Partial<Job> = {}): Job => ({
  id, projectId: "project-0001", type: "render.view", status: "running", progress: 0.15, message: "Preparing images",
  payload: { source: `inputs/${id}.jpg`, styleReferences: ["inputs/oak.jpg"] }, result: null, error: null, reason: null,
  createdAt: 1_800_000_000_000, startedAt: 1_800_000_001_000, finishedAt: null, ...patch,
});
const JOBS = [job("job-2"), job("job-1")];

const INITIAL = {
  project: { id: "project-0001", title: "Live parts" }, inputs: [], views: [], approvals: [], artifacts: [], jobs: JOBS,
  messages: [{ id: "message-1", projectId: "project-0001", role: "user", kind: "text", data: { text: "Make the roof darker." }, createdAt: 1 }],
  cost: { spentUsd: 0, budgetUsd: 10, remainingUsd: 10 }, agent: { running: true },
} as unknown as ProjectState;

/** One part of the screen per piece of the state, each noting what it was given every time it is rendered. */
async function screen() {
  const live = createLive(INITIAL);
  const seen: Record<string, unknown[]> = {};
  const part = <T>(name: string, piece: (state: ViewState) => T, same?: (a: T, b: T) => boolean) => {
    const given: unknown[] = (seen[name] = []);
    return createElement(function Part() {
      given.push(useLive(piece, same));
      return null;
    }, { key: name });
  };
  const root = await rootWithoutPage();
  root.render(createElement(LiveContext, { value: live }, [
    part("streaming", (state) => state.streaming),
    part("messages", (state) => state.messages),
    part("artifacts", (state) => state.artifacts),
    part("views", (state) => state.views),
    part("project", (state) => state.project),
    part("cost", (state) => state.cost),
    part("jobs with their progress", (state) => state.jobs),
    part("jobs without their progress", (state) => state.jobs, sameButProgress),
  ]));
  /** The parts rendered again by one event. */
  const renderedBy = (action: Parameters<typeof live.dispatch>[0]) => {
    const before = Object.fromEntries(Object.entries(seen).map(([name, given]) => [name, given.length]));
    root.update(() => live.dispatch(action));
    return Object.keys(seen).filter((name) => seen[name]!.length > before[name]!).sort();
  };
  return { renderedBy, latest: (name: string) => seen[name]!.at(-1), unmount: root.unmount };
}

test("a chat token renders only the part that shows the text being written", async () => {
  const { renderedBy, latest, unmount } = await screen();
  assert.deepEqual(renderedBy({ type: "assistant.delta", messageId: "reply-1", text: "The roof" }), ["streaming"]);
  assert.deepEqual(renderedBy({ type: "assistant.delta", messageId: "reply-1", text: " is darker" }), ["streaming"]);
  assert.deepEqual(latest("streaming"), { "reply-1": "The roof is darker" });
  unmount();
});

test("a new chat message renders the transcript and nothing of the renders", async () => {
  const { renderedBy, latest, unmount } = await screen();
  const message = { id: "message-2", projectId: "project-0001", role: "tool" as const, kind: "tool" as const, data: { name: "look_at", summary: "Looking", status: "running" }, createdAt: 2 };
  const rendered = renderedBy({ type: "message.created", message });
  // The text being written may go with it: the finished message takes its place.
  assert.deepEqual(rendered.filter((name) => name !== "streaming"), ["messages"]);
  assert.equal((latest("messages") as unknown[]).length, 2);
  unmount();
});

test("a render's progress renders only the part that shows how far it is", async () => {
  const { renderedBy, latest, unmount } = await screen();
  assert.deepEqual(renderedBy({ type: "job.updated", job: job("job-1", { progress: 0.6, message: "Rendering (about 20 seconds)" }) }), ["jobs with their progress"]);
  assert.deepEqual((latest("jobs with their progress") as Job[]).map((item) => item.progress), [0.15, 0.6]);
  unmount();
});

test("a render that ends also renders the parts that show only where each job stands, and gives them its outcome", async () => {
  const { renderedBy, latest, unmount } = await screen();
  renderedBy({ type: "job.updated", job: job("job-1", { progress: 0.6 }) });
  assert.deepEqual(renderedBy({ type: "job.updated", job: job("job-1", { progress: 1, status: "succeeded", finishedAt: 1_800_000_020_000 }) }), ["jobs with their progress", "jobs without their progress"]);
  assert.deepEqual((latest("jobs without their progress") as Job[]).map((item) => item.status), ["running", "succeeded"]);
  unmount();
});

test("jobs that differ only in progress and status line are the same; payloads read from the wire again do not make them another", () => {
  const moved = JSON.parse(JSON.stringify([job("job-2", { progress: 0.85, message: "Checking the result" }), job("job-1")])) as Job[];
  assert.equal(sameButProgress(JOBS, moved), true);
  assert.equal(sameButProgress([], []), true);
});

test("jobs are not the same once one is added, gone, replaced, in another place, or changed in anything but its progress", () => {
  const changed: Record<string, Job[]> = {
    "a job was added": [job("job-3"), ...JOBS],
    "a job is gone": [JOBS[0]!],
    "another job took its place": [JOBS[0]!, job("job-3")],
    "the order changed": [JOBS[1]!, JOBS[0]!],
    "a job waits": [JOBS[0]!, job("job-1", { status: "queued" })],
    "a job failed": [JOBS[0]!, job("job-1", { status: "failed", error: "refused", reason: "The image model refused it." })],
    "only its reason arrived": [JOBS[0]!, job("job-1", { reason: "The image model refused it." })],
    "its result arrived": [JOBS[0]!, job("job-1", { result: { relPath: "renders/a.png" } })],
    "it renders another view": [JOBS[0]!, job("job-1", { payload: { source: "inputs/other.jpg", styleReferences: ["inputs/oak.jpg"] } })],
  };
  for (const [what, jobs] of Object.entries(changed)) {
    assert.equal(sameButProgress(JOBS, jobs), false, what);
    assert.equal(sameButProgress(jobs, JOBS), false, `${what}, the other way round`);
  }
});
