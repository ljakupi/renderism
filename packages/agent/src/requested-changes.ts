// The assistant's side of what the user draws on the views (issue #114): the marks as it reads
// them, and the question that shows the user the list it made from them before anything is rendered.
import {
  addMessage, chosenRender, confirmRequestedChanges, createApproval, emitEvent, listArtifactsOfKind, listImageViews, listMarks, listViews, reasonOf, requestedChanges,
  setRequestedChanges, viewsToRenderAgain, waitForApproval, type Approval, type ChangeInput, type Mark, type RequestedChange, type View,
} from "@renderism/core";
import { changeLine, placeText } from "@renderism/render";
import { asText, estimateRange } from "./block-text.ts";

/** Put a question to the user, as a card in the chat, and wait for the answer. */
export async function askUser(projectId: string, question: { title: string; detail: string }, signal: AbortSignal): Promise<Approval> {
  const approval = createApproval({ projectId, ...question });
  addMessage({ projectId, role: "system", kind: "approval", data: { approvalId: approval.id, ...question, status: "pending" } });
  emitEvent(projectId, { type: "agent.status", running: true, activity: "Waiting for your approval" });
  return waitForApproval(approval.id, signal);
}

/** The marks of a project, one line each. */
function markLines(projectId: string, marks: readonly Mark[]): string {
  const views = new Map(listViews(projectId).map((view) => [view.id, view]));
  return marks.map((mark) => {
    const view = views.get(mark.viewId);
    const note = mark.note.trim() ? `the user's note: ${asText(mark.note)}` : "without a note";
    return `  - ${mark.id} on ${asText(view?.name ?? "a view")} (${view?.relPath ?? "unknown file"}): a ${mark.shape}, ${mark.kind}, ${placeText(mark)}; ${note}`;
  }).join("\n");
}

/** What <project_state> says about the marks and the list made from them; nothing in a project without marks. */
export function marksLines(projectId: string): string | undefined {
  const marks = listMarks(projectId);
  const again = viewsToRenderAgain(projectId);
  const changedSince = again.length
    ? `views whose render was made with other changes than are asked for now: ${again.map((view) => asText(view.name)).join(", ")}`
    : undefined;
  if (!marks.length) return changedSince;
  const list = requestedChanges(projectId);
  const names = new Map(listViews(projectId).map((view) => [view.relPath, view.name]));
  const state = !list
    ? "the list of requested changes: not made yet, so nothing can be rendered; make it with set_requested_changes"
    : `the list of requested changes, ${list.confirmed ? "confirmed by the user" : "NOT confirmed, or the marks have changed since, so nothing can be rendered; make it again with set_requested_changes"}:\n${
      list.changes.map((change) => `  - ${asText(changeSummary(change, names))}`).join("\n")}`;
  return [
    `marks the user drew on the views (positions are fractions of the view, x from the left, y from the top):\n${markLines(projectId, marks)}`, state, changedSince,
  ].filter(Boolean).join("\n");
}

const KIND_WORDS = { add: "Add", remove: "Remove", change: "Change" } as const;

/** A change in plain words, with the names of the views it is seen in. */
function changeSummary({ kind, what, places }: RequestedChange, names: ReadonlyMap<string, string>): string {
  const seenIn = [...new Set(places.flatMap(({ view }) => names.get(view) ?? []))];
  return `${KIND_WORDS[kind]}: ${what} (${seenIn.join(", ")})`;
}

/** The views a yes leads to: the included ones that have no render yet, and those to render again. */
function viewsToRender(projectId: string): View[] {
  const renders = listArtifactsOfKind(projectId, "render");
  const again = new Set(viewsToRenderAgain(projectId).map((view) => view.id));
  return listImageViews(projectId).filter((view) =>
    view.included && (again.has(view.id) || !chosenRender(renders.filter((render) => render.meta.source === view.relPath))));
}

/** The question the user reads: every change in plain words, what stays, and what rendering it is expected to cost. */
function listQuestion(projectId: string, changes: readonly RequestedChange[]): { title: string; detail: string } {
  const names = new Map(listViews(projectId).map((view) => [view.relPath, view.name]));
  const views = viewsToRender(projectId);
  const cost = views.length
    ? `Rendering ${views.length === 1 ? `1 view (${views[0]?.name})` : `${views.length} views (${views.map((view) => view.name).join(", ")})`} with this: about ${estimateRange(views.length)}, an estimate of the assistant's work and the images together.`
    : "No view has to be rendered for this.";
  return {
    title: "Are these the changes to make in your views?",
    detail: `${changes.map((change, i) => `${i + 1}. ${changeSummary(change, names)}`).join("\n")}\n\nEverything else stays as your views show it. To correct something, write it in the note and reject.\n\n${cost}`,
  };
}

/**
 * Store the list of requested changes, show it to the user and wait for the answer. Returns what the
 * assistant is told; a list that does not fit the marks is refused before the user is asked.
 */
export async function proposeChanges(projectId: string, input: readonly ChangeInput[], signal: AbortSignal): Promise<string> {
  const list = setRequestedChanges(projectId, input);
  if (!list.changes.length) return "There are no marks on the views, so there is nothing to confirm.";
  const { status, note } = await askUser(projectId, listQuestion(projectId, list.changes), signal);
  const said = note.trim() ? ` Their note: ${note}` : "";
  if (status === "rejected") return `The user did not confirm the list, so nothing is rendered yet.${said} Correct the list and call set_requested_changes again, or ask the user what they mean if you cannot tell.`;
  if (status !== "approved") return `The list was not confirmed: the question was closed before the user answered (${status}).`;
  try {
    confirmRequestedChanges(list.id);
  } catch (error) {
    if (!reasonOf(error)) throw error;
    return `The user said yes, but the marks have changed since you made the list, so it is not confirmed.${said} Make it again from the marks as they are now and call set_requested_changes:\n${markLines(projectId, listMarks(projectId)) || "  none: the user deleted them all, so there is nothing to confirm"}`;
  }
  return `The user confirmed the list.${said} Each render now gets the changes that are placed in its view, with their positions; you do not repeat them in view_notes.`;
}

/** The changes a render was made with, as its request named them: for the checker, which must not report them. */
export const changeLines = (changes: readonly RequestedChange[]): string[] => changes.map(changeLine);
