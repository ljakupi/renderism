import { isAgentRunning } from "@renderism/agent";
import { measureViewSizes } from "@renderism/render";
import {
  costSummary, listApprovals, listArtifacts, listInputs, listJobs, listMessages,
  type Approval, type Artifact, type ChatMessage, type CostSummary, type InputFile, type Job, type Project,
} from "@renderism/core";

export type ProjectState = {
  project: Project;
  inputs: InputFile[];
  messages: ChatMessage[];
  approvals: Approval[];
  artifacts: Artifact[];
  jobs: Job[];
  cost: CostSummary;
  agent: { running: boolean; activity?: string };
};

/** Everything the project page shows, in one read. */
export function projectState(project: Project): ProjectState {
  return {
    project,
    inputs: listInputs(project.id),
    messages: listMessages(project.id),
    approvals: listApprovals(project.id),
    artifacts: listArtifacts(project.id),
    jobs: listJobs(project.id, 30),
    cost: costSummary(project.id),
    agent: { running: isAgentRunning(project.id) },
  };
}

/**
 * The project's state as the page first reads it. Views saved before their size was stored are
 * measured first, so every view the page receives can reserve its box.
 */
export async function openProjectState(project: Project): Promise<ProjectState> {
  await measureViewSizes(project.id);
  return projectState(project);
}
