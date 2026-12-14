import type { ProjectEvent } from "@renderism/core";
import { keepJobs } from "./render-states";
import type { ProjectState } from "./state";

export type ViewState = ProjectState & {
  /** Text of assistant replies still being written, by transcript id. */
  streaming: Record<string, string>;
  connected: boolean;
};

export type Action = ProjectEvent | { type: "reset"; state: ProjectState } | { type: "connection"; connected: boolean };

/** Whether two records hold the same values, compared field by field (nested objects by identity). */
const sameFields = <T extends object>(a: T, b: T) =>
  Object.keys(a).length === Object.keys(b).length && (Object.keys(a) as (keyof T)[]).every((key) => Object.is(a[key], b[key]));

/**
 * Put `item` in the list, replacing the one with its id. A record that arrives again unchanged (a
 * file the page already added from the upload's answer, then announced by the event) keeps the
 * list and the record as they were, so nothing that shows it re-renders.
 */
function upsert<T extends { id: string }>(list: T[], item: T, where: "start" | "end"): T[] {
  const index = list.findIndex((x) => x.id === item.id);
  if (index < 0) return where === "start" ? [item, ...list] : [...list, item];
  const current = list[index];
  if (current && sameFields(current, item)) return list;
  return list.map((x, i) => (i === index ? item : x));
}

export function reduce(state: ViewState, action: Action): ViewState {
  switch (action.type) {
    case "reset":
      return { ...action.state, streaming: action.state.agent.running ? state.streaming : {}, connected: state.connected };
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
      return { ...state, artifacts: upsert(state.artifacts, action.artifact, "start") };
    case "approval.updated":
      return { ...state, approvals: upsert(state.approvals, action.approval, "start") };
    case "input.created":
      return { ...state, inputs: upsert(state.inputs, action.input, "end") };
    case "input.deleted":
      return { ...state, inputs: state.inputs.filter((i) => i.id !== action.inputId) };
    case "views.updated":
      return { ...state, views: action.views };
    case "cost.updated":
      return { ...state, cost: action.cost };
    case "project.updated":
      return { ...state, project: action.project, cost: { ...state.cost, budgetUsd: action.project.budgetUsd, remainingUsd: Math.max(0, action.project.budgetUsd - state.cost.spentUsd) } };
    default:
      return state;
  }
}
