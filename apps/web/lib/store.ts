import type { Job, ProjectEvent } from "@renderism/core";
import { renderAgain } from "@renderism/core/drawn-changes";
import { routeOf } from "@renderism/core/view-route";
import { keepJobs } from "./render-states";
import type { ProjectState } from "./state";

export type ViewState = ProjectState & {
  /** Text of assistant replies still being written, by transcript id. */
  streaming: Record<string, string>;
  connected: boolean;
};

export type Action = ProjectEvent | { type: "reset"; state: ProjectState } | { type: "connection"; connected: boolean };

/**
 * Whether two values that came over the wire say the same, nested data included. A field that is
 * missing and one that is undefined are the same: JSON does not carry the second.
 */
function sameContent(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const [before, after] = [new Map(Object.entries(a)), new Map(Object.entries(b))];
  return [...new Set([...before.keys(), ...after.keys()])].every((key) => sameContent(before.get(key), after.get(key)));
}

// What shows a list or a record re-renders when it is handed another object. So when the full state
// is read again, or one record of a list arrives, whatever did not change in content stays the very
// same object. An event that replaces a piece whole (the views, the cost, the project) is taken as it comes.

const keep = <T>(before: T, after: T): T => (sameContent(before, after) ? before : after);

/** The list as it is now, with every record that did not change, and the list itself when none did. */
function keepRecords<T extends { id: string }>(before: T[], after: T[]): T[] {
  const known = new Map(before.map((record) => [record.id, record]));
  const records = after.map((record) => keep(known.get(record.id) ?? record, record));
  return records.length === before.length && records.every((record, index) => record === before[index]) ? before : records;
}

/** Put `item` in the list, replacing the one with its id. */
function upsert<T extends { id: string }>(list: T[], item: T, where: "start" | "end"): T[] {
  if (list.some((record) => record.id === item.id)) return keepRecords(list, list.map((record) => (record.id === item.id ? item : record)));
  return where === "start" ? [item, ...list] : [...list, item];
}

/**
 * Whether the jobs are the same but for how far they have come. Progress arrives many times a
 * second, and most of the screen shows only which jobs there are and where each one stands.
 */
export const sameButProgress = (a: readonly Job[], b: readonly Job[]): boolean =>
  a.length === b.length &&
  a.every((job, index) => {
    const other = b[index];
    return other !== undefined && (job === other || sameContent(job, { ...other, progress: job.progress, message: job.message }));
  });

/** The state with the image views to render again as its marks, list, views and renders now say (as `viewsToRenderAgain` does on the server). */
function withRenderAgain(state: ViewState): ViewState {
  const imageViews = state.views.filter((view) => routeOf(view) === "image");
  const ids = renderAgain(imageViews, state.artifacts, { marks: state.marks, list: state.requestedChanges }).map((view) => view.id);
  return { ...state, renderAgain: keep(state.renderAgain, ids) };
}

export function reduce(state: ViewState, action: Action): ViewState {
  switch (action.type) {
    case "reset":
      return {
        project: keep(state.project, action.state.project),
        inputs: keepRecords(state.inputs, action.state.inputs),
        views: keepRecords(state.views, action.state.views),
        marks: keepRecords(state.marks, action.state.marks),
        marksRevision: action.state.marksRevision,
        requestedChanges: keep(state.requestedChanges, action.state.requestedChanges),
        renderAgain: keep(state.renderAgain, action.state.renderAgain),
        messages: keepRecords(state.messages, action.state.messages),
        approvals: keepRecords(state.approvals, action.state.approvals),
        artifacts: keepRecords(state.artifacts, action.state.artifacts),
        jobs: keepRecords(state.jobs, action.state.jobs),
        cost: keep(state.cost, action.state.cost),
        requestHistory: keep(state.requestHistory, action.state.requestHistory),
        agent: keep(state.agent, action.state.agent),
        streaming: action.state.agent.running ? state.streaming : {},
        connected: state.connected,
      };
    case "connection":
      return { ...state, connected: action.connected };
    case "message.created": {
      const { [action.message.id]: _finished, ...streaming } = state.streaming;
      return { ...state, streaming, messages: upsert(state.messages, action.message, "end") };
    }
    case "message.updated":
      return { ...state, messages: upsert(state.messages, action.message, "end") };
    case "assistant.delta":
      return { ...state, streaming: { ...state.streaming, [action.messageId]: (state.streaming[action.messageId] ?? "") + action.text } };
    case "agent.status":
      return { ...state, agent: { running: action.running, activity: action.activity }, streaming: action.running ? state.streaming : {} };
    case "job.updated":
      return { ...state, jobs: keepJobs(upsert(state.jobs, action.job, "start")) };
    case "artifact.created":
      return withRenderAgain({ ...state, artifacts: upsert(state.artifacts, action.artifact, "start") });
    case "approval.updated":
      return { ...state, approvals: upsert(state.approvals, action.approval, "start") };
    case "input.created":
      return { ...state, inputs: upsert(state.inputs, action.input, "end") };
    case "input.deleted":
      return { ...state, inputs: state.inputs.filter((i) => i.id !== action.inputId) };
    case "views.updated":
      // Not through keepRecords: whoever moves a view takes a refused order back only while the list is
      // still the very one it handed in here (`move` in components/workspace.tsx).
      // The marks of a view that left the list went with it.
      return withRenderAgain({ ...state, views: action.views, marks: keepRecords(state.marks, state.marks.filter((mark) => action.views.some((view) => view.id === mark.viewId))) });
    case "marks.updated":
      return withRenderAgain({ ...state, marks: keepRecords(state.marks, action.marks), marksRevision: action.revision ?? state.marksRevision, requestedChanges: keep(state.requestedChanges, action.requestedChanges) });
    case "cost.updated":
      return { ...state, cost: action.cost };
    case "estimates.updated":
      return { ...state, requestHistory: action.requestHistory };
    case "project.updated":
      return { ...state, project: action.project, cost: { ...state.cost, budgetUsd: action.project.budgetUsd, remainingUsd: Math.max(0, action.project.budgetUsd - state.cost.spentUsd) } };
    default:
      return state;
  }
}
