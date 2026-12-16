import { isAgentRunning } from "@renderism/agent";
import { measureViewSizes } from "@renderism/render";
import { keepJobs, RECENT_JOBS } from "./render-states";
import {
  costSummary, listApprovals, listArtifacts, listArtifactsOfKind, listInputs, listJobs, listJobsOfType, listMarks, listMessages, listViews, marksRevision, requestedChanges, requestHistory, viewsToRenderAgain,
  type Approval, type Artifact, type ChatMessage, type CostSummary, type InputFile, type Job, type Mark, type Project, type RequestedChanges, type RequestHistory, type View,
} from "@renderism/core";

export type ProjectState = {
  project: Project;
  inputs: InputFile[];
  /** The shot list: every view of the design, in the user's order. */
  views: View[];
  /** What the user drew on the views, and the list the assistant made from it (null: none). */
  marks: Mark[];
  /** The number of the stored marks last told of (`marksRevision`). */
  marksRevision?: number;
  requestedChanges: RequestedChanges | null;
  /** The ids of the views whose render was made with other changes than are asked for now. */
  renderAgain: string[];
  messages: ChatMessage[];
  approvals: Approval[];
  artifacts: Artifact[];
  jobs: Job[];
  cost: CostSummary;
  /** What this installation's own requests have cost, for the price said before the next one (`estimateFrom`). */
  requestHistory: RequestHistory;
  agent: { running: boolean; activity?: string };
};

/** The newest jobs, and the latest render of every view however old (`keepJobs`), newest first. */
function projectJobs(projectId: string): Job[] {
  const byId = new Map([...listJobs(projectId, RECENT_JOBS), ...listJobsOfType(projectId, "render.view")].map((job) => [job.id, job]));
  return keepJobs([...byId.values()].sort((a, b) => b.createdAt - a.createdAt));
}

/**
 * The newest artifacts, and every render however old, newest first: a view's versions are numbered
 * among all of its renders (`viewRenders`), so none of them may drop out of the page.
 */
function projectArtifacts(projectId: string): Artifact[] {
  const byId = new Map([...listArtifacts(projectId), ...listArtifactsOfKind(projectId, "render")].map((artifact) => [artifact.id, artifact]));
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt);
}

/** Everything the project page shows, in one read. */
export function projectState(project: Project): ProjectState {
  return {
    project,
    inputs: listInputs(project.id),
    views: listViews(project.id),
    marks: listMarks(project.id),
    marksRevision: marksRevision(),
    requestedChanges: requestedChanges(project.id),
    renderAgain: viewsToRenderAgain(project.id).map((view) => view.id),
    messages: listMessages(project.id),
    approvals: listApprovals(project.id),
    artifacts: projectArtifacts(project.id),
    jobs: projectJobs(project.id),
    cost: costSummary(project.id),
    requestHistory: requestHistory(),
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
